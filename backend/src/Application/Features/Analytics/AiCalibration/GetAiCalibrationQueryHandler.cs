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

public sealed class GetAiCalibrationQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetAiCalibrationQuery, AiCalibrationResponseDto>
{
    private const int MaxSamplesPerScope = 5000;
    private const decimal InClassSuspiciousConfidenceThreshold = 0.70m;

    public async Task<AiCalibrationResponseDto> Handle(
        GetAiCalibrationQuery request,
        CancellationToken cancellationToken)
    {
        var access = await AiCalibrationAccessHelper.ResolveAccessAsync(
            context,
            request.ActorUserId,
            request.ActorRole,
            request.CourseId,
            request.Scope,
            cancellationToken);

        var availableSemesters = await context.Semesters
            .AsNoTracking()
            .OrderByDescending(s => s.StartDate)
            .ThenBy(s => s.Code)
            .Select(s => new CalibrationFilterOptionDto(s.Id, s.Code, s.Name))
            .ToListAsync(cancellationToken);

        var availableCoursesQuery = context.Courses.AsNoTracking();
        if (access.ManagedCourseIds is not null)
        {
            var managedIds = access.ManagedCourseIds;
            availableCoursesQuery = availableCoursesQuery.Where(c => managedIds.Contains(c.Id));
        }

        var availableCourses = await availableCoursesQuery
            .OrderBy(c => c.Code)
            .Select(c => new CalibrationFilterOptionDto(c.Id, c.Code, c.Name))
            .ToListAsync(cancellationToken);

        if (access.ManagedCourseIds is { Count: 0 })
        {
            return BuildEmptyResponse(access.EffectiveScope, availableSemesters, availableCourses);
        }

        var samples = new List<CalibrationSampleRecord>();

        var includeOfficial = access.EffectiveScope is AiCalibrationAccessHelper.ScopeAll or AiCalibrationAccessHelper.ScopeOfficial;
        var includeInClass = access.EffectiveScope is AiCalibrationAccessHelper.ScopeAll or AiCalibrationAccessHelper.ScopeInClass;

        if (includeOfficial)
        {
            var officialSamples = await LoadOfficialSamplesAsync(
                request.SemesterId,
                request.CourseId,
                access.ManagedCourseIds,
                cancellationToken);
            samples.AddRange(officialSamples);
        }

        if (includeInClass)
        {
            var inClassSamples = await LoadInClassSamplesAsync(
                request.SemesterId,
                request.CourseId,
                access.ManagedCourseIds,
                cancellationToken);
            samples.AddRange(inClassSamples);
        }

        var criterionAudits = await LoadCriterionAuditsForOfficialDriftCandidatesAsync(samples, cancellationToken);

        var summary = AiCalibrationCalculator.ComputeSummary(samples);
        var confidenceBuckets = AiCalibrationCalculator.ComputeConfidenceBuckets(samples);
        var scatterPoints = AiCalibrationCalculator.BuildScatterPoints(samples);
        var driftAlerts = AiCalibrationCalculator.ComputeRubricDriftAlerts(samples, criterionAudits);

        return new AiCalibrationResponseDto(
            EffectiveScope: access.EffectiveScope,
            QwkSampleThreshold: AiCalibrationCalculator.QwkSampleThreshold,
            DriftSampleThreshold: AiCalibrationCalculator.DriftSampleThreshold,
            AvailableSemesters: availableSemesters,
            AvailableCourses: availableCourses,
            Summary: summary,
            ConfidenceBuckets: confidenceBuckets,
            ScatterPoints: scatterPoints,
            RubricDriftAlerts: driftAlerts);
    }

    private async Task<List<CalibrationSampleRecord>> LoadOfficialSamplesAsync(
        Guid? semesterId,
        Guid? courseId,
        HashSet<Guid>? managedCourseIds,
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
            .Take(MaxSamplesPerScope)
            .Select(s => new
            {
                s.Id,
                CourseId = s.ExamQuestion.CourseId,
                CourseCode = s.ExamQuestion.Course.Code,
                ExamQuestionId = s.ExamQuestionId,
                OriginQuestionId = s.ExamQuestion.OriginQuestionId,
                ExamSetId = s.Ticket.SessionSet != null ? (Guid?)s.Ticket.SessionSet.ExamSetId : null,
                QuestionTitle = s.ExamQuestion.Title,
                QuestionContent = s.ExamQuestion.Content,
                AiScore = s.AiScore!.Value,
                FinalScore = s.FinalScore!.Value,
                s.IsSuspicious,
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
            return new List<CalibrationSampleRecord>();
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

        Guid ResolveCanonicalQuestionId(Guid? examSetId, Guid? originQuestionId, Guid examQuestionId) =>
            examSetId.HasValue && sourceQuestionBySetAndQuestion.TryGetValue((examSetId.Value, examQuestionId), out var sourceQId)
                ? sourceQId
                : (originQuestionId ?? examQuestionId);

        var canonicalIdsToLoad = rows
            .Select(r => new
            {
                OriginalId = r.ExamQuestionId,
                CanonicalId = ResolveCanonicalQuestionId(r.ExamSetId, r.OriginQuestionId, r.ExamQuestionId)
            })
            .Where(x => x.CanonicalId != x.OriginalId)
            .Select(x => x.CanonicalId)
            .Distinct()
            .ToList();

        var canonicalQuestionMeta = canonicalIdsToLoad.Count > 0
            ? (await context.ExamQuestions
                .AsNoTracking()
                .Where(q => canonicalIdsToLoad.Contains(q.Id))
                .Select(q => new { q.Id, q.Title, q.Content })
                .ToListAsync(cancellationToken))
                .ToDictionary(q => q.Id, q => (q.Title, q.Content))
            : new Dictionary<Guid, (string Title, string Content)>();

        var submissionIds = rows.Select(r => r.Id).ToList();
        var confidenceBySubmission = await LoadLatestConfidenceByExamSubmissionIdsAsync(submissionIds, cancellationToken);

        var result = new List<CalibrationSampleRecord>(rows.Count);
        foreach (var row in rows)
        {
            confidenceBySubmission.TryGetValue(row.Id, out var confidence);
            var canonicalQuestionId = ResolveCanonicalQuestionId(row.ExamSetId, row.OriginQuestionId, row.ExamQuestionId);
            var questionTitle = row.QuestionTitle;
            var questionContent = row.QuestionContent;
            if (canonicalQuestionId != row.ExamQuestionId
                && canonicalQuestionMeta.TryGetValue(canonicalQuestionId, out var canonicalMeta))
            {
                questionTitle = canonicalMeta.Title;
                questionContent = canonicalMeta.Content;
            }

            var hasScoreOverride = Math.Abs(row.AiScore - row.FinalScore) > AiCalibrationCalculator.OverrideDifferenceThreshold;
            var redactedOverrideReason = hasScoreOverride && !string.IsNullOrWhiteSpace(row.OverrideReason)
                ? AiCalibrationPiiRedactor.RedactInlinePii(
                    row.OverrideReason.Trim(),
                    row.StudentFullName,
                    row.StudentCode,
                    row.StudentEmail,
                    row.StudentUsername)
                : null;

            result.Add(new CalibrationSampleRecord(
                SubmissionId: row.Id,
                Scope: AiCalibrationAccessHelper.ScopeOfficial,
                CourseId: row.CourseId,
                CourseCode: row.CourseCode,
                QuestionId: canonicalQuestionId,
                QuestionPreview: AiCalibrationCalculator.BuildQuestionPreview(questionTitle, questionContent),
                AiScore: row.AiScore,
                FinalScore: row.FinalScore,
                ConfidenceScore: confidence,
                IsSuspicious: row.IsSuspicious,
                OverrideReason: string.IsNullOrWhiteSpace(redactedOverrideReason) ? null : redactedOverrideReason,
                AuditedAtUtc: row.AuditedAtUtc));
        }

        return result;
    }

    private async Task<List<CalibrationSampleRecord>> LoadInClassSamplesAsync(
        Guid? semesterId,
        Guid? courseId,
        HashSet<Guid>? managedCourseIds,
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
            .Take(MaxSamplesPerScope)
            .Select(s => new
            {
                s.Id,
                CourseId = s.Shift.Class.CourseId,
                CourseCode = s.Shift.Class.Course.Code,
                s.QuestionId,
                QuestionTitle = s.Question != null ? s.Question.Title : null,
                QuestionContent = s.Question != null ? s.Question.Content : null,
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
            return new List<CalibrationSampleRecord>();
        }

        var missingConfidenceIds = rows
            .Where(r => !r.AiConfidenceScore.HasValue)
            .Select(r => r.Id)
            .ToList();

        var fallbackConfidenceBySubmission = missingConfidenceIds.Count > 0
            ? await LoadLatestConfidenceByInClassSubmissionIdsAsync(missingConfidenceIds, cancellationToken)
            : new Dictionary<Guid, decimal?>();

        var result = new List<CalibrationSampleRecord>(rows.Count);
        foreach (var row in rows)
        {
            var confidence = row.AiConfidenceScore;
            if (!confidence.HasValue && fallbackConfidenceBySubmission.TryGetValue(row.Id, out var fallbackConf))
            {
                confidence = fallbackConf;
            }

            var hasScoreOverride = Math.Abs(row.AiScore - row.FinalScore) > AiCalibrationCalculator.OverrideDifferenceThreshold;
            var redactedOverrideReason = hasScoreOverride && !string.IsNullOrWhiteSpace(row.LecturerNotes)
                ? AiCalibrationPiiRedactor.RedactInlinePii(
                    row.LecturerNotes.Trim(),
                    row.StudentFullName,
                    row.StudentCode,
                    row.StudentEmail,
                    row.StudentUsername)
                : null;

            result.Add(new CalibrationSampleRecord(
                SubmissionId: row.Id,
                Scope: AiCalibrationAccessHelper.ScopeInClass,
                CourseId: row.CourseId,
                CourseCode: row.CourseCode,
                QuestionId: row.QuestionId,
                QuestionPreview: AiCalibrationCalculator.BuildQuestionPreview(row.QuestionTitle, row.QuestionContent),
                AiScore: row.AiScore,
                FinalScore: row.FinalScore,
                ConfidenceScore: confidence,
                IsSuspicious: confidence.HasValue && confidence.Value < InClassSuspiciousConfidenceThreshold,
                OverrideReason: string.IsNullOrWhiteSpace(redactedOverrideReason) ? null : redactedOverrideReason,
                AuditedAtUtc: row.AuditedAtUtc));
        }

        return result;
    }

    private async Task<Dictionary<Guid, decimal?>> LoadLatestConfidenceByExamSubmissionIdsAsync(
        List<Guid> submissionIds,
        CancellationToken cancellationToken)
    {
        var evals = await context.AiEvaluations
            .AsNoTracking()
            .Where(e => e.ExamSubmissionId != null && submissionIds.Contains(e.ExamSubmissionId.Value))
            .Select(e => new { SubmissionId = e.ExamSubmissionId!.Value, e.ConfidenceScore, e.EvaluatedAt })
            .ToListAsync(cancellationToken);

        return evals
            .GroupBy(e => e.SubmissionId)
            .ToDictionary(
                g => g.Key,
                g => g.OrderByDescending(x => x.EvaluatedAt).First().ConfidenceScore);
    }

    private async Task<Dictionary<Guid, decimal?>> LoadLatestConfidenceByInClassSubmissionIdsAsync(
        List<Guid> submissionIds,
        CancellationToken cancellationToken)
    {
        var evals = await context.AiEvaluations
            .AsNoTracking()
            .Where(e => e.InClassSubmissionId != null && submissionIds.Contains(e.InClassSubmissionId.Value))
            .Select(e => new { SubmissionId = e.InClassSubmissionId!.Value, e.ConfidenceScore, e.EvaluatedAt })
            .ToListAsync(cancellationToken);

        return evals
            .GroupBy(e => e.SubmissionId)
            .ToDictionary(
                g => g.Key,
                g => g.OrderByDescending(x => x.EvaluatedAt).First().ConfidenceScore);
    }

    private async Task<List<CriterionAuditSampleRecord>> LoadCriterionAuditsForOfficialDriftCandidatesAsync(
        List<CalibrationSampleRecord> samples,
        CancellationToken cancellationToken)
    {
        var candidateOfficialSubmissionIds = samples
            .Where(s => s.Scope == AiCalibrationAccessHelper.ScopeOfficial)
            .GroupBy(s => s.QuestionId)
            .Where(g => AiCalibrationCalculator.IsDriftCandidate(g.ToList()))
            .SelectMany(g => g.Select(s => s.SubmissionId))
            .Distinct()
            .ToList();

        if (candidateOfficialSubmissionIds.Count == 0)
        {
            return new List<CriterionAuditSampleRecord>();
        }

        return await context.LecturerAuditDetails
            .AsNoTracking()
            .Where(d => d.SubmissionId != null && candidateOfficialSubmissionIds.Contains(d.SubmissionId.Value))
            .Select(d => new CriterionAuditSampleRecord(
                d.SubmissionId!.Value,
                d.CriterionId,
                d.Criterion.CriterionName,
                d.AiScore,
                d.AuditedScore))
            .ToListAsync(cancellationToken);
    }

    private static AiCalibrationResponseDto BuildEmptyResponse(
        string effectiveScope,
        List<CalibrationFilterOptionDto> semesters,
        List<CalibrationFilterOptionDto> courses)
    {
        var emptySamples = Array.Empty<CalibrationSampleRecord>();
        return new AiCalibrationResponseDto(
            EffectiveScope: effectiveScope,
            QwkSampleThreshold: AiCalibrationCalculator.QwkSampleThreshold,
            DriftSampleThreshold: AiCalibrationCalculator.DriftSampleThreshold,
            AvailableSemesters: semesters,
            AvailableCourses: courses,
            Summary: AiCalibrationCalculator.ComputeSummary(emptySamples),
            ConfidenceBuckets: AiCalibrationCalculator.ComputeConfidenceBuckets(emptySamples),
            ScatterPoints: new List<CalibrationScatterPointDto>(),
            RubricDriftAlerts: new List<RubricDriftAlertDto>());
    }
}
