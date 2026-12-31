using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal static class AuditEvidenceItemBuilder
{
    internal static string? SanitizeDisplayedSuspiciousReason(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var cleaned = raw
            .Split('|', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(part => !string.Equals(part, PronunciationAssessmentStatuses.NoSpeechMarker, StringComparison.OrdinalIgnoreCase))
            .ToArray();
        return cleaned.Length == 0 ? null : string.Join(" | ", cleaned);
    }

    // Suppress only the old, synthetic blank flag. Preserve real evidence and combined reasons.
    internal static bool IsLegacyBlank(ExamQuestionSubmission submission) =>
        submission.SuspiciousReason == "Sinh viên bỏ trống không trả lời câu hỏi này (0.0/10.0 điểm)."
        && !submission.HasAnswerEvidence() && string.IsNullOrWhiteSpace(submission.AudioHashSha256);

    public static async Task<AuditEvidenceItemDto> BuildAsync(
        StudentExamTicket ticket,
        IReadOnlyDictionary<Guid, ExamQuestion> questionMap,
        IStorageService? storageService,
        CancellationToken cancellationToken,
        IEnumerable<AppealRequest>? approvedMissing = null,
        bool pronunciationServiceEnabled = false,
        bool useEffectiveAnswerScores = false)
    {
        var orderedSubmissions = ticket.Submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .OrderBy(s => s.SubmittedAt)
            .ThenBy(s => s.QuestionItem?.OrderIndex ?? 0)
            .ThenBy(s => s.FollowUpIndex)
            .ToList();

        var mainSubmissions = orderedSubmissions.Where(s => !s.IsFollowUp).ToList();
        var followUpSubmissions = orderedSubmissions.Where(s => s.IsFollowUp).ToList();
        var latestSubmission = mainSubmissions.LastOrDefault() ?? orderedSubmissions.LastOrDefault();

        var latestEvalPerSubmission = orderedSubmissions
            .Where(s => !IsLegacyBlank(s))
            .Select(s => s.AiEvaluations
                .OrderByDescending(e => e.EvaluatedAt)
                .FirstOrDefault())
            .Where(e => e is not null)
            .Select(e => e!)
            .ToList();

        var latestEval = latestEvalPerSubmission
            .OrderByDescending(e => e.EvaluatedAt)
            .FirstOrDefault();

        static bool IsDisallowedUriScheme(string scheme) =>
            string.Equals(scheme, "javascript", StringComparison.OrdinalIgnoreCase)
            || string.Equals(scheme, "data", StringComparison.OrdinalIgnoreCase)
            || string.Equals(scheme, "file", StringComparison.OrdinalIgnoreCase)
            || string.Equals(scheme, "vbscript", StringComparison.OrdinalIgnoreCase)
            || string.Equals(scheme, "blob", StringComparison.OrdinalIgnoreCase)
            || string.Equals(scheme, "ftp", StringComparison.OrdinalIgnoreCase);

        async Task<string?> ResolveAudioUrlAsync(string? rawKeyOrUrl)
        {
            if (string.IsNullOrWhiteSpace(rawKeyOrUrl))
            {
                return null;
            }

            var candidate = rawKeyOrUrl.Trim();
            if (Uri.TryCreate(candidate, UriKind.Absolute, out var parsedUri))
            {
                if (string.Equals(parsedUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(parsedUri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase))
                {
                    return candidate;
                }

                if (IsDisallowedUriScheme(parsedUri.Scheme))
                {
                    return null;
                }
            }

            if (storageService is not null)
            {
                try
                {
                    var presigned = await storageService.CreatePresignedDownloadUrlAsync(
                        candidate,
                        TimeSpan.FromMinutes(15),
                        cancellationToken);
                    return presigned.DownloadUrl;
                }
                catch (InvalidOperationException)
                {
                    // Khi R2 chưa được cấu hình ở môi trường dev/test cục bộ, degrade an toàn thay vì làm sập HTTP 500 toàn Evidence Panel.
                    return null;
                }
            }

            return candidate;
        }

        List<AuditCriterionEvidenceItemDto>? BuildCriterionDetails(
            ExamQuestionSubmission? sub,
            AiEvaluation? eval,
            ExamStructureSlot? slot = null,
            ExamQuestion? question = null)
        {
            if (sub is null)
            {
                return null;
            }

            var auditDetails = ticket.LecturerAudit?.Details?
                .Where(d => d.SubmissionId == sub.Id || (!sub.IsFollowUp && d.SubmissionId is null && mainSubmissions.Count <= 1))
                .GroupBy(d => d.CriterionId)
                .ToDictionary(
                    g => g.Key,
                    g => g.OrderByDescending(d => d.SubmissionId.HasValue).ThenByDescending(d => d.Id).First())
                ?? new Dictionary<Guid, LecturerAuditDetail>();

            question ??= (questionMap.TryGetValue(sub.ExamQuestionId, out var mappedQ) ? mappedQ : sub.ExamQuestion);
            // One rubric on the first answer of the conversation, even if the grading job failed.
            if (sub.IsFollowUp && RoleplayRules.IsConversationMode(sub.RoleplayResponseMode))
                return null;
            var blueprintRubric = slot?.Rubric ?? slot?.Section?.Rubric;
            var gradingRubric = RoleplayRules.IsConversationMode(sub.RoleplayResponseMode)
                ? blueprintRubric ?? question?.Rubric : question?.Rubric;
            var questionCriteria = gradingRubric?.Criteria?
                .OrderBy(c => c.OrderIndex)
                .ToList() ?? [];

            var evalDetails = eval?.Details?
                .OrderBy(d => d.Criterion?.OrderIndex ?? int.MaxValue)
                .ThenBy(d => d.CriterionId)
                .ToList() ?? [];

            var orderedBlueprintCriteria = blueprintRubric?.Criteria?
                .OrderBy(c => c.OrderIndex)
                .ToList() ?? [];
            var criteriaCountMatchesBlueprint = orderedBlueprintCriteria.Count > 0
                && (questionCriteria.Count > 0
                    ? questionCriteria.Count == orderedBlueprintCriteria.Count
                    : evalDetails.Count > 0 && evalDetails.Count == orderedBlueprintCriteria.Count);
            var blueprintBandsByName = orderedBlueprintCriteria
                .Where(c => !string.IsNullOrWhiteSpace(c.CriterionName) && !string.IsNullOrWhiteSpace(c.BandDescriptorsJson))
                .GroupBy(c => c.CriterionName.Trim(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => RubricBandDescriptorHelper.Parse(g.First().BandDescriptorsJson)?.ToList(), StringComparer.OrdinalIgnoreCase);
            var blueprintBandsByOrderIndex = orderedBlueprintCriteria
                .Where(c => !string.IsNullOrWhiteSpace(c.BandDescriptorsJson))
                .GroupBy(c => c.OrderIndex)
                .ToDictionary(g => g.Key, g => RubricBandDescriptorHelper.Parse(g.First().BandDescriptorsJson)?.ToList());

            List<RubricBandDescriptorDto>? ResolveBands(RubricCriterion? criterion, int? positionIndex = null)
            {
                var own = RubricBandDescriptorHelper.Parse(criterion?.BandDescriptorsJson)?.ToList();
                if (own is { Count: > 0 })
                {
                    return own;
                }

                if (!string.IsNullOrWhiteSpace(criterion?.CriterionName))
                {
                    var trimmedName = criterion.CriterionName.Trim();
                    if (blueprintBandsByName.TryGetValue(trimmedName, out var fallbackByName))
                    {
                        return fallbackByName;
                    }

                    var alias = MapLegacyCriterionToCefrAlias(trimmedName);
                    if (alias is not null && blueprintBandsByName.TryGetValue(alias, out var fallbackByAlias))
                    {
                        return fallbackByAlias;
                    }
                }

                if (!criteriaCountMatchesBlueprint)
                {
                    return null;
                }

                if (criterion is not null
                    && blueprintBandsByOrderIndex.TryGetValue(criterion.OrderIndex, out var fallbackByOrder))
                {
                    return fallbackByOrder;
                }

                if (positionIndex.HasValue
                    && positionIndex.Value >= 0
                    && positionIndex.Value < orderedBlueprintCriteria.Count)
                {
                    var fallbackPos = RubricBandDescriptorHelper.Parse(orderedBlueprintCriteria[positionIndex.Value].BandDescriptorsJson)?.ToList();
                    if (fallbackPos is { Count: > 0 })
                    {
                        return fallbackPos;
                    }
                }

                return null;
            }

            static string? MapLegacyCriterionToCefrAlias(string criterionName)
            {
                if (criterionName.Contains("lexical", StringComparison.OrdinalIgnoreCase)
                    || criterionName.Contains("vocabulary", StringComparison.OrdinalIgnoreCase))
                    return "Range";
                if (criterionName.Contains("grammatical", StringComparison.OrdinalIgnoreCase)
                    || criterionName.Contains("grammar", StringComparison.OrdinalIgnoreCase))
                    return "Accuracy";
                if (criterionName.Contains("fluency", StringComparison.OrdinalIgnoreCase))
                    return "Fluency";
                if (criterionName.Contains("coherence", StringComparison.OrdinalIgnoreCase)
                    || criterionName.Contains("task achievement", StringComparison.OrdinalIgnoreCase))
                    return "Coherence";
                if (criterionName.Contains("interaction", StringComparison.OrdinalIgnoreCase))
                    return "Interaction";
                return null;
            }

            if (evalDetails.Count == 0 && auditDetails.Count == 0)
            {
                if (questionCriteria.Count == 0)
                {
                    return null;
                }

                return questionCriteria
                    .Select((c, idx) => new AuditCriterionEvidenceItemDto
                    {
                        CriterionId = c.Id,
                        CriterionName = c.CriterionName ?? "Tiêu chí đánh giá",
                        MaxScore = c.MaxScore,
                        AiScore = null,
                        AuditedScore = null,
                        Comment = null,
                        BandDescriptors = ResolveBands(c, idx)
                    })
                    .ToList();
            }

            var result = new List<AuditCriterionEvidenceItemDto>();
            var seenCriteria = new HashSet<Guid>();

            for (var idx = 0; idx < evalDetails.Count; idx++)
            {
                var d = evalDetails[idx];
                seenCriteria.Add(d.CriterionId);
                auditDetails.TryGetValue(d.CriterionId, out var overrideDetail);
                var resolvedCriterion = d.Criterion ?? questionCriteria.FirstOrDefault(c => c.Id == d.CriterionId);
                result.Add(new AuditCriterionEvidenceItemDto
                {
                    CriterionId = d.CriterionId,
                    CriterionName = resolvedCriterion?.CriterionName ?? "Tiêu chí đánh giá",
                    MaxScore = resolvedCriterion?.MaxScore ?? 10m,
                    AiScore = d.Score,
                    AuditedScore = overrideDetail?.AuditedScore,
                    Comment = overrideDetail?.LecturerComment ?? d.Comment,
                    AiComment = RoleplayRules.IsConversationMode(sub.RoleplayResponseMode) ? d.Comment : null,
                    BandDescriptors = ResolveBands(resolvedCriterion, idx)
                });
            }

            foreach (var extra in auditDetails.Values
                .Where(a => !seenCriteria.Contains(a.CriterionId))
                .OrderBy(a => a.Criterion?.OrderIndex ?? int.MaxValue)
                .ThenBy(a => a.CriterionId))
            {
                var resolvedExtraCriterion = extra.Criterion ?? questionCriteria.FirstOrDefault(c => c.Id == extra.CriterionId);
                var extraPos = resolvedExtraCriterion is not null ? questionCriteria.IndexOf(resolvedExtraCriterion) : -1;
                result.Add(new AuditCriterionEvidenceItemDto
                {
                    CriterionId = extra.CriterionId,
                    CriterionName = resolvedExtraCriterion?.CriterionName ?? "Tiêu chí đánh giá",
                    MaxScore = resolvedExtraCriterion?.MaxScore ?? 10m,
                    AiScore = extra.AiScore,
                    AuditedScore = extra.AuditedScore,
                    Comment = extra.LecturerComment,
                    BandDescriptors = ResolveBands(resolvedExtraCriterion, extraPos >= 0 ? extraPos : null)
                });
            }

            return result.Count > 0 ? result : null;
        }

        ExamQuestionItem? ResolveQuestionItem(ExamQuestionSubmission sub, ExamQuestion? question)
        {
            if (sub.QuestionItem is not null)
            {
                return sub.QuestionItem;
            }

            if (sub.QuestionItemId.HasValue && question?.Items is { Count: > 0 })
            {
                return question.Items.FirstOrDefault(i => i.Id == sub.QuestionItemId.Value);
            }

            return null;
        }

        var rawAudioKey = latestSubmission?.AudioObjectKey
            ?? latestSubmission?.AudioR2Url
            ?? orderedSubmissions.FirstOrDefault(s => !string.IsNullOrEmpty(s.AudioObjectKey ?? s.AudioR2Url))?.AudioObjectKey
            ?? orderedSubmissions.FirstOrDefault(s => !string.IsNullOrEmpty(s.AudioR2Url))?.AudioR2Url
            ?? ticket.AudioObjectKey
            ?? ticket.AudioR2Url;

        var audioR2Url = await ResolveAudioUrlAsync(rawAudioKey);

        var audioHashSha256 = latestSubmission?.AudioHashSha256
            ?? orderedSubmissions.FirstOrDefault(s => !string.IsNullOrEmpty(s.AudioHashSha256))?.AudioHashSha256
            ?? ticket.AudioHashSha256;

        var transcripts = orderedSubmissions
            .Select(s => new
            {
                Submission = s,
                Text = !string.IsNullOrWhiteSpace(s.TranscriptWhisper)
                    ? s.TranscriptWhisper!
                    : (!string.IsNullOrWhiteSpace(s.WrittenAnswerText) ? s.WrittenAnswerText! : null)
            })
            .Where(x => x.Text is not null)
            .Select((x, index) =>
            {
                var s = x.Submission;
                if (orderedSubmissions.Count <= 1)
                {
                    return x.Text!;
                }

                questionMap.TryGetValue(s.ExamQuestionId, out var q);
                var subItem = ResolveQuestionItem(s, q);
                var label = s.IsFollowUp
                    ? $"[Câu phụ {s.FollowUpIndex}: {s.FollowUpPrompt ?? q?.Title ?? "Follow-up"}]"
                    : subItem is not null
                        ? (!string.IsNullOrWhiteSpace(q?.Title)
                            ? $"[Câu {index + 1} - Ý {subItem.OrderIndex}: {q.Title}]"
                            : $"[Câu {index + 1} - Ý {subItem.OrderIndex}]")
                        : (!string.IsNullOrWhiteSpace(q?.Title)
                            ? $"[Câu {index + 1}: {q.Title}]"
                            : $"[Câu {index + 1}]");
                return $"{label}\n{x.Text!}";
            })
            .ToList();

        var transcriptWhisper = transcripts.Count > 1
            ? string.Join("\n\n---\n\n", transcripts)
            : transcripts.FirstOrDefault();

        var examSetQuestions = ticket.SessionSet?.ExamSet?.ExamSetQuestions?
            .OrderBy(q => q.OrderIndex)
            .ToList();
        // Match ComputeWeightedTicketScore, including unanswered questions in a flat set.
        async Task PopulateReviewAsync(AuditMainSubmissionEvidenceItemDto row, ExamQuestion? question,
            ExamStructureSlot? slot, ExamQuestionItem? item)
        {
            if (question is null) return;
            row.ReviewConfigJson = KioskQuestionPresentation.ReviewConfig(question, slot, row.ArchetypeCode);
            row.QuestionAudioUrl = await ResolveAudioUrlAsync(question.AudioObjectKey);
            row.ItemAudioUrl = await ResolveAudioUrlAsync(item?.PromptTtsAudioKey);
            row.SampleAnswer = question.SampleAnswer;
            row.KeyPoints = question.KeyPoints;
            row.ScoringGuidance = string.IsNullOrWhiteSpace(slot?.ScoringRuleNotes)
                ? slot?.Section?.ScoringRuleNotes : slot.ScoringRuleNotes;
            if (slot?.ContextSourceSlotId is not Guid sourceId) return;
            var source = examSetQuestions?.FirstOrDefault(q => q.StructureSlotId == sourceId);
            if (source is null) return;
            row.SourcePrompt = questionMap.GetValueOrDefault(source.ExamQuestionId)?.Content ?? source.ExamQuestion?.Content;
            row.SourceWriting = mainSubmissions.LastOrDefault(s => s.ExamQuestionId == source.ExamQuestionId
                && !string.IsNullOrWhiteSpace(s.WrittenAnswerText))?.WrittenAnswerText;
        }

        var questionCount = Math.Max(examSetQuestions?.Count ?? 0,
            orderedSubmissions.Select(s => s.ExamQuestionId).Distinct().Count());
        decimal? equalPoints = questionCount > 0 &&
            (examSetQuestions is not { Count: > 0 } || examSetQuestions.Any(q => q.StructureSlot is not { MaxPoints: > 0m }))
            ? 10m / questionCount : null;
        var setQuestionByQuestionId = examSetQuestions is { Count: > 0 }
            ? examSetQuestions
                .GroupBy(q => q.ExamQuestionId)
                .ToDictionary(g => g.Key, g => g.First())
            : new Dictionary<Guid, ExamSetQuestion>();

        decimal? aiScore = ticket.LecturerAudit?.OriginalAiScore
            ?? OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(orderedSubmissions, examSetQuestions, questionMap)
            ?? latestSubmission?.AiScore
            ?? latestEval?.TotalScore;

        decimal? finalScore = ticket.LecturerAudit?.AuditedScore
            ?? OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(orderedSubmissions, examSetQuestions, questionMap)
            ?? latestSubmission?.FinalScore
            ?? aiScore;

        var followUpsByKey = followUpSubmissions
            .GroupBy(f => (f.ExamQuestionId, f.QuestionItemId))
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlyList<ExamQuestionSubmission>)g
                    .OrderBy(f => f.FollowUpIndex)
                    .ThenBy(f => f.SubmittedAt)
                    .ToList());

        bool IsMainTextWithoutAudio(ExamQuestionSubmission sub)
        {
            if (!string.IsNullOrWhiteSpace(sub.AudioObjectKey) || !string.IsNullOrWhiteSpace(sub.AudioR2Url))
            {
                return false;
            }

            if (sub.WrittenAnswerText is not null)
            {
                return true;
            }

            questionMap.TryGetValue(sub.ExamQuestionId, out var q);
            setQuestionByQuestionId.TryGetValue(sub.ExamQuestionId, out var esq);
            var archetypeCode = esq?.StructureSlot?.QuestionType?.ArchetypeCode ?? q?.QuestionType?.ArchetypeCode;
            var gradingMode = esq?.StructureSlot?.GradingMode
                ?? (archetypeCode is not null
                    ? QuestionArchetype.GetDefaultGradingMode(archetypeCode)
                    : null);
            return string.Equals(gradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase);
        }

        var pronunciationStatusBySubmissionId = new Dictionary<Guid, string>();

        string ResolvePronunciationStatus(ExamQuestionSubmission sub, bool hasAudio, bool isSharedMasterAudio)
        {
            questionMap.TryGetValue(sub.ExamQuestionId, out var statusQuestion);
            setQuestionByQuestionId.TryGetValue(sub.ExamQuestionId, out var statusSetQuestion);
            var statusArchetype = statusSetQuestion?.StructureSlot?.QuestionType?.ArchetypeCode
                ?? statusQuestion?.QuestionType?.ArchetypeCode;
            var statusGradingMode = statusSetQuestion?.StructureSlot?.GradingMode
                ?? (statusArchetype is not null
                    ? QuestionArchetype.GetDefaultGradingMode(statusArchetype)
                    : null);

            var latestEvalCotTrace = sub.AiEvaluations
                .OrderByDescending(e => e.EvaluatedAt)
                .Select(e => e.CotTrace)
                .FirstOrDefault();
            var isExplicitNoSpeech =
                (!string.IsNullOrWhiteSpace(latestEvalCotTrace)
                    && latestEvalCotTrace.Contains(PronunciationAssessmentStatuses.NoSpeechMarker, StringComparison.OrdinalIgnoreCase))
                || (!string.IsNullOrWhiteSpace(sub.SuspiciousReason)
                    && sub.SuspiciousReason.Contains(PronunciationAssessmentStatuses.NoSpeechMarker, StringComparison.OrdinalIgnoreCase));

            var isOversizedAudio = !string.IsNullOrWhiteSpace(sub.SuspiciousReason)
                && sub.SuspiciousReason.Contains(PronunciationAssessmentStatuses.OversizedAudioMarker, StringComparison.OrdinalIgnoreCase);

            var status = PronunciationAssessmentStatuses.Resolve(
                hasAssessment: sub.PronunciationAssessment is not null,
                serviceEnabledForCourse: pronunciationServiceEnabled,
                slotEligible: PronunciationAssessmentStatuses.IsSlotEligible(statusGradingMode, statusArchetype),
                hasAudio: hasAudio,
                isSharedMasterAudio: isSharedMasterAudio,
                jobStatus: sub.GradingJob?.Status,
                gradingStatus: sub.GradingStatus,
                transcript: sub.TranscriptWhisper,
                suspiciousReason: sub.SuspiciousReason,
                isOversizedAudio: isOversizedAudio,
                isExplicitNoSpeech: isExplicitNoSpeech);
            pronunciationStatusBySubmissionId[sub.Id] = status;
            return status;
        }

        static DateTime AsUtc(DateTime value) =>
            value.Kind switch
            {
                DateTimeKind.Utc => value,
                DateTimeKind.Local => value.ToUniversalTime(),
                _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
            };

        var mainOralSubmissions = mainSubmissions.Where(m => !IsMainTextWithoutAudio(m)).ToList();
        var mainOralSubmissionCount = mainOralSubmissions.Count;
        var ticketKey = (ticket.AudioObjectKey ?? ticket.AudioR2Url)?.Trim();
        var hasDistinctPerQuestionMainAudioKey = !string.IsNullOrWhiteSpace(ticketKey)
            && mainOralSubmissions.Any(m =>
            {
                var mKey = (m.AudioObjectKey ?? m.AudioR2Url)?.Trim();
                return !string.IsNullOrWhiteSpace(mKey)
                    && !string.Equals(mKey, ticketKey, StringComparison.OrdinalIgnoreCase);
            });

        var antiCheatLogs = ticket.AntiCheatLogs?
            .OrderBy(l => l.OccurredAt)
            .ToList() ?? [];

        bool CanFallbackToMasterAudioFor(ExamQuestionSubmission sub, bool isTextWithoutAudio)
        {
            if (isTextWithoutAudio || sub.RecordingCount == 0 || IsLegacyBlank(sub) || string.IsNullOrWhiteSpace(ticketKey))
            {
                return false;
            }

            if (!string.IsNullOrWhiteSpace(sub.AudioObjectKey) || !string.IsNullOrWhiteSpace(sub.AudioR2Url))
            {
                return false;
            }

            if (mainOralSubmissionCount == 1)
            {
                return true;
            }

            if (hasDistinctPerQuestionMainAudioKey)
            {
                return false;
            }

            return !string.IsNullOrWhiteSpace(sub.TranscriptWhisper)
                || !string.IsNullOrWhiteSpace(sub.TimestampsWhisper)
                || sub.TimeSpentSeconds > 0;
        }

        var sharedTicketKeyCount = string.IsNullOrWhiteSpace(ticketKey)
            ? 0
            : mainOralSubmissions.Count(m =>
            {
                var mKey = (m.AudioObjectKey ?? m.AudioR2Url)?.Trim();
                if (string.IsNullOrWhiteSpace(mKey))
                {
                    return CanFallbackToMasterAudioFor(m, false);
                }

                return string.Equals(mKey, ticketKey, StringComparison.OrdinalIgnoreCase);
            });

        bool IsSharedMasterAudioFor(ExamQuestionSubmission sub, bool isTextWithoutAudio)
        {
            if (isTextWithoutAudio || string.IsNullOrWhiteSpace(ticketKey) || sharedTicketKeyCount <= 1)
            {
                return false;
            }

            var subKey = sub.AudioObjectKey ?? sub.AudioR2Url;
            if (string.IsNullOrWhiteSpace(subKey))
            {
                return CanFallbackToMasterAudioFor(sub, isTextWithoutAudio);
            }

            return string.Equals(subKey.Trim(), ticketKey, StringComparison.OrdinalIgnoreCase);
        }

        bool HasActiveSubmissionContent(ExamQuestionSubmission sub)
        {
            if (!string.IsNullOrWhiteSpace(sub.AudioObjectKey)
                || !string.IsNullOrWhiteSpace(sub.AudioR2Url)
                || !string.IsNullOrWhiteSpace(sub.WrittenAnswerText)
                || !string.IsNullOrWhiteSpace(sub.TranscriptWhisper)
                || !string.IsNullOrWhiteSpace(sub.TimestampsWhisper)
                || sub.TimeSpentSeconds > 0)
            {
                return true;
            }

            return !sub.IsFollowUp && CanFallbackToMasterAudioFor(sub, IsMainTextWithoutAudio(sub));
        }

        var timelineBySubmissionId = new Dictionary<Guid, List<EvidenceTimelineMarkerDto>>();
        var submissionBoundaryById = new Dictionary<Guid, (DateTime? PrevUtc, DateTime? NextUtc)>(orderedSubmissions.Count);
        for (var pos = 0; pos < orderedSubmissions.Count; pos++)
        {
            var currentSub = orderedSubmissions[pos];
            var currentUtc = AsUtc(currentSub.SubmittedAt);

            DateTime? prevUtc = null;
            for (var prevIdx = pos - 1; prevIdx >= 0; prevIdx--)
            {
                var prevCandidate = orderedSubmissions[prevIdx];
                if (AsUtc(prevCandidate.SubmittedAt) < currentUtc && HasActiveSubmissionContent(prevCandidate))
                {
                    prevUtc = prevCandidate.SubmittedAt;
                    break;
                }
            }

            DateTime? nextUtc = null;
            for (var nextIdx = pos + 1; nextIdx < orderedSubmissions.Count; nextIdx++)
            {
                var nextCandidate = orderedSubmissions[nextIdx];
                if (AsUtc(nextCandidate.SubmittedAt) > currentUtc && HasActiveSubmissionContent(nextCandidate))
                {
                    nextUtc = nextCandidate.SubmittedAt;
                    break;
                }
            }

            submissionBoundaryById[currentSub.Id] = (prevUtc, nextUtc);
        }

        var lastActiveOralMainIndex = -1;
        for (var i = mainSubmissions.Count - 1; i >= 0; i--)
        {
            var candidate = mainSubmissions[i];
            if (!IsMainTextWithoutAudio(candidate) && HasActiveSubmissionContent(candidate))
            {
                lastActiveOralMainIndex = i;
                break;
            }
        }

        var seenOralSubmission = false;

        var mainSubmissionItems = new List<AuditMainSubmissionEvidenceItemDto>(mainSubmissions.Count);
        for (var idx = 0; idx < mainSubmissions.Count; idx++)
        {
            var main = mainSubmissions[idx];
            var legacyBlank = IsLegacyBlank(main);
            var mainEval = legacyBlank ? null : main.AiEvaluations.OrderByDescending(e => e.EvaluatedAt).FirstOrDefault();
            questionMap.TryGetValue(main.ExamQuestionId, out var mainQuestion);
            setQuestionByQuestionId.TryGetValue(main.ExamQuestionId, out var esq);
            mainQuestion ??= esq?.ExamQuestion;
            var slot = esq?.StructureSlot;
            var resolvedItem = ResolveQuestionItem(main, mainQuestion);
            var resolvedArchetypeCode = slot?.QuestionType?.ArchetypeCode ?? mainQuestion?.QuestionType?.ArchetypeCode;
            var resolvedGradingMode = slot?.GradingMode
                ?? (resolvedArchetypeCode is not null
                    ? QuestionArchetype.GetDefaultGradingMode(resolvedArchetypeCode)
                    : null);

            var isTextWithoutAudio = IsMainTextWithoutAudio(main);
            var allowMasterFallback = CanFallbackToMasterAudioFor(main, isTextWithoutAudio);
            var isSharedMasterAudio = IsSharedMasterAudioFor(main, isTextWithoutAudio);

            var mainAudio = isTextWithoutAudio
                ? null
                : await ResolveAudioUrlAsync(
                    main.AudioObjectKey
                    ?? main.AudioR2Url
                    ?? (allowMasterFallback ? ticketKey : null));
            var mainAudioHash = isTextWithoutAudio
                ? null
                : main.AudioHashSha256 ?? (allowMasterFallback ? ticket.AudioHashSha256 : null);

            var mainHasAudio = !isTextWithoutAudio
                && (!string.IsNullOrWhiteSpace(mainAudio)
                    || !string.IsNullOrWhiteSpace(main.AudioObjectKey)
                    || !string.IsNullOrWhiteSpace(main.AudioR2Url)
                    || allowMasterFallback);

            var isFirstOral = !isTextWithoutAudio && !seenOralSubmission;
            var hasSubsequentActiveOral = !isTextWithoutAudio && lastActiveOralMainIndex > idx;
            submissionBoundaryById.TryGetValue(main.Id, out var mainBounds);
            var mainTimelineMarkers = AuditEvidenceTimelineBuilder.BuildForSubmission(
                new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                    Submission: main,
                    LatestEvaluation: mainEval,
                    Ticket: ticket,
                    AntiCheatLogs: antiCheatLogs,
                    HasAudio: mainHasAudio,
                    IsTextWithoutAudio: isTextWithoutAudio,
                    IsSharedMasterAudio: isSharedMasterAudio,
                    IsFirstOralSubmission: isFirstOral,
                    PreviousSubmissionSubmittedAtUtc: mainBounds.PrevUtc,
                    NextSubmissionSubmittedAtUtc: mainBounds.NextUtc,
                    HasSubsequentActiveOralSubmission: hasSubsequentActiveOral));
            timelineBySubmissionId[main.Id] = mainTimelineMarkers;

            if (!isTextWithoutAudio)
            {
                seenOralSubmission = true;
            }

            var rawMainAi = main.AiScore ?? mainEval?.TotalScore;
            var rawMainFinal = main.FinalScore ?? main.AiScore ?? mainEval?.TotalScore;
            var questionFollowUps = followUpsByKey.TryGetValue((main.ExamQuestionId, main.QuestionItemId), out var qFollowUps)
                ? qFollowUps
                : Array.Empty<ExamQuestionSubmission>();

            var hasQuestionAiScore = rawMainAi.HasValue
                || questionFollowUps.Any(fu => fu.AiScore.HasValue || (fu.AiEvaluations is { Count: > 0 }));
            var effectiveMainAi = hasQuestionAiScore
                ? (main.QuestionItemId.HasValue
                    ? OfficialExamScoreAggregator.ComputeSubItemEffectiveScore(main, questionFollowUps, useFinalScore: false)
                    : OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(main, questionFollowUps, useFinalScore: false))
                : (decimal?)null;

            var hasQuestionFinalScore = rawMainFinal.HasValue
                || questionFollowUps.Any(fu => fu.FinalScore.HasValue || fu.AiScore.HasValue || (fu.AiEvaluations is { Count: > 0 }));
            var effectiveMainFinal = hasQuestionFinalScore
                ? (main.QuestionItemId.HasValue
                    ? OfficialExamScoreAggregator.ComputeSubItemEffectiveScore(main, questionFollowUps, useFinalScore: true)
                    : OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(main, questionFollowUps, useFinalScore: true))
                : (decimal?)null;

            var questionPoints = equalPoints ?? slot?.MaxPoints;
            decimal? effectiveSlotPoints = questionPoints;
            if (main.QuestionItemId.HasValue && questionPoints is > 0m && mainQuestion?.Items is { Count: > 0 })
            {
                var totalItemWeight = mainQuestion.Items.Sum(i => i.InternalWeight > 0m ? i.InternalWeight : 1.00m);
                var currentItemWeight = resolvedItem is { InternalWeight: > 0m } ? resolvedItem.InternalWeight : 1.00m;
                if (totalItemWeight > 0m)
                {
                    effectiveSlotPoints = questionPoints * currentItemWeight / totalItemWeight;
                }
            }

            var mainPronunciationStatus = ResolvePronunciationStatus(main, mainHasAudio, isSharedMasterAudio);
            var clozeRule = SlotPresentationRules.ReadGroups(slot?.ItemGroupsJson)?.FirstOrDefault(g => g.PassageCount is > 0);

            mainSubmissionItems.Add(new AuditMainSubmissionEvidenceItemDto
            {
                SubmissionId = main.Id,
                AnswerStatus = main.GradingJob?.Status is "pending" or "processing"
                    || (main.GradingStatus is "pending" or "transcribing" or "processing" && !rawMainFinal.HasValue)
                    ? "PROCESSING"
                    : OfficialExamTicketScoreHelper.HasSubstantiveSubmissionContent(main) || allowMasterFallback
                        ? "RECORDED" : "UNRECORDED",
                GradingStatus = main.GradingStatus,
                FollowUpGenerationStatus = main.FollowUpGenerationStatus,
                RoleplayResponseMode = main.RoleplayResponseMode,
                RoleplayReplyText = main.RoleplayResponseMode is null ? null : main.GeneratedFollowUpPrompt,
                RoleplayHasOriginalAudio = !string.IsNullOrWhiteSpace(main.GeneratedFollowUpAudioObjectKey),
                GradingFailureCode = ExtractSafeMachineFailureCode(main.GradingStatus, main.GradingJob?.LastError),
                ExamQuestionId = main.ExamQuestionId,
                OrderIndex = esq?.OrderIndex ?? (idx + 1),
                QuestionTitle = mainQuestion?.Title,
                QuestionContent = mainQuestion?.Content,
                QuestionImageUrl = mainQuestion?.ImageUrl,
                QuestionImageDescription = mainQuestion?.ImageDescription,
                AudioR2Url = mainAudio,
                AudioHashSha256 = mainAudioHash,
                TranscriptWhisper = main.TranscriptWhisper,
                TimestampsWhisper = main.TimestampsWhisper,
                AiScore = rawMainAi,
                ConfidenceScore = mainEval?.ConfidenceScore,
                RequiresPronunciationReview = main.RequiresPronunciationReview,
                IsSuspicious = !legacyBlank && main.IsSuspicious,
                SuspiciousReason = legacyBlank
                    ? null
                    : SanitizeDisplayedSuspiciousReason(main.SuspiciousReason),
                FinalScore = useEffectiveAnswerScores ? effectiveMainFinal : rawMainFinal,
                CotTrace = mainEval?.CotTrace,
                DualModelGrading = DualModelGradingTraceParser.TryParse(mainEval?.CotTrace),
                SectionId = slot?.SectionId,
                SectionOrderIndex = slot?.Section?.OrderIndex,
                SectionTitle = slot?.Section?.Title,
                QuestionTypeName = slot?.QuestionType?.Name ?? mainQuestion?.QuestionType?.Name,
                MaxPoints = questionPoints,
                EffectiveMaxPoints = effectiveSlotPoints.HasValue
                    ? Math.Round(effectiveSlotPoints.Value, 2, MidpointRounding.AwayFromZero)
                    : null,
                WeightedAiScore = OfficialExamScoreAggregator.ComputeWeightedQuestionScore(effectiveMainAi, effectiveSlotPoints),
                WeightedFinalScore = OfficialExamScoreAggregator.ComputeWeightedQuestionScore(effectiveMainFinal, effectiveSlotPoints),
                ArchetypeCode = resolvedArchetypeCode,
                GradingMode = resolvedGradingMode,
                QuestionItemId = main.QuestionItemId,
                QuestionItemOrderIndex = resolvedItem?.OrderIndex,
                QuestionItemPrompt = resolvedItem?.PromptText,
                QuestionItemWeight = resolvedItem?.InternalWeight,
                WrittenAnswerText = main.WrittenAnswerText,
                QuestionItemExpectedAnswer = resolvedItem?.ExpectedAnswer,
                QuestionItemScoringNotes = resolvedItem?.ScoringNotes,
                CriterionDetails = BuildCriterionDetails(main, mainEval, slot, mainQuestion),
                TimelineMarkers = mainTimelineMarkers,
                PronunciationAssessment = BuildPronunciationAssessmentDto(main.PronunciationAssessment),
                PronunciationAssessmentStatus = mainPronunciationStatus,
                ClozeMissingEndingScorePercent = clozeRule?.MissingEndingScorePercent,
                ClozeFullCreditAccuracyThreshold = clozeRule?.FullCreditAccuracyThreshold
            });
            await PopulateReviewAsync(mainSubmissionItems[^1], mainQuestion, slot, resolvedItem);
        }

        // Keep assigned questions separate from real submissions, so missing rows cannot be edited as evidence.
        var missing = new List<AuditMainSubmissionEvidenceItemDto>();
        var submitted = mainSubmissions.Select(s => (s.ExamQuestionId, s.QuestionItemId)).ToHashSet();
        var hasNoAnswers = OfficialExamTicketScoreHelper.HasNoAnswers(ticket);
        if (ticket.SubmittedAt.HasValue || ticket.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded
            or ExamTicketStatus.Audited or ExamTicketStatus.Published || ticket.IsLocked)
        {
            approvedMissing = MissingAnswerScores.Expand(approvedMissing ?? []).ToArray();
            foreach (var esq in setQuestionByQuestionId.Values)
            {
                var id = esq.ExamQuestionId;
                questionMap.TryGetValue(id, out var question);
                question ??= esq.ExamQuestion;
                var slot = esq.StructureSlot;
                var points = equalPoints ?? slot?.MaxPoints;
                var items = question?.Items.OrderBy(i => i.OrderIndex).ToList() ?? [];
                var weight = items.Sum(i => i.InternalWeight > 0 ? i.InternalWeight : 1m);
                foreach (var part in items.Cast<ExamQuestionItem?>().DefaultIfEmpty())
                {
                    if (submitted.Contains((id, part?.Id))) continue;
                    var maximum = part == null ? points : points * (part.InternalWeight > 0 ? part.InternalWeight : 1m) / weight;
                    var decision = approvedMissing?.FirstOrDefault(a => a.TargetQuestionId == id && a.TargetItemId == part?.Id);
                    var final = decision?.ProposedScore;
                    missing.Add(new AuditMainSubmissionEvidenceItemDto
                    {
                        AnswerStatus = "MISSING",
                        ExamQuestionId = id, OrderIndex = esq.OrderIndex,
                        SectionId = slot?.SectionId, SectionTitle = slot?.Section?.Title, SectionOrderIndex = slot?.Section?.OrderIndex,
                        QuestionTitle = question?.Title, QuestionContent = question?.Content,
                        QuestionImageUrl = question?.ImageUrl, QuestionImageDescription = question?.ImageDescription,
                        QuestionTypeName = slot?.QuestionType?.Name ?? question?.QuestionType?.Name,
                        ArchetypeCode = slot?.QuestionType?.ArchetypeCode ?? question?.QuestionType?.ArchetypeCode,
                        GradingMode = slot?.GradingMode,
                        QuestionItemId = part?.Id, QuestionItemOrderIndex = part?.OrderIndex,
                        QuestionItemPrompt = part?.PromptText, QuestionItemWeight = part?.InternalWeight,
                        QuestionItemScoringNotes = part?.ScoringNotes,
                        MaxPoints = points, EffectiveMaxPoints = maximum.HasValue ? Math.Round(maximum.Value, 2, MidpointRounding.AwayFromZero) : null,
                        FinalScore = final, WeightedFinalScore = OfficialExamScoreAggregator.ComputeWeightedQuestionScore(final, maximum)
                    });
                    await PopulateReviewAsync(missing[^1], question, slot, part);
                }
            }
        }

        var followUpItems = new List<AuditFollowUpEvidenceItemDto>(followUpSubmissions.Count);
        foreach (var fu in followUpSubmissions)
        {
            var fuLegacyBlank = IsLegacyBlank(fu);
            var fuEval = fuLegacyBlank ? null : fu.AiEvaluations.OrderByDescending(e => e.EvaluatedAt).FirstOrDefault();
            questionMap.TryGetValue(fu.ExamQuestionId, out var fuQuestion);
            setQuestionByQuestionId.TryGetValue(fu.ExamQuestionId, out var fuEsq);
            fuQuestion ??= fuEsq?.ExamQuestion;
            var fuSlot = fuEsq?.StructureSlot;
            var fuAudio = await ResolveAudioUrlAsync(fu.AudioObjectKey ?? fu.AudioR2Url);
            var fuHasAudio = !string.IsNullOrWhiteSpace(fuAudio)
                || !string.IsNullOrWhiteSpace(fu.AudioObjectKey)
                || !string.IsNullOrWhiteSpace(fu.AudioR2Url);
            submissionBoundaryById.TryGetValue(fu.Id, out var fuBounds);
            var fuTimelineMarkers = AuditEvidenceTimelineBuilder.BuildForSubmission(
                new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                    Submission: fu,
                    LatestEvaluation: fuEval,
                    Ticket: ticket,
                    AntiCheatLogs: antiCheatLogs,
                    HasAudio: fuHasAudio,
                    IsTextWithoutAudio: false,
                    IsSharedMasterAudio: false,
                    IsFirstOralSubmission: false,
                    PreviousSubmissionSubmittedAtUtc: fuBounds.PrevUtc,
                    NextSubmissionSubmittedAtUtc: fuBounds.NextUtc));
            timelineBySubmissionId[fu.Id] = fuTimelineMarkers;
            var followUpPronunciationStatus = ResolvePronunciationStatus(fu, fuHasAudio, isSharedMasterAudio: false);

            followUpItems.Add(new AuditFollowUpEvidenceItemDto
            {
                SubmissionId = fu.Id,
                ParentSubmissionId = fu.ParentSubmissionId,
                ExamQuestionId = fu.ExamQuestionId,
                QuestionItemId = fu.QuestionItemId,
                FollowUpIndex = fu.FollowUpIndex,
                FollowUpPrompt = fu.FollowUpPrompt,
                GradingStatus = fu.GradingStatus,
                FollowUpGenerationStatus = fu.FollowUpGenerationStatus,
                RoleplayResponseMode = fu.RoleplayResponseMode,
                RoleplayReplyText = fu.RoleplayResponseMode is null ? null : fu.GeneratedFollowUpPrompt,
                RoleplayHasOriginalAudio = !string.IsNullOrWhiteSpace(fu.GeneratedFollowUpAudioObjectKey),
                GradingFailureCode = ExtractSafeMachineFailureCode(fu.GradingStatus, fu.GradingJob?.LastError),
                IsSuspicious = !fuLegacyBlank && fu.IsSuspicious,
                SuspiciousReason = fuLegacyBlank
                    ? null
                    : SanitizeDisplayedSuspiciousReason(fu.SuspiciousReason),
                TranscriptWhisper = fu.TranscriptWhisper,
                TimestampsWhisper = fu.TimestampsWhisper,
                AudioR2Url = fuAudio,
                AudioHashSha256 = fu.AudioHashSha256,
                AiScore = fu.AiScore ?? fuEval?.TotalScore,
                FinalScore = fu.FinalScore ?? fu.AiScore ?? fuEval?.TotalScore,
                CotTrace = fuEval?.CotTrace,
                DualModelGrading = DualModelGradingTraceParser.TryParse(fuEval?.CotTrace),
                CriterionDetails = BuildCriterionDetails(fu, fuEval, fuSlot, fuQuestion),
                TimelineMarkers = fuTimelineMarkers,
                PronunciationAssessment = BuildPronunciationAssessmentDto(fu.PronunciationAssessment),
                PronunciationAssessmentStatus = followUpPronunciationStatus
            });
        }

        var confidences = latestEvalPerSubmission
            .Where(e => e.ConfidenceScore.HasValue)
            .Select(e => e.ConfidenceScore!.Value)
            .ToList();

        decimal? confidenceScore = confidences.Any() ? confidences.Min() : null;

        var cotTraces = latestEvalPerSubmission
            .Where(e => !string.IsNullOrWhiteSpace(e.CotTrace))
            .Select(e => e.CotTrace!)
            .ToList();

        var cotTrace = cotTraces.Count > 1
            ? string.Join("\n\n---\n\n", cotTraces)
            : cotTraces.FirstOrDefault();

        bool isSuspicious = false;
        string? suspiciousReason = null;

        var submissionSuspiciousReason = orderedSubmissions
            .Where(s => s.IsSuspicious && !IsLegacyBlank(s))
            .Select(s => SanitizeDisplayedSuspiciousReason(s.SuspiciousReason))
            .FirstOrDefault(r => !string.IsNullOrWhiteSpace(r));
        var hasLowConfidence = confidenceScore.HasValue && confidenceScore.Value < 0.70m;
        var lowConfidenceReason = hasLowConfidence
            ? $"Độ tin cậy AI thấp ({(int)Math.Round(confidenceScore!.Value * 100, MidpointRounding.AwayFromZero)}% < 70%). Cần đối soát lại phát âm hoặc chất lượng ghi âm."
            : null;

        if (orderedSubmissions.Any(s => s.IsSuspicious && !IsLegacyBlank(s)))
        {
            isSuspicious = true;
            var primaryReason = submissionSuspiciousReason ?? "Bài nộp bị đánh dấu nghi ngờ trong quá trình chấm.";
            suspiciousReason = lowConfidenceReason is not null
                && !primaryReason.Contains(lowConfidenceReason, StringComparison.OrdinalIgnoreCase)
                ? $"{primaryReason}; {lowConfidenceReason}"
                : primaryReason;
        }
        else if (lowConfidenceReason is not null)
        {
            isSuspicious = true;
            suspiciousReason = lowConfidenceReason;
        }
        else if (ticket.LecturerAudit != null && Math.Abs(ticket.LecturerAudit.AuditedScore - ticket.LecturerAudit.OriginalAiScore) >= 2.0m)
        {
            isSuspicious = true;
            suspiciousReason = $"Điểm giảng viên chốt ({ticket.LecturerAudit.AuditedScore:F2}) lệch lớn so với AI ban đầu ({ticket.LecturerAudit.OriginalAiScore:F2}).";
        }

        ExamQuestion? latestQuestion = null;
        ExamSetQuestion? latestSetQuestion = null;
        if (latestSubmission != null)
        {
            questionMap.TryGetValue(latestSubmission.ExamQuestionId, out latestQuestion);
            setQuestionByQuestionId.TryGetValue(latestSubmission.ExamQuestionId, out latestSetQuestion);
        }

        var latestSubmissionEval = latestSubmission?.AiEvaluations
            .OrderByDescending(e => e.EvaluatedAt)
            .FirstOrDefault();
        var latestSlot = latestSetQuestion?.StructureSlot;
        var latestRawAi = latestSubmission?.AiScore ?? latestSubmissionEval?.TotalScore;
        var latestRawFinal = latestSubmission?.FinalScore ?? latestRawAi;

        decimal? latestEffectiveAi;
        decimal? latestEffectiveFinal;
        if (latestSubmission is not null && (latestQuestion?.Items is { Count: > 0 } || latestSubmission.QuestionItemId.HasValue))
        {
            var latestQuestionSubs = orderedSubmissions
                .Where(s => s.ExamQuestionId == latestSubmission.ExamQuestionId)
                .ToList();
            var hasLatestAi = latestQuestionSubs.Any(s => s.AiScore.HasValue || (s.AiEvaluations is { Count: > 0 }));
            var hasLatestFinal = latestQuestionSubs.Any(s => s.FinalScore.HasValue || s.AiScore.HasValue || (s.AiEvaluations is { Count: > 0 }));
            var latestItems = latestQuestion?.Items?.ToList();

            latestEffectiveAi = hasLatestAi
                ? OfficialExamScoreAggregator.ComputeQuestionRawEffectiveScore(latestQuestionSubs, latestItems, useFinalScore: false)
                : latestRawAi;
            latestEffectiveFinal = hasLatestFinal
                ? OfficialExamScoreAggregator.ComputeQuestionRawEffectiveScore(latestQuestionSubs, latestItems, useFinalScore: true)
                : latestRawFinal;
        }
        else
        {
            var latestQuestionFollowUps = latestSubmission is not null && !latestSubmission.IsFollowUp
                && followUpsByKey.TryGetValue((latestSubmission.ExamQuestionId, latestSubmission.QuestionItemId), out var latestFUs)
                ? latestFUs
                : Array.Empty<ExamQuestionSubmission>();
            latestEffectiveAi = latestSubmission is not null && !latestSubmission.IsFollowUp
                && (latestRawAi.HasValue || latestQuestionFollowUps.Any(fu => fu.AiScore.HasValue || (fu.AiEvaluations is { Count: > 0 })))
                ? OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(latestSubmission, latestQuestionFollowUps, useFinalScore: false)
                : latestRawAi;
            latestEffectiveFinal = latestSubmission is not null && !latestSubmission.IsFollowUp
                && (latestRawFinal.HasValue || latestQuestionFollowUps.Any(fu => fu.FinalScore.HasValue || fu.AiScore.HasValue || (fu.AiEvaluations is { Count: > 0 })))
                ? OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(latestSubmission, latestQuestionFollowUps, useFinalScore: true)
                : latestRawFinal;
        }

        return new AuditEvidenceItemDto
        {
            TicketId = ticket.Id,
            StudentCode = ticket.Student?.StudentCode ?? string.Empty,
            FullName = ticket.Student?.FullName ?? string.Empty,
            SeatNumber = ticket.SeatNumber,
            Status = ticket.Status,
            AudioR2Url = audioR2Url,
            AudioHashSha256 = audioHashSha256,
            TranscriptWhisper = transcriptWhisper,
            TimestampsWhisper = latestSubmission?.TimestampsWhisper,
            AiScore = aiScore,
            ConfidenceScore = confidenceScore,
            IsSuspicious = isSuspicious,
            SuspiciousReason = suspiciousReason,
            AiChainOfThought = cotTrace,
            DualModelGrading = DualModelGradingTraceParser.TryParse(latestSubmissionEval?.CotTrace),
            FinalScore = finalScore,
            IsLocked = ticket.IsLocked,
            SubmissionId = latestSubmission?.Id,
            OverrideReason = ticket.LecturerAudit?.OverrideReason,
            QuestionId = latestSubmission?.ExamQuestionId,
            QuestionTitle = latestQuestion?.Title,
            QuestionContent = latestQuestion?.Content,
            QuestionImageUrl = latestQuestion?.ImageUrl,
            QuestionImageDescription = latestQuestion?.ImageDescription,
            SectionId = latestSlot?.SectionId,
            SectionOrderIndex = latestSlot?.Section?.OrderIndex,
            SectionTitle = latestSlot?.Section?.Title,
            QuestionTypeName = latestSlot?.QuestionType?.Name ?? latestQuestion?.QuestionType?.Name,
            MaxPoints = equalPoints ?? latestSlot?.MaxPoints,
            WeightedAiScore = OfficialExamScoreAggregator.ComputeWeightedQuestionScore(latestEffectiveAi, equalPoints ?? latestSlot?.MaxPoints),
            WeightedFinalScore = OfficialExamScoreAggregator.ComputeWeightedQuestionScore(latestEffectiveFinal, equalPoints ?? latestSlot?.MaxPoints),
            TicketTotalAiScore = aiScore,
            TicketTotalFinalScore = finalScore,
            HasCheckInPhoto = !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey),
            CheckInPhotoCapturedAtUtc = ticket.CheckInPhotoCapturedAt,
            // A queued auto-submit can be empty until AI processing finishes.
            HasNoAnswers = hasNoAnswers && !mainSubmissionItems.Any(s => s.AnswerStatus == "PROCESSING"),
            MissingQuestions = missing.Count > 0 ? missing : null,
            AnsweredSubmissionCount = OfficialExamTicketScoreHelper.CountSubstantiveAnswers(ticket),
            CriterionDetails = BuildCriterionDetails(latestSubmission, latestSubmissionEval, latestSlot, latestQuestion),
            MainSubmissions = mainSubmissionItems.Count > 0 ? mainSubmissionItems : null,
            FollowUpItems = followUpItems.Count > 0 ? followUpItems : null,
            TimelineMarkers = latestSubmission is not null
                && timelineBySubmissionId.TryGetValue(latestSubmission.Id, out var latestMarkers)
                ? latestMarkers
                : [],
            PronunciationAssessment = BuildPronunciationAssessmentDto(latestSubmission?.PronunciationAssessment),
            PronunciationAssessmentStatus = latestSubmission is not null
                && pronunciationStatusBySubmissionId.TryGetValue(latestSubmission.Id, out var latestPronunciationStatus)
                ? latestPronunciationStatus
                : null
        };
    }

    private static readonly JsonSerializerOptions PronunciationJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    internal static string? ExtractSafeMachineFailureCode(string? gradingStatus, string? lastError)
    {
        if (!string.Equals(gradingStatus, "failed", StringComparison.OrdinalIgnoreCase)
            || string.IsNullOrWhiteSpace(lastError))
        {
            return null;
        }

        var trimmed = lastError.Trim();
        if (trimmed.Length is < 3 or > 100
            || !char.IsAsciiLetterUpper(trimmed[0])
            || !trimmed.Contains('_'))
        {
            return null;
        }

        for (var i = 0; i < trimmed.Length; i++)
        {
            var ch = trimmed[i];
            if (!char.IsAsciiLetterUpper(ch) && !char.IsAsciiDigit(ch) && ch != '_')
            {
                return null;
            }
        }

        return trimmed;
    }

    internal static PronunciationAssessmentEvidenceDto? BuildPronunciationAssessmentDto(PronunciationAssessment? entity)
    {
        if (entity is null)
        {
            return null;
        }

        List<PronunciationWordEvidenceDto> words = [];
        if (!string.IsNullOrWhiteSpace(entity.WordDetailsJson))
        {
            try
            {
                var parsed = JsonSerializer.Deserialize<List<PronunciationWordEvidenceDto>>(
                    entity.WordDetailsJson,
                    PronunciationJsonOptions);
                if (parsed is { Count: > 0 })
                {
                    words = parsed;
                }
            }
            catch (JsonException)
            {
                words = [];
            }
        }

        return new PronunciationAssessmentEvidenceDto
        {
            Provider = entity.Provider,
            AssessmentMode = entity.AssessmentMode,
            Locale = entity.Locale,
            AccuracyScore = entity.AccuracyScore,
            FluencyScore = entity.FluencyScore,
            ProsodyScore = entity.ProsodyScore,
            CompletenessScore = entity.CompletenessScore,
            PronunciationScore = entity.PronunciationScore,
            SpeechRateWpm = entity.SpeechRateWpm,
            PauseCount = entity.PauseCount,
            MispronouncedWordCount = entity.MispronouncedWordCount,
            OmissionCount = entity.OmissionCount,
            Words = words,
            AssessedAt = entity.AssessedAt
        };
    }
}
