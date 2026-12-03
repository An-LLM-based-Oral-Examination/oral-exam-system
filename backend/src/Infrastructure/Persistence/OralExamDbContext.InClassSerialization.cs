using System.Data;
using System.Runtime.CompilerServices;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Enums;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    private static readonly ConditionalWeakTable<IModel, Func<OralExamDbContext, Guid, Guid, Guid, int, CancellationToken, Task<InClassSubmissionSnapshot?>>>
        LoadInClassSubmissionSnapshotByModel = new();

    private static Func<OralExamDbContext, Guid, Guid, Guid, int, CancellationToken, Task<InClassSubmissionSnapshot?>> GetLoadInClassSubmissionSnapshotCompiledAsync(
        OralExamDbContext context) =>
        LoadInClassSubmissionSnapshotByModel.GetValue(
            context.Model,
            static _ => EF.CompileAsyncQuery(
                (OralExamDbContext ctx, Guid shiftId, Guid studentId, Guid questionId, int followUpIndex, CancellationToken ct) =>
                    ctx.InClassExamShifts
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
                            Participant = ctx.InClassShiftParticipants
                                .FirstOrDefault(p => p.ShiftId == s.Id && p.StudentId == studentId),
                            ExistingSubmission = ctx.InClassExamSubmissions
                                .Where(sub => sub.ShiftId == s.Id
                                    && sub.StudentId == studentId
                                    && sub.QuestionId == questionId
                                    && sub.FollowUpIndex == followUpIndex)
                                .Select(sub => new InClassExistingSubmissionSnapshot
                                {
                                    Id = sub.Id,
                                    ShiftId = sub.ShiftId,
                                    StudentId = sub.StudentId,
                                    QuestionId = sub.QuestionId,
                                    Status = sub.Status,
                                    SubmittedAt = sub.SubmittedAt,
                                    IsFollowUp = sub.IsFollowUp,
                                    ParentSubmissionId = sub.ParentSubmissionId,
                                    FollowUpIndex = sub.FollowUpIndex,
                                    Transcript = sub.Transcript
                                })
                                .FirstOrDefault(),
                            IsValidQuestion = s.Class != null && ctx.PracticeQuestions.Any(q =>
                                q.Id == questionId
                                && q.CourseId == s.Class.CourseId
                                && q.ApprovalStatus == ApprovalStatus.Approved
                                && q.IsActive
                                && !q.IsDeleted)
                        })
                        .FirstOrDefault()));

    public Task<InClassSubmissionSnapshot?> LoadInClassSubmissionSnapshotAsync(
        Guid shiftId,
        Guid studentId,
        Guid questionId,
        int followUpIndex,
        CancellationToken cancellationToken = default)
    {
        if (Database.IsRelational())
        {
            return GetLoadInClassSubmissionSnapshotCompiledAsync(this)(this, shiftId, studentId, questionId, followUpIndex, cancellationToken);
        }

        return InClassExamShifts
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
                        && sub.FollowUpIndex == followUpIndex)
                    .Select(sub => new InClassExistingSubmissionSnapshot
                    {
                        Id = sub.Id,
                        ShiftId = sub.ShiftId,
                        StudentId = sub.StudentId,
                        QuestionId = sub.QuestionId,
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
    }

    public Task<T> ExecuteClassEnrollmentAsync<T>(Guid classId, Func<CancellationToken, Task<T>> enrollment,
        CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:class:enrollment:{classId:N}", enrollment, cancellationToken);

    public Task<T> ExecuteInClassJoinAsync<T>(Guid shiftId, Func<CancellationToken, Task<T>> join,
        CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:in-class:join:{shiftId:N}", join, cancellationToken, shiftId);

    public Task<T> ExecuteInClassSubmissionAsync<T>(Guid shiftId, Guid studentId,
        Func<CancellationToken, Task<T>> submit, CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:in-class:submit:{shiftId:N}:{studentId:N}", submit, cancellationToken);

    public Task<T> ExecuteMockExamGradingAsync<T>(Guid sessionId,
        Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:mock-exam:grading:{sessionId:N}", action, cancellationToken);

    public Task<T> ExecutePracticeSessionMutationAsync<T>(Guid sessionId,
        Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:practice:session:{sessionId:N}", action, cancellationToken);

    private async Task<T> ExecuteTransactionLockAsync<T>(string key, Func<CancellationToken, Task<T>> mutation,
        CancellationToken cancellationToken, Guid? joiningShiftId = null)
    {
        if (!Database.IsRelational())
        {
            return await mutation(cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            // A failed execution-strategy attempt must not leak tracked inserts or stale reads into its retry.
            if (attempt++ > 0)
            {
                ChangeTracker.Clear();
            }

            await using var transaction = await Database.BeginTransactionAsync(
                IsolationLevel.ReadCommitted,
                cancellationToken);

            // Transaction-scoped locks cannot survive a lost connection. The execution strategy retries the
            // complete transaction and reacquires the lock before rerunning any database mutation.
            await Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))", cancellationToken);

            if (joiningShiftId.HasValue)
                await LockShiftRowAsync(joiningShiftId.Value, false, cancellationToken);

            var result = await mutation(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }
}
