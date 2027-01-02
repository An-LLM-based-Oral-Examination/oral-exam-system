using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;

public sealed class GetAppealEvidenceQueryHandler : IRequestHandler<GetAppealEvidenceQuery, Result<AuditEvidenceItemDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly IStorageService? _storageService;
    private readonly IPronunciationAssessmentService? _pronunciationService;

    public GetAppealEvidenceQueryHandler(
        IApplicationDbContext context,
        IStorageService? storageService = null,
        IPronunciationAssessmentService? pronunciationService = null)
    {
        _context = context;
        _storageService = storageService;
        _pronunciationService = pronunciationService;
    }

    public async Task<Result<AuditEvidenceItemDto>> Handle(GetAppealEvidenceQuery request, CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<AuditEvidenceItemDto>.Failure(
                "FORBIDDEN: Không xác định được danh tính người truy xuất bằng chứng phúc khảo.");
        }

        var actor = await _context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role is not (UserRole.Lecturer or UserRole.DepartmentHead or UserRole.ExaminationOfficer))
        {
            return Result<AuditEvidenceItemDto>.Failure(
                "FORBIDDEN: Chỉ giảng viên được phân công chấm lại hoặc Cán bộ Khảo thí mới có quyền xem bằng chứng phúc khảo.");
        }

        var appeal = await _context.AppealRequests
            .AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == request.AppealId, cancellationToken);

        if (appeal is null)
        {
            return Result<AuditEvidenceItemDto>.Failure("NOT_FOUND: Đơn phúc khảo không tồn tại.");
        }

        if (actor.Role is UserRole.Lecturer or UserRole.DepartmentHead)
        {
            var isAssignedToActor = appeal.AssignedTo == actor.Id;
            var isAllowedStatus = appeal.Status is AppealStatus.AssignedToLecturer
                or AppealStatus.RegradedByLecturer
                or AppealStatus.Approved
                or AppealStatus.Rejected;
            if (!isAssignedToActor || !isAllowedStatus)
            {
                return Result<AuditEvidenceItemDto>.Failure(
                    "FORBIDDEN: Bạn không phải giảng viên được phân công chấm lại đơn phúc khảo này.");
            }
        }

        var ticket = await _context.StudentExamTickets
            .AsNoTracking()
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
                            .ThenInclude(sl => sl!.Section)
                                .ThenInclude(sec => sec!.Rubric)
                                    .ThenInclude(r => r!.Criteria)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
                            .ThenInclude(sl => sl!.Rubric)
                                .ThenInclude(r => r!.Criteria)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
                            .ThenInclude(sl => sl!.QuestionType)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .Include(t => t.LecturerAudit)
                .ThenInclude(a => a!.Details)
                    .ThenInclude(d => d.Criterion)
            .Include(t => t.Submissions).ThenInclude(s => s.GradingJob)
            .Include(t => t.Submissions).ThenInclude(s => s.PronunciationAssessment)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .Include(t => t.AntiCheatLogs)
            .FirstOrDefaultAsync(t => t.Id == appeal.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<AuditEvidenceItemDto>.Failure("NOT_FOUND: Không tìm thấy vé thi gắn với đơn phúc khảo.");
        }

        var questionIds = ticket.Submissions
            .Select(s => s.ExamQuestionId)
            .Concat((ticket.SessionSet?.ExamSet?.ExamSetQuestions ?? Array.Empty<ExamSetQuestion>())
                .Select(esq => esq.ExamQuestionId))
            .Distinct()
            .ToList();

        var questionMap = questionIds.Count > 0
            ? await _context.ExamQuestions
                .AsNoTracking()
                .AsSplitQuery()
                .Include(q => q.QuestionType)
                .Include(q => q.Items)
                .Include(q => q.Rubric)
                    .ThenInclude(r => r.Criteria)
                .Where(q => questionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, cancellationToken)
            : new Dictionary<Guid, ExamQuestion>();

        var approvedMissing = await MissingAnswerScores.Approved(_context)
            .Where(a => a.TicketId == ticket.Id).ToListAsync(cancellationToken);
        var pronunciationEnabled = false;
        if (_pronunciationService is not null)
        {
            var courseInfo = await _context.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == ticket.ShiftId)
                .Select(s => new
                {
                    CourseCode = s.Session != null && s.Session.Course != null ? s.Session.Course.Code : null,
                    ProgramCode = s.Session != null && s.Session.Course != null && s.Session.Course.AcademicProgram != null
                        ? s.Session.Course.AcademicProgram.Code
                        : null
                })
                .FirstOrDefaultAsync(cancellationToken);
            pronunciationEnabled = _pronunciationService.IsEnabledForCourse(courseInfo?.CourseCode, courseInfo?.ProgramCode)
                || (!string.IsNullOrWhiteSpace(courseInfo?.CourseCode)
                    && _pronunciationService.IsEnabledForCourse(courseInfo.CourseCode))
                || (!string.IsNullOrWhiteSpace(courseInfo?.ProgramCode)
                    && _pronunciationService.IsEnabledForCourse(courseInfo.ProgramCode));
        }

        var isScopedLecturerAppeal = actor.Role is UserRole.Lecturer or UserRole.DepartmentHead
            && (appeal.SubmissionId.HasValue || appeal.TargetQuestionId.HasValue || appeal.TargetItemId.HasValue);

        if (!isScopedLecturerAppeal)
        {
            var fullItem = await AuditEvidenceItemBuilder.BuildAsync(
                ticket, questionMap, _storageService, cancellationToken, approvedMissing, pronunciationEnabled,
                useEffectiveAnswerScores: !appeal.SubmissionId.HasValue && !appeal.TargetQuestionId.HasValue);
            return Result<AuditEvidenceItemDto>.Success(fullItem);
        }

        var nonDraftSubmissions = ticket.Submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();
        var submissionById = ticket.Submissions.ToDictionary(s => s.Id);
        var targetSubmission = appeal.SubmissionId.HasValue
            && submissionById.TryGetValue(appeal.SubmissionId.Value, out var matchedTargetSub)
            ? matchedTargetSub
            : null;

        ExamQuestionSubmission ResolveRootMainSubmission(ExamQuestionSubmission sub)
        {
            var current = sub;
            var visited = new HashSet<Guid> { current.Id };
            var depth = 0;
            while (current.ParentSubmissionId is Guid parentId
                && depth++ < 10
                && visited.Add(parentId)
                && submissionById.TryGetValue(parentId, out var parentSub))
            {
                current = parentSub;
            }

            return current;
        }

        bool IsSubmissionInAppealScope(ExamQuestionSubmission sub)
        {
            var main = ResolveRootMainSubmission(sub);

            if (appeal.SubmissionId is Guid targetSubId)
            {
                return sub.Id == targetSubId
                    || main.Id == targetSubId
                    || (targetSubmission is not null
                        && !targetSubmission.IsFollowUp
                        && !targetSubmission.QuestionItemId.HasValue
                        && targetSubmission.ExamQuestionId == main.ExamQuestionId);
            }

            return (!appeal.TargetQuestionId.HasValue || main.ExamQuestionId == appeal.TargetQuestionId.Value)
                && (!appeal.TargetItemId.HasValue || main.QuestionItemId == appeal.TargetItemId.Value);
        }

        bool IsMissingInAppealScope(AuditMainSubmissionEvidenceItemDto missing)
        {
            if (appeal.SubmissionId.HasValue)
            {
                return false;
            }

            return (!appeal.TargetQuestionId.HasValue || missing.ExamQuestionId == appeal.TargetQuestionId.Value)
                && (!appeal.TargetItemId.HasValue || missing.QuestionItemId == appeal.TargetItemId.Value);
        }

        var inScopeSubmissions = nonDraftSubmissions.Where(IsSubmissionInAppealScope).ToList();
        var inScopeSubmissionIds = inScopeSubmissions.Select(s => s.Id).ToHashSet();

        IStorageService? scopedStorage = null;
        if (_storageService is not null)
        {
            var allowedAudioKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var setQuestions = ticket.SessionSet?.ExamSet?.ExamSetQuestions ?? Array.Empty<ExamSetQuestion>();
            var textRubricQuestionIds = setQuestions
                .Where(esq => string.Equals(esq.StructureSlot?.GradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(esq.StructureSlot?.QuestionType?.ArchetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase))
                .Select(esq => esq.ExamQuestionId)
                .ToHashSet();
            var needsTicketMasterFallback = false;

            foreach (var sub in inScopeSubmissions)
            {
                if (!string.IsNullOrWhiteSpace(sub.AudioObjectKey))
                {
                    allowedAudioKeys.Add(sub.AudioObjectKey.Trim());
                }

                if (!string.IsNullOrWhiteSpace(sub.AudioR2Url))
                {
                    allowedAudioKeys.Add(sub.AudioR2Url.Trim());
                }

                var isTextWithoutAudio = string.IsNullOrWhiteSpace(sub.AudioObjectKey)
                    && string.IsNullOrWhiteSpace(sub.AudioR2Url)
                    && (sub.WrittenAnswerText is not null || textRubricQuestionIds.Contains(sub.ExamQuestionId));
                if (!sub.IsFollowUp
                    && sub.RecordingCount > 0
                    && !isTextWithoutAudio
                    && string.IsNullOrWhiteSpace(sub.AudioObjectKey)
                    && string.IsNullOrWhiteSpace(sub.AudioR2Url))
                {
                    needsTicketMasterFallback = true;
                }
            }

            if (needsTicketMasterFallback)
            {
                var ticketMasterKey = (ticket.AudioObjectKey ?? ticket.AudioR2Url)?.Trim();
                if (!string.IsNullOrWhiteSpace(ticketMasterKey))
                {
                    allowedAudioKeys.Add(ticketMasterKey);
                }
            }

            scopedStorage = new ScopedAppealStorageService(_storageService, allowedAudioKeys);
        }

        var built = await AuditEvidenceItemBuilder.BuildAsync(
            ticket, questionMap, scopedStorage, cancellationToken, approvedMissing, pronunciationEnabled);

        var scopedMains = built.MainSubmissions?
            .Where(m => m.SubmissionId.HasValue && inScopeSubmissionIds.Contains(m.SubmissionId.Value))
            .ToList();
        var scopedMissing = built.MissingQuestions?
            .Where(IsMissingInAppealScope)
            .ToList();
        var scopedFollowUps = built.FollowUpItems?
            .Where(f => inScopeSubmissionIds.Contains(f.SubmissionId))
            .ToList();

        var primaryMain = scopedMains?.LastOrDefault();
        var primaryMissing = primaryMain is null ? scopedMissing?.FirstOrDefault() : null;

        var scopedConfidences = (scopedMains ?? [])
            .Where(m => m.ConfidenceScore.HasValue)
            .Select(m => m.ConfidenceScore!.Value)
            .ToList();
        decimal? scopedConfidenceScore = scopedConfidences.Count > 0 ? scopedConfidences.Min() : null;

        var firstSuspiciousMain = scopedMains?.FirstOrDefault(m => m.IsSuspicious);
        var scopedSuspicious = false;
        string? scopedSuspiciousReason = null;
        if (scopedConfidenceScore is < 0.70m)
        {
            scopedSuspicious = true;
            scopedSuspiciousReason =
                $"Độ tin cậy AI thấp ({(int)Math.Round(scopedConfidenceScore.Value * 100, MidpointRounding.AwayFromZero)}% < 70%). Cần đối soát lại phát âm hoặc chất lượng ghi âm.";
        }
        else if (firstSuspiciousMain is not null)
        {
            scopedSuspicious = true;
            scopedSuspiciousReason = !string.IsNullOrWhiteSpace(firstSuspiciousMain.SuspiciousReason)
                ? firstSuspiciousMain.SuspiciousReason
                : "Bài nộp bị đánh dấu nghi ngờ trong quá trình chấm.";
        }

        var scopedItem = new AuditEvidenceItemDto
        {
            TicketId = built.TicketId,
            StudentCode = built.StudentCode,
            FullName = built.FullName,
            SeatNumber = built.SeatNumber,
            Status = built.Status,
            AudioR2Url = primaryMain?.AudioR2Url,
            AudioHashSha256 = primaryMain?.AudioHashSha256,
            TranscriptWhisper = primaryMain?.TranscriptWhisper,
            TimestampsWhisper = primaryMain?.TimestampsWhisper,
            AiScore = built.AiScore,
            ConfidenceScore = scopedConfidenceScore,
            IsSuspicious = scopedSuspicious,
            SuspiciousReason = scopedSuspiciousReason,
            AiChainOfThought = primaryMain?.CotTrace,
            DualModelGrading = primaryMain?.DualModelGrading,
            FinalScore = built.FinalScore,
            IsLocked = built.IsLocked,
            IsManuallyReviewed = built.IsManuallyReviewed,
            SubmissionId = primaryMain?.SubmissionId,
            OverrideReason = built.OverrideReason,
            QuestionId = primaryMain?.ExamQuestionId ?? primaryMissing?.ExamQuestionId,
            QuestionTitle = primaryMain?.QuestionTitle ?? primaryMissing?.QuestionTitle,
            QuestionContent = primaryMain?.QuestionContent ?? primaryMissing?.QuestionContent,
            QuestionImageUrl = primaryMain?.QuestionImageUrl ?? primaryMissing?.QuestionImageUrl,
            QuestionImageDescription = primaryMain?.QuestionImageDescription ?? primaryMissing?.QuestionImageDescription,
            SectionId = primaryMain?.SectionId ?? primaryMissing?.SectionId,
            SectionOrderIndex = primaryMain?.SectionOrderIndex ?? primaryMissing?.SectionOrderIndex,
            SectionTitle = primaryMain?.SectionTitle ?? primaryMissing?.SectionTitle,
            QuestionTypeName = primaryMain?.QuestionTypeName ?? primaryMissing?.QuestionTypeName,
            MaxPoints = primaryMain?.MaxPoints ?? primaryMissing?.MaxPoints,
            WeightedAiScore = primaryMain?.WeightedAiScore,
            WeightedFinalScore = primaryMain?.WeightedFinalScore ?? primaryMissing?.WeightedFinalScore,
            TicketTotalAiScore = built.TicketTotalAiScore,
            TicketTotalFinalScore = built.TicketTotalFinalScore,
            HasCheckInPhoto = built.HasCheckInPhoto,
            CheckInPhotoCapturedAtUtc = built.CheckInPhotoCapturedAtUtc,
            HasNoAnswers = built.HasNoAnswers,
            AnsweredSubmissionCount = built.AnsweredSubmissionCount,
            CriterionDetails = primaryMain?.CriterionDetails,
            MissingQuestions = scopedMissing is { Count: > 0 } ? scopedMissing : null,
            MainSubmissions = scopedMains is { Count: > 0 } ? scopedMains : null,
            FollowUpItems = scopedFollowUps is { Count: > 0 } ? scopedFollowUps : null,
            TimelineMarkers = primaryMain?.TimelineMarkers ?? [],
            PronunciationAssessment = primaryMain?.PronunciationAssessment,
            PronunciationAssessmentStatus = primaryMain?.PronunciationAssessmentStatus
        };

        return Result<AuditEvidenceItemDto>.Success(scopedItem);
    }

    private sealed class ScopedAppealStorageService(
        IStorageService inner,
        HashSet<string> allowedObjectKeys) : IStorageService
    {
        public Task<string> UploadFileAsync(System.IO.Stream fileStream, string objectKey, string contentType) =>
            inner.UploadFileAsync(fileStream, objectKey, contentType);

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(
            string objectKey,
            string contentType,
            TimeSpan expiresIn,
            CancellationToken cancellationToken = default) =>
            inner.CreatePresignedUploadUrlAsync(objectKey, contentType, expiresIn, cancellationToken);

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(
            string objectKey,
            TimeSpan expiresIn,
            CancellationToken cancellationToken = default)
        {
            if (string.IsNullOrWhiteSpace(objectKey) || !allowedObjectKeys.Contains(objectKey.Trim()))
            {
                throw new InvalidOperationException("Object key nằm ngoài phạm vi đơn phúc khảo.");
            }

            return inner.CreatePresignedDownloadUrlAsync(objectKey, expiresIn, cancellationToken);
        }

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(
            string objectKey,
            CancellationToken cancellationToken = default) =>
            inner.GetObjectMetadataAsync(objectKey, cancellationToken);

        public Task<bool> ObjectExistsAsync(
            string objectKey,
            CancellationToken cancellationToken = default) =>
            inner.ObjectExistsAsync(objectKey, cancellationToken);

        public Task<bool> VerifySha256Async(
            string objectKey,
            string expectedSha256Hex,
            CancellationToken cancellationToken = default) =>
            inner.VerifySha256Async(objectKey, expectedSha256Hex, cancellationToken);
    }
}
