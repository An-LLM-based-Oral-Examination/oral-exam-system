using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Auth;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.AcademicCatalog.Commands.UpdateAcademicProgram;
using OralExamination.Application.Features.Admin.Commands.ResetUserPassword;
using OralExamination.Application.Features.Auth.Commands.ChangePassword;
using OralExamination.Application.Features.Auth.Commands.RefreshToken;
using OralExamination.Application.Features.Courses.Commands.CreateCourseClo;
using OralExamination.Application.Features.Courses.Commands.UpdateCourse;
using OralExamination.Application.Features.Courses.Queries.GetCourses;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CloseInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.DeleteInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.ResumeInClassShift;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftsByClass;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.ApproveExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CurateExamQuestionBank;
using OralExamination.Application.Features.OfficialExams.Commands.ReturnExamSetForRevision;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.Practice.Commands.CompletePracticeSession;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeBatch;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features;

public sealed class Wave2CoreBackendProductionReadinessTests
{
    private static OralExamDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"wave2-core-be-{Guid.NewGuid():N}")
            .Options);

    private static Rubric CreateTwoCriteriaRubric(Guid courseId, string name, decimal c1Max = 6.0m, decimal c2Max = 4.0m)
    {
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Name = name,
            TotalMaxScore = c1Max + c2Max,
            IsActive = true
        };
        rubric.Criteria.Add(new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubric.Id,
            CriterionName = "Core Concept",
            MaxScore = c1Max,
            Weight = c1Max / 10.0m,
            BloomLevel = BloomLevel.Understand,
            OrderIndex = 1
        });
        rubric.Criteria.Add(new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubric.Id,
            CriterionName = "Applied Example",
            MaxScore = c2Max,
            Weight = c2Max / 10.0m,
            BloomLevel = BloomLevel.Apply,
            OrderIndex = 2
        });
        return rubric;
    }

    // -------------------------------------------------------------------------
    // P0-10: MF-03 Studio Draft (BANK_READY) lifecycle across Submit/Approve/Return
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P0-10: Submit -> Return -> Approve đồng bộ BankReady (IsActive=true) và PendingCuration (IsActive=false) không kẹt SUBMITTED_FOR_REVIEW")]
    public async Task P0_10_StudioDraftBankReady_TransitionsAcrossSubmitReturnAndApprove_WithoutGettingStuck()
    {
        await using var db = CreateDbContext();

        var head = new User { Id = Guid.NewGuid(), Email = "head-p010@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec-p010@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "CLO1", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "THEORY", Name = "Lý thuyết", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Official BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, MediumCount = 2, RequiredSetCount = 2, IsActive = true };
        var rubric = CreateTwoCriteriaRubric(course.Id, "Rubric P0-10");

        var studioBankReadySource = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Studio Draft BankReady",
            Content = "Trình bày Clean Architecture và Dependency Rule trong hệ thống enterprise.",
            SampleAnswer = new string('A', 65),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = lec.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        var pendingCurationSource = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Inline Pending Curation",
            Content = "So sánh CQRS và kiến trúc CRUD truyền thống trong microservice.",
            SampleAnswer = new string('B', 65),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsPaperCopy = false,
            IsActive = false
        };

        var paperCopy1 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            OriginQuestionId = studioBankReadySource.Id,
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = studioBankReadySource.Title,
            Content = studioBankReadySource.Content,
            SampleAnswer = studioBankReadySource.SampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = lec.Id,
            IsPaperCopy = true,
            IsActive = true
        };
        var paperCopy2 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            OriginQuestionId = pendingCurationSource.Id,
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = pendingCurationSource.Title,
            Content = pendingCurationSource.Content,
            SampleAnswer = pendingCurationSource.SampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsPaperCopy = true,
            IsActive = true
        };

        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            CreatedBy = lec.Id,
            SetCode = "SWD-P010-01",
            Status = ExamSetStatus.Draft,
            IsActive = true
        };
        examSet.ExamSetQuestions.Add(new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamQuestionId = paperCopy1.Id,
            SourceQuestionId = studioBankReadySource.Id,
            IsBankQuestion = false,
            OrderIndex = 1
        });
        examSet.ExamSetQuestions.Add(new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamQuestionId = paperCopy2.Id,
            SourceQuestionId = pendingCurationSource.Id,
            IsBankQuestion = false,
            OrderIndex = 2
        });

        db.Users.AddRange(head, lec);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(qType);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        db.ExamStructures.Add(structure);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.AddRange(studioBankReadySource, pendingCurationSource, paperCopy1, paperCopy2);
        db.ExamSets.Add(examSet);
        await db.SaveChangesAsync();

        // 1. Submit -> both non-paper-copy sources move to SUBMITTED_FOR_REVIEW
        var submitRes = await new SubmitExamSetForReviewCommandHandler(db)
            .Handle(new SubmitExamSetForReviewCommand(examSet.Id, lec.Id, UserRole.Lecturer), CancellationToken.None);
        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == studioBankReadySource.Id)).ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == pendingCurationSource.Id)).ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);

        // 2. Return for revision -> both move to NEEDS_REVISION (IsActive = false)
        var returnRes = await new ReturnExamSetForRevisionCommandHandler(db)
            .Handle(new ReturnExamSetForRevisionCommand(examSet.Id, "Cần bổ sung chi tiết câu trả lời mẫu.", head.Id, UserRole.DepartmentHead), CancellationToken.None);
        returnRes.IsSuccess.Should().BeTrue(returnRes.Error);

        var returnedBankReady = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == studioBankReadySource.Id);
        returnedBankReady.ApprovalStatus.Should().Be(ApprovalStatus.NeedsRevision);
        returnedBankReady.IsActive.Should().BeFalse();

        var returnedPending = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == pendingCurationSource.Id);
        returnedPending.ApprovalStatus.Should().Be(ApprovalStatus.NeedsRevision);
        returnedPending.IsActive.Should().BeFalse();

        // 3. Re-submit returned exam set (after lecturer edits draft) -> PaperCopy + Source still at NEEDS_REVISION must transition cleanly to SubmittedForReview -> Approve
        examSet.Status = ExamSetStatus.Draft;
        await db.SaveChangesAsync();

        var resubmitRes = await new SubmitExamSetForReviewCommandHandler(db)
            .Handle(new SubmitExamSetForReviewCommand(examSet.Id, lec.Id, UserRole.Lecturer), CancellationToken.None);
        resubmitRes.IsSuccess.Should().BeTrue(resubmitRes.Error);

        var approveRes = await new ApproveExamSetCommandHandler(db)
            .Handle(new ApproveExamSetCommand(examSet.Id, "Đạt chuẩn duyệt", head.Id, UserRole.DepartmentHead), CancellationToken.None);
        approveRes.IsSuccess.Should().BeTrue(approveRes.Error);

        var approvedBankReady = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == studioBankReadySource.Id);
        approvedBankReady.ApprovalStatus.Should().Be(ApprovalStatus.Approved);
        approvedBankReady.ApprovedBy.Should().Be(head.Id);
        approvedBankReady.ApprovedAt.Should().NotBeNull();
        approvedBankReady.IsActive.Should().BeTrue("BANK_READY source must become active upon ExamSet approval");

        var approvedPending = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == pendingCurationSource.Id);
        approvedPending.ApprovalStatus.Should().Be(ApprovalStatus.Approved);
        approvedPending.ApprovedBy.Should().Be(head.Id);
        approvedPending.IsActive.Should().BeFalse("PENDING_CURATION source must remain inactive until curated into bank");
    }

    // -------------------------------------------------------------------------
    // P0-12: MF-01 PracticeSession.TotalScore loads Details + Criterion
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P0-12: CompletePracticeSession và PracticeSessionTimeoutHelper nạp Details.Criterion để tính đúng điểm bù rubric")]
    public async Task P0_12_PracticeSessionTotalScore_IncludesRubricDetailsAndCriteria_ForAccurateFollowUpMerge()
    {
        await using var db = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var rubric = CreateTwoCriteriaRubric(courseId, "Practice Rubric", c1Max: 5.0m, c2Max: 5.0m);
        var crit1 = rubric.Criteria.ElementAt(0);
        var crit2 = rubric.Criteria.ElementAt(1);
        var qId = Guid.NewGuid();

        db.Rubrics.Add(rubric);

        // Main answer: crit1 = 5.0/5.0, crit2 = 2.0/5.0 => TotalScore = 7.0
        // Follow-up targeted crit2 and scored 4.0/5.0 (scaled TotalScore = 8.0) => merged rubric sum = 5.0 + 4.0 = 9.0
        // Without Details.Criterion loaded, fallback would return Max(7.0, 8.0) = 8.0 instead of 9.0!
        var session1 = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            StudentId = studentId,
            PracticeMode = "per_question",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow.AddMinutes(-2),
            LastActivityAt = DateTime.UtcNow,
            SelectedQuestionIds = [qId]
        };
        var mainAns1 = new PracticeAnswer { Id = Guid.NewGuid(), SessionId = session1.Id, QuestionId = qId, StudentId = studentId, OrderIndex = 1, AnswerText = "Main", IsFollowUp = false, Status = "graded" };
        var fuAns1 = new PracticeAnswer { Id = Guid.NewGuid(), SessionId = session1.Id, QuestionId = qId, StudentId = studentId, OrderIndex = 2, AnswerText = "FU", IsFollowUp = true, ParentAnswerId = mainAns1.Id, Status = "graded" };
        var mainEval1 = new AiEvaluation
        {
            Id = Guid.NewGuid(), AnswerType = "practice", StudentId = studentId, PracticeAnswerId = mainAns1.Id, TotalScore = 7.0m, EvaluatedAt = DateTime.UtcNow.AddMinutes(-1),
            Details =
            [
                new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = crit1.Id, Score = 5.0m },
                new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = crit2.Id, Score = 2.0m }
            ]
        };
        var fuEval1 = new AiEvaluation
        {
            Id = Guid.NewGuid(), AnswerType = "practice", StudentId = studentId, PracticeAnswerId = fuAns1.Id, TotalScore = 8.0m, EvaluatedAt = DateTime.UtcNow,
            Details = [new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = crit2.Id, Score = 4.0m }]
        };

        db.PracticeSessions.Add(session1);
        db.PracticeAnswers.AddRange(mainAns1, fuAns1);
        db.AiEvaluations.AddRange(mainEval1, fuEval1);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var completeRes = await new CompletePracticeSessionCommandHandler(db)
            .Handle(new CompletePracticeSessionCommand(session1.Id, studentId), CancellationToken.None);
        completeRes.IsSuccess.Should().BeTrue(completeRes.Error);
        (await db.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == session1.Id)).TotalScore.Should().Be(9.0m);

        // Also test PracticeSessionTimeoutHelper.TryAutoCloseIfTimedOutAsync
        var session2 = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            StudentId = studentId,
            PracticeMode = "per_question",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow.AddMinutes(-20),
            LastActivityAt = DateTime.UtcNow.AddMinutes(-10),
            SelectedQuestionIds = [qId]
        };
        var mainAns2 = new PracticeAnswer { Id = Guid.NewGuid(), SessionId = session2.Id, QuestionId = qId, StudentId = studentId, OrderIndex = 1, AnswerText = "Main", IsFollowUp = false, Status = "graded" };
        var fuAns2 = new PracticeAnswer { Id = Guid.NewGuid(), SessionId = session2.Id, QuestionId = qId, StudentId = studentId, OrderIndex = 2, AnswerText = "FU", IsFollowUp = true, ParentAnswerId = mainAns2.Id, Status = "graded" };
        var mainEval2 = new AiEvaluation
        {
            Id = Guid.NewGuid(), AnswerType = "practice", StudentId = studentId, PracticeAnswerId = mainAns2.Id, TotalScore = 7.0m, EvaluatedAt = DateTime.UtcNow.AddMinutes(-11),
            Details =
            [
                new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = crit1.Id, Score = 5.0m },
                new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = crit2.Id, Score = 2.0m }
            ]
        };
        var fuEval2 = new AiEvaluation
        {
            Id = Guid.NewGuid(), AnswerType = "practice", StudentId = studentId, PracticeAnswerId = fuAns2.Id, TotalScore = 8.0m, EvaluatedAt = DateTime.UtcNow.AddMinutes(-10),
            Details = [new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = crit2.Id, Score = 4.0m }]
        };
        db.PracticeSessions.Add(session2);
        db.PracticeAnswers.AddRange(mainAns2, fuAns2);
        db.AiEvaluations.AddRange(mainEval2, fuEval2);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var trackedSession2 = await db.PracticeSessions.FirstAsync(s => s.Id == session2.Id);
        var closed = await PracticeSessionTimeoutHelper.TryAutoCloseIfTimedOutAsync(db, trackedSession2, 5, CancellationToken.None);
        closed.Should().BeTrue();
        trackedSession2.TotalScore.Should().Be(9.0m);
    }

    // -------------------------------------------------------------------------
    // P0-15 BE: MF-02 Auto-Save Transcript must NOT overwrite pending follow-up prompt
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P0-15 BE: Auto-save/hiệu đính transcript câu chính KHÔNG ghi đè PromptText của câu hỏi phụ đang chờ")]
    public async Task P0_15_SubmitMockExamAnswer_EditingMainTranscript_PreservesExistingPendingFollowUpPrompt()
    {
        await using var db = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();
        var rubric = CreateTwoCriteriaRubric(courseId, "Mock Rubric");

        db.Courses.Add(new Course { Id = courseId, Code = "PRN231", Name = ".NET", Credits = 3, SemesterId = Guid.NewGuid(), MaxFollowUpQuestions = 2, IsActive = true });
        db.Rubrics.Add(rubric);
        db.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = questionId, CourseId = courseId, RubricId = rubric.Id, Title = "DI", Content = "Giải thích Dependency Injection.",
            SampleAnswer = new string('S', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Understand, ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        });

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            HasFollowUp = true,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(40),
            Status = "in_progress"
        };
        var mainAnswer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            OrderIndex = 1,
            Status = "answered",
            AnswerText = "Dependency Injection giúp giảm coupling giữa các module trong ứng dụng.",
            InitialVoiceTranscript = "Dependency Injection giúp giảm coupling giữa các module trong ứng dụng.",
            TimeTakenSeconds = 20,
            IsFollowUp = false
        };
        const string originalFollowUpPrompt = "Bạn hãy so sánh vòng đời Scoped và Transient trong ASP.NET Core DI container?";
        var pendingFollowUp = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            OrderIndex = 1,
            Status = "pending",
            AnswerText = null,
            IsFollowUp = true,
            ParentAnswerId = mainAnswer.Id,
            PromptText = originalFollowUpPrompt
        };
        session.Answers.Add(mainAnswer);
        session.Answers.Add(pendingFollowUp);
        db.MockExamSessions.Add(session);
        await db.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.NormalizeTranscript(It.IsAny<string>())).Returns<string>(t => t);
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult { Score = 7.0m, FollowUpPrompt = "Một câu hỏi phụ hoàn toàn khác sẽ gây lệch đề!" });

        var handler = new SubmitMockExamAnswerCommandHandler(db, sttMock.Object, aiMock.Object);
        var editRes = await handler.Handle(new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: null,
            FileName: null,
            ContentType: null,
            TimeTakenSeconds: 25,
            DirectTranscript: "Dependency Injection giúp giảm coupling giữa các module trong ứng dụng .NET 8."), CancellationToken.None);

        editRes.IsSuccess.Should().BeTrue(editRes.Error);
        editRes.Value!.FollowUpPrompt.Should().Be(originalFollowUpPrompt);
        editRes.Value.FollowUpAnswerId.Should().Be(pendingFollowUp.Id);

        var persistedPending = await db.MockExamAnswers.AsNoTracking().SingleAsync(a => a.Id == pendingFollowUp.Id);
        persistedPending.PromptText.Should().Be(originalFollowUpPrompt);
        aiMock.Verify(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // -------------------------------------------------------------------------
    // P0-16 BE: MF-05 2-minute grace window on ResumeInClassShift & CloseInClassShift
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P0-16 BE: ResumeInClassShift trong 2 phút grace trả trạng thái mở (RemainingSeconds=0, TimedOut=false) và chỉ chốt sau khi hết grace")]
    public async Task P0_16_ResumeInClassShift_HonorsTwoMinuteGraceWindow_BeforeFinalizingParticipant()
    {
        await using var db = CreateDbContext();
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv-p016@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-p016@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1801", Name = "SE1801", CourseId = course.Id, Course = course, LecturerId = lecturer.Id, IsActive = true };
        var q = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = Guid.NewGuid(), Title = "Q1", Content = "Content", Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Understand, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            Class = cls,
            LecturerId = lecturer.Id,
            ShiftName = "Ca Grace",
            StartTime = DateTime.UtcNow.AddMinutes(-20),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            ExamDurationMinutes = 10,
            TotpSecretKey = "JBSWY3DPEHPK3PXP",
            Status = "IN_PROGRESS"
        };
        // Joined 10m 45s ago -> personal exam ended 45s ago, STILL inside 2-minute ClosedAnswerGrace!
        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = q.Id,
            AssignedQuestionIdsJson = $"[\"{q.Id}\"]",
            JoinedAt = DateTime.UtcNow.AddMinutes(-10).AddSeconds(-45),
            Status = "JOINED"
        };

        db.Users.AddRange(lecturer, student);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student.Id, Status = "enrolled" });
        db.PracticeQuestions.Add(q);
        db.InClassExamShifts.Add(shift);
        db.InClassShiftParticipants.Add(participant);
        await db.SaveChangesAsync();

        var queue = new Mock<IGradingQueueChannel>();
        var handler = new ResumeInClassShiftCommandHandler(db, queue.Object);

        // Inside 2-minute grace: must NOT finalize prematurely
        var inGraceRes = await handler.Handle(new ResumeInClassShiftCommand(student.Id, shift.Id), CancellationToken.None);
        inGraceRes.IsSuccess.Should().BeTrue(inGraceRes.Error);
        inGraceRes.Value!.TimedOut.Should().BeFalse();
        inGraceRes.Value.RemainingSeconds.Should().Be(0);
        inGraceRes.Value.Status.Should().Be("JOINED");
        (await db.InClassExamSubmissions.CountAsync()).Should().Be(0);
        queue.Verify(c => c.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()), Times.Never);

        // Past 2-minute grace: MUST finalize and enqueue
        participant.JoinedAt = DateTime.UtcNow.AddMinutes(-13);
        await db.SaveChangesAsync();

        var pastGraceRes = await handler.Handle(new ResumeInClassShiftCommand(student.Id, shift.Id), CancellationToken.None);
        pastGraceRes.IsSuccess.Should().BeTrue(pastGraceRes.Error);
        pastGraceRes.Value!.TimedOut.Should().BeTrue();
        pastGraceRes.Value.Status.Should().Be("SUBMITTED");
        queue.Verify(c => c.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    // -------------------------------------------------------------------------
    // P1-14 BE: Admin self password reset rejected
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-14 BE: ResetUserPassword từ chối Admin tự reset mật khẩu của chính mình (CONFLICT) mà không thu hồi phiên")]
    public async Task P1_14_ResetUserPassword_RejectsSelfReset_WithoutRevokingSession()
    {
        await using var db = CreateDbContext();
        var hasher = new Pbkdf2PasswordHasher();
        var adminId = Guid.NewGuid();
        var oldHash = hasher.Hash("AdminSecret#2026");

        db.Users.Add(new User
        {
            Id = adminId,
            Email = "admin-self@fpt.edu.vn",
            FullName = "Admin Self",
            PasswordHash = oldHash,
            Role = UserRole.Admin,
            IsActive = true,
            AuthVersion = 4
        });
        db.RefreshTokens.Add(new RefreshToken
        {
            Id = Guid.NewGuid(),
            UserId = adminId,
            TokenHash = "admin-active-token",
            ExpiresAt = DateTime.UtcNow.AddDays(7)
        });
        await db.SaveChangesAsync();

        var res = await new ResetUserPasswordCommandHandler(db, hasher)
            .Handle(new ResetUserPasswordCommand(adminId, adminId, "NewTempPass#2026"), CancellationToken.None);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("CONFLICT:");
        var admin = await db.Users.Include(u => u.RefreshTokens).SingleAsync(u => u.Id == adminId);
        admin.AuthVersion.Should().Be(4);
        admin.PasswordHash.Should().Be(oldHash);
        admin.RefreshTokens.Should().OnlyContain(t => t.RevokedAt == null);
    }

    // -------------------------------------------------------------------------
    // P1-17 BE: Semester filter via CourseOfferings + UpdateCourse head sync on program change
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-17 BE: GetCourses lọc theo học kỳ qua course_offerings và UpdateCourse đồng bộ DepartmentHead khi đổi ngành")]
    public async Task P1_17_CoursesSemesterFilterViaOfferings_AndUpdateCourseDepartmentHeadSyncOnProgramChange()
    {
        await using var db = CreateDbContext();
        var admin = new User { Id = Guid.NewGuid(), Email = "admin-p117@fpt.edu.vn", FullName = "Admin", Role = UserRole.Admin, IsActive = true };
        var headSe = new User { Id = Guid.NewGuid(), Email = "headse-p117@fpt.edu.vn", FullName = "Head SE", Role = UserRole.DepartmentHead, IsActive = true };
        var headEnt = new User { Id = Guid.NewGuid(), Email = "headent-p117@fpt.edu.vn", FullName = "Head ENT", Role = UserRole.DepartmentHead, IsActive = true };
        var headOther = new User { Id = Guid.NewGuid(), Email = "headother-p117@fpt.edu.vn", FullName = "Head Other", Role = UserRole.DepartmentHead, IsActive = true };

        var sem1 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var sem2 = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "Spring 2027", StartDate = new(2027, 1, 1), EndDate = new(2027, 4, 30), IsActive = true };

        var seProgram = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = headSe.Id, IsActive = true };
        var entProgram = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = headEnt.Id, IsActive = true };
        var headlessProgram = new AcademicProgram { Id = Guid.NewGuid(), Code = "AI", Name = "AI", DepartmentHeadUserId = null, IsActive = true };

        var course1 = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", Credits = 3, SemesterId = sem1.Id, AcademicProgramId = seProgram.Id, DepartmentHeadUserId = headSe.Id, IsActive = true };
        var course2 = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Arch", Credits = 3, SemesterId = sem1.Id, AcademicProgramId = seProgram.Id, DepartmentHeadUserId = headSe.Id, IsActive = true };

        db.Users.AddRange(admin, headSe, headEnt, headOther);
        db.Semesters.AddRange(sem1, sem2);
        db.AcademicPrograms.AddRange(seProgram, entProgram, headlessProgram);
        db.Courses.AddRange(course1, course2);
        db.CourseOfferings.AddRange(
            new CourseOffering { Id = Guid.NewGuid(), CourseId = course1.Id, SemesterId = sem1.Id, IsEnabled = true },
            new CourseOffering { Id = Guid.NewGuid(), CourseId = course1.Id, SemesterId = sem2.Id, IsEnabled = true },
            new CourseOffering { Id = Guid.NewGuid(), CourseId = course2.Id, SemesterId = sem2.Id, IsEnabled = false });
        await db.SaveChangesAsync();

        // 1. GetCourses with SemesterId = sem2: active-only returns course1 (enabled); includeInactive returns both course1 & course2
        var getHandler = new GetCoursesQueryHandler(db);
        var sem2Active = await getHandler.Handle(new GetCoursesQuery(IncludeInactive: false, SemesterId: sem2.Id), CancellationToken.None);
        sem2Active.IsSuccess.Should().BeTrue();
        sem2Active.Value.Select(c => c.Id).Should().Equal(course1.Id);

        var sem2All = await getHandler.Handle(new GetCoursesQuery(IncludeInactive: true, SemesterId: sem2.Id), CancellationToken.None);
        sem2All.IsSuccess.Should().BeTrue();
        sem2All.Value.Select(c => c.Id).Should().BeEquivalentTo([course1.Id, course2.Id]);

        // 2. UpdateCourse switching SE -> ENT while form carries stale headSe auto-syncs cleanly to headEnt (no stale CONFLICT!)
        var updateHandler = new UpdateCourseCommandHandler(db);
        var switchWithStaleHead = await updateHandler.Handle(
            new UpdateCourseCommand(course1.Id, "PRN231", ".NET", 3, null, headSe.Id, 3, 20, 5, true, sem1.Id, admin.Id, entProgram.Id),
            CancellationToken.None);
        switchWithStaleHead.IsSuccess.Should().BeTrue(switchWithStaleHead.Error);
        switchWithStaleHead.Value!.DepartmentHeadUserId.Should().Be(headEnt.Id);
        (await db.Courses.AsNoTracking().SingleAsync(c => c.Id == course1.Id)).DepartmentHeadUserId.Should().Be(headEnt.Id);

        // 3. Explicit unrelated head when switching program still returns CONFLICT
        var switchWithUnrelatedHead = await updateHandler.Handle(
            new UpdateCourseCommand(course1.Id, "PRN231", ".NET", 3, null, headOther.Id, 3, 20, 5, true, sem1.Id, admin.Id, seProgram.Id),
            CancellationToken.None);
        switchWithUnrelatedHead.IsSuccess.Should().BeFalse();
        switchWithUnrelatedHead.Error.Should().StartWith("CONFLICT:");

        // 4. Switching from ENT (headEnt) to headless AI program with DepartmentHeadUserId = null clears inherited headEnt
        var switchToHeadless = await updateHandler.Handle(
            new UpdateCourseCommand(course1.Id, "PRN231", ".NET", 3, null, null, 3, 20, 5, true, sem1.Id, admin.Id, headlessProgram.Id),
            CancellationToken.None);
        switchToHeadless.IsSuccess.Should().BeTrue(switchToHeadless.Error);
        switchToHeadless.Value!.DepartmentHeadUserId.Should().BeNull();
        (await db.Courses.AsNoTracking().SingleAsync(c => c.Id == course1.Id)).DepartmentHeadUserId.Should().BeNull();
    }

    // -------------------------------------------------------------------------
    // P1-18: ChangePassword serialized against RefreshToken per user
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-18: ChangePassword tuần tự hóa theo user với RefreshToken — token cũ không thể xoay vòng và không giết phiên mới")]
    public async Task P1_18_ChangePassword_SerializesAgainstRefreshToken_AndKeepsNewSessionAlive()
    {
        await using var db = CreateDbContext();
        var hasher = new Pbkdf2PasswordHasher();
        var userId = Guid.NewGuid();
        var oldRawToken = RefreshTokenCommandHandler.GenerateRawToken();
        var oldHash = RefreshTokenCommandHandler.HashToken(oldRawToken);

        db.Users.Add(new User
        {
            Id = userId,
            Email = "auth-p118@fpt.edu.vn",
            FullName = "Auth User",
            PasswordHash = hasher.Hash("OldPass#2026"),
            Role = UserRole.Student,
            IsActive = true,
            AuthVersion = 1
        });
        db.RefreshTokens.Add(new RefreshToken
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            TokenHash = oldHash,
            ExpiresAt = DateTime.UtcNow.AddDays(7),
            CreatedAt = DateTime.UtcNow.AddMinutes(-5)
        });
        await db.SaveChangesAsync();

        var issuerMock = new Mock<IAccessTokenIssuer>();
        issuerMock.Setup(i => i.Issue(
                It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<bool>(), It.IsAny<int>(), It.IsAny<bool>()))
            .Returns((Guid _, string _, string _, string _, bool _, int ver, bool _) =>
                new IssuedAccessToken($"jwt-v{ver}", 3600));

        var changeHandler = new ChangePasswordCommandHandler(db, hasher, issuerMock.Object, new ChangePasswordCommandValidator());
        var refreshHandler = new RefreshTokenCommandHandler(db, issuerMock.Object, new RefreshTokenCommandValidator());

        var changeRes = await changeHandler.Handle(
            new ChangePasswordCommand(userId, "OldPass#2026", "NewPass#2026"),
            CancellationToken.None);
        changeRes.IsSuccess.Should().BeTrue(changeRes.Error);

        // Concurrent/stale refresh with old token right after password change must fail with CONFLICT without revoking the brand-new token
        var staleRefreshRes = await refreshHandler.Handle(new RefreshTokenCommand(oldRawToken), CancellationToken.None);
        staleRefreshRes.IsSuccess.Should().BeFalse();
        staleRefreshRes.Error.Should().StartWith("CONFLICT:");

        // Brand-new token issued by ChangePassword remains valid and rotates cleanly
        var freshRefreshRes = await refreshHandler.Handle(new RefreshTokenCommand(changeRes.Value!.RefreshToken), CancellationToken.None);
        freshRefreshRes.IsSuccess.Should().BeTrue(freshRefreshRes.Error);
    }

    // -------------------------------------------------------------------------
    // P1-19: Block deactivating AcademicProgram while active courses exist
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-19: UpdateAcademicProgram chặn vô hiệu hóa ngành (CONFLICT) khi vẫn còn môn đang hoạt động")]
    public async Task P1_19_UpdateAcademicProgram_BlocksDeactivation_WhileActiveCoursesExist()
    {
        await using var db = CreateDbContext();
        var adminId = Guid.NewGuid();
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", Credits = 3, AcademicProgramId = program.Id, IsActive = true };
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        await db.SaveChangesAsync();

        var handler = new UpdateAcademicProgramCommandHandler(db);

        var blocked = await handler.Handle(
            new UpdateAcademicProgramCommand(adminId, program.Id, "SE", "Software Engineering", IsActive: false),
            CancellationToken.None);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().StartWith("CONFLICT:");
        (await db.AcademicPrograms.AsNoTracking().SingleAsync(p => p.Id == program.Id)).IsActive.Should().BeTrue();

        course.IsActive = false;
        await db.SaveChangesAsync();

        var allowed = await handler.Handle(
            new UpdateAcademicProgramCommand(adminId, program.Id, "SE", "Software Engineering", IsActive: false),
            CancellationToken.None);
        allowed.IsSuccess.Should().BeTrue(allowed.Error);
        (await db.AcademicPrograms.AsNoTracking().SingleAsync(p => p.Id == program.Id)).IsActive.Should().BeFalse();
    }

    // -------------------------------------------------------------------------
    // P1-23: Unified PromotePaperQuestions & CurateExamQuestionBank 3NF lifecycle
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-23: Thống nhất CurateExamQuestionBank & PromotePaperQuestions — EXCLUDED đặt IsActive=false và không nhân đôi bản kho")]
    public async Task P1_23_CurateAndPromote_UnifyLifecycle_DeactivateExcluded_AndPreventDuplicates()
    {
        await using var db = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-p123@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec-p123@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Arch", DepartmentHeadUserId = head.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "THEORY", Name = "Lý thuyết", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var rubric = CreateTwoCriteriaRubric(course.Id, "Rubric P1-23");

        var excludedCand = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id,
            Title = "Excluded Q", Content = "Content", SampleAnswer = new string('X', 60),
            ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id, IsPaperCopy = false, IsActive = true
        };
        var curatedCand = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id,
            Title = "Curated Q", Content = "Content 2", SampleAnswer = new string('Y', 60),
            ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id, IsPaperCopy = false, IsActive = false
        };
        var paperCopy = new ExamQuestion
        {
            Id = Guid.NewGuid(), OriginQuestionId = curatedCand.Id, CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id,
            Title = curatedCand.Title, Content = curatedCand.Content, SampleAnswer = curatedCand.SampleAnswer,
            ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id, IsPaperCopy = true, IsActive = true
        };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = lec.Id, SetCode = "P123-01", Status = ExamSetStatus.Official, IsActive = true };
        examSet.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = paperCopy.Id, SourceQuestionId = curatedCand.Id, IsBankQuestion = false, OrderIndex = 1 });

        db.Users.AddRange(head, lec);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qType);
        db.Rubrics.Add(rubric);
        db.ExamStructures.Add(structure);
        db.ExamQuestions.AddRange(excludedCand, curatedCand, paperCopy);
        db.ExamSets.Add(examSet);
        await db.SaveChangesAsync();

        var curateHandler = new CurateExamQuestionBankCommandHandler(db);

        // 1. EXCLUDED_FROM_BANK must deactivate IsActive = false while keeping IsDeleted = false
        var excludeRes = await curateHandler.Handle(
            new CurateExamQuestionBankCommand(course.Id, [excludedCand.Id], BankCurationStatus.ExcludedFromBank, "Trùng lặp", head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        excludeRes.IsSuccess.Should().BeTrue(excludeRes.Error);
        var storedExcluded = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == excludedCand.Id);
        storedExcluded.BankCurationStatus.Should().Be(BankCurationStatus.ExcludedFromBank);
        storedExcluded.IsActive.Should().BeFalse();
        storedExcluded.IsDeleted.Should().BeFalse();

        // 2. CURATED_INTO_BANK via CurateExamQuestionBank -> subsequent PromotePaperQuestions returns AlreadyAdded without duplicating row
        var curateRes = await curateHandler.Handle(
            new CurateExamQuestionBankCommand(course.Id, [curatedCand.Id], BankCurationStatus.CuratedIntoBank, "Nạp kho", head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        curateRes.IsSuccess.Should().BeTrue(curateRes.Error);

        var promoteRes = await new PromotePaperQuestionsCommandHandler(db)
            .Handle(new PromotePaperQuestionsCommand(examSet.Id, [paperCopy.Id], head.Id, UserRole.DepartmentHead), CancellationToken.None);
        promoteRes.IsSuccess.Should().BeTrue(promoteRes.Error);
        var promoteJson = JsonSerializer.Serialize(promoteRes.Value);
        promoteJson.Should().Contain("\"AlreadyAdded\":true");
        promoteJson.Should().Contain(curatedCand.Id.ToString());
        (await db.ExamQuestions.CountAsync(q => !q.IsPaperCopy && (q.Id == curatedCand.Id || q.OriginQuestionId == curatedCand.Id))).Should().Be(1);
    }

    // -------------------------------------------------------------------------
    // P1-24: CreateCourseClo verifies course.IsActive and active actor in DB
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-24: CreateCourseClo chặn môn học đã vô hiệu hóa (NOT_FOUND) và tài khoản bị khóa/sai vai trò (FORBIDDEN)")]
    public async Task P1_24_CreateCourseClo_RejectsInactiveCourseAndInactiveActor()
    {
        await using var db = CreateDbContext();
        var activeHead = new User { Id = Guid.NewGuid(), Email = "head-act@fpt.edu.vn", FullName = "Active Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lockedHead = new User { Id = Guid.NewGuid(), Email = "head-lock@fpt.edu.vn", FullName = "Locked Head", Role = UserRole.DepartmentHead, IsActive = false };
        var inactiveCourse = new Course { Id = Guid.NewGuid(), Code = "OLD101", Name = "Old", DepartmentHeadUserId = activeHead.Id, IsActive = false };
        var activeCourse = new Course { Id = Guid.NewGuid(), Code = "NEW101", Name = "New", DepartmentHeadUserId = lockedHead.Id, IsActive = true };

        db.Users.AddRange(activeHead, lockedHead);
        db.Courses.AddRange(inactiveCourse, activeCourse);
        await db.SaveChangesAsync();

        var handler = new CreateCourseCloCommandHandler(db);

        var inactiveCourseRes = await handler.Handle(
            new CreateCourseCloCommand(inactiveCourse.Id, "CLO1", "Desc", BloomLevel.Apply, 1, $"{UserRole.DepartmentHead}:{activeHead.Id}"),
            CancellationToken.None);
        inactiveCourseRes.IsSuccess.Should().BeFalse();
        inactiveCourseRes.Error.Should().StartWith("NOT_FOUND:");

        var lockedActorRes = await handler.Handle(
            new CreateCourseCloCommand(activeCourse.Id, "CLO1", "Desc", BloomLevel.Apply, 1, $"{UserRole.DepartmentHead}:{lockedHead.Id}"),
            CancellationToken.None);
        lockedActorRes.IsSuccess.Should().BeFalse();
        lockedActorRes.Error.Should().StartWith("FORBIDDEN:");
    }

    // -------------------------------------------------------------------------
    // P1-29 BE: SubmitPracticeBatch idempotent retry with already-committed question
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-29 BE: SubmitPracticeBatch bỏ qua lũy đẳng câu đã lưu khi retry và chỉ chấm câu mới còn lại")]
    public async Task P1_29_SubmitPracticeBatch_SkipsAlreadyCommittedItem_AndProcessesRemainingItems()
    {
        await using var db = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var rubric = CreateTwoCriteriaRubric(courseId, "R-Batch");
        var q1 = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = courseId, RubricId = rubric.Id, Title = "Q1", Content = "C1", Difficulty = "easy", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var q2 = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = courseId, RubricId = rubric.Id, Title = "Q2", Content = "C2", Difficulty = "medium", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            StudentId = studentId,
            PracticeMode = "full_session",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow.AddMinutes(-2),
            LastActivityAt = DateTime.UtcNow,
            SelectedQuestionIds = [q1.Id, q2.Id]
        };
        db.Rubrics.Add(rubric);
        db.PracticeQuestions.AddRange(q1, q2);
        db.PracticeSessions.Add(session);
        db.PracticeAnswers.Add(new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = q1.Id,
            StudentId = studentId,
            OrderIndex = 1,
            AnswerText = "Committed Q1 answer",
            IsFollowUp = false,
            Status = "graded"
        });
        await db.SaveChangesAsync();

        var enqueued = new List<GradingTask>();
        var queueMock = new Mock<IGradingQueueChannel>();
        queueMock.Setup(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Callback<GradingTask, CancellationToken>((t, _) => enqueued.Add(t))
            .Returns(ValueTask.CompletedTask);

        var res = await new SubmitPracticeBatchCommandHandler(db, queueMock.Object).Handle(
            new SubmitPracticeBatchCommand(session.Id, studentId,
            [
                new BatchAnswerDto(q1.Id, "Retried Q1 payload", false, null),
                new BatchAnswerDto(q2.Id, "Brand new Q2 answer", false, null)
            ]), CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        enqueued.Should().ContainSingle(t => t.QuestionId == q2.Id);
        (await db.PracticeAnswers.SingleAsync(a => a.SessionId == session.Id && a.QuestionId == q1.Id)).AnswerText.Should().Be("Committed Q1 answer");
        (await db.PracticeAnswers.SingleAsync(a => a.SessionId == session.Id && a.QuestionId == q2.Id)).AnswerText.Should().Be("Brand new Q2 answer");
        (await db.PracticeSessions.SingleAsync(s => s.Id == session.Id)).Status.Should().Be("completed");
    }

    // -------------------------------------------------------------------------
    // P1-31 BE & P1-32 BE: SubmitMockExamSession (mergedCriteria <= 1 + 15m pause cap) & GetMockExamSessionDetail snapshots
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-31 & P1-32 BE: SubmitMockExamSession giữ chặn mergedCriteria>1, ép trần pause 15p và Detail dùng snapshot đề/rubric")]
    public async Task P1_31_And_P1_32_MockExamSubmitGuards_AndDetailUsesSessionSnapshots()
    {
        await using var db = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var rubric = CreateTwoCriteriaRubric(courseId, "Mock 2-Crit", c1Max: 8.0m, c2Max: 2.0m);
        var crit1 = rubric.Criteria.ElementAt(0);
        var crit2 = rubric.Criteria.ElementAt(1);

        var course = new Course { Id = courseId, Code = "PRN231", Name = ".NET", Credits = 3, SemesterId = Guid.NewGuid(), MockExamDurationMinutes = 30, MockExamTotalQuestions = 1, IsActive = true };
        var mockStructure = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseId, Name = "Mock Struct", StructureKind = ExamStructureKind.Mock, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var q = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = courseId, RubricId = rubric.Id, Title = "Q1", Content = "Explain SOLID", SampleAnswer = new string('M', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Understand, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };

        // Paused 3 hours ago on a 30m (+15m follow-up = 45m) session -> max allowed = StartedAt + 60m -> MUST be overdue!
        var startedAt = DateTime.UtcNow.AddHours(-4);
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            HasFollowUp = true,
            StartedAt = startedAt,
            ExpiresAt = startedAt.AddMinutes(45),
            PausedAt = startedAt.AddMinutes(10),
            Status = "in_progress"
        };
        var mainAns = new MockExamAnswer { Id = Guid.NewGuid(), SessionId = session.Id, QuestionId = q.Id, OrderIndex = 1, AnswerText = "Main answer", Status = "answered", IsFollowUp = false };
        var fuAns = new MockExamAnswer { Id = Guid.NewGuid(), SessionId = session.Id, QuestionId = q.Id, OrderIndex = 1, AnswerText = "Follow up answer", Status = "answered", IsFollowUp = true, ParentAnswerId = mainAns.Id, PromptText = "Clarify criterion 2?" };
        session.Answers.Add(mainAns);
        session.Answers.Add(fuAns);

        db.Courses.Add(course);
        db.ExamStructures.Add(mockStructure);
        db.Rubrics.Add(rubric);
        db.PracticeQuestions.Add(q);
        db.MockExamSessions.Add(session);
        await db.SaveChangesAsync();

        // Main: crit1 = 4.0/8.0, crit2 = 1.5/2.0 => originalMainScore = 5.5
        // Follow-up targets crit2 (max 2.0) and also scores 1.5/2.0 => scaled fuScore = 7.5, NO criterion improved!
        // Because mergedCriteria.Count == 2 (> 1), effectiveMainScore MUST stay 5.5 (not inflated to 5.5*0.7 + 7.5*0.3 = 6.10).
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.Is<AiGradingRequest>(r => !r.IsFollowUp), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult
            {
                Score = 5.5m,
                Feedback = "Main feedback",
                ConfidenceScore = 0.9m,
                Details =
                [
                    new GradingDetailDto { CriterionId = crit1.Id.ToString(), Score = 4.0m, Comment = "Half" },
                    new GradingDetailDto { CriterionId = crit2.Id.ToString(), Score = 1.5m, Comment = "Good" }
                ]
            });
        aiMock.Setup(a => a.GradeAnswerAsync(It.Is<AiGradingRequest>(r => r.IsFollowUp), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult
            {
                Score = 7.5m,
                Feedback = "FU feedback",
                ConfidenceScore = 0.9m,
                Details = [new GradingDetailDto { CriterionId = crit2.Id.ToString(), Score = 1.5m, Comment = "Same" }]
            });

        var submitRes = await new SubmitMockExamSessionCommandHandler(db, aiMock.Object)
            .Handle(new SubmitMockExamSessionCommand(session.Id, studentId), CancellationToken.None);

        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);
        submitRes.Value!.IsOverdue.Should().BeTrue("3-hour pause exceeds 15-minute pause cap");
        submitRes.Value.TotalScore.Should().Be(5.5m, "multi-criterion rubric with no criterion improvement must not inflate via weightedScore");

        // P1-32: Now mutate live ExamStructure.TotalQuestions to 10 AND add a 3rd rubric criterion to q.Rubric ->
        // historical session detail MUST still report TotalQuestions = 1 and only the 2 snapshotted criteria!
        mockStructure.TotalQuestions = 10;
        db.RubricCriteria.Add(new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubric.Id,
            CriterionName = "Added Later Criterion",
            MaxScore = 2.0m,
            Weight = 0.2m,
            OrderIndex = 3
        });
        await db.SaveChangesAsync();

        var detailRes = await new GetMockExamSessionDetailQueryHandler(db)
            .Handle(new GetMockExamSessionDetailQuery(session.Id, studentId), CancellationToken.None);

        detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
        detailRes.Value!.TotalQuestions.Should().Be(1);
        var mainScoreDto = detailRes.Value.Questions.Single(item => !item.IsFollowUp);
        mainScoreDto.CriteriaScores.Should().HaveCount(2);
        mainScoreDto.CriteriaScores.Select(c => c.CriterionName).Should().NotContain("Added Later Criterion");
    }

    // -------------------------------------------------------------------------
    // P1-34 BE: GetInClassShiftsByClass accurate ParticipantsCount & SubmissionsCount
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-34 BE: GetInClassShiftsByClass đếm chính xác ParticipantsCount (trừ ABSENT) và SubmissionsCount (đã nộp thực tế)")]
    public async Task P1_34_GetInClassShiftsByClass_CountsDistinctActiveParticipantsAndSubmittedParticipantsAccurately()
    {
        await using var db = CreateDbContext();
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv-p134@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var svSubmitted = new User { Id = Guid.NewGuid(), Email = "sv1-p134@fpt.edu.vn", FullName = "SV1", Role = UserRole.Student, IsActive = true };
        var svInProgress = new User { Id = Guid.NewGuid(), Email = "sv2-p134@fpt.edu.vn", FullName = "SV2", Role = UserRole.Student, IsActive = true };
        var svAbsent = new User { Id = Guid.NewGuid(), Email = "sv3-p134@fpt.edu.vn", FullName = "SV3", Role = UserRole.Student, IsActive = true };
        var svGhostSubmitted = new User { Id = Guid.NewGuid(), Email = "sv4-p134@fpt.edu.vn", FullName = "SV4", Role = UserRole.Student, IsActive = true };

        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1834", Name = "SE1834", CourseId = course.Id, Course = course, LecturerId = lecturer.Id, IsActive = true };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca P1-34",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(20),
            TotpSecretKey = "JBSWY3DPEHPK3PXP",
            TotalQuestionsPerStudent = 2,
            Status = "IN_PROGRESS"
        };

        db.Users.AddRange(lecturer, svSubmitted, svInProgress, svAbsent, svGhostSubmitted);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.InClassExamShifts.Add(shift);
        db.InClassShiftParticipants.AddRange(
            new InClassShiftParticipant { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svSubmitted.Id, Status = "SUBMITTED" },
            new InClassShiftParticipant { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svInProgress.Id, Status = "IN_PROGRESS" },
            new InClassShiftParticipant { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svAbsent.Id, Status = "ABSENT" },
            new InClassShiftParticipant { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svGhostSubmitted.Id, Status = "SUBMITTED" });
        db.InClassExamSubmissions.AddRange(
            new InClassExamSubmission { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svSubmitted.Id, QuestionId = Guid.NewGuid(), IsFollowUp = false, Transcript = "Ans 1", Status = "SUBMITTED" },
            new InClassExamSubmission { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svSubmitted.Id, QuestionId = Guid.NewGuid(), IsFollowUp = false, Transcript = "Ans 2", Status = "SUBMITTED" },
            // In-progress student answered only 1 of 2 questions so far -> still IN_PROGRESS, must NOT be counted as submitted
            new InClassExamSubmission { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svInProgress.Id, QuestionId = Guid.NewGuid(), IsFollowUp = false, Transcript = "Partial", Status = "SUBMITTED" });
        await db.SaveChangesAsync();

        var res = await new GetInClassShiftsByClassQueryHandler(db)
            .Handle(new GetInClassShiftsByClassQuery(lecturer.Id, cls.Id), CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        var dto = res.Value.Should().ContainSingle().Subject;
        dto.ParticipantsCount.Should().Be(3, "3 non-ABSENT distinct participants (svSubmitted, svInProgress, svGhostSubmitted)");
        dto.SubmissionsCount.Should().Be(1, "only svSubmitted has both completed status AND actual main submissions");
    }

    // -------------------------------------------------------------------------
    // Red-Team Polish: ActivateOfficialBlueprintVersion(Disable: true) excludes "concluded" sessions & assignments
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "Blueprint Disable: Cho phép tắt Khung đề chỉ gắn đợt thi 'concluded', vẫn chặn khi gắn đợt thi 'scheduled'")]
    public async Task ActivateOfficialBlueprintVersion_Disable_AllowsConcludedSessionAndAssignment_BlocksScheduledSession()
    {
        await using var db = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-bp-dis@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec-bp-dis@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var bpConcluded = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "BP Concluded",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 20,
            IsActive = true
        };
        var concludedSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamStructureId = bpConcluded.Id,
            Title = "Concluded FE",
            ExamDate = new(2026, 12, 1),
            Status = "concluded"
        };
        var concludedAssignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SessionId = concludedSession.Id,
            StructureId = bpConcluded.Id,
            LecturerId = lec.Id,
            AssignedBy = head.Id,
            SetCount = 2,
            Deadline = DateTime.UtcNow.AddDays(-5)
        };

        db.Users.AddRange(head, lec);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.ExamStructures.Add(bpConcluded);
        db.OfficialExamSessions.Add(concludedSession);
        db.ExamAuthoringAssignments.Add(concludedAssignment);
        await db.SaveChangesAsync();

        var handler = new ActivateOfficialBlueprintVersionCommandHandler(db);
        var disableConcluded = await handler.Handle(
            new ActivateOfficialBlueprintVersionCommand(course.Id, bpConcluded.Id, head.Id, UserRole.DepartmentHead, Disable: true),
            CancellationToken.None);
        disableConcluded.IsSuccess.Should().BeTrue(disableConcluded.Error);
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == bpConcluded.Id)).IsActive.Should().BeFalse();

        // Reactivate and attach a scheduled session -> must block deactivation with CONFLICT
        bpConcluded.IsActive = true;
        db.OfficialExamSessions.Add(new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamStructureId = bpConcluded.Id,
            Title = "Active Scheduled FE",
            ExamDate = new(2026, 12, 20),
            Status = "scheduled"
        });
        await db.SaveChangesAsync();

        var disableScheduled = await handler.Handle(
            new ActivateOfficialBlueprintVersionCommand(course.Id, bpConcluded.Id, head.Id, UserRole.DepartmentHead, Disable: true),
            CancellationToken.None);
        disableScheduled.IsSuccess.Should().BeFalse();
        disableScheduled.Error.Should().StartWith("CONFLICT: BLUEPRINT_IN_USE_BY_ACTIVE_SESSION:");
    }
}
