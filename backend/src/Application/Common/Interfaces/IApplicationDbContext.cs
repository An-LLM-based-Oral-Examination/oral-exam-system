using Microsoft.EntityFrameworkCore;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Common.Interfaces;

/// <summary>
/// Abstraction interface cho DbContext phục vụ nguyên lý Dependency Inversion trong Clean Architecture.
/// Định nghĩa đủ 54 DbSets và SaveChangesAsync cho tầng Application.
/// </summary>
public interface IApplicationDbContext
{
    DbSet<User> Users { get; }
    DbSet<RefreshToken> RefreshTokens { get; }
    DbSet<Semester> Semesters { get; }
    DbSet<AcademicProgram> AcademicPrograms { get; }
    DbSet<Course> Courses { get; }
    DbSet<CourseOffering> CourseOfferings { get; }
    DbSet<CourseClo> CourseClos { get; }
    DbSet<QuestionReviewRequest> QuestionReviewRequests { get; }
    DbSet<QuestionReviewRequestItem> QuestionReviewRequestItems { get; }
    DbSet<CourseLecturer> CourseLecturers { get; }
    DbSet<Class> Classes { get; }
    DbSet<ClassEnrollment> ClassEnrollments { get; }
    DbSet<Rubric> Rubrics { get; }
    DbSet<RubricCriterion> RubricCriteria { get; }
    DbSet<PracticeQuestion> PracticeQuestions { get; }
    DbSet<PracticeQuestionItem> PracticeQuestionItems =>
        throw new NotSupportedException("This context does not expose practice question items.");
    DbSet<ExamQuestion> ExamQuestions { get; }
    DbSet<ExamQuestionItem> ExamQuestionItems { get; }
    DbSet<PracticeSession> PracticeSessions { get; }
    DbSet<PracticeAnswer> PracticeAnswers { get; }
    DbSet<AiEvaluation> AiEvaluations { get; }
    DbSet<AiEvaluationDetail> AiEvaluationDetails { get; }
    DbSet<ExamStructure> ExamStructures { get; }
    DbSet<CourseQuestionType> CourseQuestionTypes { get; }
    DbSet<ExamStructureSection> ExamStructureSections { get; }
    DbSet<ExamStructureSlot> ExamStructureSlots { get; }
    DbSet<ExamAuthoringAssignment> ExamAuthoringAssignments { get; }
    DbSet<ExamSet> ExamSets { get; }
    DbSet<ExamSetQuestion> ExamSetQuestions { get; }
    DbSet<OfficialExamSessionSet> OfficialExamSessionSets { get; }
    DbSet<TicketSectionState> TicketSectionStates { get; }
    DbSet<TicketSlotState> TicketSlotStates { get; }
    DbSet<MockExamQuota> MockExamQuotas { get; }
    DbSet<MockExamSession> MockExamSessions { get; }
    DbSet<MockExamAnswer> MockExamAnswers { get; }
    DbSet<OfficialExamSession> OfficialExamSessions { get; }
    DbSet<OfficialExamCandidate> OfficialExamCandidates { get; }
    DbSet<RealExamSessionShift> RealExamSessionShifts { get; }
    DbSet<ExamRecoveryIncident> ExamRecoveryIncidents { get; }
    DbSet<StudentExamTicket> StudentExamTickets { get; }
    DbSet<ExamQuestionSubmission> ExamQuestionSubmissions { get; }
    DbSet<PronunciationAssessment> PronunciationAssessments =>
        throw new NotSupportedException("This context does not expose pronunciation assessments.");
    DbSet<ExamAntiCheatLog> ExamAntiCheatLogs { get; }
    DbSet<KioskEmergencyExitChallenge> KioskEmergencyExitChallenges =>
        throw new NotSupportedException("This context does not expose kiosk emergency exit challenges.");
    DbSet<LecturerAudit> LecturerAudits { get; }
    DbSet<LecturerAuditDetail> LecturerAuditDetails { get; }
    DbSet<AppealRequest> AppealRequests { get; }
    DbSet<DeadLetterQueue> DeadLetterQueues { get; }
    DbSet<PendingRecordingDeletion> PendingRecordingDeletions { get; }
    DbSet<GradingJob> GradingJobs { get; }
    DbSet<AuditLog> AuditLogs { get; }
    DbSet<SystemConfig> SystemConfigs { get; }
    DbSet<InClassExamShift> InClassExamShifts { get; }
    DbSet<InClassShiftTypeAllocation> InClassShiftTypeAllocations =>
        throw new NotSupportedException("This context does not expose in-class shift type allocations.");
    DbSet<InClassShiftSelectedQuestion> InClassShiftSelectedQuestions =>
        throw new NotSupportedException("This context does not expose in-class shift selected questions.");
    DbSet<InClassShiftPassword> InClassShiftPasswords { get; }
    DbSet<InClassShiftParticipant> InClassShiftParticipants { get; }
    DbSet<InClassExamSubmission> InClassExamSubmissions { get; }
    DbSet<Notification> Notifications { get; }

    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);

    Task<T> ExecuteShiftAllocationAsync<T>(Guid shiftId, Func<CancellationToken, Task<T>> allocate, CancellationToken cancellationToken);

    /// <summary>Lock the shift row before fresh reads and persist one atomic management operation.</summary>
    Task<T> ExecuteShiftMutationAsync<T>(Guid shiftId, bool isOfficial, Func<CancellationToken, Task<T>> mutation, CancellationToken cancellationToken = default);

    /// <summary>
    /// Bắt đầu phạm vi khóa phân bổ câu hỏi bằng Advisory Lock trên PostgreSQL (hoặc no-op nếu là InMemory).
    /// </summary>
    Task<IAsyncDisposable?> BeginShiftAllocationLockScopeAsync(Guid shiftId, CancellationToken cancellationToken = default);

    Task<T> ExecuteTicketDecisionAsync<T>(Guid ticketId, Func<CancellationToken, Task<T>> decision, CancellationToken cancellationToken = default);
    /// <summary>Serialize and atomically persist a mock start for one student/course/Vietnam day.</summary>
    Task<T> ExecuteMockExamStartAsync<T>(Guid studentId, Guid courseId, DateOnly quotaDate, Func<CancellationToken, Task<T>> start, CancellationToken cancellationToken = default);
    /// <summary>Serialize question allocation and idempotent participation for one in-class shift.</summary>
    Task<T> ExecuteInClassJoinAsync<T>(Guid shiftId, Func<CancellationToken, Task<T>> join, CancellationToken cancellationToken = default);
    /// <summary>Serialize capacity checks and enrollment writes for one class across API instances.</summary>
    Task<T> ExecuteClassEnrollmentAsync<T>(Guid classId, Func<CancellationToken, Task<T>> enrollment, CancellationToken cancellationToken = default);
    /// <summary>Serialize answer persistence and participant-state calculation for one student in one in-class shift.</summary>
    Task<T> ExecuteInClassSubmissionAsync<T>(Guid shiftId, Guid studentId, Func<CancellationToken, Task<T>> submit, CancellationToken cancellationToken = default);
    /// <summary>Serialize mock exam grading/submission transitions across API instances and DLQ workers.</summary>
    Task<T> ExecuteMockExamGradingAsync<T>(Guid sessionId, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default);
    /// <summary>Serialize interactive practice session question allocation/timeout mutations per session.</summary>
    Task<T> ExecutePracticeSessionMutationAsync<T>(Guid sessionId, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default);
    /// <summary>Serialize live practice token reservation and single-active-session checks per student.</summary>
    Task<T> ExecuteLivePracticeStartAsync<T>(Guid studentId, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default) =>
        action(cancellationToken);

    /// <summary>Serialize admin deactivation and role-demotion mutations so concurrent requests cannot eliminate the last active admin.</summary>
    Task<T> ExecuteAdminPrivilegeMutationAsync<T>(Func<CancellationToken, Task<T>> mutation, CancellationToken cancellationToken = default) =>
        mutation(cancellationToken);

    /// <summary>Atomically reap expired in-progress live_voice sessions for one student without overwriting completed/abandoned rows.</summary>
    async Task<int> ReapExpiredLiveSessionsAtomicAsync(
        Guid studentId,
        int maxDurationSeconds,
        DateTime utcNow,
        CancellationToken cancellationToken = default)
    {
        var normalizedUtcNow = utcNow.Kind switch
        {
            DateTimeKind.Utc => utcNow,
            DateTimeKind.Local => utcNow.ToUniversalTime(),
            _ => DateTime.SpecifyKind(utcNow, DateTimeKind.Utc)
        };
        var clamped = Math.Clamp(maxDurationSeconds, 60, 600);
        var cutoff = normalizedUtcNow.AddSeconds(-(clamped + 120));
        var expired = await PracticeSessions
            .Where(s => s.StudentId == studentId
                        && s.PracticeMode == "live_voice"
                        && s.Status == "in_progress"
                        && s.StartedAt < cutoff)
            .ToListAsync(cancellationToken);

        if (expired.Count == 0)
        {
            return 0;
        }

        foreach (var session in expired)
        {
            session.Status = "timed_out";
            session.CompletedAt = normalizedUtcNow;
            session.LastActivityAt = normalizedUtcNow;
            session.LiveTerminationReason = "time_limit_reached";
            session.LiveDurationSeconds ??= clamped;
        }

        await SaveChangesAsync(cancellationToken);
        return expired.Count;
    }

    /// <summary>Atomically reap one expired in-progress live_voice session without overwriting concurrent completions.</summary>
    async Task<bool> TryReapLiveSessionAtomicAsync(
        Guid sessionId,
        int maxDurationSeconds,
        DateTime utcNow,
        CancellationToken cancellationToken = default)
    {
        var normalizedUtcNow = utcNow.Kind switch
        {
            DateTimeKind.Utc => utcNow,
            DateTimeKind.Local => utcNow.ToUniversalTime(),
            _ => DateTime.SpecifyKind(utcNow, DateTimeKind.Utc)
        };
        var clamped = Math.Clamp(maxDurationSeconds, 60, 600);
        var cutoff = normalizedUtcNow.AddSeconds(-(clamped + 120));
        var session = await PracticeSessions
            .FirstOrDefaultAsync(
                s => s.Id == sessionId
                     && s.PracticeMode == "live_voice"
                     && s.Status == "in_progress"
                     && s.StartedAt < cutoff,
                cancellationToken);

        if (session is null)
        {
            return false;
        }

        session.Status = "timed_out";
        session.CompletedAt = normalizedUtcNow;
        session.LastActivityAt = normalizedUtcNow;
        session.LiveTerminationReason = "time_limit_reached";
        session.LiveDurationSeconds ??= clamped;
        await SaveChangesAsync(cancellationToken);
        return true;
    }
    /// <summary>Serialize one appeal transition so concurrent requests cannot skip or duplicate a workflow step.</summary>
    Task<T> ExecuteAppealTransitionAsync<T>(Guid appealId, Func<CancellationToken, Task<T>> transition, CancellationToken cancellationToken = default);
    /// <summary>Serialize an appeal decision with its ticket aggregate to keep the locked audit score consistent.</summary>
    Task<T> ExecuteAppealDecisionAsync<T>(Guid appealId, Guid ticketId, Func<CancellationToken, Task<T>> decision, CancellationToken cancellationToken = default);
    /// <summary>Serialize an appeal decision/regrade with appeal lock first, then official shift/ticket locks in consistent DAG order.</summary>
    Task<T> ExecuteAppealShiftDecisionAsync<T>(
        Guid appealId,
        Guid? shiftId,
        Guid? ticketId,
        Func<CancellationToken, Task<T>> decision,
        CancellationToken cancellationToken = default) =>
        shiftId.HasValue
            ? ExecuteShiftMutationAsync(shiftId.Value, isOfficial: true, decision, cancellationToken)
            : ticketId.HasValue
                ? ExecuteAppealDecisionAsync(appealId, ticketId.Value, decision, cancellationToken)
                : ExecuteAppealTransitionAsync(appealId, decision, cancellationToken);
    /// <summary>Serialize appeal assignments and lecturer workload checks under the same transaction.</summary>
    Task<T> ExecuteAppealAssignmentAsync<T>(IReadOnlyCollection<Guid> appealIds, IReadOnlyCollection<Guid> lecturerIds, Func<CancellationToken, Task<T>> assignment, CancellationToken cancellationToken = default);
    /// <summary>Serialize an all-or-nothing roster import for one official-exam shift.</summary>
    Task<T> ExecuteBulkExamTicketImportAsync<T>(Guid shiftId, Func<CancellationToken, Task<T>> import, CancellationToken cancellationToken = default);
    /// <summary>Serialize batch creation of official exam sessions within a semester.</summary>
    Task<T> ExecuteOfficialSemesterBatchAsync<T>(Guid semesterId, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default);
    /// <summary>Sharded lock per course for Blueprint versioning, Question Types, ExamSet authoring/approval (FPT-Scale).</summary>
    Task<T> ExecuteCourseBlueprintLockAsync<T>(Guid courseId, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default);
    /// <summary>Sharded lock per (course, semester) for multi-semester ExamSet handover/revocation (FPT-Scale).</summary>
    Task<T> ExecuteCourseSemesterHandoverLockAsync<T>(Guid courseId, Guid semesterId, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default);
    /// <summary>Serialize batch creation of official exam shifts to prevent room/proctor/examiner time-overlap races.</summary>
    Task<T> ExecuteOfficialShiftScheduleBatchAsync<T>(Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default);
    /// <summary>Serialize candidate roster import/removal for one official exam session.</summary>
    Task<T> ExecuteOfficialSessionCandidatesAsync<T>(Guid sessionId, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default);
    /// <summary>Serialize student auto-allocation across all shifts of an official exam session.</summary>
    Task<T> ExecuteOfficialSessionAllocationAsync<T>(Guid sessionId, Func<CancellationToken, Task<T>> allocation, CancellationToken cancellationToken = default);

    /// <summary>
    /// Execute the complete refresh-token lock, rotation and commit as one retriable operation.
    /// </summary>
    Task<T> ExecuteRefreshTokenRotationAsync<T>(Func<CancellationToken, Task<T>> rotate, CancellationToken cancellationToken = default);

    /// <summary>Acquire the per-token advisory lock inside the rotation execution strategy.</summary>
    Task<IRefreshTokenLockScope> BeginRefreshTokenLockScopeAsync(string tokenHash, CancellationToken cancellationToken = default);

    /// <summary>Serialize per-user authentication/session mutations (ChangePassword vs RefreshToken) via PostgreSQL advisory lock.</summary>
    Task<T> ExecuteUserAuthMutationAsync<T>(Guid userId, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default) =>
        action(cancellationToken);

    /// <summary>Acquire a per-user authentication lock inside an active refresh-token lock scope.</summary>
    Task<IAsyncDisposable?> AcquireUserAuthLockScopeAsync(Guid userId, CancellationToken cancellationToken = default) =>
        Task.FromResult<IAsyncDisposable?>(null);

    /// <summary>
    /// Đánh dấu toàn bộ thông báo chưa đọc của người dùng sang đã đọc (ExecuteUpdateAsync trên PostgreSQL,
    /// fallback SaveChanges trên InMemory/proxy test).
    /// </summary>
    async Task<int> MarkAllNotificationsReadAsync(Guid userId, DateTime readAtUtc, CancellationToken cancellationToken = default)
    {
        var unread = await Notifications
            .Where(n => n.UserId == userId && !n.IsRead)
            .ToListAsync(cancellationToken);

        if (unread.Count == 0)
        {
            return 0;
        }

        foreach (var notification in unread)
        {
            notification.IsRead = true;
            notification.ReadAt = readAtUtc;
        }

        await SaveChangesAsync(cancellationToken);
        return unread.Count;
    }

    /// <summary>
    /// Khóa theo ca và sinh viên trước khi đọc và xử lý bài nộp trong cùng giao dịch.
    /// </summary>
    Task<T> ExecuteInClassSubmissionWithSnapshotAsync<T>(
        Guid shiftId, Guid studentId, Guid questionId, int followUpIndex, Guid? questionItemId,
        Func<InClassSubmissionSnapshot?, CancellationToken, Task<T>> submit,
        CancellationToken cancellationToken) =>
        ExecuteInClassSubmissionAsync(shiftId, studentId, async ct =>
            await submit(await LoadInClassSubmissionSnapshotAsync(shiftId, studentId, questionId, followUpIndex, questionItemId, ct), ct),
            cancellationToken);

    Task<InClassSubmissionSnapshot?> LoadInClassSubmissionSnapshotAsync(
        Guid shiftId,
        Guid studentId,
        Guid questionId,
        int followUpIndex,
        CancellationToken cancellationToken = default) =>
        LoadInClassSubmissionSnapshotAsync(shiftId, studentId, questionId, followUpIndex, null, cancellationToken);

    Task<InClassSubmissionSnapshot?> LoadInClassSubmissionSnapshotAsync(
        Guid shiftId,
        Guid studentId,
        Guid questionId,
        int followUpIndex,
        Guid? questionItemId,
        CancellationToken cancellationToken = default) =>
        InClassExamShifts
            .Where(s => s.Id == shiftId)
            .Select(s => new InClassSubmissionSnapshot
            {
                ShiftId = s.Id,
                Status = s.Status,
                IsLocked = s.IsLocked,
                EndTime = s.EndTime,
                ExamDurationMinutes = s.ExamDurationMinutes,
                HasFollowUp = s.HasFollowUp,
                MaxFollowUpQuestions = s.MaxFollowUpQuestions,
                UpdatedAt = s.UpdatedAt,
                ClassIsOperational = s.Class != null
                    && s.Class.IsActive
                    && s.Class.Course != null
                    && s.Class.Course.IsActive
                    && (s.Class.CourseOffering == null || s.Class.CourseOffering.IsEnabled),
                Participant = InClassShiftParticipants
                    .FirstOrDefault(p => p.ShiftId == s.Id && p.StudentId == studentId),
                ExistingSubmission = InClassExamSubmissions
                    .Where(sub => sub.ShiftId == s.Id
                        && sub.StudentId == studentId
                        && sub.QuestionId == questionId
                        && sub.QuestionItemId == questionItemId
                        && sub.FollowUpIndex == followUpIndex)
                    .Select(sub => new InClassExistingSubmissionSnapshot
                    {
                        Id = sub.Id,
                        ShiftId = sub.ShiftId,
                        StudentId = sub.StudentId,
                        QuestionId = sub.QuestionId,
                        QuestionItemId = sub.QuestionItemId,
                        InputModality = sub.InputModality,
                        Status = sub.Status,
                        SubmittedAt = sub.SubmittedAt,
                        IsFollowUp = sub.IsFollowUp,
                        ParentSubmissionId = sub.ParentSubmissionId,
                        FollowUpIndex = sub.FollowUpIndex,
                        Transcript = sub.Transcript
                    })
                    .FirstOrDefault(),
                IsValidQuestion = s.Class != null && PracticeQuestions.Any(q =>
                    q.Id == questionId
                    && q.CourseId == s.Class.CourseId
                    && q.ApprovalStatus == ApprovalStatus.Approved
                    && q.IsActive
                    && !q.IsDeleted)
            })
            .FirstOrDefaultAsync(cancellationToken);

    /// <summary>
    /// Lưu nguyên tử bài nộp MF-05 kèm cập nhật trạng thái participant và kiểm soát khóa một chiều OneWayLock.
    /// Trên PostgreSQL được override bằng NpgsqlBatch 1 round-trip tự chuẩn bị (auto-prepared); mặc định fallback về EF Core SaveChangesAsync.
    /// </summary>
    async Task PersistInClassSubmissionAtomicAsync(
        InClassExamSubmission submission,
        InClassShiftParticipant participant,
        string? updatedParticipantStatus,
        CancellationToken cancellationToken = default)
    {
        InClassExamSubmissions.Add(submission);
        if (updatedParticipantStatus is not null)
        {
            participant.Status = updatedParticipantStatus;
        }

        await SaveChangesAsync(cancellationToken);
    }

    /// <summary>
    /// Chuyển phiên bản hoạt động (is_active) giữa các Khung đề thi thật (OFFICIAL) đã tồn tại trong cùng một môn học.
    /// Phải được gọi bên trong ExecuteCourseBlueprintLockAsync để đảm bảo tuần tự hóa và toàn vẹn partial unique index.
    /// </summary>
    async Task DisableOfficialBlueprintAsync(Guid structureId, CancellationToken ct)
    {
        var target = await ExamStructures.SingleAsync(s => s.Id == structureId, ct);
        target.IsActive = false;
        await SaveChangesAsync(ct);
    }

    async Task<List<Guid>> SwitchActiveOfficialBlueprintVersionAsync(
        Guid courseId,
        Guid targetStructureId,
        CancellationToken cancellationToken = default)
    {
        var activeOthers = await ExamStructures
            .Where(s => s.CourseId == courseId
                && s.StructureKind == OralExamination.Domain.Enums.ExamStructureKind.Official
                && s.IsActive
                && s.Id != targetStructureId)
            .ToListAsync(cancellationToken);

        var previousIds = activeOthers.Select(s => s.Id).ToList();
        foreach (var other in activeOthers)
        {
            other.IsActive = false;
        }
        if (activeOthers.Count > 0)
        {
            await SaveChangesAsync(cancellationToken);
        }

        var target = await ExamStructures
            .FirstOrDefaultAsync(
                s => s.Id == targetStructureId
                    && s.CourseId == courseId
                    && s.StructureKind == OralExamination.Domain.Enums.ExamStructureKind.Official,
                cancellationToken);
        if (target is not null && !target.IsActive)
        {
            target.IsActive = true;
            await SaveChangesAsync(cancellationToken);
        }

        return previousIds;
    }
}

public sealed class InClassSubmissionSnapshot
{
    public string? StandardOralInputMode { get; init; }
    public string? ResultSectionsJson { get; init; }
    public Guid ShiftId { get; init; }
    public string Status { get; init; } = string.Empty;
    public bool IsLocked { get; init; }
    public DateTime EndTime { get; init; }
    public int? ExamDurationMinutes { get; init; }
    public bool HasFollowUp { get; init; }
    public int MaxFollowUpQuestions { get; init; }
    public DateTime? UpdatedAt { get; init; }
    public bool ClassIsOperational { get; init; }
    public InClassShiftParticipant? Participant { get; init; }
    public InClassExistingSubmissionSnapshot? ExistingSubmission { get; init; }
    public bool IsValidQuestion { get; init; }
}

public sealed class InClassExistingSubmissionSnapshot
{
    public Guid Id { get; init; }
    public Guid ShiftId { get; init; }
    public Guid StudentId { get; init; }
    public Guid QuestionId { get; init; }
    public Guid? QuestionItemId { get; init; }
    public string InputModality { get; init; } = "VOICE";
    public string Status { get; init; } = string.Empty;
    public DateTime SubmittedAt { get; init; }
    public bool IsFollowUp { get; init; }
    public Guid? ParentSubmissionId { get; init; }
    public int FollowUpIndex { get; init; }
    public string Transcript { get; init; } = string.Empty;
}

/// <summary>
/// Phạm vi khóa refresh token để serialize/claim token và phát hiện xung đột đồng thời.
/// </summary>
public interface IRefreshTokenLockScope : IAsyncDisposable
{
    bool HasLock { get; }

    /// <summary>
    /// Commit giao dịch chứa advisory lock và các thay đổi rotation refresh token.
    /// Bắt buộc gọi và chờ commit thành công trước khi phát hành access token mới ra ngoài.
    /// </summary>
    Task CommitAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Rollback giao dịch nếu có lỗi phát sinh hoặc huỷ bỏ rotation.
    /// </summary>
    Task RollbackAsync(CancellationToken cancellationToken = default);
}
