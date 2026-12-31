using System.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using NpgsqlTypes;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    private const string LoadShiftAndQuestionValidSql = """
        SELECT
            s.id,
            s.status,
            s.is_locked,
            s.end_time,
            s.exam_duration_minutes,
            s.has_follow_up,
            s.max_follow_up_questions,
            s.updated_at,
            COALESCE(c.id IS NOT NULL AND c.is_active AND co.id IS NOT NULL AND co.is_active AND (sem.id IS NULL OR sem.is_active) AND (off.id IS NULL OR off.is_enabled), FALSE),
            COALESCE(c.id IS NOT NULL AND EXISTS (
                SELECT 1
                FROM practice_questions q
                WHERE q.id = @question_id
                  AND q.course_id = c.course_id
                  AND q.approval_status = 'APPROVED'
                  AND q.is_active
                  AND NOT q.is_deleted
            ), FALSE),
            s.result_sections::text,
            CASE WHEN EXISTS (
                SELECT 1 FROM practice_questions q
                WHERE q.id = @question_id AND q.question_type_id IS NULL
                  AND NOT EXISTS (SELECT 1 FROM practice_question_items i WHERE i.practice_question_id = q.id)
            ) THEN co.exam_input_mode END
        FROM in_class_exam_shifts s
        LEFT JOIN classes c ON c.id = s.class_id
        LEFT JOIN courses co ON co.id = c.course_id
        LEFT JOIN semesters sem ON sem.id = c.semester_id
        LEFT JOIN course_offerings off ON off.id = c.course_offering_id
        WHERE s.id = @shift_id
        LIMIT 1;
        """;

    private const string LoadParticipantSql = """
        SELECT id, status, joined_at, finished_at, assigned_question_id, assigned_question_ids::text,
               part_clock_start, closed_part_count
        FROM in_class_shift_participants
        WHERE shift_id = @shift_id AND student_id = @student_id
        LIMIT 1;
        """;

    private const string LoadExistingSubmissionSql = """
        SELECT id, status, submitted_at, is_follow_up, parent_submission_id, follow_up_index, transcript, question_item_id, input_modality
        FROM in_class_exam_submissions
        WHERE shift_id = @shift_id
          AND student_id = @student_id
          AND question_id = @question_id
          AND question_item_id IS NOT DISTINCT FROM @question_item_id
          AND follow_up_index = @follow_up_index
        LIMIT 1;
        """;

    private const string InsertSubmissionGuardedSql = """
        INSERT INTO in_class_exam_submissions (
            id, shift_id, student_id, question_id, question_item_id, input_modality, is_follow_up,
            parent_submission_id, follow_up_index, transcript, status, submitted_at, cloze_audio
        )
        SELECT @id, @shift_id, @student_id, @question_id, @question_item_id, @input_modality, @is_follow_up,
               @parent_submission_id, @follow_up_index, @transcript, @status, @submitted_at, @cloze_audio
        FROM in_class_exam_shifts s
        INNER JOIN in_class_shift_participants p ON p.shift_id = s.id
        WHERE s.id = @shift_id
          AND p.id = @participant_id
          AND p.student_id = @student_id
          AND NOT s.is_locked
          AND s.status <> 'FINALIZED'
          AND p.finished_at IS NULL
          AND p.status NOT IN ('GRADED', 'FINALIZED', 'COMPLETED', 'ABSENT', 'SUSPENDED')
        FOR SHARE OF s;
        """;

    private const string UpdateParticipantStatusGuardedSql = """
        UPDATE in_class_shift_participants p
        SET status = @participant_status
        FROM in_class_exam_shifts s
        WHERE p.id = @participant_id
          AND p.student_id = @student_id
          AND s.id = p.shift_id
          AND s.id = @shift_id
          AND NOT s.is_locked
          AND s.status <> 'FINALIZED';
        """;

    private static string SubmissionKey(Guid shiftId, Guid studentId) =>
        $"oes:in-class:submit:{shiftId:N}:{studentId:N}";

    public Task<T> ExecuteInClassSubmissionWithSnapshotAsync<T>(
        Guid shiftId, Guid studentId, Guid questionId, int followUpIndex, Guid? questionItemId,
        Func<InClassSubmissionSnapshot?, CancellationToken, Task<T>> submit,
        CancellationToken cancellationToken)
    {
        if (!Database.IsNpgsql())
            return ExecuteInClassSubmissionAsync(shiftId, studentId, async ct =>
                await submit(await LoadInClassSubmissionSnapshotAsync(shiftId, studentId, questionId, followUpIndex, questionItemId, ct), ct),
                cancellationToken);

        return ExecuteMutationTransactionAsync(async ct =>
        {
            var snapshot = await ReadSubmissionAsync(shiftId, studentId, questionId, followUpIndex, questionItemId,
                SubmissionKey(shiftId, studentId), ct);
            return await submit(snapshot, ct);
        }, cancellationToken);
    }

    public Task<InClassSubmissionSnapshot?> LoadInClassSubmissionSnapshotAsync(
        Guid shiftId, Guid studentId, Guid questionId, int followUpIndex, CancellationToken cancellationToken = default) =>
        LoadInClassSubmissionSnapshotAsync(shiftId, studentId, questionId, followUpIndex, null, cancellationToken);

    public Task<InClassSubmissionSnapshot?> LoadInClassSubmissionSnapshotAsync(
        Guid shiftId, Guid studentId, Guid questionId, int followUpIndex, Guid? questionItemId,
        CancellationToken cancellationToken = default) =>
        ReadSubmissionAsync(shiftId, studentId, questionId, followUpIndex, questionItemId, null, cancellationToken);

    private async Task<InClassSubmissionSnapshot?> ReadSubmissionAsync(
        Guid shiftId,
        Guid studentId,
        Guid questionId,
        int followUpIndex,
        Guid? questionItemId,
        string? lockKey,
        CancellationToken cancellationToken)
    {
        if (Database.IsRelational() && Database.GetDbConnection() is NpgsqlConnection npgsqlConnection)
        {
            var openedHere = npgsqlConnection.State != ConnectionState.Open;
            if (openedHere)
            {
                await npgsqlConnection.OpenAsync(cancellationToken);
            }

            try
            {
                var currentTx = Database.CurrentTransaction?.GetDbTransaction() as NpgsqlTransaction;
                await using var batch = new NpgsqlBatch(npgsqlConnection, currentTx);

                // Separate commands keep READ COMMITTED snapshots fresh after a lock wait.
                if (lockKey is not null)
                {
                    var acquire = new NpgsqlBatchCommand("SELECT pg_advisory_xact_lock(hashtextextended(@key, 0))");
                    acquire.Parameters.AddWithValue("key", lockKey);
                    batch.BatchCommands.Add(acquire);
                }

                var shiftCmd = new NpgsqlBatchCommand(LoadShiftAndQuestionValidSql);
                shiftCmd.Parameters.Add(new NpgsqlParameter<Guid>("shift_id", NpgsqlDbType.Uuid) { TypedValue = shiftId });
                shiftCmd.Parameters.Add(new NpgsqlParameter<Guid>("question_id", NpgsqlDbType.Uuid) { TypedValue = questionId });
                batch.BatchCommands.Add(shiftCmd);

                var partCmd = new NpgsqlBatchCommand(LoadParticipantSql);
                partCmd.Parameters.Add(new NpgsqlParameter<Guid>("shift_id", NpgsqlDbType.Uuid) { TypedValue = shiftId });
                partCmd.Parameters.Add(new NpgsqlParameter<Guid>("student_id", NpgsqlDbType.Uuid) { TypedValue = studentId });
                batch.BatchCommands.Add(partCmd);

                var subCmd = new NpgsqlBatchCommand(LoadExistingSubmissionSql);
                subCmd.Parameters.Add(new NpgsqlParameter<Guid>("shift_id", NpgsqlDbType.Uuid) { TypedValue = shiftId });
                subCmd.Parameters.Add(new NpgsqlParameter<Guid>("student_id", NpgsqlDbType.Uuid) { TypedValue = studentId });
                subCmd.Parameters.Add(new NpgsqlParameter<Guid>("question_id", NpgsqlDbType.Uuid) { TypedValue = questionId });
                subCmd.Parameters.Add(new NpgsqlParameter("question_item_id", NpgsqlDbType.Uuid)
                {
                    Value = questionItemId.HasValue ? questionItemId.Value : DBNull.Value
                });
                subCmd.Parameters.Add(new NpgsqlParameter<int>("follow_up_index", NpgsqlDbType.Integer) { TypedValue = followUpIndex });
                batch.BatchCommands.Add(subCmd);

                await using var reader = await batch.ExecuteReaderAsync(cancellationToken);
                if (lockKey is not null && !await reader.NextResultAsync(cancellationToken))
                    throw new InvalidOperationException("Missing submission snapshot after advisory lock.");
                if (!await reader.ReadAsync(cancellationToken))
                {
                    return null;
                }

                var loadedShiftId = reader.GetGuid(0);
                var status = reader.GetString(1);
                var isLocked = reader.GetBoolean(2);
                var endTime = reader.GetDateTime(3);
                var examDurationMinutes = reader.IsDBNull(4) ? (int?)null : reader.GetInt32(4);
                var hasFollowUp = reader.GetBoolean(5);
                var maxFollowUpQuestions = reader.GetInt32(6);
                var updatedAt = reader.IsDBNull(7) ? (DateTime?)null : reader.GetDateTime(7);
                var classIsOperational = reader.GetBoolean(8);
                var isValidQuestion = reader.GetBoolean(9);
                var layout = reader.IsDBNull(10) ? null : reader.GetString(10);
                var standardOralMode = reader.IsDBNull(11) ? null : reader.GetString(11);

                InClassShiftParticipant? participant = null;
                if (await reader.NextResultAsync(cancellationToken) && await reader.ReadAsync(cancellationToken))
                {
                    participant = new InClassShiftParticipant
                    {
                        Id = reader.GetGuid(0),
                        ShiftId = loadedShiftId,
                        StudentId = studentId,
                        Status = reader.GetString(1),
                        JoinedAt = reader.GetDateTime(2),
                        FinishedAt = reader.IsDBNull(3) ? null : reader.GetDateTime(3),
                        AssignedQuestionId = reader.IsDBNull(4) ? null : reader.GetGuid(4),
                        AssignedQuestionIdsJson = reader.IsDBNull(5) ? "[]" : reader.GetString(5),
                        PartClockStart = reader.IsDBNull(6) ? null : reader.GetDateTime(6),
                        ClosedPartCount = reader.IsDBNull(7) ? null : reader.GetInt32(7)
                    };
                }

                InClassExistingSubmissionSnapshot? existingSubmission = null;
                if (await reader.NextResultAsync(cancellationToken) && await reader.ReadAsync(cancellationToken))
                {
                    existingSubmission = new InClassExistingSubmissionSnapshot
                    {
                        Id = reader.GetGuid(0),
                        ShiftId = loadedShiftId,
                        StudentId = studentId,
                        QuestionId = questionId,
                        Status = reader.GetString(1),
                        SubmittedAt = reader.GetDateTime(2),
                        IsFollowUp = reader.GetBoolean(3),
                        ParentSubmissionId = reader.IsDBNull(4) ? null : reader.GetGuid(4),
                        FollowUpIndex = reader.GetInt32(5),
                        Transcript = reader.GetString(6),
                        QuestionItemId = reader.IsDBNull(7) ? null : reader.GetGuid(7),
                        InputModality = reader.IsDBNull(8) ? "VOICE" : reader.GetString(8)
                    };
                }

                return new InClassSubmissionSnapshot
                {
                    ShiftId = loadedShiftId,
                    ResultSectionsJson = layout,
                    StandardOralInputMode = standardOralMode,
                    Status = status,
                    IsLocked = isLocked,
                    EndTime = endTime,
                    ExamDurationMinutes = examDurationMinutes,
                    HasFollowUp = hasFollowUp,
                    MaxFollowUpQuestions = maxFollowUpQuestions,
                    UpdatedAt = updatedAt,
                    ClassIsOperational = classIsOperational,
                    Participant = participant,
                    ExistingSubmission = existingSubmission,
                    IsValidQuestion = isValidQuestion
                };
            }
            finally
            {
                if (openedHere)
                {
                    await npgsqlConnection.CloseAsync();
                }
            }
        }

        return await InClassExamShifts
            .Where(s => s.Id == shiftId)
            .Select(s => new InClassSubmissionSnapshot
            {
                ShiftId = s.Id,
                ResultSectionsJson = s.ResultSectionsJson,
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
                    && !Semesters.Any(sem => sem.Id == s.Class.SemesterId && !sem.IsActive)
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
    }

    public async Task PersistInClassSubmissionAtomicAsync(
        InClassExamSubmission submission,
        InClassShiftParticipant participant,
        string? updatedParticipantStatus,
        CancellationToken cancellationToken = default)
    {
        if (Database.IsRelational()
            && Database.GetDbConnection() is NpgsqlConnection npgsqlConnection
            && Database.CurrentTransaction?.GetDbTransaction() is NpgsqlTransaction currentTx)
        {
            await using var batch = new NpgsqlBatch(npgsqlConnection, currentTx);

            var insertCmd = new NpgsqlBatchCommand(InsertSubmissionGuardedSql);
            insertCmd.Parameters.Add(new NpgsqlParameter<Guid>("id", NpgsqlDbType.Uuid) { TypedValue = submission.Id });
            insertCmd.Parameters.Add(new NpgsqlParameter<Guid>("shift_id", NpgsqlDbType.Uuid) { TypedValue = submission.ShiftId });
            insertCmd.Parameters.Add(new NpgsqlParameter<Guid>("student_id", NpgsqlDbType.Uuid) { TypedValue = submission.StudentId });
            insertCmd.Parameters.Add(new NpgsqlParameter<Guid>("question_id", NpgsqlDbType.Uuid) { TypedValue = submission.QuestionId });
            insertCmd.Parameters.Add(new NpgsqlParameter("question_item_id", NpgsqlDbType.Uuid)
            {
                Value = submission.QuestionItemId.HasValue ? submission.QuestionItemId.Value : DBNull.Value
            });
            insertCmd.Parameters.Add(new NpgsqlParameter<string>("input_modality", NpgsqlDbType.Varchar)
            {
                TypedValue = string.IsNullOrWhiteSpace(submission.InputModality) ? "VOICE" : submission.InputModality
            });
            insertCmd.Parameters.Add(new NpgsqlParameter<bool>("is_follow_up", NpgsqlDbType.Boolean) { TypedValue = submission.IsFollowUp });
            insertCmd.Parameters.Add(new NpgsqlParameter("parent_submission_id", NpgsqlDbType.Uuid)
            {
                Value = submission.ParentSubmissionId.HasValue ? submission.ParentSubmissionId.Value : DBNull.Value
            });
            insertCmd.Parameters.Add(new NpgsqlParameter<int>("follow_up_index", NpgsqlDbType.Integer) { TypedValue = submission.FollowUpIndex });
            insertCmd.Parameters.Add(new NpgsqlParameter<string>("transcript", NpgsqlDbType.Text) { TypedValue = submission.Transcript });
            insertCmd.Parameters.Add(new NpgsqlParameter("cloze_audio", NpgsqlDbType.Bytea)
            {
                Value = (object?)submission.ClozeAudio ?? DBNull.Value
            });
            insertCmd.Parameters.Add(new NpgsqlParameter<string>("status", NpgsqlDbType.Varchar) { TypedValue = submission.Status });
            var submittedAtUtc = submission.SubmittedAt.Kind switch
            {
                DateTimeKind.Utc => submission.SubmittedAt,
                DateTimeKind.Local => submission.SubmittedAt.ToUniversalTime(),
                _ => DateTime.SpecifyKind(submission.SubmittedAt, DateTimeKind.Utc)
            };
            insertCmd.Parameters.Add(new NpgsqlParameter<DateTime>("submitted_at", NpgsqlDbType.TimestampTz) { TypedValue = submittedAtUtc });
            insertCmd.Parameters.Add(new NpgsqlParameter<Guid>("participant_id", NpgsqlDbType.Uuid) { TypedValue = participant.Id });
            batch.BatchCommands.Add(insertCmd);

            NpgsqlBatchCommand? updateCmd = null;
            if (updatedParticipantStatus is not null)
            {
                updateCmd = new NpgsqlBatchCommand(UpdateParticipantStatusGuardedSql);
                updateCmd.Parameters.Add(new NpgsqlParameter<string>("participant_status", NpgsqlDbType.Varchar) { TypedValue = updatedParticipantStatus });
                updateCmd.Parameters.Add(new NpgsqlParameter<Guid>("participant_id", NpgsqlDbType.Uuid) { TypedValue = participant.Id });
                updateCmd.Parameters.Add(new NpgsqlParameter<Guid>("student_id", NpgsqlDbType.Uuid) { TypedValue = submission.StudentId });
                updateCmd.Parameters.Add(new NpgsqlParameter<Guid>("shift_id", NpgsqlDbType.Uuid) { TypedValue = submission.ShiftId });
                batch.BatchCommands.Add(updateCmd);
            }

            await batch.ExecuteNonQueryAsync(cancellationToken);
            if (insertCmd.RecordsAffected != 1 || (updateCmd is not null && updateCmd.RecordsAffected != 1))
            {
                throw new OneWayLockException("Không thể sửa hoặc xóa in-class exam grade aggregate vì điểm thi đã được khóa một chiều.");
            }

            if (updatedParticipantStatus is not null)
            {
                participant.Status = updatedParticipantStatus;
            }

            return;
        }

        InClassExamSubmissions.Add(submission);
        if (updatedParticipantStatus is not null)
        {
            var trackedParticipant = ChangeTracker.Entries<InClassShiftParticipant>()
                .FirstOrDefault(e => e.Entity.Id == participant.Id)?.Entity;
            if (trackedParticipant is not null)
            {
                trackedParticipant.Status = updatedParticipantStatus;
            }
            else
            {
                if (Entry(participant).State == EntityState.Detached)
                {
                    Attach(participant);
                }

                participant.Status = updatedParticipantStatus;
            }
        }

        await SaveChangesAsync(cancellationToken);
    }

    public Task<T> ExecuteClassEnrollmentAsync<T>(Guid classId, Func<CancellationToken, Task<T>> enrollment,
        CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:class:enrollment:{classId:N}", enrollment, cancellationToken);

    public Task<T> ExecuteInClassJoinAsync<T>(Guid shiftId, Func<CancellationToken, Task<T>> join,
        CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:in-class:join:{shiftId:N}", join, cancellationToken, shiftId);

    public Task<T> ExecuteInClassSubmissionAsync<T>(Guid shiftId, Guid studentId,
        Func<CancellationToken, Task<T>> submit, CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync(SubmissionKey(shiftId, studentId), submit, cancellationToken);

    public Task<T> ExecuteMockExamGradingAsync<T>(Guid sessionId,
        Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:mock-exam:grading:{sessionId:N}", action, cancellationToken);

    public Task<T> ExecutePracticeSessionMutationAsync<T>(Guid sessionId,
        Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:practice:session:{sessionId:N}", action, cancellationToken);

    public Task<T> ExecuteLivePracticeStartAsync<T>(Guid studentId,
        Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default) =>
        ExecuteTransactionLockAsync($"oes:practice:live-start:{studentId:N}", action, cancellationToken);

    public async Task<int> ReapExpiredLiveSessionsAtomicAsync(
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
        var graceTotal = clamped + 120;
        var cutoff = normalizedUtcNow.AddSeconds(-graceTotal);

        if (Database.IsRelational())
        {
            return await PracticeSessions
                .Where(s => s.StudentId == studentId
                            && s.PracticeMode == "live_voice"
                            && s.Status == "in_progress"
                            && s.StartedAt < cutoff)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(s => s.Status, "timed_out")
                        .SetProperty(s => s.CompletedAt, normalizedUtcNow)
                        .SetProperty(s => s.LastActivityAt, normalizedUtcNow)
                        .SetProperty(s => s.LiveTerminationReason, "time_limit_reached")
                        .SetProperty(s => s.LiveDurationSeconds, s => s.LiveDurationSeconds ?? clamped),
                    cancellationToken);
        }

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

    public async Task<bool> TryReapLiveSessionAtomicAsync(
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
        var graceTotal = clamped + 120;
        var cutoff = normalizedUtcNow.AddSeconds(-graceTotal);

        if (Database.IsRelational())
        {
            var affected = await PracticeSessions
                .Where(s => s.Id == sessionId
                            && s.PracticeMode == "live_voice"
                            && s.Status == "in_progress"
                            && s.StartedAt < cutoff)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(s => s.Status, "timed_out")
                        .SetProperty(s => s.CompletedAt, normalizedUtcNow)
                        .SetProperty(s => s.LastActivityAt, normalizedUtcNow)
                        .SetProperty(s => s.LiveTerminationReason, "time_limit_reached")
                        .SetProperty(s => s.LiveDurationSeconds, s => s.LiveDurationSeconds ?? clamped),
                    cancellationToken);
            return affected > 0;
        }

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

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<Guid, SemaphoreSlim> InMemoryUserAuthLocks = new();

    public Task<T> ExecuteUserAuthMutationAsync<T>(Guid userId,
        Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default)
    {
        if (userId == Guid.Empty)
        {
            return action(cancellationToken);
        }

        if (!Database.IsRelational())
        {
            return ExecuteInMemoryUserAuthLockAsync(userId, action, cancellationToken);
        }

        if (Database.CurrentTransaction is not null)
        {
            return ExecuteWithinCurrentTransactionUserAuthLockAsync(userId, action, cancellationToken);
        }

        return ExecuteTransactionLockAsync($"oes:user:auth:{userId:N}", action, cancellationToken);
    }

    public async Task<IAsyncDisposable?> AcquireUserAuthLockScopeAsync(Guid userId, CancellationToken cancellationToken = default)
    {
        if (userId == Guid.Empty)
        {
            return null;
        }

        if (!Database.IsRelational())
        {
            var sem = InMemoryUserAuthLocks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));
            await sem.WaitAsync(cancellationToken);
            return new InMemorySemaphoreReleaser(sem);
        }

        await Database.ExecuteSqlRawAsync(
            "SELECT pg_advisory_xact_lock(hashtextextended({0}, 0))",
            [$"oes:user:auth:{userId:N}"],
            cancellationToken);
        return null;
    }

    private async Task<T> ExecuteWithinCurrentTransactionUserAuthLockAsync<T>(
        Guid userId,
        Func<CancellationToken, Task<T>> action,
        CancellationToken cancellationToken)
    {
        await Database.ExecuteSqlRawAsync(
            "SELECT pg_advisory_xact_lock(hashtextextended({0}, 0))",
            [$"oes:user:auth:{userId:N}"],
            cancellationToken);
        return await action(cancellationToken);
    }

    private static async Task<T> ExecuteInMemoryUserAuthLockAsync<T>(
        Guid userId,
        Func<CancellationToken, Task<T>> action,
        CancellationToken cancellationToken)
    {
        var sem = InMemoryUserAuthLocks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));
        await sem.WaitAsync(cancellationToken);
        try
        {
            return await action(cancellationToken);
        }
        finally
        {
            sem.Release();
        }
    }

    private sealed class InMemorySemaphoreReleaser(SemaphoreSlim semaphore) : IAsyncDisposable
    {
        private bool _disposed;

        public ValueTask DisposeAsync()
        {
            if (!_disposed)
            {
                semaphore.Release();
                _disposed = true;
            }

            return ValueTask.CompletedTask;
        }
    }

    public virtual Task<T> ExecuteAdminPrivilegeMutationAsync<T>(
        Func<CancellationToken, Task<T>> mutation,
        CancellationToken cancellationToken = default)
    {
        if (!Database.IsNpgsql())
        {
            return mutation(cancellationToken);
        }

        return ExecuteTransactionLockAsync("admin-privilege-mutation", mutation, cancellationToken);
    }

    private async Task<T> ExecuteTransactionLockAsync<T>(string key, Func<CancellationToken, Task<T>> mutation,
        CancellationToken cancellationToken, Guid? joiningShiftId = null)
    {
        if (!Database.IsRelational())
        {
            return await mutation(cancellationToken);
        }

        return await ExecuteMutationTransactionAsync(async ct =>
        {
            // Transaction-scoped locks cannot survive a lost connection. The execution strategy retries the
            // complete transaction and reacquires the lock before rerunning any database mutation.
            await Database.ExecuteSqlRawAsync(
                "SELECT pg_advisory_xact_lock(hashtextextended({0}, 0))",
                [key],
                ct);

            if (joiningShiftId.HasValue)
                await LockShiftRowAsync(joiningShiftId.Value, false, ct);

            return await mutation(ct);
        }, cancellationToken);
    }

    private async Task<T> ExecuteMutationTransactionAsync<T>(
        Func<CancellationToken, Task<T>> mutation, CancellationToken cancellationToken)
    {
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

            var result = await mutation(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }
}
