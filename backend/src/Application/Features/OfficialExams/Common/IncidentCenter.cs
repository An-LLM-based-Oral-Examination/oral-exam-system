using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record IncidentInbox(Guid Actor, Guid? Room = null, bool History = false, bool Summary = false, Guid? Seen = null)
    : IRequest<Result<object>>;

public sealed partial class RecoveryHandler : IRequestHandler<IncidentInbox, Result<object>>
{
    private const string ReviewEntity = "incident_center";
    private const string Viewed = "INCIDENT_VIEWED";
    private const string GroupReport = "GROUP_REPORTED";
    private const string GroupApproval = "GROUP_APPROVED";

    private IQueryable<Guid> RiskTickets() => db.ExamAntiCheatLogs.Where(l =>
        (l.Severity.ToLower() == AntiCheatSeverity.Critical || l.Severity.ToLower() == AntiCheatSeverity.High)
        && (l.Ticket.LastDeviceUnlockedAt == null || l.OccurredAt > l.Ticket.LastDeviceUnlockedAt)
        && !db.AuditLogs.Any(a => a.EntityName == DisciplineReview.Entity && a.EntityId == l.Id &&
                                  a.Action == DisciplineReview.Dismissed)).Select(l => l.TicketId);

    private sealed record Entry(Guid Id, Guid TicketId, string Kind, string Status, DateTime At, string? Reason);
    private static string Bucket(Entry entry) => entry.Status switch
    {
        "FORWARDED" or "OPEN" or "UPLOAD_REJECTED" => "pending",
        "APPROVED" or "LATE_ALLOWED" => "waiting",
        "DENIED" or "REJECTED" => "denied",
        _ => "done"
    };

    public async Task<Result<object>> Handle(IncidentInbox req, CancellationToken ct)
    {
        var role = await db.Users.Where(u => u.Id == req.Actor && u.IsActive).Select(u => u.Role).SingleOrDefaultAsync(ct);
        if (req.Room.HasValue)
        {
            if (req.Seen.HasValue || req.Summary || !OfficialExamStaffRules.IsEligibleProctorRole(role) || !await db.RealExamSessionShifts.AnyAsync(s =>
                s.Id == req.Room && s.ProctorUserId == req.Actor, ct)) return Fail("FORBIDDEN");
        }
        else if (role != UserRole.ExaminationOfficer) return Fail("FORBIDDEN");

        var tickets = db.StudentExamTickets.AsNoTracking();
        if (req.Room.HasValue) tickets = tickets.Where(t => t.ShiftId == req.Room);
        else if (!req.History && !req.Seen.HasValue) tickets = tickets.Where(t => t.Shift.Status == ExamShiftWindow.InProgress);
        var archive = req.History && req.Room == null && req.Seen == null && !req.Summary;
        var recovery = (archive ? db.ExamRecoveryIncidents : db.OperationalIncidents()).AsNoTracking();
        recovery = req.Room.HasValue
            ? recovery.Where(i => i.Kind == "SESSION_INTERRUPTED" && i.Status != "OPEN" ||
                i.Kind == "SYNC_TIMEOUT" || i.Kind == "UPLOAD_PENDING" || i.Kind == "NO_VALID_RECORDING")
            : recovery.Where(i => i.Status != "OPEN" || (i.Kind != "SESSION_INTERRUPTED" &&
                i.Kind != "SYNC_TIMEOUT" && i.Kind != "UPLOAD_PENDING" && i.Kind != "NO_VALID_RECORDING"));
        var requested = DisciplineReview.Requests(db);
        var discipline = db.ExamAntiCheatLogs.AsNoTracking().Where(l =>
            requested.Any(a => a.EntityId == l.Id));
        var activeDisciplineTickets = db.StudentExamTickets.AsNoTracking().Where(t =>
            (t.Shift.Status == ExamShiftWindow.InProgress || t.Shift.Status == ExamShiftWindow.Completed)
            && !t.IsLocked
            && t.GradesPublishedAt == null
            && t.Status != ExamTicketStatus.Published);
        if (req.Seen.HasValue)
        {
            var key = req.Seen.Value;
            var ticketId = await recovery.Where(i => i.Id == key).Select(i => i.TicketId).SingleOrDefaultAsync(ct);
            if (ticketId == Guid.Empty)
                ticketId = await discipline.Where(i => i.Id == key).Select(i => i.TicketId).SingleOrDefaultAsync(ct);
            if (ticketId == Guid.Empty) return Fail("NOT_FOUND");
            return await db.ExecuteTicketDecisionAsync(ticketId, async token => {
                if (!await db.AuditLogs.AnyAsync(a => a.EntityName == ReviewEntity && a.EntityId == key && a.Action == Viewed, token))
                {
                    RecordReview(key, req.Actor, Viewed, null, (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime);
                    await db.SaveChangesAsync(token);
                }
                return Result<object>.Success(key);
            }, ct);
        }
        if (req.Summary)
        {
            var queue = await (from i in recovery join t in tickets on i.TicketId equals t.Id
                where (i.Status == "FORWARDED" || i.Status == "OPEN" || i.Status == "UPLOAD_REJECTED") && !t.IsLocked && t.Status == ExamTicketStatus.InProgress
                select new { i.Id, i.TicketId, i.Status, i.ReportedAt, t.Shift.RoomLab, t.SeatNumber, i.Kind }).ToListAsync(ct);
            var pending = queue.OrderBy(i => i.ReportedAt).ThenBy(i => i.Id)
                .DistinctBy(i => (i.TicketId, i.Kind, i.Status, Key: Groupable(i.Kind, i.Status) ? Guid.Empty : i.Id))
                .Select(i => new { i.Id, i.RoomLab, i.SeatNumber, i.Kind }).ToList();
            pending.AddRange(await (from l in DisciplineReview.Pending(db) join t in activeDisciplineTickets on l.TicketId equals t.Id
                select new { l.Id, t.Shift.RoomLab, t.SeatNumber, Kind = "DISCIPLINE" }).ToListAsync(ct));
            return Result<object>.Success(pending);
        }

        var entries = await (from i in recovery join t in tickets on i.TicketId equals t.Id
            select new Entry(i.Id,i.TicketId,i.Kind,i.Status,i.ReportedAt,i.Reason)).ToListAsync(ct);
        if (req.Room.HasValue || req.History)
        {
            entries.AddRange(await (from l in discipline join t in tickets on l.TicketId equals t.Id
                select new Entry(l.Id,l.TicketId,"DISCIPLINE","FORWARDED",l.OccurredAt,l.Details)).ToListAsync(ct));
        }
        else
        {
            var inProgressDiscipline = await (from l in discipline join t in tickets on l.TicketId equals t.Id
                select new Entry(l.Id,l.TicketId,"DISCIPLINE","FORWARDED",l.OccurredAt,l.Details)).ToListAsync(ct);
            entries.AddRange(inProgressDiscipline);
            var completedPendingDiscipline = await (from l in DisciplineReview.Pending(db)
                join t in activeDisciplineTickets on l.TicketId equals t.Id
                where t.Shift.Status == ExamShiftWindow.Completed
                select new Entry(l.Id,l.TicketId,"DISCIPLINE","FORWARDED",l.OccurredAt,l.Details)).ToListAsync(ct);
            entries.AddRange(completedPendingDiscipline);
        }
        var grouped = entries.GroupBy(i => (i.TicketId, i.Kind, i.Status, Key: Groupable(i.Kind, i.Status) ? Guid.Empty : i.Id))
            .ToDictionary(g => g.OrderBy(i => i.At).ThenBy(i => i.Id).First(), g => g.Count());
        entries = grouped.Keys.ToList();
        var ids = entries.Select(i=>i.Id).ToArray();
        var ticketIds = entries.Select(i=>i.TicketId).Distinct().ToArray();
        var events = (await db.AuditLogs.AsNoTracking().Where(a => a.EntityId.HasValue && ids.Contains(a.EntityId.Value)
                && (a.EntityName == Entity || a.EntityName == ReviewEntity || a.EntityName == DisciplineReview.Entity
                    || a.EntityName == CauseEvidence || a.EntityName == DeviceEvidence))
            .Select(a => new { a.EntityName, a.EntityId, a.Action, a.CreatedAt, a.NewValues }).OrderBy(a=>a.CreatedAt).ToListAsync(ct))
            .ToLookup(a=>a.EntityId!.Value);
        var risks = RiskTickets();
        var requests = DisciplineReview.Pending(db).Select(l=>l.TicketId);
        var byTicket = await db.StudentExamTickets.AsNoTracking().Where(t=>ticketIds.Contains(t.Id)).Select(t=>new {
            t.Id,t.ShiftId,t.Shift.ShiftName,t.Shift.RoomLab,t.Shift.SessionId,sessionTitle=t.Shift.Session.Title,
            courseCode=t.Shift.Session.Course.Code,t.Student.FullName,studentCode=t.Student.StudentCode ?? "",
            t.SeatNumber,t.Shift.StartTime,t.Shift.EndTime,shiftStatus=t.Shift.Status,
            proctorId=t.Shift.ProctorUserId,proctorName=t.Shift.ProctorUser==null?null:t.Shift.ProctorUser.FullName,
            t.IsLocked,t.Status,t.ResumeState,t.GradesPublishedAt, risk=risks.Contains(t.Id),discipline=requests.Contains(t.Id)
        }).ToDictionaryAsync(t=>t.Id,ct);
        var voidedOriginByIncidentId = new Dictionary<Guid, (Guid ShiftId, string? RoomLab, int? SeatNumber)>();
        var voidedShiftMetaById = new Dictionary<Guid, (string ShiftName, string RoomLab, DateTime StartTime, DateTime EndTime, string ShiftStatus, Guid? ProctorId, string? ProctorName)>();
        if (archive && entries.Any(e => e.Status == RecoveryGate.VoidedMakeupStatus))
        {
            var voidLogs = await db.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == "student_exam_tickets"
                    && a.Action == "OFFICIAL_TICKET_VOIDED_FOR_MAKEUP"
                    && a.EntityId.HasValue
                    && ticketIds.Contains(a.EntityId.Value))
                .OrderBy(a => a.CreatedAt)
                .Select(a => a.NewValues)
                .ToListAsync(ct);

            foreach (var rawNewValues in voidLogs)
            {
                TryCollectVoidedIncidentOrigins(rawNewValues, voidedOriginByIncidentId);
            }

            if (voidedOriginByIncidentId.Count > 0)
            {
                var historicalShiftIds = voidedOriginByIncidentId.Values
                    .Select(v => v.ShiftId)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToArray();
                if (historicalShiftIds.Length > 0)
                {
                    voidedShiftMetaById = await db.RealExamSessionShifts.AsNoTracking()
                        .Where(s => historicalShiftIds.Contains(s.Id))
                        .Select(s => new
                        {
                            s.Id,
                            s.ShiftName,
                            s.RoomLab,
                            s.StartTime,
                            s.EndTime,
                            s.Status,
                            s.ProctorUserId,
                            ProctorName = s.ProctorUser == null ? null : s.ProctorUser.FullName
                        })
                        .ToDictionaryAsync(
                            s => s.Id,
                            s => (s.ShiftName, s.RoomLab, s.StartTime, s.EndTime, s.Status, s.ProctorUserId, s.ProctorName),
                            ct);
                }
            }
        }
        var rows = new List<object>();
        foreach (var entry in entries.OrderBy(i=>events[i.Id].FirstOrDefault(a=>a.Action is "FORWARD" or DisciplineReview.Requested)?.CreatedAt ?? i.At))
        {
            if (!byTicket.TryGetValue(entry.TicketId,out var t)) continue;
            var trail = events[entry.Id];
            var forwarded = trail.FirstOrDefault(a=>a.Action is "FORWARD" or DisciplineReview.Requested);
            var decision = trail.LastOrDefault(a=>a.Action is DisciplineReview.Granted or DisciplineReview.Dismissed);
            var current = decision == null ? entry : entry with { Status = decision.Action == DisciplineReview.Granted ? "GRANTED" : "DISMISSED" };
            var groupId = trail.FirstOrDefault(a=>a.Action == GroupReport)?.NewValues;
            var canAct = !t.IsLocked && t.Status == ExamTicketStatus.InProgress && t.shiftStatus == ExamShiftWindow.InProgress;
            var exclusion = groupId == null ? "Yêu cầu riêng" :
                !canAct || current.Status != "FORWARDED" || t.ResumeState != "HOLD" ? "Vé không còn chờ duyệt" :
                t.discipline ? "Chờ xem xét đình chỉ" : t.risk ? "Cảnh báo mức cao hoặc nghiêm trọng" : null;
            var bucket = entry.Kind is "RECORDING_INTERRUPTED" or "RECORDING_REFUND" ? "done" : Bucket(current);
            var isActionableCompletedDiscipline = entry.Kind == "DISCIPLINE"
                && bucket == "pending"
                && t.shiftStatus == ExamShiftWindow.Completed
                && !t.IsLocked
                && !t.GradesPublishedAt.HasValue
                && t.Status != ExamTicketStatus.Published;
            if (!req.Room.HasValue && bucket == "pending" && !canAct && entry.Kind != "DISCIPLINE") continue;
            if (!req.Room.HasValue && bucket == "pending" && entry.Kind == "DISCIPLINE"
                && (t.IsLocked || t.GradesPublishedAt.HasValue || t.Status == ExamTicketStatus.Published || t.shiftStatus == ExamShiftWindow.Cancelled))
                continue;
            if (req.History && t.shiftStatus != ExamShiftWindow.InProgress && bucket is "pending" or "waiting" && !isActionableCompletedDiscipline) continue;
            var resolvedCause = entry.Kind == "SESSION_INTERRUPTED"
                ? trail.LastOrDefault(a => a.EntityName == CauseEvidence)?.Action ?? "UNKNOWN"
                : null;
            var displayShiftId = t.ShiftId;
            var displayShiftName = t.ShiftName;
            var displayRoomLab = t.RoomLab;
            var displaySeatNumber = t.SeatNumber;
            var displayStartTime = t.StartTime;
            var displayEndTime = t.EndTime;
            var displayShiftStatus = t.shiftStatus;
            var displayProctorId = t.proctorId;
            var displayProctorName = t.proctorName;
            if (archive
                && current.Status == RecoveryGate.VoidedMakeupStatus
                && voidedOriginByIncidentId.TryGetValue(entry.Id, out var origin))
            {
                if (origin.ShiftId != Guid.Empty)
                {
                    displayShiftId = origin.ShiftId;
                    if (voidedShiftMetaById.TryGetValue(origin.ShiftId, out var shiftMeta))
                    {
                        displayShiftName = shiftMeta.ShiftName;
                        displayRoomLab = shiftMeta.RoomLab;
                        displayStartTime = shiftMeta.StartTime;
                        displayEndTime = shiftMeta.EndTime;
                        displayShiftStatus = shiftMeta.ShiftStatus;
                        displayProctorId = shiftMeta.ProctorId;
                        displayProctorName = shiftMeta.ProctorName;
                    }
                }
                if (!string.IsNullOrWhiteSpace(origin.RoomLab))
                {
                    displayRoomLab = origin.RoomLab;
                }
                if (origin.SeatNumber is > 0)
                {
                    displaySeatNumber = origin.SeatNumber.Value;
                }
            }
            rows.Add(new {
                entry.Id,entry.TicketId,entry.Kind,current.Status,affectedCount=grouped[entry],bucket,
                ShiftId = displayShiftId,
                ShiftName = displayShiftName,
                RoomLab = displayRoomLab,
                t.SessionId,t.sessionTitle,
                t.courseCode,t.FullName,t.studentCode,
                SeatNumber = displaySeatNumber,
                StartTime = displayStartTime,
                EndTime = displayEndTime,
                shiftStatus = displayShiftStatus,
                proctorId = displayProctorId,
                proctorName = displayProctorName,
                queuedAt=forwarded?.CreatedAt ?? entry.At, seenAt=trail.FirstOrDefault(a=>a.Action==Viewed)?.CreatedAt,
                groupId, batchEligible=exclusion==null,exclusion,
                cause = resolvedCause,
                isRoomInfrastructureFault = resolvedCause == "ROOM_INFRASTRUCTURE",
                recoveryMode = resolvedCause != null ? ResolveRecoveryMode(resolvedCause) : null,
                evidenceCode = trail.FirstOrDefault(a => a.EntityName == DeviceEvidence)?.Action,
                reason=entry.Kind=="SESSION_INTERRUPTED"?SafeReadReason(forwarded?.NewValues):entry.Reason,
                decisionReason=entry.Kind=="DISCIPLINE"?decision?.NewValues:entry.Reason
            });
        }
        return Result<object>.Success(rows);
    }

    private static void TryCollectVoidedIncidentOrigins(
        string? rawNewValues,
        Dictionary<Guid, (Guid ShiftId, string? RoomLab, int? SeatNumber)> target)
    {
        if (string.IsNullOrWhiteSpace(rawNewValues))
        {
            return;
        }

        try
        {
            using var doc = JsonDocument.Parse(rawNewValues);
            if (doc.RootElement.ValueKind != JsonValueKind.Object
                || !doc.RootElement.TryGetProperty("VoidedSnapshot", out var snapshot)
                || snapshot.ValueKind != JsonValueKind.Object)
            {
                return;
            }

            var shiftId = snapshot.TryGetProperty("ShiftId", out var shiftProp)
                && shiftProp.ValueKind == JsonValueKind.String
                && Guid.TryParse(shiftProp.GetString(), out var parsedShiftId)
                ? parsedShiftId
                : Guid.Empty;
            var roomLab = snapshot.TryGetProperty("RoomLab", out var roomProp)
                && roomProp.ValueKind == JsonValueKind.String
                ? roomProp.GetString()
                : null;
            int? seatNumber = snapshot.TryGetProperty("SeatNumber", out var seatProp)
                && seatProp.ValueKind == JsonValueKind.Number
                && seatProp.TryGetInt32(out var parsedSeat)
                ? parsedSeat
                : null;

            if (!snapshot.TryGetProperty("RecoveryIncidents", out var incidents)
                || incidents.ValueKind != JsonValueKind.Array)
            {
                return;
            }

            foreach (var item in incidents.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.Object
                    && item.TryGetProperty("Id", out var idProp)
                    && idProp.ValueKind == JsonValueKind.String
                    && Guid.TryParse(idProp.GetString(), out var incidentId))
                {
                    target.TryAdd(incidentId, (shiftId, roomLab, seatNumber));
                }
            }
        }
        catch (JsonException)
        {
            // Ignore malformed legacy audit JSON payloads without breaking inbox queries.
        }
    }

    private void RecordReview(Guid id, Guid actor, string action, Guid? group, DateTime now) =>
        db.AuditLogs.Add(new AuditLog {EntityId=id,EntityName=ReviewEntity,UserId=actor,Action=action,NewValues=group?.ToString(),CreatedAt=now});
}
