using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Amazon.S3;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;
using OralExamination.Application.Features.Appeals.Commands.ReviewAppealDecision;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.ExportShiftExcel;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;
using OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate;
using OralExamination.Application.Features.Student.DTOs;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Application.Features.Student.Queries.GetStudentDashboard;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Mf04V4GradingPrecisionAndEvidenceTests
{
    private static OralExamDbContext CreateInMemoryDb(string? dbName = null)
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"Mf04V4Grading_{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    [Fact]
    public void ScoreAggregator_ThreeSubItemsEqualWeightOneThird_AllTen_ProducesExact10_00()
    {
        // 3 slots tổng MaxPoints = 3.33 + 3.33 + 3.34 = 10.00; mỗi câu có 3 câu con trọng số bằng nhau (1/3) đều đạt 10.0
        var setQuestions = new List<ExamSetQuestion>();
        var submissions = new List<ExamQuestionSubmission>();
        var slotWeights = new[] { 3.33m, 3.33m, 3.34m };
        var ticketId = Guid.NewGuid();

        for (var qIdx = 0; qIdx < slotWeights.Length; qIdx++)
        {
            var questionId = Guid.NewGuid();
            var item1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = questionId, OrderIndex = 1, PromptText = "Item 1", InternalWeight = 1m / 3m };
            var item2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = questionId, OrderIndex = 2, PromptText = "Item 2", InternalWeight = 1m / 3m };
            var item3 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = questionId, OrderIndex = 3, PromptText = "Item 3", InternalWeight = 1m / 3m };
            var question = new ExamQuestion
            {
                Id = questionId,
                Title = $"Multi Q{qIdx + 1}",
                Content = "Stimulus",
                Items = [item1, item2, item3]
            };

            setQuestions.Add(new ExamSetQuestion
            {
                ExamQuestionId = questionId,
                ExamQuestion = question,
                OrderIndex = qIdx + 1,
                StructureSlot = new ExamStructureSlot { MaxPoints = slotWeights[qIdx] }
            });

            foreach (var item in question.Items)
            {
                submissions.Add(new ExamQuestionSubmission
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticketId,
                    ExamQuestionId = questionId,
                    QuestionItemId = item.Id,
                    QuestionItem = item,
                    ExamQuestion = question,
                    IsFollowUp = false,
                    FollowUpIndex = 0,
                    AiScore = 10.0m,
                    FinalScore = 10.0m,
                    GradingStatus = "ai_graded"
                });
            }
        }

        OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(submissions, setQuestions).Should().Be(10.00m);
        OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(submissions, setQuestions).Should().Be(10.00m);
        OfficialExamScoreAggregator.ComputeTicketAiScore(submissions).Should().Be(10.00m);
        OfficialExamScoreAggregator.ComputeTicketFinalScore(submissions).Should().Be(10.00m);
    }

    [Fact]
    public void ScoreAggregator_SubItemsWeights123_AllTen_Gives10_00_AndUnansweredSubItemCountsAsZero()
    {
        var ticketId = Guid.NewGuid();
        var qMultiId = Guid.NewGuid();
        var item1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMultiId, OrderIndex = 1, PromptText = "P1", InternalWeight = 1.00m };
        var item2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMultiId, OrderIndex = 2, PromptText = "P2", InternalWeight = 2.00m };
        var item3 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMultiId, OrderIndex = 3, PromptText = "P3", InternalWeight = 3.00m };
        var qMulti = new ExamQuestion { Id = qMultiId, Title = "Case Multi", Content = "Case", Items = [item1, item2, item3] };

        var qSingleId = Guid.NewGuid();
        var qSingle = new ExamQuestion { Id = qSingleId, Title = "Single Oral", Content = "Explain SOLID" };

        var setQuestions = new List<ExamSetQuestion>
        {
            new()
            {
                ExamQuestionId = qMultiId,
                ExamQuestion = qMulti,
                OrderIndex = 1,
                StructureSlot = new ExamStructureSlot { MaxPoints = 6.00m }
            },
            new()
            {
                ExamQuestionId = qSingleId,
                ExamQuestion = qSingle,
                OrderIndex = 2,
                StructureSlot = new ExamStructureSlot { MaxPoints = 4.00m }
            }
        };

        // 1. Tất cả câu con trọng số (1, 2, 3) đạt 10.0 và câu đơn đạt 10.0 -> tổng vé tuyệt đối 10.00
        var perfectSubs = new List<ExamQuestionSubmission>
        {
            new() { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qMultiId, QuestionItemId = item1.Id, QuestionItem = item1, ExamQuestion = qMulti, AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded" },
            new() { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qMultiId, QuestionItemId = item2.Id, QuestionItem = item2, ExamQuestion = qMulti, AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded" },
            new() { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qMultiId, QuestionItemId = item3.Id, QuestionItem = item3, ExamQuestion = qMulti, AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded" },
            new() { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qSingleId, ExamQuestion = qSingle, AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded" }
        };

        OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(perfectSubs, setQuestions).Should().Be(10.00m);
        OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(perfectSubs, setQuestions).Should().Be(10.00m);

        // 2. Bỏ trống câu con #3 (weight = 3), câu con #1 có follow-up nâng điểm (6 -> 9), câu con #2 main = 8 > follow-up 5 -> effective = 8
        // raw(qMulti) = (9*1 + 8*2 + 0*3) / 6 = 25/6 = 4.166666... (KHÔNG làm tròn trung gian!)
        // weighted(qMulti) = (25/6) * 6.00 / 10 = 2.50 EXACT; weighted(qSingle) = 10 * 4.00 / 10 = 4.00 -> Total = 6.50 EXACT!
        var item1Main = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qMultiId, QuestionItemId = item1.Id, QuestionItem = item1, ExamQuestion = qMulti, IsFollowUp = false, FollowUpIndex = 0, AiScore = 6.0m, FinalScore = 6.0m, GradingStatus = "ai_graded" };
        var item1Fu = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qMultiId, QuestionItemId = item1.Id, QuestionItem = item1, ExamQuestion = qMulti, IsFollowUp = true, ParentSubmissionId = item1Main.Id, FollowUpIndex = 1, FollowUpPrompt = "Why?", AiScore = 9.0m, FinalScore = 9.0m, GradingStatus = "ai_graded" };
        var item2Main = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qMultiId, QuestionItemId = item2.Id, QuestionItem = item2, ExamQuestion = qMulti, IsFollowUp = false, FollowUpIndex = 0, AiScore = 8.0m, FinalScore = 8.0m, GradingStatus = "ai_graded" };
        var item2Fu = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qMultiId, QuestionItemId = item2.Id, QuestionItem = item2, ExamQuestion = qMulti, IsFollowUp = true, ParentSubmissionId = item2Main.Id, FollowUpIndex = 1, FollowUpPrompt = "Explain more?", AiScore = 5.0m, FinalScore = 5.0m, GradingStatus = "ai_graded" };
        var singleMain = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketId, ExamQuestionId = qSingleId, ExamQuestion = qSingle, IsFollowUp = false, FollowUpIndex = 0, AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded" };

        var partialSubs = new[] { item1Main, item1Fu, item2Main, item2Fu, singleMain };
        OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(
            new[] { item1Main, item1Fu, item2Main, item2Fu },
            qMulti.Items.ToList(),
            useFinalScore: false).Should().Be(4.17m);
        OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(partialSubs, setQuestions).Should().Be(6.50m);
        OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(partialSubs, setQuestions).Should().Be(6.50m);
    }

    [Fact]
    public async Task GradingWorker_TextRubric_SkipsR2AndWhisper_HandlesWhitespaceSafely_AndIgnoresDraft()
    {
        var dbName = $"Mf04V4WorkerText_{Guid.NewGuid():N}";
        var storageMock = new Mock<IStorageService>(MockBehavior.Strict);
        var sttMock = new Mock<ISpeechToTextService>(MockBehavior.Strict);
        AiGradingRequest? capturedRequest = null;
        var gradingMock = new Mock<IAiGradingService>();
        gradingMock.Setup(g => g.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedRequest = req)
            .ReturnsAsync(new AiGradingResult
            {
                Score = 8.50m,
                ConfidenceScore = 0.94m,
                Feedback = "Bài luận mạch lạc, đủ luận điểm.",
                CotTrace = "Text rubric graded directly."
            });

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddSingleton(storageMock.Object);
        services.AddSingleton(sttMock.Object);
        services.AddSingleton(gradingMock.Object);

        await using var provider = services.BuildServiceProvider();
        Guid essaySubId;
        Guid essayJobId;
        Guid blankSubId;
        Guid blankJobId;
        Guid draftSubId;
        Guid draftJobId;

        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var student = new User { Id = Guid.NewGuid(), Email = "sv.writing@fpt.edu.vn", StudentCode = "SE180901", FullName = "SV Writing", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET Backend", Credits = 3, IsActive = true };
            var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITING", Name = "Tự luận", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 1, IsActive = true, CreatedBy = student.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = student.Id, Name = "BP Writing", StructureKind = ExamStructureKind.Official, TotalQuestions = 3, DurationMinutes = 45, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Writing Section", DurationMinutes = 45 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = writingType.Id, MaxPoints = 4.00m, GradingMode = SlotGradingMode.TextRubric };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = writingType.Id, MaxPoints = 3.00m, GradingMode = SlotGradingMode.TextRubric };
            var slot3 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 3, GlobalOrderIndex = 3, QuestionTypeId = writingType.Id, MaxPoints = 3.00m, GradingMode = SlotGradingMode.TextRubric };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Writing Rubric", TotalMaxScore = 10.00m };
            var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Content", MaxScore = 6.00m, Weight = 0.60m, OrderIndex = 1 };
            var c2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Structure", MaxScore = 4.00m, Weight = 0.40m, OrderIndex = 2 };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Essay 1", Content = "Compare Optimistic vs Pessimistic locking", SampleAnswer = new string('S', 80), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Essay 2", Content = "Explain MVCC", SampleAnswer = new string('M', 80), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q3 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Essay 3", Content = "Draft question", SampleAnswer = new string('D', 80), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "WR-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Writing", ExamDate = new DateOnly(2026, 11, 20) };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = student.Id, HandedOverAt = DateTime.UtcNow };
            var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = student.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Writing", RoomLab = "Lab 401", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = "in_progress" };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted, AudioObjectKey = "official-exams/unrelated-ticket-master.webm" };

            var essaySub = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = q1.Id,
                WrittenAnswerText = "Optimistic locking checks draft_version in WHERE clause to avoid long locks.",
                DraftVersion = 3,
                AudioObjectKey = null,
                GradingStatus = "pending"
            };
            var blankSub = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = q2.Id,
                WrittenAnswerText = "   \r\n\t  ",
                DraftVersion = 1,
                AudioObjectKey = null,
                GradingStatus = "pending"
            };
            var draftSub = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = q3.Id,
                WrittenAnswerText = "Still typing draft...",
                DraftVersion = 2,
                AudioObjectKey = null,
                GradingStatus = "draft"
            };

            var essayJob = new GradingJob { Id = Guid.NewGuid(), SubmissionId = essaySub.Id, Status = "pending" };
            var blankJob = new GradingJob { Id = Guid.NewGuid(), SubmissionId = blankSub.Id, Status = "pending" };
            var draftJob = new GradingJob { Id = Guid.NewGuid(), SubmissionId = draftSub.Id, Status = "pending" };

            db.AddRange(student, semester, course, writingType, structure, section, slot1, slot2, slot3, rubric, c1, c2, q1, q2, q3, examSet, session, sessionSet, candidate, shift, ticket,
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q3.Id, StructureSlotId = slot3.Id, OrderIndex = 3 },
                essaySub, blankSub, draftSub, essayJob, blankJob, draftJob);
            await db.SaveChangesAsync();

            essaySubId = essaySub.Id;
            essayJobId = essayJob.Id;
            blankSubId = blankSub.Id;
            blankJobId = blankJob.Id;
            draftSubId = draftSub.Id;
            draftJobId = draftJob.Id;
        }

        var worker = new OfficialExamGradingWorker(
            Mock.Of<IOfficialExamGradingQueue>(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamGradingWorker>.Instance);

        // 1. Bài luận hợp lệ: bỏ qua hoàn toàn R2 & Whisper (Strict Mock sẽ ném lỗi ngay nếu bị gọi!)
        await worker.ProcessAsync(new OfficialExamGradingTask(essayJobId, essaySubId), CancellationToken.None);
        capturedRequest.Should().NotBeNull();
        capturedRequest!.Transcript.Should().Be("Optimistic locking checks draft_version in WHERE clause to avoid long locks.");
        capturedRequest.Criteria.Should().HaveCount(2);

        // 2. Chuỗi trắng -> 0m an toàn, không gọi AI/Whisper/R2
        await worker.ProcessAsync(new OfficialExamGradingTask(blankJobId, blankSubId), CancellationToken.None);

        // 3. Bản nháp (draft) -> bỏ qua phòng thủ, giữ nguyên draft
        await worker.ProcessAsync(new OfficialExamGradingTask(draftJobId, draftSubId), CancellationToken.None);

        gradingMock.Verify(g => g.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Once);

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var savedEssay = await verifyDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == essaySubId);
        savedEssay.GradingStatus.Should().Be("ai_graded");
        savedEssay.AiScore.Should().Be(8.50m);

        var savedBlank = await verifyDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == blankSubId);
        savedBlank.GradingStatus.Should().Be("ai_graded");
        savedBlank.AiScore.Should().Be(0m);
        savedBlank.IsSuspicious.Should().BeFalse();
        savedBlank.RecordingCount.Should().Be(0);
        savedBlank.SuspiciousReason.Should().BeNull();
        (await verifyDb.AiEvaluations.AnyAsync(e => e.ExamSubmissionId == blankSubId)).Should().BeFalse();

        var savedDraft = await verifyDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == draftSubId);
        savedDraft.GradingStatus.Should().Be("draft");
        savedDraft.AiScore.Should().BeNull();
    }

    [Fact]
    public async Task GradingWorker_SubItemSubmission_InjectsItemPromptExpectedAnswerAndScoringNotes_WithOriginalRubric()
    {
        var dbName = $"Mf04V4WorkerSubItem_{Guid.NewGuid():N}";
        AiGradingRequest? capturedRequest = null;
        var gradingMock = new Mock<IAiGradingService>();
        gradingMock.Setup(g => g.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedRequest = req)
            .ReturnsAsync(new AiGradingResult
            {
                Score = 9.00m,
                ConfidenceScore = 0.95m,
                Feedback = "Phân tích chính xác câu hỏi con.",
                CotTrace = "Sub-item evaluated against original rubric."
            });

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddSingleton(gradingMock.Object);

        await using var provider = services.BuildServiceProvider();
        Guid subId;
        Guid jobId;

        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var student = new User { Id = Guid.NewGuid(), Email = "sv.subitem@fpt.edu.vn", StudentCode = "SE180902", FullName = "SV SubItem", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET Backend", Credits = 3, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "STIMULUS", Name = "Đa ý", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 1, IsActive = true, CreatedBy = student.Id };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Main Rubric", TotalMaxScore = 10.00m };
            var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Technical Depth", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 1 };
            var c2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Clarity", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 2 };
            var question = new ExamQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                QuestionTypeId = qType.Id,
                RubricId = rubric.Id,
                Title = "High Load Case",
                Content = "Case Study Stimulus: 1,000 concurrent exam submissions.",
                SampleAnswer = "Base stimulus reference overview with more than sixty characters total.",
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            var subItem = new ExamQuestionItem
            {
                Id = Guid.NewGuid(),
                ExamQuestionId = question.Id,
                OrderIndex = 2,
                PromptText = "How does FOR UPDATE SKIP LOCKED prevent duplicate grading?",
                ExpectedAnswer = "Each dispatcher atomically locks unlocked rows and increments AttemptCount fencing token.",
                ScoringNotes = "Award full points only if fencing token is mentioned alongside SKIP LOCKED.",
                InternalWeight = 2.00m
            };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = student.Id, Name = "BP Multi", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Multi", ExamDate = new DateOnly(2026, 11, 20) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = "in_progress" };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = student.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted };
            var submission = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = question.Id,
                QuestionItemId = subItem.Id,
                TranscriptWhisper = "Dispatcher runs SELECT FOR UPDATE SKIP LOCKED and validates AttemptCount fencing token.",
                GradingStatus = "pending"
            };
            var job = new GradingJob { Id = Guid.NewGuid(), SubmissionId = submission.Id, Status = "pending" };

            db.AddRange(student, semester, course, qType, rubric, c1, c2, question, subItem, structure, session, shift, cand, ticket, submission, job);
            await db.SaveChangesAsync();

            subId = submission.Id;
            jobId = job.Id;
        }

        var worker = new OfficialExamGradingWorker(
            Mock.Of<IOfficialExamGradingQueue>(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamGradingWorker>.Instance);

        await worker.ProcessAsync(new OfficialExamGradingTask(jobId, subId), CancellationToken.None);

        capturedRequest.Should().NotBeNull();
        capturedRequest!.QuestionContent.Should().Contain("Case Study Stimulus: 1,000 concurrent exam submissions.");
        capturedRequest.QuestionContent.Should().Contain("How does FOR UPDATE SKIP LOCKED prevent duplicate grading?");
        capturedRequest.SampleAnswer.Should().Contain("Each dispatcher atomically locks unlocked rows");
        capturedRequest.SampleAnswer.Should().Contain("Award full points only if fencing token is mentioned");
        capturedRequest.Criteria.Sum(c => c.MaxScore).Should().Be(10.00m);
        capturedRequest.Criteria.Should().HaveCount(2);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task EvidencePanel_HasAll9Fields_StudentGradeNeverLeaksExpectedAnswerOrScoringNotes_AndAudioUrlReturnsNotFoundForTextWriting(bool roleplay)
    {
        await using var context = CreateInMemoryDb();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.v4@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "examiner.v4@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
        var appealLecturer = new User { Id = Guid.NewGuid(), Email = "regrader.v4@fpt.edu.vn", FullName = "GV Phúc khảo", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.v4@fpt.edu.vn", StudentCode = "SE189001", FullName = "Nguyễn Minh Anh", Role = UserRole.Student, IsActive = true };

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET Backend", Credits = 3, IsActive = true };
        var multiType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "MULTI", Name = "Ngữ liệu đa ý", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITING", Name = "Bài luận", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 2, IsActive = true, CreatedBy = officer.Id };

        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP v4.1", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 40, IsActive = true };
        var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1: Case Study", DurationMinutes = 20 };
        var sec2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "Part 2: Writing", DurationMinutes = 20 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec1.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = multiType.Id, MaxPoints = 6.00m, MinSubItems = 2, MaxSubItems = 3, GradingMode = SlotGradingMode.TranscriptRubric };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec2.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionTypeId = writingType.Id, MaxPoints = 4.00m, GradingMode = SlotGradingMode.TextRubric };

        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric v4", TotalMaxScore = 10.00m };
        var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Accuracy", MaxScore = 10.00m, Weight = 1.00m, OrderIndex = 1 };

        var qMulti = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = multiType.Id, RubricId = rubric.Id, Title = "Case Study", Content = "Read the case carefully.", SampleAnswer = new string('A', 70), AudioObjectKey = $"exam-media/questions/{course.Id:D}/000000000000000000000000000000a1.mp3", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var item1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 1, PromptText = "Sub-question 1 prompt", ExpectedAnswer = "SECRET_EXPECTED_ITEM_1", ScoringNotes = "SECRET_SCORING_NOTES_1", InternalWeight = 1.00m };
        var item2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 2, PromptText = "Sub-question 2 prompt", ExpectedAnswer = "SECRET_EXPECTED_ITEM_2", ScoringNotes = "SECRET_SCORING_NOTES_2", InternalWeight = 2.00m };

        var qWriting = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Essay Question", Content = "Write 150-300 words.", SampleAnswer = new string('B', 70), AuthoringConfigJson = "{\"minWords\":150,\"maxWords\":300}", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };

        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "V4-SET-01", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE v4.1", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca v4", RoomLab = "Lab 301", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), ExaminerUserId = examiner.Id, Status = "completed", IsExamPublished = true };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = DateTime.UtcNow.AddMinutes(-5), AudioObjectKey = "official-exams/ticket-master.webm" };

        var subItem1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item1.Id, AudioObjectKey = "official-exams/01_SE189001_Q01_I01_F0.webm", AudioHashSha256 = new string('a', 64), TranscriptWhisper = "Answer for item 1", AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-30) };
        var subItem2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item2.Id, AudioObjectKey = "official-exams/01_SE189001_Q01_I02_F0.webm", AudioHashSha256 = new string('b', 64), TranscriptWhisper = "Answer for item 2", AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-29) };
        var subWriting = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qWriting.Id, QuestionItemId = null, AudioObjectKey = null, WrittenAnswerText = "This is the student written essay response.", DraftVersion = 4, AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-25) };

        var appeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id, SubmissionId = subItem1.Id, Reason = "Xin chấm lại", Status = AppealStatus.AssignedToLecturer, AssignedTo = appealLecturer.Id };

        if (roleplay)
        {
            writingType.ArchetypeCode = QuestionArchetype.AiRoleplay;
            writingType.Code = "AI_ROLEPLAY";
            slot2.GradingMode = SlotGradingMode.AudioNativeRubric;
            qWriting.AuthoringConfigJson = null;
            subWriting.WrittenAnswerText = null;
            subWriting.TranscriptWhisper = "Opening";

            ExamQuestionSubmission Turn(int index, Guid parentId) => new()
            {
                Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qWriting.Id,
                ParentSubmissionId = parentId, IsFollowUp = true, FollowUpIndex = index,
                FollowUpPrompt = $"Prompt {index}", TranscriptWhisper = $"Reply {index}",
                GradingStatus = index == 3 ? "draft" : "ai_graded", SubmittedAt = DateTime.UtcNow
            };
            var first = Turn(1, subWriting.Id);
            var second = Turn(2, first.Id);
            context.AddRange(second, first, Turn(3, second.Id));
        }

        context.AddRange(officer, examiner, appealLecturer, student, semester, course, multiType, writingType, structure, sec1, sec2, slot1, slot2, rubric, c1, qMulti, item1, item2, qWriting, examSet, session, sessionSet, candidate, shift, ticket,
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qMulti.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qWriting.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
            subItem1, subItem2, subWriting, appeal);
        await context.SaveChangesAsync();

        if (roleplay)
        {
            var grade = await new GetOfficialExamGradeQueryHandler(context)
                .Handle(new GetOfficialExamGradeQuery(ticket.Id, student.Id), CancellationToken.None);
            grade.IsSuccess.Should().BeTrue(grade.Error);
            var card = grade.Value.DetailedScorecard.Single(x => x.QuestionId == qWriting.Id);
            card.StudentTranscript.Should().Be("Opening");
            card.RoleplayTurns!.Select(t => (t.FollowUpIndex, t.Prompt, t.Transcript))
                .Should().Equal((1, "Prompt 1", "Reply 1"), (2, "Prompt 2", "Reply 2"));
            return;
        }

        // 1. Evidence Panel (Giám khảo) chứa đủ 9 trường additive (kể cả ExpectedAnswer & ScoringNotes)
        var auditResult = await new GetAuditEvidenceQueryHandler(context).Handle(new GetAuditEvidenceQuery(shift.Id, examiner.Id), CancellationToken.None);
        auditResult.IsSuccess.Should().BeTrue(auditResult.Error);
        var auditTicket = auditResult.Value.Single();
        auditTicket.AiScore.Should().Be(10.00m);
        auditTicket.FinalScore.Should().Be(10.00m);
        auditTicket.MainSubmissions.Should().HaveCount(3);

        var evItem1 = auditTicket.MainSubmissions!.Single(m => m.SubmissionId == subItem1.Id);
        evItem1.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        evItem1.GradingMode.Should().Be(SlotGradingMode.TranscriptRubric);
        evItem1.QuestionItemId.Should().Be(item1.Id);
        evItem1.QuestionItemOrderIndex.Should().Be(1);
        evItem1.QuestionItemPrompt.Should().Be("Sub-question 1 prompt");
        evItem1.QuestionItemWeight.Should().Be(1.00m);
        evItem1.EffectiveMaxPoints.Should().Be(2.00m);
        evItem1.WrittenAnswerText.Should().BeNull();
        evItem1.QuestionItemExpectedAnswer.Should().Be("SECRET_EXPECTED_ITEM_1");
        evItem1.QuestionItemScoringNotes.Should().Be("SECRET_SCORING_NOTES_1");

        var evWriting = auditTicket.MainSubmissions!.Single(m => m.SubmissionId == subWriting.Id);
        evWriting.ArchetypeCode.Should().Be(QuestionArchetype.TextWriting);
        evWriting.GradingMode.Should().Be(SlotGradingMode.TextRubric);
        evWriting.QuestionItemId.Should().BeNull();
        evWriting.EffectiveMaxPoints.Should().Be(4.00m);
        evWriting.WrittenAnswerText.Should().Be("This is the student written essay response.");
        evWriting.AudioR2Url.Should().BeNull("bài nộp TEXT_WRITING không được lộ/rơi về ticket master audio");

        // 2. Appeal Evidence: GV Phúc khảo chỉ thấy đúng phạm vi đơn (subItem1) với đủ 9 trường; EO thấy toàn bộ vé (gồm subItem2)
        var appealResult = await new GetAppealEvidenceQueryHandler(context).Handle(new GetAppealEvidenceQuery(appeal.Id, appealLecturer.Id), CancellationToken.None);
        appealResult.IsSuccess.Should().BeTrue(appealResult.Error);
        appealResult.Value.MainSubmissions.Should().ContainSingle(m => m.SubmissionId == subItem1.Id);
        var appealItem1 = appealResult.Value.MainSubmissions!.Single();
        appealItem1.QuestionItemExpectedAnswer.Should().Be("SECRET_EXPECTED_ITEM_1");
        appealItem1.QuestionItemScoringNotes.Should().Be("SECRET_SCORING_NOTES_1");

        var eoAppealResult = await new GetAppealEvidenceQueryHandler(context).Handle(new GetAppealEvidenceQuery(appeal.Id, officer.Id), CancellationToken.None);
        eoAppealResult.IsSuccess.Should().BeTrue(eoAppealResult.Error);
        var eoAppealItem2 = eoAppealResult.Value.MainSubmissions!.Single(m => m.SubmissionId == subItem2.Id);
        eoAppealItem2.QuestionItemExpectedAnswer.Should().Be("SECRET_EXPECTED_ITEM_2");
        eoAppealItem2.QuestionItemScoringNotes.Should().Be("SECRET_SCORING_NOTES_2");

        // 3. Student Grade: đủ 7 trường an toàn, TUYỆT ĐỐI KHÔNG lộ ExpectedAnswer / ScoringNotes
        typeof(StudentOfficialExamQuestionScorecardDto).GetProperties()
            .Where(p => p.Name.Contains("ExpectedAnswer", StringComparison.OrdinalIgnoreCase)
                || p.Name.Contains("ScoringNotes", StringComparison.OrdinalIgnoreCase))
            .Should().BeEmpty("DTO màn sinh viên cấm tuyệt đối khai báo ExpectedAnswer hoặc ScoringNotes");

        var studentGrade = await new GetOfficialExamGradeQueryHandler(context).Handle(new GetOfficialExamGradeQuery(ticket.Id, student.Id), CancellationToken.None);
        studentGrade.IsSuccess.Should().BeTrue(studentGrade.Error);
        studentGrade.Value.TotalScore.Should().Be(10.00m);
        studentGrade.Value.DetailedScorecard.Should().HaveCount(3);

        var serializedStudentGrade = JsonSerializer.Serialize(studentGrade.Value);
        serializedStudentGrade.Should().NotContain("SECRET_EXPECTED_");
        serializedStudentGrade.Should().NotContain("SECRET_SCORING_");

        var svItem1 = studentGrade.Value.DetailedScorecard.Single(x => x.QuestionItemId == item1.Id);
        svItem1.SubmissionId.Should().Be(subItem1.Id);
        svItem1.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        svItem1.GradingMode.Should().Be(SlotGradingMode.TranscriptRubric);
        svItem1.QuestionItemOrderIndex.Should().Be(1);
        svItem1.QuestionItemPrompt.Should().Be("Sub-question 1 prompt");
        svItem1.QuestionItemWeight.Should().Be(1.00m);

        var svWriting = studentGrade.Value.DetailedScorecard.Single(x => x.QuestionId == qWriting.Id);
        svWriting.SubmissionId.Should().Be(subWriting.Id);
        svWriting.ArchetypeCode.Should().Be(QuestionArchetype.TextWriting);
        svWriting.GradingMode.Should().Be(SlotGradingMode.TextRubric);
        svWriting.WrittenAnswerText.Should().Be("This is the student written essay response.");

        // 4. Audio Playback URL cho submission TEXT_WRITING trả lỗi NOT_FOUND sạch (map HTTP 404)
        var audioUrlResult = await new GetOfficialExamAudioPlaybackUrlQueryHandler(context).Handle(
            new GetOfficialExamAudioPlaybackUrlQuery(examiner.Id, ticket.Id, subWriting.Id),
            CancellationToken.None);
        audioUrlResult.IsSuccess.Should().BeFalse();
        audioUrlResult.Error.Should().StartWith("NOT_FOUND:");
    }

    [Fact]
    public async Task DevelopmentDataSeeder_SeedsIdempotentV4DemoSamples_WithoutBreakingV3Blueprint()
    {
        await using var context = CreateInMemoryDb();

        await DevelopmentDataSeeder.SeedAsync(context);
        var itemCountRun1 = await context.ExamQuestionItems.CountAsync();
        var typeCountRun1 = await context.CourseQuestionTypes.CountAsync();

        // Chạy lại lần 2 xác minh idempotent 100%
        await DevelopmentDataSeeder.SeedAsync(context);
        (await context.ExamQuestionItems.CountAsync()).Should().Be(itemCountRun1);
        (await context.CourseQuestionTypes.CountAsync()).Should().Be(typeCountRun1);

        var stimulusType = await context.CourseQuestionTypes.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == DevelopmentDataSeeder.QuestionTypePrnStimulusMultiOralId);
        stimulusType.Should().NotBeNull();
        stimulusType!.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);

        var stimulusQuestion = await context.ExamQuestions.AsNoTracking()
            .Include(q => q.Items)
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .FirstOrDefaultAsync(q => q.Id == DevelopmentDataSeeder.ExamQuestionPrnStimulusDemoId);
        stimulusQuestion.Should().NotBeNull();
        stimulusQuestion!.ApprovalStatus.Should().Be(ApprovalStatus.Approved);
        stimulusQuestion.AudioObjectKey.Should().Be($"exam-media/questions/{DevelopmentDataSeeder.CoursePrn231Id:D}/00000000000000000000000000000401.mp3");
        stimulusQuestion.Rubric.Criteria.Sum(c => c.MaxScore).Should().Be(10.00m);
        stimulusQuestion.Items.Should().HaveCount(3);
        stimulusQuestion.Items.Should().OnlyContain(i =>
            !string.IsNullOrWhiteSpace(i.PromptText)
            && !string.IsNullOrWhiteSpace(i.ExpectedAnswer)
            && !string.IsNullOrWhiteSpace(i.ScoringNotes)
            && i.InternalWeight == 1.00m);

        var writingType = await context.CourseQuestionTypes.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == DevelopmentDataSeeder.QuestionTypePrnTextWritingId);
        writingType.Should().NotBeNull();
        writingType!.ArchetypeCode.Should().Be(QuestionArchetype.TextWriting);

        var writingQuestion = await context.ExamQuestions.AsNoTracking()
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .FirstOrDefaultAsync(q => q.Id == DevelopmentDataSeeder.ExamQuestionPrnTextWritingDemoId);
        writingQuestion.Should().NotBeNull();
        writingQuestion!.ApprovalStatus.Should().Be(ApprovalStatus.Approved);
        writingQuestion.AudioObjectKey.Should().BeNull();
        writingQuestion.AuthoringConfigJson.Should().Be("{\"minWords\":150,\"maxWords\":300}");
        writingQuestion.Rubric.Criteria.Sum(c => c.MaxScore).Should().Be(10.00m);
    }

    [Fact]
    public async Task ScoreAggregator_WeightedQuestionScore_RoundsClampLimitToTwoDecimals_AndStudentGradeMatchesEvidenceBuilder()
    {
        // 1. Tránh rò số thập phân 28 chữ số khi slotMaxPoints là phân số tuần hoàn (vd 5.00 / 3 = 1.666666...)
        var roundedUpThird = OfficialExamScoreAggregator.ComputeWeightedQuestionScore(10.0m, 5.00m / 3m);
        roundedUpThird.Should().Be(1.67m);
        (BitConverter.GetBytes(decimal.GetBits(roundedUpThird!.Value)[3])[2]).Should().BeLessThanOrEqualTo(2);

        var roundedDownThird = OfficialExamScoreAggregator.ComputeWeightedQuestionScore(10.0m, 4.00m / 3m);
        roundedDownThird.Should().Be(1.33m);
        (BitConverter.GetBytes(decimal.GetBits(roundedDownThird!.Value)[3])[2]).Should().BeLessThanOrEqualTo(2);

        // 2. GetOfficialExamGrade phải truyền rawItemScore chưa làm tròn vào ComputeWeightedQuestionScore giống AuditEvidenceItemBuilder
        // Slot 1 (5.00m, 3 ý đều nhau -> 5/3): ý 1 đạt 10.0m -> Weighted = 1.67m (không bị 1.6666666666666666666666666667m)
        // Slot 2 (5.00m, 2 ý trọng số 1 và 4 -> ý 2 max = 4.00m): ý 2 đạt 1.236m -> raw 1.236 * 4 / 10 = 0.4944 -> 0.49m (nếu làm tròn sớm 1.24 * 4 / 10 = 0.496 -> 0.50m là sai!)
        var dbName = $"Mf04V4WeightedParity_{Guid.NewGuid():N}";
        Guid examinerId;
        Guid studentId;
        Guid shiftId;
        Guid ticketId;
        Guid s1Item1Id;
        Guid s2Item2Id;

        await using (var seed = CreateInMemoryDb(dbName))
        {
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.parity@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
            var examiner = new User { Id = Guid.NewGuid(), Email = "ex.parity@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv.parity@fpt.edu.vn", StudentCode = "SE189100", FullName = "SV Parity", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "MULTI", Name = "Đa ý", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP Parity", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 5.00m, MinSubItems = 3, MaxSubItems = 3, GradingMode = SlotGradingMode.TranscriptRubric };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, MaxPoints = 5.00m, MinSubItems = 2, MaxSubItems = 2, GradingMode = SlotGradingMode.TranscriptRubric };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric", TotalMaxScore = 10.00m };
            var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Accuracy", MaxScore = 10.00m, Weight = 1.00m, OrderIndex = 1 };

            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "Case 1", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var s1i1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = q1.Id, OrderIndex = 1, PromptText = "P1", InternalWeight = 1.00m };
            var s1i2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = q1.Id, OrderIndex = 2, PromptText = "P2", InternalWeight = 1.00m };
            var s1i3 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = q1.Id, OrderIndex = 3, PromptText = "P3", InternalWeight = 1.00m };

            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q2", Content = "Case 2", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var s2i1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = q2.Id, OrderIndex = 1, PromptText = "P2.1", InternalWeight = 1.00m };
            var s2i2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = q2.Id, OrderIndex = 2, PromptText = "P2.2", InternalWeight = 4.00m };

            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "PARITY-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Parity", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
            var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Parity", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), ExaminerUserId = examiner.Id, Status = "completed", IsExamPublished = true };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = DateTime.UtcNow.AddMinutes(-5) };

            var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, QuestionItemId = s1i1.Id, TranscriptWhisper = "A1", AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-15) };
            var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q2.Id, QuestionItemId = s2i2.Id, TranscriptWhisper = "A2", AiScore = 1.236m, FinalScore = 1.236m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-14) };

            seed.AddRange(officer, examiner, student, semester, course, qType, structure, sec, slot1, slot2, rubric, c1, q1, s1i1, s1i2, s1i3, q2, s2i1, s2i2, examSet, session, sessionSet, candidate, shift, ticket,
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
                sub1, sub2);
            await seed.SaveChangesAsync();

            examinerId = examiner.Id;
            studentId = student.Id;
            shiftId = shift.Id;
            ticketId = ticket.Id;
            s1Item1Id = s1i1.Id;
            s2Item2Id = s2i2.Id;
        }

        await using var gradeDb = CreateInMemoryDb(dbName);
        var studentGrade = await new GetOfficialExamGradeQueryHandler(gradeDb).Handle(new GetOfficialExamGradeQuery(ticketId, studentId), CancellationToken.None);
        studentGrade.IsSuccess.Should().BeTrue(studentGrade.Error);

        await using var evidenceDb = CreateInMemoryDb(dbName);
        var evidence = await new GetAuditEvidenceQueryHandler(evidenceDb).Handle(new GetAuditEvidenceQuery(shiftId, examinerId), CancellationToken.None);
        evidence.IsSuccess.Should().BeTrue(evidence.Error);

        var svSlot1Item1 = studentGrade.Value.DetailedScorecard.Single(x => x.QuestionItemId == s1Item1Id);
        var evSlot1Item1 = evidence.Value.Single().MainSubmissions!.Single(x => x.QuestionItemId == s1Item1Id);
        svSlot1Item1.WeightedScore.Should().Be(1.67m);
        svSlot1Item1.SubmissionId.Should().NotBeNull();
        evSlot1Item1.EffectiveMaxPoints.Should().Be(1.67m);
        evSlot1Item1.WeightedFinalScore.Should().Be(1.67m);

        var svUnansweredItem = studentGrade.Value.DetailedScorecard.First(x => x.QuestionItemId != s1Item1Id && x.QuestionItemId != s2Item2Id);
        svUnansweredItem.SubmissionId.Should().BeNull();

        var svSlot2Item2 = studentGrade.Value.DetailedScorecard.Single(x => x.QuestionItemId == s2Item2Id);
        var evSlot2Item2 = evidence.Value.Single().MainSubmissions!.Single(x => x.QuestionItemId == s2Item2Id);
        svSlot2Item2.Score.Should().Be(1.24m);
        svSlot2Item2.SubmissionId.Should().NotBeNull();
        svSlot2Item2.WeightedScore.Should().Be(0.49m, "phải tính từ rawItemScore 1.236m chưa làm tròn để khớp AuditEvidenceItemBuilder");
        evSlot2Item2.EffectiveMaxPoints.Should().Be(4.00m);
        evSlot2Item2.WeightedFinalScore.Should().Be(0.49m);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task SingleSlotMultiItem_OverridePublishReportVerifyAppealAndDashboard_AllPreserveSubItemWeightsAndUnansweredItems(bool reviewWord, bool acceptScores)
    {
        var dbName = $"Mf04V4FullChainWeights_{Guid.NewGuid():N}";
        Guid officerId;
        Guid examinerId;
        Guid appealLecturerId;
        Guid student1Id;
        Guid student2Id;
        Guid shiftId;
        Guid sessionId;
        Guid ticket1Id;
        Guid ticket2Id;
        Guid subS1Item1Id;
        Guid subS2Item1FuId;
        Guid item1Id;

        await using (var seed = CreateInMemoryDb(dbName))
        {
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.chain@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
            var examiner = new User { Id = Guid.NewGuid(), Email = "ex.chain@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
            var appealLecturer = new User { Id = Guid.NewGuid(), Email = "re.chain@fpt.edu.vn", FullName = "GV Phúc khảo", Role = UserRole.Lecturer, IsActive = true };
            var proctor = new User { Id = Guid.NewGuid(), Email = "pr.chain@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
            var student1 = new User { Id = Guid.NewGuid(), Email = "sv1.chain@fpt.edu.vn", StudentCode = "SE189201", FullName = "SV Một Ý", Role = UserRole.Student, IsActive = true };
            var student2 = new User { Id = Guid.NewGuid(), Email = "sv2.chain@fpt.edu.vn", StudentCode = "SE189202", FullName = "SV Hai Ý", Role = UserRole.Student, IsActive = true };

            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET Backend", Credits = 3, IsActive = true };
            var multiType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "MULTI", Name = "Đa ý", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };

            // 1 Slot duy nhất MaxPoints = 10.00 có 3 câu con trọng số (1, 2, 3) => tổng trọng số = 6
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP 1-Slot Multi", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = multiType.Id, MaxPoints = 10.00m, MinSubItems = 3, MaxSubItems = 3, GradingMode = SlotGradingMode.TranscriptRubric };

            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Main Rubric", TotalMaxScore = 10.00m };
            var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Depth", MaxScore = 10.00m, Weight = 1.00m, OrderIndex = 1 };
            var qMulti = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = multiType.Id, RubricId = rubric.Id, Title = "Single-Slot 3-Item Case", Content = "Case text", SampleAnswer = new string('S', 70), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var item1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 1, PromptText = "Item 1 (w=1)", InternalWeight = 1.00m };
            var item2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 2, PromptText = "Item 2 (w=2)", InternalWeight = 2.00m };
            var item3 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 3, PromptText = "Item 3 (w=3)", InternalWeight = 3.00m };

            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "CHAIN-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Chain", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
            var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student1.Id, ImportedBy = officer.Id };
            var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student2.Id, ImportedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Chain", RoomLab = "Lab 201", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-10), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = "completed", IsExamPublished = true };

            // SV1: chỉ nộp duy nhất 1 câu con #1 (weight=1), bỏ trống #2 (w=2) & #3 (w=3)
            var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, CandidateId = cand1.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded, IsLocked = false };
            var subS1Item1 = new ExamQuestionSubmission { RequiresPronunciationReview = reviewWord, Id = Guid.NewGuid(), TicketId = ticket1.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item1.Id, TranscriptWhisper = "S1 item 1", AiScore = 6.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-30) };

            // SV2: nộp #1 (w=1, 6.0m + follow-up 6.0m) và #2 (w=2, 9.0m), bỏ trống #3 (w=3, 0m) => (6*1 + 9*2 + 0*3) / 6 = 4.00m
            var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, CandidateId = cand2.Id, SessionSetId = sessionSet.Id, SeatNumber = 2, Status = ExamTicketStatus.AiGraded, IsLocked = false };
            var subS2Item1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket2.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item1.Id, TranscriptWhisper = "S2 item 1", AiScore = 6.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-30) };
            var subS2Item1Fu = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket2.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item1.Id, IsFollowUp = true, ParentSubmissionId = subS2Item1.Id, FollowUpIndex = 1, FollowUpPrompt = "Elaborate item 1?", TranscriptWhisper = "S2 item 1 FU", AiScore = 6.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-29) };
            var subS2Item2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket2.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item2.Id, TranscriptWhisper = "S2 item 2", AiScore = 9.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-28) };

            seed.AddRange(officer, examiner, appealLecturer, proctor, student1, student2, semester, course, multiType, structure, section, slot, rubric, c1, qMulti, item1, item2, item3, examSet, session, sessionSet, cand1, cand2, shift,
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qMulti.Id, StructureSlotId = slot.Id, OrderIndex = 1 },
                ticket1, subS1Item1, ticket2, subS2Item1, subS2Item1Fu, subS2Item2);
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            examinerId = examiner.Id;
            appealLecturerId = appealLecturer.Id;
            student1Id = student1.Id;
            student2Id = student2.Id;
            shiftId = shift.Id;
            sessionId = session.Id;
            ticket1Id = ticket1.Id;
            ticket2Id = ticket2.Id;
            subS1Item1Id = subS1Item1.Id;
            subS2Item1FuId = subS2Item1Fu.Id;
            item1Id = item1.Id;
        }

        if (reviewWord)
        {
            await using var gate = CreateInMemoryDb(dbName);
            var whole = await new OverrideExamScoreCommandHandler(gate).Handle(
                new OverrideExamScoreCommand(examinerId, ticket1Id, 10m, "Override all before word review"), default);
            whole.IsSuccess.Should().BeFalse();
            whole.Error.Should().Contain("phát âm");
            var locked = await new LockExamTicketCommandHandler(gate).Handle(
                new LockExamTicketCommand(examinerId, ticket1Id), default);
            locked.IsSuccess.Should().BeFalse();
            locked.Error.Should().Contain("phát âm");
            var finalize = await new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommandHandler(gate).Handle(
                new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommand(examinerId, shiftId), default);
            finalize.IsSuccess.Should().BeFalse();
            if (acceptScores)
            {
                var handler = new LockExamTicketCommandHandler(gate);
                var stale = await handler.Handle(new LockExamTicketCommand(examinerId, ticket1Id, new[] { Guid.NewGuid() }), default);
                stale.IsSuccess.Should().BeFalse();
                var accepted = await handler.Handle(new LockExamTicketCommand(examinerId, ticket1Id, new[] { subS1Item1Id }), default);
                accepted.IsSuccess.Should().BeTrue(accepted.Error);
                var saved = await gate.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == subS1Item1Id);
                saved.RequiresPronunciationReview.Should().BeFalse();
                saved.FinalScore.Should().Be(6m);
                return;
            }
        }

        // 1. OverrideExamScore trên SV1 (1 submission, 1 setQuestion, 3 ExamQuestionItems): 9.00 * 1 / 6 = 1.50m (KHÔNG được ghi thẳng 9.00m!)
        await using (var overrideDb = CreateInMemoryDb(dbName))
        {
            var overrideRes = await new OverrideExamScoreCommandHandler(overrideDb).Handle(
                new OverrideExamScoreCommand(examinerId, ticket1Id, 9.00m, "Chấm lại câu con #1 theo rubric chuẩn.", SubmissionId: subS1Item1Id),
                CancellationToken.None);
            overrideRes.IsSuccess.Should().BeTrue(overrideRes.Error);
            overrideRes.Value.OriginalAiScore.Should().Be(1.00m);
            overrideRes.Value.AuditedScore.Should().Be(1.50m);
        }

        // 2. FinalizeShiftGrading -> PublishGrades: phải nạp đủ ExamQuestion.Items nên SV2 = 4.00m và SV1 = 1.50m trong CertificateHash
        string publishedHash;
        await using (var publishDb = CreateInMemoryDb(dbName))
        {
            var finalizeRes = await new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommandHandler(publishDb).Handle(
                new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommand(examinerId, shiftId),
                CancellationToken.None);
            finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);

            var publishRes = await new PublishGradesCommandHandler(publishDb).Handle(
                new PublishGradesCommand(shiftId, officerId),
                CancellationToken.None);
            publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
            publishedHash = (await publishDb.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shiftId)).CertificateHash!;
            publishedHash.Should().HaveLength(64);
        }

        // 3. VerifyGradeCertificate: khớp 100% VALID với SV1 = 1.50m, SV2 = 4.00m
        await using (var verifyDb = CreateInMemoryDb(dbName))
        {
            var verifyRes = await new VerifyGradeCertificateQueryHandler(verifyDb).Handle(
                new VerifyGradeCertificateQuery(publishedHash),
                CancellationToken.None);
            verifyRes.IsSuccess.Should().BeTrue(verifyRes.Error);
            verifyRes.Value.Status.Should().Be("VALID");
            verifyRes.Value.IsTampered.Should().BeFalse();
            verifyRes.Value.StudentScores.Single(s => s.StudentCode == "SE189201").FinalScore.Should().Be(1.50m);
            verifyRes.Value.StudentScores.Single(s => s.StudentCode == "SE189202").FinalScore.Should().Be(4.00m);
        }

        // 4. OfficialExamReportQuery (ExportShiftExcel): khớp SV1 = 1.50m, SV2 = 4.00m và CertificateHash
        await using (var exportDb = CreateInMemoryDb(dbName))
        {
            ExamShiftGradeReport? capturedReport = null;
            var exporterMock = new Mock<IExamGradeReportExporter>();
            exporterMock.Setup(e => e.ExportExcel(It.IsAny<ExamShiftGradeReport>()))
                .Callback<ExamShiftGradeReport>(r => capturedReport = r)
                .Returns([1, 2, 3]);

            var exportRes = await new ExportShiftExcelQueryHandler(exportDb, exporterMock.Object).Handle(
                new ExportShiftExcelQuery(shiftId, officerId),
                CancellationToken.None);
            exportRes.IsSuccess.Should().BeTrue(exportRes.Error);
            exportRes.Value.CertificateHash.Should().Be(publishedHash);
            capturedReport.Should().NotBeNull();
            capturedReport!.Rows.Single(r => r.StudentCode == "SE189201").FinalScore.Should().Be(1.50m);
            capturedReport.Rows.Single(r => r.StudentCode == "SE189202").FinalScore.Should().Be(4.00m);
        }

        // 5. GetStudentDashboard: SV2 thấy đúng 4.00m
        await using (var dashDb = CreateInMemoryDb(dbName))
        {
            var dashRes = await new GetStudentDashboardQueryHandler(dashDb).Handle(
                new GetStudentDashboardQuery(student2Id),
                CancellationToken.None);
            dashRes.IsSuccess.Should().BeTrue(dashRes.Error);
            dashRes.Value.OfficialExamTickets.Single(t => t.TicketId == ticket2Id).FinalScore.Should().Be(4.00m);
        }

        // 6. CreateAppeal toàn vé cho SV2: OriginalScore = 4.00m (không lệch sang 7.50m)
        await using (var appealCreateDb = CreateInMemoryDb(dbName))
        {
            var createAppealRes = await new CreateAppealCommandHandler(appealCreateDb).Handle(
                new CreateAppealCommand(student2Id, ticket2Id, SubmissionId: null, Reason: "Đề nghị phúc khảo lại điểm tổng bài thi."),
                CancellationToken.None);
            createAppealRes.IsSuccess.Should().BeTrue(createAppealRes.Error);
            createAppealRes.Value.OriginalScore.Should().Be(4.00m);
        }

        // 7. ReviewAppealDecision trên SV1 (1 submission, 1 setQuestion, 3 items): duyệt 6.00m cho item #1 => 6*1/6 = 1.00m + re-hash hợp lệ
        Guid s1AppealId;
        await using (var seedAppealDb = CreateInMemoryDb(dbName))
        {
            var s1Appeal = new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket1Id,
                StudentId = student1Id,
                SessionId = sessionId,
                SubmissionId = subS1Item1Id,
                Reason = "Phúc khảo ý 1",
                Status = AppealStatus.RegradedByLecturer,
                AssignedTo = appealLecturerId,
                OriginalScore = 9.00m,
                ProposedScore = 6.00m
            };
            seedAppealDb.AppealRequests.Add(s1Appeal);
            await seedAppealDb.SaveChangesAsync();
            s1AppealId = s1Appeal.Id;
        }

        string rehashedCert;
        await using (var reviewDb = CreateInMemoryDb(dbName))
        {
            var reviewRes = await new ReviewAppealDecisionCommandHandler(reviewDb).Handle(
                new ReviewAppealDecisionCommand(s1AppealId, officerId, AppealStatus.Approved, 6.00m, "Phê duyệt điểm phúc khảo câu con #1."),
                CancellationToken.None);
            reviewRes.IsSuccess.Should().BeTrue(reviewRes.Error);

            var updatedAudit = await reviewDb.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == ticket1Id);
            updatedAudit.AuditedScore.Should().Be(1.00m, "phúc khảo 1 câu con trên vé 1-slot 3-item phải tính trọng số 6*1/6 = 1.00m");

            rehashedCert = (await reviewDb.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shiftId)).CertificateHash!;
            rehashedCert.Should().NotBe(publishedHash);
        }

        await using (var verifyAfterAppealDb = CreateInMemoryDb(dbName))
        {
            var verifyAfter = await new VerifyGradeCertificateQueryHandler(verifyAfterAppealDb).Handle(
                new VerifyGradeCertificateQuery(rehashedCert),
                CancellationToken.None);
            verifyAfter.IsSuccess.Should().BeTrue(verifyAfter.Error);
            verifyAfter.Value.Status.Should().Be("VALID");
            verifyAfter.Value.StudentScores.Single(s => s.StudentCode == "SE189201").FinalScore.Should().Be(1.00m);
            verifyAfter.Value.StudentScores.Single(s => s.StudentCode == "SE189202").FinalScore.Should().Be(4.00m);
        }

        // 8. AuditEvidenceItemBuilder gán QuestionItemId trên AuditFollowUpEvidenceItemDto
        await using (var auditDb = CreateInMemoryDb(dbName))
        {
            var evRes = await new GetAuditEvidenceQueryHandler(auditDb).Handle(new GetAuditEvidenceQuery(shiftId, examinerId), CancellationToken.None);
            evRes.IsSuccess.Should().BeTrue(evRes.Error);
            var evStudent2 = evRes.Value.Single(t => t.TicketId == ticket2Id);
            evStudent2.FollowUpItems.Should().ContainSingle(fu => fu.SubmissionId == subS2Item1FuId && fu.QuestionItemId == item1Id);
        }
    }

    [Fact]
    public async Task MixedOralAndTextWriting_WorkerRunsWhisperAndAntiTamper_AndPlaybackFallsBackToTicketMasterAudio()
    {
        var dbName = $"Mf04V4MixedOralWriting_{Guid.NewGuid():N}";
        var shiftId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var masterAudioKey = OfficialExamAudioObjectKey.Create(shiftId, ticketId, 1, "SE189301");
        var masterSha = new string('c', 64);

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.VerifySha256Async(masterAudioKey, masterSha, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        storageMock.Setup(s => s.OpenReadStreamAsync(masterAudioKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream([1, 2, 3, 4]));
        storageMock.Setup(s => s.CreatePresignedDownloadUrlAsync(masterAudioKey, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult("https://r2.example.test/signed-master.webm", masterAudioKey, DateTime.UtcNow.AddMinutes(15)));

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(
                Text: "Verified server whisper transcript for oral question",
                RawText: "Verified server whisper transcript for oral question",
                Provider: "WhisperTest",
                UsedFallback: false,
                TimestampsJson: null,
                ConfidenceScore: 0.96d));

        AiGradingRequest? capturedRequest = null;
        var gradingMock = new Mock<IAiGradingService>();
        gradingMock.Setup(g => g.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedRequest = req)
            .ReturnsAsync(new AiGradingResult
            {
                Score = 8.00m,
                ConfidenceScore = 0.93m,
                Feedback = "Tốt.",
                CotTrace = "Verified."
            });

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddSingleton(storageMock.Object);
        services.AddSingleton(sttMock.Object);
        services.AddSingleton(gradingMock.Object);

        await using var provider = services.BuildServiceProvider();
        Guid examinerId;
        Guid oralSubId;
        Guid oralJobId;
        Guid draftSubId;

        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.mix@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var examiner = new User { Id = Guid.NewGuid(), Email = "ex.mix@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv.mix@fpt.edu.vn", StudentCode = "SE189301", FullName = "SV Mix", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
            var oralType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
            var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITE", Name = "Viết", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 2, IsActive = true, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP Mix", StructureKind = ExamStructureKind.Official, TotalQuestions = 3, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = oralType.Id, MaxPoints = 4.00m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = writingType.Id, MaxPoints = 3.00m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TextRubric };
            var slot3 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 3, GlobalOrderIndex = 3, QuestionTypeId = writingType.Id, MaxPoints = 3.00m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TextRubric };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric Mix", TotalMaxScore = 10.00m };
            var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Accuracy", MaxScore = 10.00m, Weight = 1.00m, OrderIndex = 1 };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = oralType.Id, RubricId = rubric.Id, Title = "Oral Q1", Content = "Explain DI", SampleAnswer = new string('O', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Writing Q2", Content = "Write essay", SampleAnswer = new string('W', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q3 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Writing Q3", Content = "Draft essay", SampleAnswer = new string('D', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "MIX-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Mix", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = shiftId, SessionId = session.Id, ShiftName = "Ca Mix", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), ExaminerUserId = examiner.Id, Status = "in_progress" };
            var ticket = new StudentExamTicket { Id = ticketId, ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted, AudioObjectKey = masterAudioKey, AudioHashSha256 = masterSha };

            // Q1 Oral dùng chung ticket.AudioObjectKey (submission.AudioObjectKey == null) và client gửi transcript giả mạo
            var oralSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, AudioObjectKey = null, TranscriptWhisper = "SPOOFED CLIENT TRANSCRIPT", GradingStatus = "pending", SubmittedAt = DateTime.UtcNow.AddMinutes(-10) };
            // Q2 TEXT_WRITING nộp sau Q1 (latestMain) có WrittenAnswerText != null và AudioObjectKey == null
            var writingSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q2.Id, AudioObjectKey = null, WrittenAnswerText = "Completed essay response.", GradingStatus = "ai_graded", AiScore = 8.0m, FinalScore = 8.0m, SubmittedAt = DateTime.UtcNow.AddMinutes(-5) };
            // Q3 bản nháp draft còn sót
            var draftSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q3.Id, AudioObjectKey = null, WrittenAnswerText = "Abandoned draft", GradingStatus = "draft", SubmittedAt = DateTime.UtcNow.AddMinutes(-4) };
            var oralJob = new GradingJob { Id = Guid.NewGuid(), SubmissionId = oralSub.Id, Status = "pending" };

            db.AddRange(officer, examiner, student, semester, course, oralType, writingType, structure, sec, slot1, slot2, slot3, rubric, c1, q1, q2, q3, examSet, session, sessionSet, cand, shift, ticket,
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q3.Id, StructureSlotId = slot3.Id, OrderIndex = 3 },
                oralSub, writingSub, draftSub, oralJob);
            await db.SaveChangesAsync();

            examinerId = examiner.Id;
            oralSubId = oralSub.Id;
            oralJobId = oralJob.Id;
            draftSubId = draftSub.Id;
        }

        var worker = new OfficialExamGradingWorker(
            Mock.Of<IOfficialExamGradingQueue>(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamGradingWorker>.Instance);

        await worker.ProcessAsync(new OfficialExamGradingTask(oralJobId, oralSubId), CancellationToken.None);

        // 1. Không bị nhận nhầm isSharedMasterAudio=true do Q2 TEXT_WRITING/Q3 draft -> BẮT BUỘC verify SHA-256 & chạy Whisper STT
        storageMock.Verify(s => s.VerifySha256Async(masterAudioKey, masterSha, It.IsAny<CancellationToken>()), Times.Once);
        sttMock.Verify(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Once);
        capturedRequest.Should().NotBeNull();
        capturedRequest!.Transcript.Should().Be("Verified server whisper transcript for oral question");

        // 2. PromoteTicketIfAllSubmissionsTerminalAsync bỏ qua bản nháp draft -> nâng vé lên AI_GRADED
        using (var verifyScope = provider.CreateScope())
        {
            var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var updatedTicket = await verifyDb.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticketId);
            updatedTicket.Status.Should().Be(ExamTicketStatus.AiGraded);

            // 3. GetOfficialExamAudioPlaybackUrl không truyền SubmissionId vẫn fallback về ticket master audio dù latestMain là TEXT_WRITING
            var playbackHandler = new GetOfficialExamAudioPlaybackUrlQueryHandler(verifyDb, storageMock.Object);
            var ticketPlayback = await playbackHandler.Handle(new GetOfficialExamAudioPlaybackUrlQuery(examinerId, ticketId), CancellationToken.None);
            ticketPlayback.IsSuccess.Should().BeTrue(ticketPlayback.Error);
            ticketPlayback.Value.SubmissionId.Should().Be(oralSubId);
            ticketPlayback.Value.DownloadUrl.Should().Be("https://r2.example.test/signed-master.webm");
            ticketPlayback.Value.AudioHashSha256.Should().Be(masterSha);

            // Truyền đích danh Oral submission -> vẫn fallback về ticket master audio vì chỉ có 1 câu Oral chính
            var oralPlayback = await playbackHandler.Handle(new GetOfficialExamAudioPlaybackUrlQuery(examinerId, ticketId, oralSubId), CancellationToken.None);
            oralPlayback.IsSuccess.Should().BeTrue(oralPlayback.Error);
            oralPlayback.Value.DownloadUrl.Should().Be("https://r2.example.test/signed-master.webm");

            // Truyền đích danh submission draft -> NOT_FOUND
            var draftPlayback = await playbackHandler.Handle(new GetOfficialExamAudioPlaybackUrlQuery(examinerId, ticketId, draftSubId), CancellationToken.None);
            draftPlayback.IsSuccess.Should().BeFalse();
            draftPlayback.Error.Should().StartWith("NOT_FOUND:");
        }
    }

    [Fact]
    public async Task DraftSubmission_IsIgnoredAcrossOverrideLockPublishAppealHash_AndSeederSelfHealingClearsSlotStatesAndAudio()
    {
        var dbName = $"Mf04V4DraftGuards_{Guid.NewGuid():N}";
        var ticketMasterSha = new string('d', 64);
        Guid officerId;
        Guid examinerId;
        Guid student1Id;
        Guid shiftId;
        Guid ticket1Id;
        Guid ticket2Id;
        Guid t1DraftSubId;
        Guid t1GradedSubId;

        await using (var seed = CreateInMemoryDb(dbName))
        {
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.draft@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var examiner = new User { Id = Guid.NewGuid(), Email = "ex.draft@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
            var student1 = new User { Id = Guid.NewGuid(), Email = "sv1.draft@fpt.edu.vn", StudentCode = "SE189401", FullName = "SV Draft 1", Role = UserRole.Student, IsActive = true };
            var student2 = new User { Id = Guid.NewGuid(), Email = "sv2.draft@fpt.edu.vn", StudentCode = "SE189402", FullName = "SV Draft 2", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
            var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITE", Name = "Viết", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP Draft", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = writingType.Id, MaxPoints = 5.00m, GradingMode = SlotGradingMode.TextRubric };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = writingType.Id, MaxPoints = 5.00m, GradingMode = SlotGradingMode.TextRubric };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric", TotalMaxScore = 10.00m };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Q1", Content = "Essay 1", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Q2", Content = "Essay 2", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "DR-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Draft", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
            var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student1.Id, ImportedBy = officer.Id };
            var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student2.Id, ImportedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Draft", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-10), ExaminerUserId = examiner.Id, Status = "completed", IsExamPublished = true };

            var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, CandidateId = cand1.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded, AudioHashSha256 = ticketMasterSha };
            var t1Graded = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket1.Id, ExamQuestionId = q1.Id, WrittenAnswerText = "Submitted essay", AiScore = 8.0m, GradingStatus = "ai_graded" };
            var t1Draft = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket1.Id, ExamQuestionId = q2.Id, WrittenAnswerText = "Draft essay", GradingStatus = "draft" };
            var t1DraftJob = new GradingJob { Id = Guid.NewGuid(), SubmissionId = t1Draft.Id, Status = "pending" };

            var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, CandidateId = cand2.Id, SessionSetId = sessionSet.Id, SeatNumber = 2, Status = ExamTicketStatus.AiGraded };
            var t2Graded = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket2.Id, ExamQuestionId = q1.Id, WrittenAnswerText = "Submitted essay 2", AiScore = 7.0m, GradingStatus = "ai_graded" };
            var t2Draft = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket2.Id, ExamQuestionId = q2.Id, WrittenAnswerText = "Draft essay 2", GradingStatus = "draft" };

            seed.AddRange(officer, examiner, student1, student2, semester, course, writingType, structure, sec, slot1, slot2, rubric, q1, q2, examSet, session, sessionSet, cand1, cand2, shift,
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
                ticket1, t1Graded, t1Draft, t1DraftJob, ticket2, t2Graded, t2Draft);
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            examinerId = examiner.Id;
            student1Id = student1.Id;
            shiftId = shift.Id;
            ticket1Id = ticket1.Id;
            ticket2Id = ticket2.Id;
            t1DraftSubId = t1Draft.Id;
            t1GradedSubId = t1Graded.Id;
        }

        // 1. Override đích danh bản nháp draft -> CONFLICT
        await using (var db1 = CreateInMemoryDb(dbName))
        {
            var draftOverride = await new OverrideExamScoreCommandHandler(db1).Handle(
                new OverrideExamScoreCommand(examinerId, ticket1Id, 6.0m, "Cố ghi đè trên bản nháp chưa nộp.", SubmissionId: t1DraftSubId),
                CancellationToken.None);
            draftOverride.IsSuccess.Should().BeFalse();
            draftOverride.Error.Should().StartWith("CONFLICT:");

            // Override toàn vé (SubmissionId = null) -> chỉ cập nhật non-draft, giữ nguyên draft
            var wholeOverride = await new OverrideExamScoreCommandHandler(db1).Handle(
                new OverrideExamScoreCommand(examinerId, ticket1Id, 7.5m, "Hậu kiểm điểm toàn vé hợp lệ cho SV1."),
                CancellationToken.None);
            wholeOverride.IsSuccess.Should().BeTrue(wholeOverride.Error);

            var savedDraft = await db1.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == t1DraftSubId);
            savedDraft.GradingStatus.Should().Be("draft");
            savedDraft.FinalScore.Should().BeNull();

            var savedGraded = await db1.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == t1GradedSubId);
            savedGraded.GradingStatus.Should().Be("audited");
            savedGraded.FinalScore.Should().Be(7.5m);
        }

        // 2. LockExamTicket trên vé 2 (có 1 ai_graded + 1 draft) -> thành công
        await using (var db2 = CreateInMemoryDb(dbName))
        {
            var lockRes = await new LockExamTicketCommandHandler(db2).Handle(new LockExamTicketCommand(examinerId, ticket2Id), CancellationToken.None);
            lockRes.IsSuccess.Should().BeTrue(lockRes.Error);
        }

        // 3. FinalizeShiftGrading -> PublishGrades trên cả ca thi (bỏ qua draft và pending job của draft) -> thành công
        await using (var db3 = CreateInMemoryDb(dbName))
        {
            var finalizeRes = await new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommandHandler(db3).Handle(
                new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommand(examinerId, shiftId),
                CancellationToken.None);
            finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);

            var publishRes = await new PublishGradesCommandHandler(db3).Handle(new PublishGradesCommand(shiftId, officerId), CancellationToken.None);
            publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
        }

        // 4. CreateAppeal đích danh submission draft -> NOT_FOUND
        await using (var db4 = CreateInMemoryDb(dbName))
        {
            var appealDraft = await new CreateAppealCommandHandler(db4).Handle(
                new CreateAppealCommand(student1Id, ticket1Id, t1DraftSubId, "Thử phúc khảo bản nháp chưa nộp."),
                CancellationToken.None);
            appealDraft.IsSuccess.Should().BeFalse();
            appealDraft.Error.Should().StartWith("NOT_FOUND:");
        }

        // 5. ExamShiftCertificateHashGenerator: vé chỉ có bản nháp draft tính 0.00m & fallback AudioHashSha256 về ticket.AudioHashSha256
        var draftOnlyShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Draft Only",
            RoomLab = "Lab 9",
            StudentExamTickets =
            [
                new StudentExamTicket
                {
                    Id = Guid.NewGuid(),
                    SeatNumber = 1,
                    Status = ExamTicketStatus.Published,
                    IsLocked = true,
                    AudioHashSha256 = ticketMasterSha,
                    Student = new User { StudentCode = "SE189499", FullName = "SV Only Draft", Email = "only.draft@fpt.edu.vn" },
                    Submissions = [new ExamQuestionSubmission { Id = Guid.NewGuid(), GradingStatus = "draft", WrittenAnswerText = "Only draft" }]
                }
            ]
        };
        var draftOnlyRow = ExamShiftCertificateHashGenerator.BuildGradeRows(draftOnlyShift).Single();
        draftOnlyRow.FinalScore.Should().Be(0.00m);
        draftOnlyRow.AudioHashSha256.Should().Be(ticketMasterSha);

        // 6. DevelopmentDataSeeder self-healing xóa tường minh TicketSlotStates & reset các trường Audio/Unlock trên readyTicketHoang
        await using var seederDb = CreateInMemoryDb();
        await DevelopmentDataSeeder.SeedAsync(seederDb);

        var readyTicket = await seederDb.StudentExamTickets.SingleAsync(t => t.Id == DevelopmentDataSeeder.TicketReadyToTestHoangId);
        var readySessionSet = await seederDb.OfficialExamSessionSets
            .AsNoTracking()
            .SingleAsync(s => s.Id == readyTicket.SessionSetId);
        var anySlot = await seederDb.ExamStructureSlots
            .AsNoTracking()
            .FirstAsync(s => s.StructureId == readySessionSet.StructureId);
        readyTicket.Status = ExamTicketStatus.InProgress;
        readyTicket.AudioObjectKey = "official-exams/stale.webm";
        readyTicket.AudioR2Url = "https://r2.example.test/stale.webm";
        readyTicket.AudioHashSha256 = ticketMasterSha;
        readyTicket.AudioVerifiedAt = DateTime.UtcNow;
        readyTicket.LastDeviceUnlockedAt = DateTime.UtcNow;

        var staleSecState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = readyTicket.Id,
            SectionId = anySlot.SectionId,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 600
        };
        var staleSlotState = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = readyTicket.Id,
            SectionStateId = staleSecState.Id,
            SlotId = anySlot.Id,
            SlotOrderInSection = 1,
            Status = TicketSlotStatus.InProgress,
            AllocatedSeconds = 300
        };
        seederDb.TicketSectionStates.Add(staleSecState);
        seederDb.TicketSlotStates.Add(staleSlotState);
        await seederDb.SaveChangesAsync();

        await DevelopmentDataSeeder.SeedAsync(seederDb);

        (await seederDb.TicketSlotStates.AsNoTracking().Where(s => s.TicketId == readyTicket.Id).CountAsync()).Should().Be(0);
        (await seederDb.TicketSectionStates.AsNoTracking().Where(s => s.TicketId == readyTicket.Id).CountAsync()).Should().Be(0);
        var healedTicket = await seederDb.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == readyTicket.Id);
        healedTicket.Status.Should().Be(ExamTicketStatus.Scheduled);
        healedTicket.AudioObjectKey.Should().BeNull();
        healedTicket.AudioR2Url.Should().BeNull();
        healedTicket.AudioHashSha256.Should().BeNull();
        healedTicket.AudioVerifiedAt.Should().BeNull();
        healedTicket.LastDeviceUnlockedAt.Should().BeNull();
    }

    [Fact]
    public async Task WholeTicketOverride_FollowedBy_PerQuestionOverride_And_PerSubmissionAppeal_SyncsChildFollowUps_WithoutScoreSwallowing()
    {
        var dbName = $"Mf04V4FollowUpOverrideSync_{Guid.NewGuid():N}";
        Guid officerId;
        Guid examinerId;
        Guid appealLecturerId;
        Guid studentId;
        Guid shiftId;
        Guid ticketId;
        Guid oralMainId;
        Guid oralFuId;
        Guid item1MainId;
        Guid item1FuId;

        await using (var seed = CreateInMemoryDb(dbName))
        {
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.sync@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var examiner = new User { Id = Guid.NewGuid(), Email = "ex.sync@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
            var appealLecturer = new User { Id = Guid.NewGuid(), Email = "regrade.sync@fpt.edu.vn", FullName = "GV Phúc khảo", Role = UserRole.Lecturer, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv.sync@fpt.edu.vn", StudentCode = "SE189501", FullName = "SV FollowUp Sync", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
            var oralType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
            var multiType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "MULTI", Name = "Đa ý", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP Sync", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = oralType.Id, MaxPoints = 5.00m, GradingMode = SlotGradingMode.TranscriptRubric };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = multiType.Id, MaxPoints = 5.00m, MinSubItems = 2, MaxSubItems = 2, GradingMode = SlotGradingMode.TranscriptRubric };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric Sync", TotalMaxScore = 10.00m };
            var qOral = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = oralType.Id, RubricId = rubric.Id, Title = "Oral Q1", Content = "Explain CQRS", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var qMulti = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = multiType.Id, RubricId = rubric.Id, Title = "Multi Q2", Content = "Case study", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var item1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 1, PromptText = "Sub 1", InternalWeight = 1.00m };
            var item2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 2, PromptText = "Sub 2", InternalWeight = 1.00m };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SYNC-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Sync", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Sync", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-10), ExaminerUserId = examiner.Id, Status = "completed", IsExamPublished = true };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded };

            var oralMain = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qOral.Id, IsFollowUp = false, FollowUpIndex = 0, AiScore = 6.00m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-30) };
            var oralFu = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qOral.Id, IsFollowUp = true, ParentSubmissionId = oralMain.Id, FollowUpIndex = 1, FollowUpPrompt = "Why CQRS?", AiScore = 8.00m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-29) };
            var item1Main = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item1.Id, IsFollowUp = false, FollowUpIndex = 0, AiScore = 6.00m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-28) };
            var item1Fu = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item1.Id, IsFollowUp = true, ParentSubmissionId = item1Main.Id, FollowUpIndex = 1, FollowUpPrompt = "Sub 1 follow-up?", AiScore = 8.00m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-27) };
            var item2Main = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item2.Id, IsFollowUp = false, FollowUpIndex = 0, AiScore = 8.00m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-26) };

            seed.AddRange(officer, examiner, appealLecturer, student, semester, course, oralType, multiType, structure, sec, slot1, slot2, rubric, qOral, qMulti, item1, item2, examSet, session, sessionSet, cand, shift, ticket,
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qOral.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qMulti.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
                oralMain, oralFu, item1Main, item1Fu, item2Main);
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            examinerId = examiner.Id;
            appealLecturerId = appealLecturer.Id;
            studentId = student.Id;
            shiftId = shift.Id;
            ticketId = ticket.Id;
            oralMainId = oralMain.Id;
            oralFuId = oralFu.Id;
            item1MainId = item1Main.Id;
            item1FuId = item1Fu.Id;
        }

        // 1. Override toàn vé lên 8.50 (tất cả main + follow-up đều mang FinalScore = 8.50, GradingStatus = audited)
        await using (var db1 = CreateInMemoryDb(dbName))
        {
            var wholeRes = await new OverrideExamScoreCommandHandler(db1).Handle(
                new OverrideExamScoreCommand(examinerId, ticketId, 8.50m, "Tạm điều chỉnh toàn vé lên 8.50 điểm."),
                CancellationToken.None);
            wholeRes.IsSuccess.Should().BeTrue(wholeRes.Error);
            wholeRes.Value.AuditedScore.Should().Be(8.50m);
            wholeRes.Value.TicketStatus.Should().Be(ExamTicketStatus.AiGraded);
            wholeRes.Value.IsLocked.Should().BeFalse();
        }

        // 2. Sau đó Override đích danh câu Q1 (oralMain) xuống 5.00 -> follow-up con phải đồng bộ 5.00 (KHÔNG bị nuốt thành 8.50!)
        // Slot 1 = 5.00 * 5/10 = 2.50, Slot 2 = 8.50 * 5/10 = 4.25 -> tổng vé = 6.75m
        await using (var db2 = CreateInMemoryDb(dbName))
        {
            var q1Res = await new OverrideExamScoreCommandHandler(db2).Handle(
                new OverrideExamScoreCommand(examinerId, ticketId, 5.00m, "Chấm lại câu 1 chính xác còn 5.00 điểm.", SubmissionId: oralMainId),
                CancellationToken.None);
            q1Res.IsSuccess.Should().BeTrue(q1Res.Error);
            q1Res.Value.AuditedScore.Should().Be(6.75m);
            q1Res.Value.TicketStatus.Should().Be(ExamTicketStatus.AiGraded);
            q1Res.Value.IsLocked.Should().BeFalse();

            var savedOralFu = await db2.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == oralFuId);
            savedOralFu.FinalScore.Should().Be(5.00m);
        }

        // 3. Tiếp tục Override đích danh câu con item1Main xuống 4.00 -> item1Fu phải đồng bộ 4.00
        // Slot 2 raw = (4.00 + 8.50)/2 = 6.25 -> weighted = 3.125; tổng = 2.50 + 3.125 = 5.625 -> 5.63m
        await using (var db3 = CreateInMemoryDb(dbName))
        {
            var item1Res = await new OverrideExamScoreCommandHandler(db3).Handle(
                new OverrideExamScoreCommand(examinerId, ticketId, 4.00m, "Chấm lại ý con 1 còn 4.00 điểm.", SubmissionId: item1MainId),
                CancellationToken.None);
            item1Res.IsSuccess.Should().BeTrue(item1Res.Error);
            item1Res.Value.AuditedScore.Should().Be(5.63m);
            item1Res.Value.TicketStatus.Should().Be(ExamTicketStatus.AiGraded);
            item1Res.Value.IsLocked.Should().BeFalse();

            var savedItem1Fu = await db3.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == item1FuId);
            savedItem1Fu.FinalScore.Should().Be(4.00m);
        }

        // 4. Chốt điểm -> Công bố điểm -> Phúc khảo câu 1 (RegradeAppeal làm tròn 6.336 -> 6.34) -> Khảo thí duyệt APPROVED
        // Slot 1 = 6.34 * 5/10 = 3.17, Slot 2 = 3.125 -> tổng = 6.295 -> 6.30m + CertificateHash VALID
        await using (var pubDb = CreateInMemoryDb(dbName))
        {
            var finRes = await new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommandHandler(pubDb).Handle(
                new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommand(examinerId, shiftId),
                CancellationToken.None);
            finRes.IsSuccess.Should().BeTrue(finRes.Error);

            var pubRes = await new PublishGradesCommandHandler(pubDb).Handle(new PublishGradesCommand(shiftId, officerId), CancellationToken.None);
            pubRes.IsSuccess.Should().BeTrue(pubRes.Error);
        }

        Guid appealId;
        await using (var appealDb = CreateInMemoryDb(dbName))
        {
            var createRes = await new CreateAppealCommandHandler(appealDb).Handle(
                new CreateAppealCommand(studentId, ticketId, oralMainId, "Đề nghị chấm phúc khảo lại câu hỏi số 1."),
                CancellationToken.None);
            createRes.IsSuccess.Should().BeTrue(createRes.Error);
            createRes.Value.OriginalScore.Should().Be(5.00m);
            appealId = createRes.Value.Id;

            var trackedAppeal = await appealDb.AppealRequests.SingleAsync(a => a.Id == appealId);
            trackedAppeal.Status = AppealStatus.AssignedToLecturer;
            trackedAppeal.AssignedTo = appealLecturerId;
            await appealDb.SaveChangesAsync();
        }

        string rehashedCert;
        await using (var regradeDb = CreateInMemoryDb(dbName))
        {
            var regradeRes = await new RegradeAppealCommandHandler(regradeDb).Handle(
                new RegradeAppealCommand(appealId, appealLecturerId, 6.336m, "Giảng viên độc lập chấm lại đạt 6.34 điểm."),
                CancellationToken.None);
            regradeRes.IsSuccess.Should().BeTrue(regradeRes.Error);
            regradeRes.Value.Status.Should().Be(AppealStatus.Approved);
            regradeRes.Value.Decision.Should().Be(AppealStatus.Approved);
            regradeRes.Value.ProposedScore.Should().Be(6.34m, "RegradeAppeal phải làm tròn 2 chữ số thập phân (AwayFromZero)");

            var savedOralFu = await regradeDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == oralFuId);
            savedOralFu.FinalScore.Should().Be(6.34m);

            var savedAudit = await regradeDb.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == ticketId);
            savedAudit.AuditedScore.Should().Be(6.30m);

            rehashedCert = (await regradeDb.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shiftId)).CertificateHash!;
        }

        await using (var duplicateReviewDb = CreateInMemoryDb(dbName))
        {
            var reviewRes = await new ReviewAppealDecisionCommandHandler(duplicateReviewDb).Handle(
                new ReviewAppealDecisionCommand(appealId, officerId, AppealStatus.Approved, 6.34m, "Phê duyệt kết quả chấm phúc khảo câu 1."),
                CancellationToken.None);
            reviewRes.IsSuccess.Should().BeFalse();
            reviewRes.Error.Should().StartWith("CONFLICT:");
        }

        await using (var verifyDb = CreateInMemoryDb(dbName))
        {
            var verifyRes = await new VerifyGradeCertificateQueryHandler(verifyDb).Handle(
                new VerifyGradeCertificateQuery(rehashedCert),
                CancellationToken.None);
            verifyRes.IsSuccess.Should().BeTrue(verifyRes.Error);
            verifyRes.Value.Status.Should().Be("VALID");
            verifyRes.Value.StudentScores.Single(s => s.StudentCode == "SE189501").FinalScore.Should().Be(6.30m);
        }
    }

    [Fact]
    public async Task GradingWorker_TransientUnwrap_UnansweredTextWritingExcludedFromSharedMasterAudio_AndOrphanDraftJobClosed()
    {
        // 1. Xác minh IsTransient unwrap chuỗi InnerException / AggregateException và phân biệt lỗi tạm thời vs vĩnh viễn
        OfficialExamGradingWorker.IsTransient(
            new InvalidOperationException("All STT providers failed", new HttpRequestException("503", null, HttpStatusCode.ServiceUnavailable)))
            .Should().BeTrue();
        OfficialExamGradingWorker.IsTransient(
            new InvalidOperationException("Wrapped timeout", new TimeoutException("timed out")))
            .Should().BeTrue();
        OfficialExamGradingWorker.IsTransient(
            new AmazonS3Exception("outage") { StatusCode = HttpStatusCode.ServiceUnavailable })
            .Should().BeTrue();
        OfficialExamGradingWorker.IsTransient(new IOException("network reset"))
            .Should().BeTrue();
        OfficialExamGradingWorker.IsTransient(
            new AggregateException(new InvalidOperationException("wrapped", new HttpRequestException("429", null, HttpStatusCode.TooManyRequests))))
            .Should().BeTrue();

        OfficialExamGradingWorker.IsTransient(
            new InvalidOperationException("All STT providers failed", new HttpRequestException("400", null, HttpStatusCode.BadRequest)))
            .Should().BeFalse();
        OfficialExamGradingWorker.IsTransient(
            new AmazonS3Exception("missing") { StatusCode = HttpStatusCode.NotFound })
            .Should().BeFalse();
        OfficialExamGradingWorker.IsTransient(
            new InvalidOperationException("AUDIO_INTEGRITY_MISMATCH: hash mismatch"))
            .Should().BeFalse();

        // 2. Vé hỗn hợp: 1 câu Oral + 1 câu TEXT_WRITING bỏ trống (WrittenAnswerText == null, pending) + 1 draft có GradingJob mồ côi
        var dbName = $"Mf04V4WorkerUnansweredText_{Guid.NewGuid():N}";
        const string masterAudioKey = "official-exams/01_SE189502_master.webm";
        var masterSha = new string('e', 64);

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.VerifySha256Async(masterAudioKey, masterSha, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        storageMock.Setup(s => s.OpenReadStreamAsync(masterAudioKey, It.IsAny<CancellationToken>())).ReturnsAsync(() => new MemoryStream([1, 2, 3, 4]));

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult("Verified whisper transcript", "Verified whisper transcript", "WhisperTest", false, null, 0.95d));

        AiGradingRequest? capturedRequest = null;
        var gradingMock = new Mock<IAiGradingService>();
        gradingMock.Setup(g => g.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedRequest = req)
            .ReturnsAsync(new AiGradingResult { Score = 8.00m, ConfidenceScore = 0.95m, Feedback = "OK", CotTrace = "OK" });

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddSingleton(storageMock.Object);
        services.AddSingleton(sttMock.Object);
        services.AddSingleton(gradingMock.Object);

        await using var provider = services.BuildServiceProvider();
        Guid oralSubId;
        Guid oralJobId;
        Guid draftSubId;
        Guid draftJobId;

        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.u@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv.u@fpt.edu.vn", StudentCode = "SE189502", FullName = "SV Mixed", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
            var oralType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
            var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITE", Name = "Tự luận", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 2, IsActive = true, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP Mixed", StructureKind = ExamStructureKind.Official, TotalQuestions = 3, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = oralType.Id, MaxPoints = 4.00m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = writingType.Id, MaxPoints = 3.00m, GradingMode = SlotGradingMode.TextRubric };
            var slot3 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 3, GlobalOrderIndex = 3, QuestionTypeId = writingType.Id, MaxPoints = 3.00m, GradingMode = SlotGradingMode.TextRubric };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric", TotalMaxScore = 10.00m };
            var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Accuracy", MaxScore = 10.00m, Weight = 1.00m, OrderIndex = 1 };
            var qOral = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = oralType.Id, RubricId = rubric.Id, Title = "Oral Q1", Content = "Explain async", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var qWriteEmpty = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Write Q2", Content = "Essay", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var qWriteDraft = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Write Q3", Content = "Draft essay", SampleAnswer = new string('C', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "MIX-U1", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Mixed", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Mixed", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = "in_progress" };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted, AudioObjectKey = masterAudioKey, AudioHashSha256 = masterSha };

            var oralSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qOral.Id, AudioObjectKey = null, TranscriptWhisper = "SPOOFED CLIENT TEXT", GradingStatus = "pending" };
            var unansweredWritingSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qWriteEmpty.Id, AudioObjectKey = null, WrittenAnswerText = null, GradingStatus = "pending" };
            var draftSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qWriteDraft.Id, AudioObjectKey = null, WrittenAnswerText = "Draft typing", GradingStatus = "draft" };
            var oralJob = new GradingJob { Id = Guid.NewGuid(), SubmissionId = oralSub.Id, Status = "pending" };
            var draftJob = new GradingJob { Id = Guid.NewGuid(), SubmissionId = draftSub.Id, Status = "pending" };

            db.AddRange(officer, student, semester, course, oralType, writingType, structure, sec, slot1, slot2, slot3, rubric, c1, qOral, qWriteEmpty, qWriteDraft, examSet, session, sessionSet, cand, shift, ticket,
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qOral.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qWriteEmpty.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
                new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qWriteDraft.Id, StructureSlotId = slot3.Id, OrderIndex = 3 },
                oralSub, unansweredWritingSub, draftSub, oralJob, draftJob);
            await db.SaveChangesAsync();

            oralSubId = oralSub.Id;
            oralJobId = oralJob.Id;
            draftSubId = draftSub.Id;
            draftJobId = draftJob.Id;
        }

        var worker = new OfficialExamGradingWorker(
            Mock.Of<IOfficialExamGradingQueue>(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamGradingWorker>.Instance);

        await worker.ProcessAsync(new OfficialExamGradingTask(oralJobId, oralSubId), CancellationToken.None);
        storageMock.Verify(s => s.VerifySha256Async(masterAudioKey, masterSha, It.IsAny<CancellationToken>()), Times.Once);
        sttMock.Verify(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Once);
        capturedRequest.Should().NotBeNull();
        capturedRequest!.Transcript.Should().Be("Verified whisper transcript");

        await worker.ProcessAsync(new OfficialExamGradingTask(draftJobId, draftSubId), CancellationToken.None);
        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var savedDraft = await verifyDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == draftSubId);
        savedDraft.GradingStatus.Should().Be("draft");
        savedDraft.AiScore.Should().BeNull();
        var savedDraftJob = await verifyDb.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == draftJobId);
        savedDraftJob.Status.Should().Be("completed");
        savedDraftJob.CompletedAt.Should().NotBeNull();
    }

    [Fact]
    public async Task AuditEvidence_MixedOralAndTextWriting_FallsBackMasterAudioToSingleOral_AndLoadsCriterionMetadataFromAuditDetail()
    {
        await using var context = CreateInMemoryDb();
        const string masterAudioKey = "official-exams/01_SE189503_master.webm";
        var masterSha = new string('f', 64);

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.CreatePresignedDownloadUrlAsync(masterAudioKey, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult("https://r2.example.test/signed-master.webm", masterAudioKey, DateTime.UtcNow.AddMinutes(15)));

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.ev@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.ev@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var appealLecturer = new User { Id = Guid.NewGuid(), Email = "ap.ev@fpt.edu.vn", FullName = "Regrader", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.ev@fpt.edu.vn", StudentCode = "SE189503", FullName = "SV Evidence", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
        var oralType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITE", Name = "Viết", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 2, IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP Ev", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = oralType.Id, MaxPoints = 6.00m, GradingMode = SlotGradingMode.TranscriptRubric };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = writingType.Id, MaxPoints = 4.00m, GradingMode = SlotGradingMode.TextRubric };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric Ev", TotalMaxScore = 10.00m };
        var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Architecture Clarity", MaxScore = 6.00m, Weight = 0.60m, OrderIndex = 1 };
        var c2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Depth", MaxScore = 4.00m, Weight = 0.40m, OrderIndex = 2 };
        var qOral = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = oralType.Id, RubricId = rubric.Id, Title = "Oral Q1", Content = "Explain DI", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var qWrite = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Write Q2", Content = "Essay", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "EV-01", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Ev", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Ev", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), ExaminerUserId = examiner.Id, Status = "completed", IsExamPublished = true };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, AudioObjectKey = masterAudioKey, AudioHashSha256 = masterSha };

        var oralSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qOral.Id, AudioObjectKey = null, TranscriptWhisper = "Oral answer", FinalScore = 8.00m, GradingStatus = "audited", SubmittedAt = DateTime.UtcNow.AddMinutes(-20) };
        var writeSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qWrite.Id, AudioObjectKey = null, WrittenAnswerText = "Written essay", AiScore = 8.00m, FinalScore = 8.00m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-15) };
        var audit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket.Id, LecturerId = examiner.Id, OriginalAiScore = 0m, AuditedScore = 8.00m, OverrideReason = "Chấm thủ công không qua AI.", IsLocked = true, AuditedAt = DateTime.UtcNow.AddMinutes(-10) };
        var auditDetail = new LecturerAuditDetail { Id = Guid.NewGuid(), AuditId = audit.Id, CriterionId = c1.Id, SubmissionId = oralSub.Id, AiScore = 0m, AuditedScore = 5.50m, LecturerComment = "Trình bày kiến trúc rõ ràng." };
        var appeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id, SubmissionId = oralSub.Id, Reason = "Xin xem lại câu 1", Status = AppealStatus.AssignedToLecturer, AssignedTo = appealLecturer.Id };

        context.AddRange(officer, examiner, appealLecturer, student, semester, course, oralType, writingType, structure, sec, slot1, slot2, rubric, c1, c2, qOral, qWrite, examSet, session, sessionSet, cand, shift, ticket,
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qOral.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qWrite.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
            oralSub, writeSub, audit, auditDetail, appeal);
        await context.SaveChangesAsync();

        var auditRes = await new GetAuditEvidenceQueryHandler(context, storageMock.Object).Handle(new GetAuditEvidenceQuery(shift.Id, examiner.Id), CancellationToken.None);
        auditRes.IsSuccess.Should().BeTrue(auditRes.Error);
        var auditItem = auditRes.Value.Single();

        var evOral = auditItem.MainSubmissions!.Single(m => m.SubmissionId == oralSub.Id);
        evOral.AudioR2Url.Should().Be("https://r2.example.test/signed-master.webm");
        evOral.AudioHashSha256.Should().Be(masterSha);
        evOral.CriterionDetails.Should().ContainSingle(cd =>
            cd.CriterionId == c1.Id
            && cd.CriterionName == "Architecture Clarity"
            && cd.MaxScore == 6.00m
            && cd.AuditedScore == 5.50m);

        var evWriting = auditItem.MainSubmissions!.Single(m => m.SubmissionId == writeSub.Id);
        evWriting.AudioR2Url.Should().BeNull();
        evWriting.AudioHashSha256.Should().BeNull();

        var appealRes = await new GetAppealEvidenceQueryHandler(context, storageMock.Object).Handle(new GetAppealEvidenceQuery(appeal.Id, appealLecturer.Id), CancellationToken.None);
        appealRes.IsSuccess.Should().BeTrue(appealRes.Error);
        var appealOral = appealRes.Value.MainSubmissions!.Single(m => m.SubmissionId == oralSub.Id);
        appealOral.CriterionDetails.Should().ContainSingle(cd =>
            cd.CriterionId == c1.Id
            && cd.CriterionName == "Architecture Clarity"
            && cd.MaxScore == 6.00m);
    }

    [Fact]
    public async Task OverrideExamScore_ValidatesCriterionDetailsBoundsOwnership_AndSetsZeroOriginalAiScoreOnEmptyTicket()
    {
        // 1. Validator chặn CriterionId rỗng, điểm âm / > 10, AiScore > 10, SubmissionId rỗng
        var validator = new OverrideExamScoreCommandValidator();
        var invalidValidatorCases = new[]
        {
            new OverrideCriterionScoreDto(Guid.Empty, 5.0m),
            new OverrideCriterionScoreDto(Guid.NewGuid(), -0.5m),
            new OverrideCriterionScoreDto(Guid.NewGuid(), 10.5m),
            new OverrideCriterionScoreDto(Guid.NewGuid(), 5.0m, AiScore: 11.0m),
            new OverrideCriterionScoreDto(Guid.NewGuid(), 5.0m, SubmissionId: Guid.Empty)
        };
        foreach (var badDetail in invalidValidatorCases)
        {
            var valRes = await validator.ValidateAsync(new OverrideExamScoreCommand(
                Guid.NewGuid(), Guid.NewGuid(), 6.0m, "Lý do hợp lệ tối thiểu mười ký tự.", CriterionDetails: [badDetail]));
            valRes.IsValid.Should().BeFalse();
        }

        // 2. Handler kiểm tra ownership CriterionId + MaxScore + detail.SubmissionId + OriginalAiScore = 0.00m trên vé trống
        await using var context = CreateInMemoryDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.val@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.val@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student1 = new User { Id = Guid.NewGuid(), Email = "sv1.val@fpt.edu.vn", StudentCode = "SE189504", FullName = "SV 1", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv2.val@fpt.edu.vn", StudentCode = "SE189505", FullName = "SV Empty", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
        var rubric1 = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric 1", TotalMaxScore = 10.00m };
        var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric1.Id, CriterionName = "Core Concepts", MaxScore = 4.00m, Weight = 0.40m, OrderIndex = 1 };
        var c2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric1.Id, CriterionName = "Application", MaxScore = 6.00m, Weight = 0.60m, OrderIndex = 2 };
        var otherRubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Other Rubric", TotalMaxScore = 10.00m };
        var otherCriterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = otherRubric.Id, CriterionName = "Foreign Criterion", MaxScore = 10.00m, Weight = 1.00m, OrderIndex = 1 };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric1.Id, Title = "Q1", Content = "Content 1", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric1.Id, Title = "Q2", Content = "Content 2", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP Val", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE Val", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Val", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), ExaminerUserId = examiner.Id, Status = "completed" };
        var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded };
        var emptyTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, SeatNumber = 2, Status = ExamTicketStatus.Locked, IsLocked = false };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket1.Id, ExamQuestionId = q1.Id, AiScore = 6.00m, GradingStatus = "ai_graded" };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket1.Id, ExamQuestionId = q2.Id, AiScore = 7.00m, GradingStatus = "ai_graded" };

        context.AddRange(officer, examiner, student1, student2, semester, course, rubric1, c1, c2, otherRubric, otherCriterion, q1, q2, structure, session, shift, ticket1, emptyTicket, sub1, sub2);
        await context.SaveChangesAsync();

        var handler = new OverrideExamScoreCommandHandler(context);

        var overMaxRes = await handler.Handle(new OverrideExamScoreCommand(
            examiner.Id, ticket1.Id, 7.50m, "Chấm vượt quá MaxScore của tiêu chí 1.",
            CriterionDetails: [new OverrideCriterionScoreDto(c1.Id, 5.00m, SubmissionId: sub1.Id)],
            SubmissionId: sub1.Id), CancellationToken.None);
        overMaxRes.IsSuccess.Should().BeFalse();
        overMaxRes.Error.Should().StartWith("VALIDATION:");

        var foreignCritRes = await handler.Handle(new OverrideExamScoreCommand(
            examiner.Id, ticket1.Id, 7.50m, "Gửi tiêu chí thuộc Rubric khác câu hỏi.",
            CriterionDetails: [new OverrideCriterionScoreDto(otherCriterion.Id, 5.00m, SubmissionId: sub1.Id)],
            SubmissionId: sub1.Id), CancellationToken.None);
        foreignCritRes.IsSuccess.Should().BeFalse();
        foreignCritRes.Error.Should().StartWith("VALIDATION:");

        var foreignSubRes = await handler.Handle(new OverrideExamScoreCommand(
            examiner.Id, ticket1.Id, 7.50m, "Gửi SubmissionId không thuộc vé thi này.",
            CriterionDetails: [new OverrideCriterionScoreDto(c1.Id, 3.00m, SubmissionId: Guid.NewGuid())],
            SubmissionId: sub1.Id), CancellationToken.None);
        foreignSubRes.IsSuccess.Should().BeFalse();
        foreignSubRes.Error.Should().StartWith("VALIDATION:");

        var mismatchedSubRes = await handler.Handle(new OverrideExamScoreCommand(
            examiner.Id, ticket1.Id, 7.50m, "Gửi detail.SubmissionId lệch với request.SubmissionId.",
            CriterionDetails: [new OverrideCriterionScoreDto(c1.Id, 3.00m, SubmissionId: sub2.Id)],
            SubmissionId: sub1.Id), CancellationToken.None);
        mismatchedSubRes.IsSuccess.Should().BeFalse();
        mismatchedSubRes.Error.Should().StartWith("VALIDATION:");

        var validRes = await handler.Handle(new OverrideExamScoreCommand(
            examiner.Id, ticket1.Id, 7.50m, "Chấm lại câu 1 hợp lệ đúng rubric và phạm vi.",
            CriterionDetails:
            [
                new OverrideCriterionScoreDto(c1.Id, 3.50m, "Đạt ý cốt lõi", SubmissionId: sub1.Id),
                new OverrideCriterionScoreDto(c2.Id, 4.00m, "Vận dụng thực tế tốt", SubmissionId: sub1.Id)
            ],
            SubmissionId: sub1.Id), CancellationToken.None);
        validRes.IsSuccess.Should().BeTrue(validRes.Error);

        var emptyOverrideRes = await handler.Handle(new OverrideExamScoreCommand(
            examiner.Id, emptyTicket.Id, 5.00m, "Hậu kiểm thí sinh nộp trống do sự cố thiết bị."), CancellationToken.None);
        emptyOverrideRes.IsSuccess.Should().BeTrue(emptyOverrideRes.Error);
        emptyOverrideRes.Value.OriginalAiScore.Should().Be(0.00m, "vé chưa có điểm AI không được mượn AuditedScore làm OriginalAiScore");
        emptyOverrideRes.Value.AuditedScore.Should().Be(5.00m);
    }
}
