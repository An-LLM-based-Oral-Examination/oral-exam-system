using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Analytics.AiCalibration;

public sealed class ExportGoldenCalibrationSetQueryHandler(IApplicationDbContext context)
    : IRequestHandler<ExportGoldenCalibrationSetQuery, GoldenCalibrationExportDto>
{
    private const string ExportSchemaVersion = "1.0";
    private const int MinExportItems = 1;
    private const int MaxExportItems = 500;

    public async Task<GoldenCalibrationExportDto> Handle(
        ExportGoldenCalibrationSetQuery request,
        CancellationToken cancellationToken)
    {
        var access = await AiCalibrationAccessHelper.ResolveAccessAsync(
            context,
            request.ActorUserId,
            request.ActorRole,
            request.CourseId,
            request.Scope,
            cancellationToken);

        var maxItems = Math.Clamp(request.MaxItems, MinExportItems, MaxExportItems);

        if (access.ManagedCourseIds is { Count: 0 })
        {
            return new GoldenCalibrationExportDto(
                ExportedAtUtc: DateTime.UtcNow,
                SchemaVersion: ExportSchemaVersion,
                EffectiveScope: access.EffectiveScope,
                TotalItems: 0,
                Items: new List<GoldenCalibrationItemDto>());
        }

        var includeOfficial = access.EffectiveScope is AiCalibrationAccessHelper.ScopeAll or AiCalibrationAccessHelper.ScopeOfficial;
        var includeInClass = access.EffectiveScope is AiCalibrationAccessHelper.ScopeAll or AiCalibrationAccessHelper.ScopeInClass;

        var rawCandidates = new List<RawGoldenCandidate>();

        if (includeOfficial)
        {
            rawCandidates.AddRange(await LoadOfficialGoldenCandidatesAsync(
                request.SemesterId,
                request.CourseId,
                access.ManagedCourseIds,
                maxItems,
                cancellationToken));
        }

        if (includeInClass)
        {
            rawCandidates.AddRange(await LoadInClassGoldenCandidatesAsync(
                request.SemesterId,
                request.CourseId,
                access.ManagedCourseIds,
                maxItems,
                cancellationToken));
        }

        var selected = rawCandidates
            .OrderByDescending(c => !string.IsNullOrWhiteSpace(c.StudentTranscript))
            .ThenByDescending(c => c.AuditedAtUtc)
            .ThenBy(c => c.SampleId)
            .Take(maxItems)
            .ToList();

        var rubricIds = selected
            .Select(c => c.RubricId)
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        var criteriaByRubric = rubricIds.Count > 0
            ? (await context.RubricCriteria
                .AsNoTracking()
                .Where(rc => rubricIds.Contains(rc.RubricId))
                .OrderBy(rc => rc.OrderIndex)
                .Select(rc => new
                {
                    rc.RubricId,
                    rc.CriterionName,
                    rc.MaxScore,
                    rc.Description
                })
                .ToListAsync(cancellationToken))
                .GroupBy(rc => rc.RubricId)
                .ToDictionary(
                    g => g.Key,
                    g => g.Select(x => new GoldenRubricCriterionDto(x.CriterionName, x.MaxScore, x.Description)).ToList())
            : new Dictionary<Guid, List<GoldenRubricCriterionDto>>();

        var items = selected.Select(c =>
        {
            criteriaByRubric.TryGetValue(c.RubricId, out var rubricCriteria);
            return new GoldenCalibrationItemDto(
                SampleId: c.SampleId,
                Scope: c.Scope,
                CourseCode: c.CourseCode,
                QuestionId: c.QuestionId,
                QuestionContent: c.QuestionContent,
                SampleAnswer: c.SampleAnswer,
                RubricCriteria: rubricCriteria ?? new List<GoldenRubricCriterionDto>(),
                StudentTranscript: AiCalibrationPiiRedactor.RedactInlinePii(
                    c.StudentTranscript,
                    c.StudentFullName,
                    c.StudentCode,
                    c.StudentEmail,
                    c.StudentUsername),
                AiScore: Math.Round(c.AiScore, 2, MidpointRounding.AwayFromZero),
                FinalScore: Math.Round(c.FinalScore, 2, MidpointRounding.AwayFromZero),
                AiConfidenceScore: c.AiConfidenceScore.HasValue
                    ? Math.Round(c.AiConfidenceScore.Value, 2, MidpointRounding.AwayFromZero)
                    : null,
                OverrideReason: string.IsNullOrWhiteSpace(c.OverrideReason)
                    ? null
                    : AiCalibrationPiiRedactor.RedactInlinePii(
                        c.OverrideReason.Trim(),
                        c.StudentFullName,
                        c.StudentCode,
                        c.StudentEmail,
                        c.StudentUsername),
                AuditedAtUtc: c.AuditedAtUtc);
        }).ToList();

        return new GoldenCalibrationExportDto(
            ExportedAtUtc: DateTime.UtcNow,
            SchemaVersion: ExportSchemaVersion,
            EffectiveScope: access.EffectiveScope,
            TotalItems: items.Count,
            Items: items);
    }

    private sealed record RawGoldenCandidate(
        Guid SampleId,
        string Scope,
        string CourseCode,
        Guid QuestionId,
        Guid RubricId,
        string QuestionContent,
        string? SampleAnswer,
        string StudentTranscript,
        decimal AiScore,
        decimal FinalScore,
        decimal? AiConfidenceScore,
        string? OverrideReason,
        DateTime AuditedAtUtc,
        string? StudentFullName,
        string? StudentUsername,
        string? StudentCode,
        string? StudentEmail);

    private async Task<List<RawGoldenCandidate>> LoadOfficialGoldenCandidatesAsync(
        Guid? semesterId,
        Guid? courseId,
        HashSet<Guid>? managedCourseIds,
        int maxItems,
        CancellationToken cancellationToken)
    {
        var query = context.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(s =>
                s.AiScore != null
                && s.FinalScore != null
                && s.GradingStatus != "draft"
                && (s.Ticket.Status != ExamTicketStatus.Locked || s.Ticket.IsLocked || s.Ticket.LecturerAudit != null)
                && (s.Ticket.LecturerAudit == null
                    || s.Ticket.LecturerAudit.OverrideReason == null
                    || (!s.Ticket.LecturerAudit.OverrideReason.ToUpper().StartsWith("[SUSPENDED")
                        && !s.Ticket.LecturerAudit.OverrideReason.ToUpper().StartsWith("[ABSENT")))
                && (s.GradingStatus == "audited"
                    || s.Ticket.Status == ExamTicketStatus.Audited
                    || s.Ticket.Status == ExamTicketStatus.Published
                    || s.Ticket.IsLocked
                    || s.Ticket.LecturerAudit != null));

        if (semesterId.HasValue)
        {
            var semId = semesterId.Value;
            query = query.Where(s => s.Ticket.Shift.Session.SemesterId == semId);
        }

        if (courseId.HasValue)
        {
            var cId = courseId.Value;
            query = query.Where(s => s.ExamQuestion.CourseId == cId);
        }
        else if (managedCourseIds is not null)
        {
            query = query.Where(s => managedCourseIds.Contains(s.ExamQuestion.CourseId));
        }

        var rows = await query
            .OrderByDescending(s => s.SubmittedAt)
            .Take(maxItems * 2)
            .Select(s => new
            {
                s.Id,
                CourseCode = s.ExamQuestion.Course.Code,
                ExamQuestionId = s.ExamQuestionId,
                OriginQuestionId = s.ExamQuestion.OriginQuestionId,
                ExamSetId = s.Ticket.SessionSet != null ? (Guid?)s.Ticket.SessionSet.ExamSetId : null,
                RubricId = s.ExamQuestion.RubricId,
                QuestionContent = s.ExamQuestion.Content,
                SampleAnswer = s.ExamQuestion.SampleAnswer,
                s.WrittenAnswerText,
                s.TranscriptWhisper,
                AiScore = s.AiScore!.Value,
                FinalScore = s.FinalScore!.Value,
                OverrideReason = s.Ticket.LecturerAudit != null ? s.Ticket.LecturerAudit.OverrideReason : null,
                AuditedAtUtc = s.Ticket.LecturerAudit != null
                    ? s.Ticket.LecturerAudit.AuditedAt
                    : (s.Ticket.GradesPublishedAt ?? s.SubmittedAt),
                StudentFullName = s.Ticket.Student != null ? s.Ticket.Student.FullName : null,
                StudentUsername = s.Ticket.Student != null ? s.Ticket.Student.Username : null,
                StudentCode = s.Ticket.Student != null ? s.Ticket.Student.StudentCode : null,
                StudentEmail = s.Ticket.Student != null ? s.Ticket.Student.Email : null
            })
            .ToListAsync(cancellationToken);

        if (rows.Count == 0)
        {
            return new List<RawGoldenCandidate>();
        }

        var examSetIds = rows
            .Where(r => r.ExamSetId.HasValue)
            .Select(r => r.ExamSetId!.Value)
            .Distinct()
            .ToList();

        var paperQuestionIds = rows
            .Where(r => r.ExamSetId.HasValue)
            .Select(r => r.ExamQuestionId)
            .Distinct()
            .ToList();

        var sourceQuestionBySetAndQuestion = (examSetIds.Count > 0 && paperQuestionIds.Count > 0)
            ? (await context.ExamSetQuestions
                .AsNoTracking()
                .Where(esq => esq.SourceQuestionId != null
                    && examSetIds.Contains(esq.ExamSetId)
                    && paperQuestionIds.Contains(esq.ExamQuestionId))
                .Select(esq => new
                {
                    esq.ExamSetId,
                    esq.ExamQuestionId,
                    SourceQuestionId = esq.SourceQuestionId!.Value
                })
                .ToListAsync(cancellationToken))
                .GroupBy(x => (x.ExamSetId, x.ExamQuestionId))
                .ToDictionary(g => g.Key, g => g.First().SourceQuestionId)
            : new Dictionary<(Guid ExamSetId, Guid ExamQuestionId), Guid>();

        var submissionIds = rows.Select(r => r.Id).ToList();
        var confidenceMap = (await context.AiEvaluations
            .AsNoTracking()
            .Where(e => e.ExamSubmissionId != null && submissionIds.Contains(e.ExamSubmissionId.Value))
            .Select(e => new { SubmissionId = e.ExamSubmissionId!.Value, e.ConfidenceScore, e.EvaluatedAt })
            .ToListAsync(cancellationToken))
            .GroupBy(e => e.SubmissionId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.EvaluatedAt).First().ConfidenceScore);

        return rows.Select(r =>
        {
            confidenceMap.TryGetValue(r.Id, out var confidence);
            var canonicalQuestionId = r.ExamSetId.HasValue
                && sourceQuestionBySetAndQuestion.TryGetValue((r.ExamSetId.Value, r.ExamQuestionId), out var sourceQId)
                    ? sourceQId
                    : (r.OriginQuestionId ?? r.ExamQuestionId);

            var transcript = !string.IsNullOrWhiteSpace(r.WrittenAnswerText)
                ? r.WrittenAnswerText.Trim()
                : (r.TranscriptWhisper?.Trim() ?? string.Empty);

            var hasScoreOverride = Math.Abs(r.AiScore - r.FinalScore) > AiCalibrationCalculator.OverrideDifferenceThreshold;

            return new RawGoldenCandidate(
                SampleId: r.Id,
                Scope: AiCalibrationAccessHelper.ScopeOfficial,
                CourseCode: r.CourseCode,
                QuestionId: canonicalQuestionId,
                RubricId: r.RubricId,
                QuestionContent: r.QuestionContent,
                SampleAnswer: r.SampleAnswer,
                StudentTranscript: transcript,
                AiScore: r.AiScore,
                FinalScore: r.FinalScore,
                AiConfidenceScore: confidence,
                OverrideReason: hasScoreOverride ? r.OverrideReason : null,
                AuditedAtUtc: r.AuditedAtUtc,
                StudentFullName: r.StudentFullName,
                StudentUsername: r.StudentUsername,
                StudentCode: r.StudentCode,
                StudentEmail: r.StudentEmail);
        }).ToList();
    }

    private async Task<List<RawGoldenCandidate>> LoadInClassGoldenCandidatesAsync(
        Guid? semesterId,
        Guid? courseId,
        HashSet<Guid>? managedCourseIds,
        int maxItems,
        CancellationToken cancellationToken)
    {
        var query = context.InClassExamSubmissions
            .AsNoTracking()
            .Where(s =>
                s.AiScore != null
                && s.FinalScore != null
                && (s.Status == "AUDITED"
                    || s.Shift.Status == "FINALIZED"
                    || s.Shift.IsLocked));

        if (semesterId.HasValue)
        {
            var semId = semesterId.Value;
            query = query.Where(s => s.Shift.Class.SemesterId == semId);
        }

        if (courseId.HasValue)
        {
            var cId = courseId.Value;
            query = query.Where(s => s.Shift.Class.CourseId == cId);
        }
        else if (managedCourseIds is not null)
        {
            query = query.Where(s => managedCourseIds.Contains(s.Shift.Class.CourseId));
        }

        var rows = await query
            .OrderByDescending(s => s.GradedAt ?? s.SubmittedAt)
            .Take(maxItems * 2)
            .Select(s => new
            {
                s.Id,
                CourseCode = s.Shift.Class.Course.Code,
                s.QuestionId,
                RubricId = s.Question != null ? s.Question.RubricId : Guid.Empty,
                QuestionContent = s.Question != null ? s.Question.Content : string.Empty,
                SampleAnswer = s.Question != null ? s.Question.SampleAnswer : null,
                s.Transcript,
                AiScore = s.AiScore!.Value,
                FinalScore = s.FinalScore!.Value,
                s.AiConfidenceScore,
                s.LecturerNotes,
                AuditedAtUtc = s.GradedAt ?? s.Shift.FinalizedAt ?? s.SubmittedAt,
                StudentFullName = s.Student != null ? s.Student.FullName : null,
                StudentUsername = s.Student != null ? s.Student.Username : null,
                StudentCode = s.Student != null ? s.Student.StudentCode : null,
                StudentEmail = s.Student != null ? s.Student.Email : null
            })
            .ToListAsync(cancellationToken);

        if (rows.Count == 0)
        {
            return new List<RawGoldenCandidate>();
        }

        var missingConfIds = rows.Where(r => !r.AiConfidenceScore.HasValue).Select(r => r.Id).ToList();
        var fallbackConfMap = missingConfIds.Count > 0
            ? (await context.AiEvaluations
                .AsNoTracking()
                .Where(e => e.InClassSubmissionId != null && missingConfIds.Contains(e.InClassSubmissionId.Value))
                .Select(e => new { SubmissionId = e.InClassSubmissionId!.Value, e.ConfidenceScore, e.EvaluatedAt })
                .ToListAsync(cancellationToken))
                .GroupBy(e => e.SubmissionId)
                .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.EvaluatedAt).First().ConfidenceScore)
            : new Dictionary<Guid, decimal?>();

        return rows.Select(r =>
        {
            var confidence = r.AiConfidenceScore;
            if (!confidence.HasValue && fallbackConfMap.TryGetValue(r.Id, out var fallbackConf))
            {
                confidence = fallbackConf;
            }

            var hasScoreOverride = Math.Abs(r.AiScore - r.FinalScore) > AiCalibrationCalculator.OverrideDifferenceThreshold;

            return new RawGoldenCandidate(
                SampleId: r.Id,
                Scope: AiCalibrationAccessHelper.ScopeInClass,
                CourseCode: r.CourseCode,
                QuestionId: r.QuestionId,
                RubricId: r.RubricId,
                QuestionContent: r.QuestionContent,
                SampleAnswer: r.SampleAnswer,
                StudentTranscript: r.Transcript?.Trim() ?? string.Empty,
                AiScore: r.AiScore,
                FinalScore: r.FinalScore,
                AiConfidenceScore: confidence,
                OverrideReason: hasScoreOverride ? r.LecturerNotes : null,
                AuditedAtUtc: r.AuditedAtUtc,
                StudentFullName: r.StudentFullName,
                StudentUsername: r.StudentUsername,
                StudentCode: r.StudentCode,
                StudentEmail: r.StudentEmail);
        }).ToList();
    }
}
