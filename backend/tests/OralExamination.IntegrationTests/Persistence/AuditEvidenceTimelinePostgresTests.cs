using FluentAssertions;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class AuditEvidenceTimelinePostgresTests(PostgresFixture fixture)
{
    [Fact]
    public async Task GetAuditEvidence_OnPostgres16_AsSplitQueryWithAntiCheatLogsAndJsonbTimestamps_ReturnsAllFourKindsAndDisjointPartitioning()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid shiftId;
        Guid lecturerId;
        Guid criterion1Id;
        Guid q1MainId;
        Guid q1FollowUpId;
        Guid q2WritingId;

        var baseUtc = new DateTime(2026, 11, 14, 2, 0, 0, DateTimeKind.Utc);

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            lecturerId = academic.Lecturer.Id;

            var criterion1 = new RubricCriterion
            {
                RubricId = academic.Rubric.Id,
                CriterionName = "Tính nguyên tử ACID",
                MaxScore = 5.0m,
                Weight = 0.5m,
                OrderIndex = 1
            };
            var criterion2 = new RubricCriterion
            {
                RubricId = academic.Rubric.Id,
                CriterionName = "Xử lý xung đột đồng thời",
                MaxScore = 5.0m,
                Weight = 0.5m,
                OrderIndex = 2
            };

            var oralType = new CourseQuestionType
            {
                CourseId = academic.Course.Id,
                Code = "ORAL",
                Name = "Vấn đáp",
                ArchetypeCode = QuestionArchetype.OralStandard,
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = academic.Lecturer.Id
            };
            var writingType = new CourseQuestionType
            {
                CourseId = academic.Course.Id,
                Code = "WRITING",
                Name = "Tự luận viết",
                ArchetypeCode = QuestionArchetype.TextWriting,
                DisplayOrder = 2,
                IsActive = true,
                CreatedBy = academic.Lecturer.Id
            };

            var structure = new ExamStructure
            {
                CourseId = academic.Course.Id,
                Name = "Phase 2 PG16 Structure",
                StructureKind = ExamStructureKind.Official,
                Version = 1,
                TotalQuestions = 2,
                DurationMinutes = 30,
                CreatedBy = academic.Lecturer.Id,
                IsActive = true
            };
            var section = new ExamStructureSection
            {
                Structure = structure,
                OrderIndex = 1,
                Title = "Phần 1",
                DurationMinutes = 30
            };
            var slot1 = new ExamStructureSlot
            {
                Section = section,
                Structure = structure,
                SlotOrderInSection = 1,
                GlobalOrderIndex = 1,
                QuestionType = oralType,
                CloId = academic.Clo.Id,
                Difficulty = QuestionDifficulty.Medium,
                BloomLevel = BloomLevel.Understand,
                MaxPoints = 5.00m,
                GradingMode = SlotGradingMode.TranscriptRubric,
                InputMode = ExamInputMode.VoiceWithTranscriptEdit,
                TranscriptBufferSeconds = 60,
                HasFollowUp = true,
                MaxFollowUpQuestions = 1
            };
            var slot2 = new ExamStructureSlot
            {
                Section = section,
                Structure = structure,
                SlotOrderInSection = 2,
                GlobalOrderIndex = 2,
                QuestionType = writingType,
                CloId = academic.Clo.Id,
                Difficulty = QuestionDifficulty.Medium,
                BloomLevel = BloomLevel.Apply,
                MaxPoints = 5.00m,
                GradingMode = SlotGradingMode.TextRubric,
                InputMode = ExamInputMode.VoiceWithTranscriptEdit,
                TranscriptBufferSeconds = 60,
                HasFollowUp = false,
                MaxFollowUpQuestions = 0
            };

            var oralQuestion = new ExamQuestion
            {
                CourseId = academic.Course.Id,
                RubricId = academic.Rubric.Id,
                CloId = academic.Clo.Id,
                QuestionType = oralType,
                Structure = structure,
                Title = "ACID & MVCC",
                Content = "Trình bày tính nguyên tử ACID và cơ chế xử lý xung đột đồng thời."
            };
            var writingQuestion = new ExamQuestion
            {
                CourseId = academic.Course.Id,
                RubricId = academic.Rubric.Id,
                CloId = academic.Clo.Id,
                QuestionType = writingType,
                Structure = structure,
                Title = "B-Tree Index",
                Content = "Phân tích ưu điểm của B-Tree index khi truy vấn theo phạm vi."
            };

            var examSet = new ExamSet
            {
                CourseId = academic.Course.Id,
                Structure = structure,
                SetCode = "PG16-TL-01",
                Status = ExamSetStatus.Official,
                IsActive = true
            };
            var session = new OfficialExamSession
            {
                CourseId = academic.Course.Id,
                SemesterId = academic.Course.SemesterId,
                ExamStructure = structure,
                Title = "PG16 Timeline Audit Session",
                ExamDate = new DateOnly(2026, 11, 14)
            };
            var sessionSet = new OfficialExamSessionSet
            {
                Session = session,
                SemesterId = academic.Course.SemesterId,
                CourseId = academic.Course.Id,
                ExamSet = examSet,
                Structure = structure,
                SourceType = SessionSetSourceType.NewAuthored,
                HandedOverBy = academic.Lecturer.Id,
                HandedOverAt = baseUtc.AddHours(-1)
            };
            var candidate = new OfficialExamCandidate
            {
                Session = session,
                StudentId = academic.Student.Id,
                ImportedBy = academic.Lecturer.Id,
                ImportedAt = baseUtc.AddHours(-1)
            };
            var shift = new RealExamSessionShift
            {
                Session = session,
                ShiftName = "PG16 Audit Shift",
                RoomLab = "LAB-PG16",
                StartTime = baseUtc.AddMinutes(-5),
                EndTime = baseUtc.AddMinutes(55),
                ExaminerUserId = academic.Lecturer.Id
            };
            var ticket = new StudentExamTicket
            {
                Shift = shift,
                StudentId = academic.Student.Id,
                Candidate = candidate,
                SessionSet = sessionSet,
                SeatNumber = 1,
                IpAddress = "127.0.0.1",
                Status = ExamTicketStatus.AiGraded,
                IsLocked = false,
                ExamStartedAt = baseUtc,
                SubmittedAt = baseUtc.AddSeconds(130)
            };

            var q1Main = new ExamQuestionSubmission
            {
                Ticket = ticket,
                ExamQuestion = oralQuestion,
                IsFollowUp = false,
                AudioR2Url = "https://r2.oralexam.test/pg16-q1.webm",
                AudioHashSha256 = new string('1', 64),
                GradingStatus = "ai_graded",
                TimeSpentSeconds = 45,
                SubmittedAt = baseUtc.AddSeconds(45),
                AiScore = 7.5m,
                FinalScore = 7.5m,
                TranscriptWhisper = "Transaction trong PostgreSQL đảm bảo tính nguyên tử atomicity và nhất quán consistency. Khi xảy ra xung đột đồng thời thì hệ thống dùng MVCC hoặc khóa hàng.",
                TimestampsWhisper = "{\"segments\":[{\"start\":0.0,\"end\":6.0,\"text\":\"Transaction trong PostgreSQL đảm bảo tính nguyên tử atomicity và nhất quán consistency.\",\"avg_logprob\":-0.18,\"no_speech_prob\":0.04},{\"start\":16.5,\"end\":24.0,\"text\":\"Khi xảy ra xung đột đồng thời thì hệ thống dùng MVCC hoặc khóa hàng.\",\"avg_logprob\":-1.35,\"no_speech_prob\":0.82}]}"
            };

            var q1FollowUp = new ExamQuestionSubmission
            {
                Ticket = ticket,
                ExamQuestion = oralQuestion,
                IsFollowUp = true,
                ParentSubmission = q1Main,
                FollowUpIndex = 1,
                FollowUpPrompt = "Giải thích isolation Serializable.",
                AudioR2Url = "https://r2.oralexam.test/pg16-q1-fu.webm",
                AudioHashSha256 = new string('2', 64),
                GradingStatus = "ai_graded",
                TimeSpentSeconds = 40,
                SubmittedAt = baseUtc.AddSeconds(85),
                AiScore = 8.0m,
                FinalScore = 8.0m,
                TranscriptWhisper = "Serializable ngăn chặn phantom read bằng predicate locking.",
                TimestampsWhisper = "{\"segments\":[{\"start\":0.0,\"end\":18.0,\"text\":\"Serializable ngăn chặn phantom read bằng predicate locking.\",\"avg_logprob\":-0.2,\"no_speech_prob\":0.05}]}"
            };

            var q2Writing = new ExamQuestionSubmission
            {
                Ticket = ticket,
                ExamQuestion = writingQuestion,
                IsFollowUp = false,
                AudioR2Url = null,
                AudioObjectKey = null,
                TimestampsWhisper = null,
                WrittenAnswerText = "B-Tree index hỗ trợ tìm kiếm theo phạm vi hiệu quả.",
                GradingStatus = "ai_graded",
                TimeSpentSeconds = 45,
                SubmittedAt = baseUtc.AddSeconds(130),
                AiScore = 8.5m,
                FinalScore = 8.5m
            };

            var q1Eval = new AiEvaluation
            {
                AnswerType = "exam",
                ExamSubmission = q1Main,
                TotalScore = 7.5m,
                ConfidenceScore = 0.85m,
                EvaluatedAt = baseUtc.AddSeconds(50),
                Details =
                [
                    new AiEvaluationDetail
                    {
                        Criterion = criterion1,
                        Score = 4.5m,
                        Comment = "[EVIDENCE]: \"tính nguyên tử atomicity và nhất quán consistency\" — Nêu đúng bản chất ACID."
                    }
                ]
            };

            var logQ1 = new ExamAntiCheatLog
            {
                Ticket = ticket,
                Shift = shift,
                StudentId = academic.Student.Id,
                EventType = "window_blur",
                Severity = AntiCheatSeverity.High,
                Details = "Chuyển cửa sổ trong câu 1",
                OccurredAt = baseUtc.AddSeconds(12)
            };
            var logFu = new ExamAntiCheatLog
            {
                Ticket = ticket,
                Shift = shift,
                StudentId = academic.Student.Id,
                EventType = "tab_switch",
                Severity = AntiCheatSeverity.Medium,
                Details = "Chuyển tab trong câu follow-up",
                OccurredAt = baseUtc.AddSeconds(60)
            };
            var logWriting = new ExamAntiCheatLog
            {
                Ticket = ticket,
                Shift = shift,
                StudentId = academic.Student.Id,
                EventType = "clipboard_paste",
                Severity = AntiCheatSeverity.High,
                Details = "Dán nội dung trong câu tự luận",
                OccurredAt = baseUtc.AddSeconds(105)
            };

            seed.AddRange(
                criterion1,
                criterion2,
                oralType,
                writingType,
                structure,
                section,
                slot1,
                slot2,
                oralQuestion,
                writingQuestion,
                examSet,
                session,
                sessionSet,
                candidate,
                shift,
                ticket,
                new ExamSetQuestion { ExamSet = examSet, ExamQuestion = oralQuestion, StructureSlot = slot1, OrderIndex = 1 },
                new ExamSetQuestion { ExamSet = examSet, ExamQuestion = writingQuestion, StructureSlot = slot2, OrderIndex = 2 },
                q1Main,
                q1FollowUp,
                q2Writing,
                q1Eval,
                logQ1,
                logFu,
                logWriting);

            await seed.SaveChangesAsync();

            shiftId = shift.Id;
            criterion1Id = criterion1.Id;
            q1MainId = q1Main.Id;
            q1FollowUpId = q1FollowUp.Id;
            q2WritingId = q2Writing.Id;
        }

        await using var queryContext = database.CreateContext();
        var result = await new GetAuditEvidenceQueryHandler(queryContext)
            .Handle(new GetAuditEvidenceQuery(shiftId, lecturerId), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Should().ContainSingle();

        var item = result.Value![0];
        item.SeatNumber.Should().Be(1);
        item.MainSubmissions.Should().NotBeNull();
        item.FollowUpItems.Should().NotBeNull();

        var q1Dto = item.MainSubmissions!.Single(s => s.SubmissionId == q1MainId);
        q1Dto.TimelineMarkers.Should().Contain(m =>
            m.Kind == EvidenceTimelineMarkerKind.RubricMatch
            && m.CriterionId == criterion1Id
            && Math.Abs(m.StartSec - 0.0) < 0.25
            && Math.Abs(m.EndSec - 6.0) < 0.25);

        q1Dto.TimelineMarkers.Should().Contain(m =>
            m.Kind == EvidenceTimelineMarkerKind.SilenceGap
            && Math.Abs(m.StartSec - 6.0) < 0.25
            && Math.Abs(m.EndSec - 16.5) < 0.25
            && m.Severity == "medium");

        q1Dto.TimelineMarkers.Should().Contain(m =>
            m.Kind == EvidenceTimelineMarkerKind.Suspicious
            && Math.Abs(m.StartSec - 16.5) < 0.25
            && Math.Abs(m.EndSec - 24.0) < 0.25);

        var q1AntiCheat = q1Dto.TimelineMarkers
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.AntiCheat)
            .ToList();
        q1AntiCheat.Should().ContainSingle();
        q1AntiCheat[0].EventType.Should().Be("window_blur");

        var followUpDto = item.FollowUpItems!.Single(f => f.SubmissionId == q1FollowUpId);
        var fuAntiCheat = followUpDto.TimelineMarkers
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.AntiCheat)
            .ToList();
        fuAntiCheat.Should().ContainSingle();
        fuAntiCheat[0].EventType.Should().Be("tab_switch");

        var q2Dto = item.MainSubmissions!.Single(s => s.SubmissionId == q2WritingId);
        q2Dto.TimelineMarkers.Should().BeEmpty();
    }

    [Fact]
    public async Task GetAppealEvidence_OnPostgres16_ForLockedTicketWithJsonbArrayTimestamps_ReturnsConsistentTimelineMarkers()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid appealId;
        Guid appealLecturerId;
        Guid criterionId;

        var baseUtc = new DateTime(2026, 11, 14, 4, 0, 0, DateTimeKind.Utc);

        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed, locked: false);

            var criterion = new RubricCriterion
            {
                RubricId = data.Academic.Rubric.Id,
                CriterionName = "Giải thích Transaction",
                MaxScore = 10.0m,
                Weight = 1.0m,
                OrderIndex = 1
            };

            data.Ticket.ExamStartedAt = baseUtc;
            data.Ticket.SubmittedAt = baseUtc.AddSeconds(50);
            data.Ticket.Status = ExamTicketStatus.AiGraded;

            var submission = new ExamQuestionSubmission
            {
                TicketId = data.Ticket.Id,
                ExamQuestionId = data.Question.Id,
                AudioR2Url = "https://r2.oralexam.test/pg16-appeal.webm",
                AudioHashSha256 = new string('3', 64),
                TranscriptWhisper = "Transaction đảm bảo nguyên tử và rollback khi gặp lỗi. Cơ chế WAL ghi log trước khi cập nhật bảng dữ liệu.",
                TimestampsWhisper = "[{\"start\":0.0,\"end\":12.5,\"text\":\"Transaction đảm bảo nguyên tử và rollback khi gặp lỗi.\"},{\"start\":28.5,\"end\":40.0,\"text\":\"Cơ chế WAL ghi log trước khi cập nhật bảng dữ liệu.\"}]",
                TimeSpentSeconds = 50,
                AiScore = 6.5m,
                FinalScore = 6.5m,
                GradingStatus = "audited",
                IsSuspicious = true,
                SuspiciousReason = "Phát hiện tạp âm nền bất thường",
                SubmittedAt = baseUtc.AddSeconds(50)
            };

            var evaluation = new AiEvaluation
            {
                AnswerType = "exam",
                ExamSubmission = submission,
                TotalScore = 6.5m,
                ConfidenceScore = 0.61m,
                EvaluatedAt = baseUtc.AddSeconds(55),
                Details =
                [
                    new AiEvaluationDetail
                    {
                        Criterion = criterion,
                        Score = 6.5m,
                        Comment = "[EVIDENCE]: \"đảm bảo nguyên tử và rollback\" — Trả lời đúng phần đầu."
                    }
                ]
            };

            var antiCheatLog = new ExamAntiCheatLog
            {
                TicketId = data.Ticket.Id,
                ShiftId = data.Ticket.ShiftId,
                StudentId = data.Academic.Student.Id,
                EventType = "window_blur",
                Severity = AntiCheatSeverity.High,
                Details = "Rời cửa sổ Kiosk trong lúc thi",
                OccurredAt = baseUtc.AddSeconds(20)
            };

            seed.AddRange(criterion, submission, evaluation, antiCheatLog);
            await seed.SaveChangesAsync();

            var appealLecturer = new User
            {
                Email = $"{Guid.NewGuid():N}@appeal-lecturer.example.test",
                FullName = "Independent Appeal Lecturer",
                Role = UserRole.Lecturer,
                IsActive = true
            };

            data.Ticket.Status = ExamTicketStatus.Locked;
            data.Ticket.IsLocked = true;
            data.Ticket.GradesPublishedAt = baseUtc.AddMinutes(5);

            var lecturerAudit = new LecturerAudit
            {
                TicketId = data.Ticket.Id,
                LecturerId = data.Academic.Lecturer.Id,
                OriginalAiScore = 6.5m,
                AuditedScore = 6.5m,
                OverrideReason = "Chốt điểm hậu kiểm ban đầu.",
                IsLocked = true
            };

            var appeal = new AppealRequest
            {
                TicketId = data.Ticket.Id,
                StudentId = data.Academic.Student.Id,
                SessionId = data.Ticket.Shift.SessionId,
                SubmissionId = submission.Id,
                Reason = "Đề nghị chấm lại đoạn đầu.",
                Status = AppealStatus.AssignedToLecturer,
                AssignedTo = appealLecturer.Id,
                OriginalScore = 6.5m,
                CreatedAt = baseUtc.AddMinutes(10),
                UpdatedAt = baseUtc.AddMinutes(10)
            };

            seed.AddRange(appealLecturer, lecturerAudit, appeal);
            await seed.SaveChangesAsync();

            appealId = appeal.Id;
            appealLecturerId = appealLecturer.Id;
            criterionId = criterion.Id;
        }

        await using var queryContext = database.CreateContext();
        var result = await new GetAppealEvidenceQueryHandler(queryContext)
            .Handle(new GetAppealEvidenceQuery(appealId, appealLecturerId), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Should().NotBeNull();

        var dto = result.Value!;
        dto.IsLocked.Should().BeTrue();
        dto.TimelineMarkers.Should().Contain(m =>
            m.Kind == EvidenceTimelineMarkerKind.RubricMatch
            && m.CriterionId == criterionId);

        dto.TimelineMarkers.Should().Contain(m =>
            m.Kind == EvidenceTimelineMarkerKind.SilenceGap
            && m.Severity == "high"
            && Math.Abs(m.StartSec - 12.5) < 0.25
            && Math.Abs(m.EndSec - 28.5) < 0.25);

        dto.TimelineMarkers.Should().Contain(m =>
            m.Kind == EvidenceTimelineMarkerKind.Suspicious
            && (m.Label.Contains("tạp âm nền", StringComparison.OrdinalIgnoreCase)
                || (m.Quote != null && m.Quote.Contains("tạp âm nền", StringComparison.OrdinalIgnoreCase))));

        dto.TimelineMarkers.Should().Contain(m =>
            m.Kind == EvidenceTimelineMarkerKind.AntiCheat
            && m.EventType == "window_blur");

        dto.MainSubmissions.Should().ContainSingle();
        dto.MainSubmissions![0].TimelineMarkers.Should().BeEquivalentTo(dto.TimelineMarkers);
    }
}
