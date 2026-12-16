using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.Notifications;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class OfficialExamDataResetPostgresTests(PostgresFixture fixture)
{
    [Fact]
    public async Task Reset_PreservesNonOfficialAiEvaluationsAndSampleData_DeletesMf04DataAndOrphans_AndWritesAtomicAuditLog()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid adminId;
        Guid mf01EvalId;
        Guid mf01DetailId;
        Guid bankQuestionId;
        Guid sampleSetId;
        Guid sampleCopyQuestionId;
        Guid detachedCopyId;
        Guid inlineManualId;
        Guid inlineRubricId;
        Guid keptNotificationId;

        await using (var seed = database.CreateContext())
        {
            var official = await TestData.OfficialAsync(seed);
            official.Ticket.Shift.Status = "completed";

            var admin = new User
            {
                Email = $"admin-reset-{Guid.NewGuid():N}@example.test",
                FullName = "Admin Reset",
                Role = UserRole.Admin,
                IsActive = true
            };
            seed.Users.Add(admin);
            adminId = admin.Id;
            bankQuestionId = official.Question.Id;

            var criterion = new RubricCriterion
            {
                RubricId = official.Academic.Rubric.Id,
                CriterionName = "Độ chính xác",
                MaxScore = 10.0m,
                Weight = 1.0m,
                OrderIndex = 1
            };
            seed.RubricCriteria.Add(criterion);

            // 1. MF-01 Practice AI evaluation + detail (PHẢI ĐƯỢC GIỮ NGUYÊN 100%)
            var practiceQuestion = new PracticeQuestion
            {
                CourseId = official.Academic.Course.Id,
                CloId = official.Academic.Clo.Id,
                RubricId = official.Academic.Rubric.Id,
                Title = "Practice Q",
                Content = "Practice Content",
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            var practiceSession = new PracticeSession
            {
                StudentId = official.Academic.Student.Id,
                CourseId = official.Academic.Course.Id,
                PracticeMode = "per_question",
                Status = "completed"
            };
            var practiceAnswer = new PracticeAnswer
            {
                Session = practiceSession,
                Question = practiceQuestion,
                StudentId = official.Academic.Student.Id,
                AnswerText = "Practice transcript"
            };
            var mf01Eval = new AiEvaluation
            {
                AnswerType = "practice",
                StudentId = official.Academic.Student.Id,
                PracticeAnswer = practiceAnswer,
                TotalScore = 8.5m,
                Feedback = "Good practice answer"
            };
            var mf01Detail = new AiEvaluationDetail
            {
                Evaluation = mf01Eval,
                Criterion = criterion,
                Score = 8.5m,
                Comment = "Accurate"
            };
            seed.AddRange(practiceQuestion, practiceSession, practiceAnswer, mf01Eval, mf01Detail);
            mf01EvalId = mf01Eval.Id;
            mf01DetailId = mf01Detail.Id;

            // 2. MF-04 Official Exam submissions (cha + follow-up) + AI evaluation + detail (PHẢI BỊ XÓA)
            var parentSub = new ExamQuestionSubmission
            {
                TicketId = official.Ticket.Id,
                ExamQuestionId = official.Question.Id,
                IsFollowUp = false,
                FollowUpIndex = 0,
                TranscriptWhisper = "Official answer",
                GradingStatus = "ai_graded"
            };
            var followUpSub = new ExamQuestionSubmission
            {
                TicketId = official.Ticket.Id,
                ExamQuestionId = official.Question.Id,
                IsFollowUp = true,
                FollowUpIndex = 1,
                FollowUpPrompt = "Explain the ACID trade-off in more detail.",
                ParentSubmission = parentSub,
                TranscriptWhisper = "Follow-up answer",
                GradingStatus = "ai_graded"
            };
            var mf04Eval = new AiEvaluation
            {
                AnswerType = "exam",
                StudentId = official.Academic.Student.Id,
                ExamSubmission = parentSub,
                TotalScore = 9.0m,
                Feedback = "Official AI eval"
            };
            var mf04Detail = new AiEvaluationDetail
            {
                Evaluation = mf04Eval,
                Criterion = criterion,
                Score = 9.0m,
                Comment = "Official criterion"
            };
            seed.AddRange(parentSub, followUpSub, mf04Eval, mf04Detail);

            // 3. Đề mẫu (is_sample_set = TRUE) + paper copy của Đề mẫu (PHẢI ĐƯỢC GIỮ NGUYÊN)
            var sampleCopy = new ExamQuestion
            {
                CourseId = official.Academic.Course.Id,
                CloId = official.Academic.Clo.Id,
                QuestionTypeId = official.Question.QuestionTypeId,
                RubricId = official.Academic.Rubric.Id,
                Title = "Sample Copy",
                Content = "Sample Content",
                IsPaperCopy = true,
                OriginQuestionId = official.Question.Id,
                IsActive = true
            };
            var sampleSet = new ExamSet
            {
                CourseId = official.Academic.Course.Id,
                StructureId = official.Question.StructureId!.Value,
                SetCode = "SAMPLE-KEEP-01",
                Status = ExamSetStatus.Official,
                IsSampleSet = true,
                IsActive = true
            };
            seed.AddRange(sampleCopy, sampleSet,
                new ExamSetQuestion { ExamSet = sampleSet, ExamQuestion = sampleCopy, SourceQuestionId = official.Question.Id, OrderIndex = 1 });
            sampleSetId = sampleSet.Id;
            sampleCopyQuestionId = sampleCopy.Id;

            // 4. Bản sao mồ côi đã bị gỡ khỏi exam_set_questions + câu tạo tay inline PENDING_CURATION + rubric riêng (PHẢI BỊ XÓA)
            var detachedCopy = new ExamQuestion
            {
                CourseId = official.Academic.Course.Id,
                CloId = official.Academic.Clo.Id,
                QuestionTypeId = official.Question.QuestionTypeId,
                RubricId = official.Academic.Rubric.Id,
                Title = "Detached Paper Copy",
                Content = "Detached",
                IsPaperCopy = true,
                IsActive = false
            };
            var inlineRubric = new Rubric
            {
                CourseId = official.Academic.Course.Id,
                Name = "Inline Orphan Rubric",
                TotalMaxScore = 10.0m
            };
            var inlineManual = new ExamQuestion
            {
                CourseId = official.Academic.Course.Id,
                CloId = official.Academic.Clo.Id,
                QuestionTypeId = official.Question.QuestionTypeId,
                Rubric = inlineRubric,
                Title = "Inline Pending Curation",
                Content = "Inline content",
                IsPaperCopy = false,
                IsActive = false,
                BankCurationStatus = BankCurationStatus.PendingCuration
            };
            var inlineItem = new ExamQuestionItem
            {
                ExamQuestion = inlineManual,
                OrderIndex = 1,
                PromptText = "Sub item",
                InternalWeight = 1.0m
            };
            seed.AddRange(detachedCopy, inlineRubric, inlineManual, inlineItem);
            detachedCopyId = detachedCopy.Id;
            inlineManualId = inlineManual.Id;
            inlineRubricId = inlineRubric.Id;

            // 5. Dead letter queues & Notifications
            seed.DeadLetterQueues.AddRange(
                new DeadLetterQueue { TaskType = "T", PayloadJson = "[]", ErrorMessage = "e", FlowType = "OFFICIAL_EXAM", ManagedByRole = UserRole.ExaminationOfficer },
                new DeadLetterQueue { TaskType = "T", PayloadJson = "[]", ErrorMessage = "e", FlowType = "PRACTICE", ManagedByRole = UserRole.Admin });

            var mf04Notif = WorkflowNotificationFactory.Create(
                official.Academic.Lecturer.Id,
                WorkflowNotificationTypes.ExamPreparationRequested,
                "Yêu cầu chuẩn bị đề",
                "Chi tiết",
                "official_exam_session",
                official.Ticket.Shift.SessionId);
            var appealNotif = WorkflowNotificationFactory.Create(
                official.Academic.Student.Id,
                "APPEAL_SUBMITTED",
                "Phúc khảo",
                "Chi tiết",
                "appeal_requests",
                Guid.NewGuid());
            var keptNotif = WorkflowNotificationFactory.Create(
                official.Academic.Lecturer.Id,
                WorkflowNotificationTypes.QuestionReviewDecided,
                "Duyệt câu hỏi",
                "Giữ lại",
                "question_review_request",
                Guid.NewGuid());
            seed.Notifications.AddRange(mf04Notif, appealNotif, keptNotif);
            keptNotificationId = keptNotif.Id;

            await seed.SaveChangesAsync();
        }

        await using (var context = database.CreateContext())
        {
            var result = await new OfficialExamDataResetService(context).ResetAsync(adminId, CancellationToken.None);
            result.IsSuccess.Should().BeTrue(result.Error);
            result.Value.DeletedRows["dead_letter_queues(OFFICIAL_EXAM)"].Should().Be(1);
            result.Value.DeletedRows["ai_evaluations(OFFICIAL_EXAM)"].Should().Be(1);
            result.Value.DeletedRows["ai_evaluation_details(OFFICIAL_EXAM)"].Should().Be(1);
            result.Value.DeletedRows["notifications(OFFICIAL_EXAM)"].Should().Be(2);
        }

        // MF-01 AI evaluation & details PHẢI còn nguyên 100%, MF-04 AI evaluation bị xóa sạch
        (await database.ScalarAsync<long>($"SELECT count(*) FROM ai_evaluations WHERE id = '{mf01EvalId}'")).Should().Be(1);
        (await database.ScalarAsync<long>($"SELECT count(*) FROM ai_evaluation_details WHERE id = '{mf01DetailId}'")).Should().Be(1);
        (await database.ScalarAsync<long>("SELECT count(*) FROM ai_evaluations WHERE exam_submission_id IS NOT NULL")).Should().Be(0);

        // Ngân hàng câu hỏi, Đề mẫu & Bộ đề OFFICIAL trong Ngân hàng còn nguyên (đã tách assignment_id); bộ đề nháp/chưa duyệt, bản sao mồ côi & câu inline PENDING_CURATION + rubric mồ côi bị xóa
        (await database.ScalarAsync<long>($"SELECT count(*) FROM exam_questions WHERE id = '{bankQuestionId}'")).Should().Be(1);
        (await database.ScalarAsync<long>($"SELECT count(*) FROM exam_sets WHERE id = '{sampleSetId}'")).Should().Be(1);
        (await database.ScalarAsync<long>($"SELECT count(*) FROM exam_questions WHERE id = '{sampleCopyQuestionId}'")).Should().Be(1);
        (await database.ScalarAsync<long>("SELECT count(*) FROM exam_sets WHERE is_sample_set = FALSE AND status = 'OFFICIAL'")).Should().Be(1);
        (await database.ScalarAsync<long>("SELECT count(*) FROM exam_sets WHERE is_sample_set = FALSE AND status = 'OFFICIAL' AND assignment_id IS NOT NULL")).Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM exam_sets WHERE is_sample_set = FALSE AND status <> 'OFFICIAL'")).Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM official_exam_session_sets")).Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM official_exam_sessions")).Should().Be(0);
        (await database.ScalarAsync<long>($"SELECT count(*) FROM exam_questions WHERE id IN ('{detachedCopyId}', '{inlineManualId}')")).Should().Be(0);
        (await database.ScalarAsync<long>($"SELECT count(*) FROM rubrics WHERE id = '{inlineRubricId}'")).Should().Be(0);

        // DLQ & Notifications: chỉ giữ PRACTICE & QUESTION_REVIEW_DECIDED
        (await database.ScalarAsync<long>("SELECT count(*) FROM dead_letter_queues WHERE flow_type = 'OFFICIAL_EXAM'")).Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM dead_letter_queues WHERE flow_type = 'PRACTICE'")).Should().Be(1);
        (await database.ScalarAsync<long>("SELECT count(*) FROM notifications")).Should().Be(1);
        (await database.ScalarAsync<long>($"SELECT count(*) FROM notifications WHERE id = '{keptNotificationId}'")).Should().Be(1);

        // AuditLog được ghi nguyên tử trong cùng transaction reset
        (await database.ScalarAsync<long>($"SELECT count(*) FROM audit_logs WHERE action = 'OFFICIAL_EXAM_DATA_RESET' AND user_id = '{adminId}'")).Should().Be(1);
    }

    [Fact]
    public async Task Reset_BlockedWithConflict409_WhenActiveShiftOrPendingProcessingGradingJobExists()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid adminId;
        Guid shiftId;
        Guid ticketId;
        Guid questionId;

        await using (var seed = database.CreateContext())
        {
            var official = await TestData.OfficialAsync(seed);
            official.Ticket.Shift.Status = "in_progress";

            var admin = new User
            {
                Email = $"admin-block-{Guid.NewGuid():N}@example.test",
                FullName = "Admin Block",
                Role = UserRole.Admin,
                IsActive = true
            };
            seed.Users.Add(admin);
            await seed.SaveChangesAsync();

            adminId = admin.Id;
            shiftId = official.Ticket.ShiftId;
            ticketId = official.Ticket.Id;
            questionId = official.Question.Id;
        }

        // 1. Có ca thi in_progress -> chặn 409 CONFLICT, không xóa dữ liệu và không ghi AuditLog
        await using (var ctx1 = database.CreateContext())
        {
            var blockedByShift = await new OfficialExamDataResetService(ctx1).ResetAsync(adminId, CancellationToken.None);
            blockedByShift.IsSuccess.Should().BeFalse();
            blockedByShift.Error.Should().StartWith("CONFLICT:").And.Contain("OFFICIAL_EXAM_RESET_ACTIVE_SHIFT");
        }

        (await database.ScalarAsync<long>("SELECT count(*) FROM student_exam_tickets")).Should().Be(1);
        (await database.ScalarAsync<long>("SELECT count(*) FROM audit_logs WHERE action = 'OFFICIAL_EXAM_DATA_RESET'")).Should().Be(0);

        // 2. Đóng ca thi nhưng còn grading_jobs ở trạng thái processing -> chặn 409 CONFLICT
        await using (var seedJob = database.CreateContext())
        {
            var shift = await seedJob.RealExamSessionShifts.SingleAsync(s => s.Id == shiftId);
            shift.Status = "completed";
            var sub = new ExamQuestionSubmission
            {
                TicketId = ticketId,
                ExamQuestionId = questionId,
                TranscriptWhisper = "Answer",
                GradingStatus = "pending"
            };
            var job = new GradingJob
            {
                Submission = sub,
                Status = "processing",
                AttemptCount = 1,
                NextAttemptAt = DateTime.UtcNow
            };
            seedJob.AddRange(sub, job);
            await seedJob.SaveChangesAsync();
        }

        await using (var ctx2 = database.CreateContext())
        {
            var blockedByJob = await new OfficialExamDataResetService(ctx2).ResetAsync(adminId, CancellationToken.None);
            blockedByJob.IsSuccess.Should().BeFalse();
            blockedByJob.Error.Should().StartWith("CONFLICT:").And.Contain("OFFICIAL_EXAM_RESET_ACTIVE_GRADING_JOBS");
        }

        (await database.ScalarAsync<long>("SELECT count(*) FROM student_exam_tickets")).Should().Be(1);
        (await database.ScalarAsync<long>("SELECT count(*) FROM grading_jobs")).Should().Be(1);
        (await database.ScalarAsync<long>("SELECT count(*) FROM audit_logs WHERE action = 'OFFICIAL_EXAM_DATA_RESET'")).Should().Be(0);
    }

    [Fact]
    public async Task Reset_Succeeds_WhenNpgsqlRetryingExecutionStrategyIsEnabled()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid adminId;

        await using (var seed = database.CreateContext())
        {
            var official = await TestData.OfficialAsync(seed);
            official.Ticket.Shift.Status = "completed";

            var admin = new User
            {
                Email = $"admin-retry-{Guid.NewGuid():N}@example.test",
                FullName = "Admin Retry Strategy",
                Role = UserRole.Admin,
                IsActive = true
            };
            seed.Users.Add(admin);
            await seed.SaveChangesAsync();
            adminId = admin.Id;
        }

        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseNpgsql(database.ConnectionString, npgsql => npgsql.EnableRetryOnFailure(3, TimeSpan.FromSeconds(5), null))
            .Options;

        await using (var retryContext = new OralExamDbContext(options))
        {
            var result = await new OfficialExamDataResetService(retryContext).ResetAsync(adminId, CancellationToken.None);
            result.IsSuccess.Should().BeTrue(result.Error);
            result.Value.TotalDeletedRows.Should().BeGreaterThan(0);
        }

        (await database.ScalarAsync<long>("SELECT count(*) FROM official_exam_sessions")).Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM student_exam_tickets")).Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM audit_logs WHERE action = 'OFFICIAL_EXAM_DATA_RESET'")).Should().Be(1);
    }
}
