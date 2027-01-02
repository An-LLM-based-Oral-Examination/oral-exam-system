using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal static class OfficialExamReconciliation05AHelper
{
    public const string EntityNameStudentExamTickets = "student_exam_tickets";
    public const string ActionRequired = "RECONCILIATION_05A_REQUIRED";
    public const string ActionResolved = "RECONCILIATION_05A_RESOLVED";
    public const string ActionTimeTruncatedByShiftEnd = "TIME_TRUNCATED_BY_SHIFT_END";
    public const string ActionShiftCloseForcedZeroUnstarted = "SHIFT_CLOSE_FORCED_ZERO_UNSTARTED";

    public const string StateReceived = "RECEIVED";
    public const string StateUnanswered = "UNANSWERED";
    public const string StateMissingEvidence = "MISSING_EVIDENCE";

    // Never treat recoverable evidence, a score or an unsealed alternative as an empty attempt.
    internal static string? OfficerDecision(StudentExamTicket ticket)
    {
        if (ticket.IsLocked || ticket.GradesPublishedAt.HasValue || ticket.LecturerAudit?.IsLocked == true)
            return null;
        if (ticket.Submissions.Any(s => !string.IsNullOrWhiteSpace(s.WrittenAnswerText)
            || (s.GradingStatus != "draft" && (HasVerifiedAudio(s)
                || !string.IsNullOrWhiteSpace(s.TranscriptWhisper)
                || !string.IsNullOrWhiteSpace(s.InitialVoiceTranscript)
                || (s.FinalScore ?? s.AiScore) > 0))))
            return "GRADE_AS_IS";
        if (ticket.LecturerAudit != null || ticket.AudioVerifiedAt.HasValue
            || !string.IsNullOrWhiteSpace(ticket.AudioObjectKey) || !string.IsNullOrWhiteSpace(ticket.AudioR2Url)
            || ticket.Submissions.Any(s => s.RecordingTakes.Count > 0 || s.AudioVerifiedAt.HasValue
                || (s.FinalScore ?? s.AiScore) > 0 || !string.IsNullOrWhiteSpace(s.TranscriptWhisper)
                || !string.IsNullOrWhiteSpace(s.InitialVoiceTranscript)
                || (s.GradingStatus != "failed" && s.HasAnswerEvidence())))
            return null;
        return "CONFIRM_NO_DATA";
    }

    internal static string CauseLabel(string? payload)
    {
        if (payload != null)
        {
            try
            {
                using var doc = JsonDocument.Parse(payload);
                if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                    doc.RootElement.TryGetProperty("trigger", out var trigger))
                    return trigger.ToString() switch
                    {
                        "UNSTARTED_WITH_FAULT" => "Gián đoạn trước khi bắt đầu",
                        "STUCK_HOLD_OR_RESUME_READY" => "Phiên thi chưa khôi phục",
                        "TIME_TRUNCATED_BY_SHIFT_END" => "Hết ca khi đang khôi phục",
                        "MISSING_EVIDENCE" => "Thiếu dữ liệu bài làm",
                        "UNRESOLVED_INCIDENT" => "Sự cố chưa xử lý",
                        "DEAD_DEVICE_SWITCH" => "Đổi máy khi chưa đồng bộ",
                        _ => "Chưa xác định"
                    };
            }
            catch (JsonException) { }
        }
        return "Chưa xác định";
    }

    internal static bool HasVerifiedAudio(ExamQuestionSubmission answer) =>
        answer.AudioVerifiedAt.HasValue && answer.AudioHashSha256 is { Length: 64 } hash && hash.All(Uri.IsHexDigit);

    private sealed record AuditEntry(Guid Id, Guid EntityId, string Action, string? NewValues, DateTime CreatedAt);

    private static async Task<List<AuditEntry>> LoadTicketAuditEntriesAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<Guid> ticketIds,
        IReadOnlyCollection<string> actions,
        CancellationToken ct)
    {
        if (ticketIds.Count == 0 || actions.Count == 0)
        {
            return [];
        }

        var distinctTicketIds = ticketIds.Where(id => id != Guid.Empty).Distinct().ToList();
        if (distinctTicketIds.Count == 0)
        {
            return [];
        }

        var dbRows = await db.AuditLogs
            .AsNoTracking()
            .Where(a => a.EntityName == EntityNameStudentExamTickets
                && a.EntityId.HasValue
                && distinctTicketIds.Contains(a.EntityId.Value)
                && actions.Contains(a.Action))
            .Select(a => new AuditEntry(a.Id, a.EntityId!.Value, a.Action, a.NewValues, a.CreatedAt))
            .ToListAsync(ct);

        var merged = new Dictionary<Guid, AuditEntry>(dbRows.Count);
        foreach (var row in dbRows)
        {
            merged[row.Id] = row;
        }

        foreach (var local in db.AuditLogs.Local)
        {
            if (local.EntityName == EntityNameStudentExamTickets
                && local.EntityId.HasValue
                && distinctTicketIds.Contains(local.EntityId.Value)
                && actions.Contains(local.Action))
            {
                merged[local.Id] = new AuditEntry(
                    local.Id,
                    local.EntityId.Value,
                    local.Action,
                    local.NewValues,
                    local.CreatedAt);
            }
        }

        return merged.Values
            .OrderBy(a => TicketSectionClockHelper.AsUtc(a.CreatedAt))
            .ThenBy(a => a.Id)
            .ToList();
    }

    public static async Task<Dictionary<Guid, List<Guid>>> GetPendingRequiredAuditIdsAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<Guid> ticketIds,
        CancellationToken ct)
    {
        var entries = await LoadTicketAuditEntriesAsync(
            db,
            ticketIds,
            [ActionRequired, ActionResolved],
            ct);

        var result = new Dictionary<Guid, List<Guid>>();
        if (entries.Count == 0)
        {
            return result;
        }

        foreach (var group in entries.GroupBy(e => e.EntityId))
        {
            var requiredEntries = new List<AuditEntry>();
            var resolvedEntries = new List<AuditEntry>();
            foreach (var entry in group)
            {
                if (string.Equals(entry.Action, ActionRequired, StringComparison.Ordinal))
                {
                    requiredEntries.Add(entry);
                }
                else if (string.Equals(entry.Action, ActionResolved, StringComparison.Ordinal))
                {
                    resolvedEntries.Add(entry);
                }
            }

            if (requiredEntries.Count == 0)
            {
                continue;
            }

            var explicitlyResolvedIds = new HashSet<Guid>();
            DateTime? latestLegacyResolvedAtUtc = null;

            foreach (var resolved in resolvedEntries)
            {
                if (TryReadResolvedRequiredAuditIds(resolved.NewValues, out var explicitIds))
                {
                    foreach (var id in explicitIds)
                    {
                        explicitlyResolvedIds.Add(id);
                    }
                }
                else
                {
                    var resolvedAt = TicketSectionClockHelper.AsUtc(resolved.CreatedAt);
                    if (!latestLegacyResolvedAtUtc.HasValue || resolvedAt > latestLegacyResolvedAtUtc.Value)
                    {
                        latestLegacyResolvedAtUtc = resolvedAt;
                    }
                }
            }

            var pending = new List<Guid>();
            foreach (var req in requiredEntries)
            {
                if (explicitlyResolvedIds.Contains(req.Id))
                {
                    continue;
                }

                if (latestLegacyResolvedAtUtc.HasValue
                    && TicketSectionClockHelper.AsUtc(req.CreatedAt) <= latestLegacyResolvedAtUtc.Value)
                {
                    continue;
                }

                pending.Add(req.Id);
            }

            if (pending.Count > 0)
            {
                result[group.Key] = pending;
            }
        }

        return result;
    }

    public static async Task<List<Guid>> GetPendingRequiredAuditIdsForTicketAsync(
        IApplicationDbContext db,
        Guid ticketId,
        CancellationToken ct)
    {
        var map = await GetPendingRequiredAuditIdsAsync(db, [ticketId], ct);
        return map.TryGetValue(ticketId, out var ids) ? ids : [];
    }

    public static async Task<bool> HasPendingForTicketAsync(
        IApplicationDbContext db,
        Guid ticketId,
        CancellationToken ct)
    {
        var ids = await GetPendingRequiredAuditIdsForTicketAsync(db, ticketId, ct);
        return ids.Count > 0;
    }

    public static async Task<HashSet<Guid>> GetPendingTicketIdsAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<Guid> ticketIds,
        CancellationToken ct)
    {
        var map = await GetPendingRequiredAuditIdsAsync(db, ticketIds, ct);
        return map.Keys.ToHashSet();
    }

    public static async Task<HashSet<Guid>> GetTicketsWithDeadDevicePendingLossAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<Guid> ticketIds,
        CancellationToken ct)
    {
        var entries = await LoadTicketAuditEntriesAsync(
            db,
            ticketIds,
            [ActionRequired, ActionResolved],
            ct);

        var pendingMap = await GetPendingRequiredAuditIdsAsync(db, ticketIds, ct);
        var deadDeviceLossTickets = new HashSet<Guid>();
        if (pendingMap.Count == 0)
        {
            return deadDeviceLossTickets;
        }

        var entryById = entries.ToDictionary(e => e.Id);
        foreach (var (ticketId, pendingIds) in pendingMap)
        {
            foreach (var reqId in pendingIds)
            {
                if (entryById.TryGetValue(reqId, out var reqEntry)
                    && IsDeadDeviceSwitchLossPayload(reqEntry.NewValues))
                {
                    deadDeviceLossTickets.Add(ticketId);
                    break;
                }
            }
        }

        return deadDeviceLossTickets;
    }

    public static async Task<HashSet<Guid>> GetTicketsWithTimeTruncationAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<Guid> ticketIds,
        CancellationToken ct)
    {
        var entries = await LoadTicketAuditEntriesAsync(
            db,
            ticketIds,
            [ActionTimeTruncatedByShiftEnd],
            ct);

        return entries.Select(e => e.EntityId).ToHashSet();
    }

    public static async Task<bool> EnsureRequiredAuditAsync(
        IApplicationDbContext db,
        Guid ticketId,
        Guid? actorUserId,
        string trigger,
        object? details,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var pending = await GetPendingRequiredAuditIdsForTicketAsync(db, ticketId, ct);
        if (pending.Count > 0)
        {
            return false;
        }

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actorUserId,
            Action = ActionRequired,
            EntityName = EntityNameStudentExamTickets,
            EntityId = ticketId,
            NewValues = JsonSerializer.Serialize(new
            {
                ticketId,
                trigger,
                details
            }),
            CreatedAt = TicketSectionClockHelper.AsUtc(nowUtc)
        });

        return true;
    }

    public static async Task<IReadOnlyList<RequiredAnswerReceipt>?> BuildManifestForTicketAsync(
        IApplicationDbContext db,
        StudentExamTicket ticket,
        IReadOnlyCollection<ExamRecoveryIncident>? preloadedIncidents,
        CancellationToken ct,
        IReadOnlyCollection<ExamQuestionSubmission>? extraSubmissions = null)
    {
        if (ticket.SessionSet is null && ticket.SessionSetId.HasValue)
        {
            ticket.SessionSet = await db.OfficialExamSessionSets
                .AsNoTracking()
                .FirstOrDefaultAsync(ss => ss.Id == ticket.SessionSetId.Value, ct);
        }

        if (ticket.SessionSet is null)
        {
            return null;
        }

        var paper = await db.ExamSetQuestions
            .AsNoTracking()
            .Where(q => q.ExamSetId == ticket.SessionSet.ExamSetId)
            .OrderBy(q => q.OrderIndex)
            .Select(q => new
            {
                q.ExamQuestionId,
                Items = q.ExamQuestion.Items
                    .OrderBy(i => i.OrderIndex)
                    .Select(i => (Guid?)i.Id)
                    .ToList()
            })
            .ToListAsync(ct);

        if (paper.Count == 0)
        {
            return [];
        }

        var roots = paper
            .SelectMany(q => q.Items.DefaultIfEmpty().Select(item => (q.ExamQuestionId, item)))
            .ToList();

        var incidents = preloadedIncidents
            ?? await db.OperationalIncidents()
                .AsNoTracking()
                .Where(i => i.TicketId == ticket.Id)
                .ToListAsync(ct);

        var deadDeviceLossTickets = await GetTicketsWithDeadDevicePendingLossAsync(db, [ticket.Id], ct);
        var hasDeadDevicePendingLoss = deadDeviceLossTickets.Contains(ticket.Id);

        var submissions = extraSubmissions is { Count: > 0 }
            ? ticket.Submissions
                .Concat(extraSubmissions)
                .GroupBy(s => s.Id)
                .Select(g => g.First())
                .ToList()
            : ticket.Submissions.ToList();

        return BuildManifest(
            roots,
            submissions,
            incidents,
            hasDeadDevicePendingLoss,
            ticket.PendingAnswerCount);
    }

    public static IReadOnlyList<RequiredAnswerReceipt> BuildManifest(
        IEnumerable<(Guid Question, Guid? Item)> roots,
        IEnumerable<ExamQuestionSubmission> answers,
        IEnumerable<ExamRecoveryIncident>? incidents = null,
        bool hasDeadDevicePendingLoss = false,
        int pendingAnswerCount = 0)
    {
        var rows = answers.ToList();
        var incidentList = incidents?.ToList() ?? [];
        var result = new List<RequiredAnswerReceipt>();

        foreach (var (question, item) in roots)
        {
            var turns = rows
                .Where(a => a.ExamQuestionId == question && a.QuestionItemId == item)
                .OrderBy(a => a.FollowUpIndex)
                .ToList();

            if (turns.Count == 0)
            {
                var missingForRoot = hasDeadDevicePendingLoss
                    || pendingAnswerCount > 0
                    || HasMissingEvidenceIncidentForTurn(incidentList, question, item, followUpIndex: 0);
                result.Add(new RequiredAnswerReceipt(
                    question,
                    item,
                    0,
                    missingForRoot ? StateMissingEvidence : StateUnanswered));
                continue;
            }

            foreach (var row in turns)
            {
                var isDraft = string.Equals(row.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase);

                if (!isDraft)
                {
                    if (row.WrittenAnswerText is string text && !string.IsNullOrWhiteSpace(text))
                    {
                        var hashOfText = RecoveryGate.WritingHash(text);
                        // A promoted autosave is not the student's sealed answer if a
                        // different upload is still outstanding for this exact item.
                        if (HasMissingEvidenceIncidentForTurn(incidentList, question, item, row.FollowUpIndex, hashOfText))
                        {
                            result.Add(new RequiredAnswerReceipt(question, item, row.FollowUpIndex, StateMissingEvidence, row.Id));
                            continue;
                        }
                        result.Add(new RequiredAnswerReceipt(
                            question,
                            item,
                            row.FollowUpIndex,
                            StateReceived,
                            row.Id,
                            hashOfText,
                            "WRITING"));
                        continue;
                    }

                    if (HasVerifiedAudio(row))
                    {
                        result.Add(new RequiredAnswerReceipt(
                            question,
                            item,
                            row.FollowUpIndex,
                            StateReceived,
                            row.Id,
                            row.AudioHashSha256!.ToLowerInvariant(),
                            "AUDIO"));
                        continue;
                    }

                    var isAlreadyGradedWithValidScore =
                        (string.Equals(row.GradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(row.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase))
                        && OfficialExamTicketScoreHelper.IsValidScore(row.FinalScore ?? row.AiScore);
                    if (isAlreadyGradedWithValidScore)
                    {
                        var isExplicitBlankPlaceholder = row.RecordingCount == 0
                            && string.IsNullOrWhiteSpace(row.AudioObjectKey)
                            && string.IsNullOrWhiteSpace(row.AudioR2Url)
                            && string.IsNullOrWhiteSpace(row.AudioHashSha256)
                            && string.IsNullOrWhiteSpace(row.TranscriptWhisper)
                            && string.IsNullOrWhiteSpace(row.InitialVoiceTranscript)
                            && string.IsNullOrWhiteSpace(row.WrittenAnswerText);
                        var gradedMissingOnRoot = isExplicitBlankPlaceholder
                            && (HasMissingEvidenceIncidentForTurn(incidentList, question, item, row.FollowUpIndex)
                                || (row.FollowUpIndex == 0 && (hasDeadDevicePendingLoss || pendingAnswerCount > 0)));
                        result.Add(new RequiredAnswerReceipt(
                            question,
                            item,
                            row.FollowUpIndex,
                            gradedMissingOnRoot
                                ? StateMissingEvidence
                                : (isExplicitBlankPlaceholder ? StateUnanswered : StateReceived),
                            row.Id,
                            isExplicitBlankPlaceholder ? null : row.AudioHashSha256?.ToLowerInvariant(),
                            isExplicitBlankPlaceholder ? null : "AUDIO"));
                        continue;
                    }
                }

                var hasAttemptedUnverifiedEvidence =
                    (isDraft && !string.IsNullOrWhiteSpace(row.WrittenAnswerText))
                    || row.RecordingCount > 0
                    || !string.IsNullOrWhiteSpace(row.AudioObjectKey)
                    || !string.IsNullOrWhiteSpace(row.AudioR2Url)
                    || !string.IsNullOrWhiteSpace(row.AudioHashSha256)
                    || row.AudioVerifiedAt.HasValue
                    || (row.SelectedTakeNumber.HasValue && !row.RecordingFinalized)
                    || row.RecordingTakes.Count > 0
                    || !string.IsNullOrWhiteSpace(row.TranscriptWhisper)
                    || !string.IsNullOrWhiteSpace(row.InitialVoiceTranscript);

                var hasIncident = HasMissingEvidenceIncidentForTurn(incidentList, question, item, row.FollowUpIndex);
                var hasLostPendingOnRoot = row.FollowUpIndex == 0 && (hasDeadDevicePendingLoss || pendingAnswerCount > 0);

                var state = hasAttemptedUnverifiedEvidence || hasIncident || hasLostPendingOnRoot
                    ? StateMissingEvidence
                    : StateUnanswered;

                result.Add(new RequiredAnswerReceipt(
                    question,
                    item,
                    row.FollowUpIndex,
                    state,
                    row.Id));
            }

            var lastTurn = turns[^1];
            if (!string.IsNullOrWhiteSpace(lastTurn.GeneratedFollowUpPrompt))
            {
                var nextTurnIndex = lastTurn.FollowUpIndex + 1;
                var followUpMissing = HasMissingEvidenceIncidentForTurn(incidentList, question, item, nextTurnIndex);
                // A timed dialogue can end on an AI reply. Only an actual pending
                // answer creates an extra receipt, never the reply itself.
                if (lastTurn.RoleplayResponseMode is not null && !followUpMissing)
                    continue;
                result.Add(new RequiredAnswerReceipt(
                    question,
                    item,
                    nextTurnIndex,
                    followUpMissing ? StateMissingEvidence : StateUnanswered));
            }
        }

        return result;
    }

    private static bool HasMissingEvidenceIncidentForTurn(
        List<ExamRecoveryIncident> incidents,
        Guid questionId,
        Guid? questionItemId,
        int followUpIndex,
        string? receivedWritingHash = null)
    {
        foreach (var incident in incidents)
        {
            if (incident.QuestionId != questionId || incident.QuestionItemId != questionItemId)
            {
                continue;
            }

            if (incident.Kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING")
            {
                var turn = RecoveryGate.Turn(incident.CaptureId);
                if (turn != followUpIndex || (receivedWritingHash is not null &&
                    string.Equals(receivedWritingHash, RecoveryGate.Hash(incident.CaptureId), StringComparison.OrdinalIgnoreCase)))
                {
                    continue;
                }

                if (incident.Status is "OPEN" or "FORWARDED" or "UPLOAD_REJECTED" or "LATE_ALLOWED"
                    || (incident.Status == "RESOLVED" && !incident.ConsumedAt.HasValue))
                {
                    return true;
                }
            }
            else if (receivedWritingHash is null && incident.Kind == "NO_VALID_RECORDING")
            {
                var turn = incident.CaptureId?.StartsWith("turn-", StringComparison.Ordinal) == true
                    && int.TryParse(incident.CaptureId[5..], out var parsedTurn)
                    ? parsedTurn
                    : 0;
                if (turn != followUpIndex)
                {
                    continue;
                }

                if (incident.Status is "OPEN" or "FORWARDED" or "UPLOAD_REJECTED" or "RESOLVED")
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static bool TryReadResolvedRequiredAuditIds(string? json, out List<Guid> ids)
    {
        ids = [];
        if (string.IsNullOrWhiteSpace(json))
        {
            return false;
        }

        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                if (!string.Equals(prop.Name, "resolvedRequiredAuditIds", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (prop.Value.ValueKind != JsonValueKind.Array)
                {
                    return false;
                }

                foreach (var elem in prop.Value.EnumerateArray())
                {
                    if (elem.ValueKind == JsonValueKind.String
                        && Guid.TryParse(elem.GetString(), out var parsedId)
                        && parsedId != Guid.Empty)
                    {
                        ids.Add(parsedId);
                    }
                }

                return true;
            }

            return false;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static bool IsDeadDeviceSwitchLossPayload(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return false;
        }

        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            string? trigger = null;
            var lostPendingAnswerCount = 0;

            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                if (string.Equals(prop.Name, "trigger", StringComparison.OrdinalIgnoreCase)
                    && prop.Value.ValueKind == JsonValueKind.String)
                {
                    trigger = prop.Value.GetString();
                }
                else if (string.Equals(prop.Name, "lostPendingAnswerCount", StringComparison.OrdinalIgnoreCase)
                    && prop.Value.TryGetInt32(out var count))
                {
                    lostPendingAnswerCount = count;
                }
            }

            return string.Equals(trigger, "DEAD_DEVICE_SWITCH", StringComparison.OrdinalIgnoreCase)
                && lostPendingAnswerCount > 0;
        }
        catch (JsonException)
        {
            return false;
        }
    }
}
