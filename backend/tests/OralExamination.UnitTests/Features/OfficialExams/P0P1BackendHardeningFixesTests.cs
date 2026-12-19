using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using OralExamination.API.Configuration;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Admin.Commands.UpdateUserRole;
using OralExamination.Application.Features.Admin.Commands.UpdateUserStatus;
using OralExamination.Application.Features.InClassShifts.Commands.CreateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.UpdateInClassShift;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Polly.CircuitBreaker;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class P0P1BackendHardeningFixesTests
{
    private static OralExamDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"P0P1Fixes_{Guid.NewGuid():N}")
            .Options);

    [Fact(DisplayName = "P0-R1: FollowUpCompensatedSeconds luôn bị kẹp <= 15s (khớp DB CHECK 23514) ngay cả khi VoiceOnly chạy > 15s")]
    public async Task GenerateFollowUp_VoiceOnlyOver15Seconds_ClampsCompensatedSecondsTo15()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv.r1@fpt.edu.vn",
            FullName = "SV R1",
            StudentCode = "SE180901",
            Role = UserRole.Student,
            IsActive = true
        };
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(now.AddDays(-30)),
            EndDate = DateOnly.FromDateTime(now.AddDays(60)),
            IsActive = true
        };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Web API", SemesterId = semester.Id, IsActive = true };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric R1",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Kiến thức", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Lập luận", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Q1",
            Content = "Explain dependency injection.",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Official BP",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var section = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            Title = "Section 1",
            OrderIndex = 1,
            DurationMinutes = 30
        };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            MaxPoints = 10m,
            InputMode = "VoiceOnly",
            HasFollowUp = true,
            MaxFollowUpQuestions = 2
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "SET-R1",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = "FE PRN231",
            Status = "in_progress",
            ExamDate = DateOnly.FromDateTime(now)
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ExamSetId = examSet.Id
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 1",
            StartTime = now.AddMinutes(-10),
            EndTime = now.AddMinutes(50),
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var rawToken = "kiosk-session-token-r1";
        var tokenHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(rawToken))).ToLowerInvariant();
        var initialExamDeadline = now.AddMinutes(20);
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = "kiosk-device-r1-0001",
            DeviceSessionTokenHash = tokenHash,
            ExamDeadlineUtc = initialExamDeadline
        };
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            TranscriptWhisper = "Dependency injection decouples object creation from business logic.",
            FollowUpIndex = 0,
            IsFollowUp = false,
            GradingStatus = "pending",
            SubmittedAt = now.AddSeconds(-30),
            // Giả lập lượt PROCESSING đã kéo dài 22 giây (giữa 15s DB CHECK và 27s VoiceOnlyTotalBudgetSeconds)
            FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusProcessing,
            FollowUpGenerationStartedAt = now.AddSeconds(-22),
            FollowUpCompensatedSeconds = 0
        };

        db.Semesters.Add(semester);
        db.Users.Add(student);
        db.Courses.Add(course);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(question);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.Add(new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamQuestionId = question.Id,
            StructureSlotId = slot.Id,
            OrderIndex = 1
        });
        db.OfficialExamSessions.Add(session);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        db.ExamQuestionSubmissions.Add(submission);
        await db.SaveChangesAsync();

        // Simulate stale PROCESSING recovery path (elapsed 22s < 27s -> still Processing; push to 28s -> recovery completes)
        submission.FollowUpGenerationStartedAt = now.AddSeconds(-28);
        await db.SaveChangesAsync();

        var handler = new GenerateOfficialExamFollowUpCommandHandler(db);
        var result = await handler.Handle(
            new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, submission.Id, "kiosk-device-r1-0001", rawToken),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Outcome.Should().Be(OfficialExamFollowUpOutcome.SystemError);

        var reloadedSub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == submission.Id);
        reloadedSub.FollowUpGenerationStatus.Should().Be(OfficialExamRules.FollowUpStatusSkippedSystemError);
        reloadedSub.FollowUpCompensatedSeconds.Should().Be(OfficialExamRules.FollowUpCutoffSeconds);
        reloadedSub.FollowUpCompensatedSeconds.Should().BeLessThanOrEqualTo(15);

        var reloadedTicket = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        reloadedTicket.ExamDeadlineUtc.Should().Be(initialExamDeadline.AddSeconds(15));
        GenerateOfficialExamFollowUpCommandHandler.VoiceOnlyTotalBudgetSeconds.Should().Be(27);
    }

    [Fact(DisplayName = "P0-R2: GenerateOfficialExamFollowUp chấp nhận tag [DUAL_MODEL_DEGRADED_GEMINI_DOWN] không chặn follow-up")]
    public async Task GenerateFollowUp_WithDualModelDegradedGeminiDownTag_ReturnsFollowUpPrompt()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var student = new User { Id = Guid.NewGuid(), Email = "sv.r2@fpt.edu.vn", FullName = "SV R2", StudentCode = "SE180902", Role = UserRole.Student, IsActive = true };
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26R2",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(now.AddDays(-30)),
            EndDate = DateOnly.FromDateTime(now.AddDays(60)),
            IsActive = true
        };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "English Speaking", SemesterId = semester.Id, IsActive = true };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric R2",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Fluency", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Content", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var questionType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ROLEPLAY",
            Name = "AI Roleplay",
            ArchetypeCode = QuestionArchetype.AiRoleplay,
            IsActive = true
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = questionType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Roleplay",
            Content = "Book a hotel room for two nights.",
            SampleAnswer = new string('B', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, Name = "BP R2", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, Title = "Part 4", OrderIndex = 1, DurationMinutes = 30 };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            QuestionTypeId = questionType.Id,
            QuestionType = questionType,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            MaxPoints = 10m,
            InputMode = "VoiceOnly",
            HasFollowUp = true,
            MaxFollowUpQuestions = 2
        };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-R2", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE PEN401", Status = "in_progress", ExamDate = DateOnly.FromDateTime(now) };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, ExamSetId = examSet.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 2", StartTime = now.AddMinutes(-5), EndTime = now.AddMinutes(55), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var rawToken = "kiosk-session-token-r2";
        var tokenHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(rawToken))).ToLowerInvariant();
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = "kiosk-device-r2-0002",
            DeviceSessionTokenHash = tokenHash,
            ExamDeadlineUtc = now.AddMinutes(25)
        };
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            TranscriptWhisper = "I would like to reserve a double room with sea view for two nights.",
            FollowUpIndex = 0,
            IsFollowUp = false,
            GradingStatus = "pending",
            SubmittedAt = now.AddSeconds(-5)
        };

        db.Semesters.Add(semester);
        db.Users.Add(student);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(questionType);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(question);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 });
        db.OfficialExamSessions.Add(session);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        db.ExamQuestionSubmissions.Add(submission);
        await db.SaveChangesAsync();

        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult
            {
                Score = 8.0m,
                ConfidenceScore = 0.68m,
                IsSuspicious = true,
                SuspiciousReason = "[DUAL_MODEL_DEGRADED_GEMINI_DOWN] Fallback to OpenAI judge.",
                Feedback = "Good response.",
                FollowUpPrompt = "Would you prefer breakfast included with your booking?"
            });

        var handler = new GenerateOfficialExamFollowUpCommandHandler(db, aiMock.Object);
        var result = await handler.Handle(
            new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, submission.Id, "kiosk-device-r2-0002", rawToken),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.HasMoreFollowUp.Should().BeTrue();
        result.Value.Outcome.Should().Be(OfficialExamFollowUpOutcome.Generated);
        result.Value.FollowUpPrompt.Should().Contain("breakfast");
    }

    [Fact(DisplayName = "P1-#10: AzurePronunciationAssessmentService.IsEnabledForCourse đồng bộ GetCandidateEndpoints và fail-safe ngoài gate khi ffmpeg không chạy được")]
    public async Task AzurePronunciation_IsEnabledUsesCandidateEndpoints_AndFailsFastOutsideGateOnInvalidFfmpeg()
    {
        using var enabledWithDefaultRegion = new AzurePronunciationAssessmentService(Options.Create(new AzureSpeechOptions
        {
            Enabled = true,
            SubscriptionKey = "test-key-1",
            Region = "",
            FfmpegPath = "nonexistent-ffmpeg-binary-for-unit-test"
        }));

        enabledWithDefaultRegion.IsEnabledForCourse("PEN401").Should().BeTrue();
        enabledWithDefaultRegion.IsEnabledForCourse("SWD392").Should().BeFalse();

        var res = await enabledWithDefaultRegion.AssessAsync(
            new PronunciationAssessmentRequest([1, 2, 3, 4], "clip.webm", "PEN401", QuestionArchetype.OralStandard, "hello"),
            CancellationToken.None);
        res.Should().BeNull();

        using var noKey = new AzurePronunciationAssessmentService(Options.Create(new AzureSpeechOptions
        {
            Enabled = true,
            SubscriptionKey = " ",
            SecondarySubscriptionKey = "",
            Region = "eastasia"
        }));
        noKey.IsEnabledForCourse("PEN401").Should().BeFalse();
    }

    [Fact(DisplayName = "P1-#9: GeminiSpeechToTextService thoát sớm cả 2 vòng lặp ngay khi gặp BrokenCircuitException")]
    public async Task GeminiStt_BrokenCircuitException_ShortCircuitsAllUrlsAndApiKeysImmediately()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "AIzaSyBrokenCircuitKeyOne00001,AIzaSyBrokenCircuitKeyTwo00002"
            })
            .Build();

        var callCount = 0;
        var brokenHandler = new StubHandler((_, _) =>
        {
            Interlocked.Increment(ref callCount);
            throw new HttpRequestException(
                "Circuit GeminiStt is open.",
                new BrokenCircuitException("Circuit is open."),
                HttpStatusCode.ServiceUnavailable);
        });

        var service = new GeminiSpeechToTextService(new HttpClient(brokenHandler), config);
        using var audio = new MemoryStream(Encoding.UTF8.GetBytes("fake-audio-payload"));

        var act = () => service.TranscribeDetailedAsync(audio, "clip.webm", "PRN231", CancellationToken.None);
        var ex = await act.Should().ThrowAsync<HttpRequestException>();
        ex.Which.InnerException.Should().BeOfType<BrokenCircuitException>();
        callCount.Should().Be(1, "phải thoát sớm cả vòng lặp URL và API keys ngay khi cầu dao đang mở");
    }

    [Fact(DisplayName = "P1-#1: Create/Update InClassShift trả 422 UNPROCESSABLE khi SELECTED_CLOS có số CLO > TotalQuestionsPerStudent")]
    public async Task InClassShift_SelectedClosExceedingQuestionCount_ReturnsUnprocessableInValidatorCreateAndUpdate()
    {
        await using var db = CreateDbContext();
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.clo@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Web API", IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1899", Name = "PRN231-SE1899", CourseId = course.Id, LecturerId = lecturer.Id, IsActive = true };
        var clo1 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "D1", OrderIndex = 1, IsActive = true };
        var clo2 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO2", Description = "D2", OrderIndex = 2, IsActive = true };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            Class = cls,
            LecturerId = lecturer.Id,
            ShiftName = "Ca gốc",
            StartTime = DateTime.UtcNow.AddHours(2),
            EndTime = DateTime.UtcNow.AddHours(3),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = "SCHEDULED"
        };
        db.Users.Add(lecturer);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.CourseClos.AddRange(clo1, clo2);
        db.InClassExamShifts.Add(shift);
        await db.SaveChangesAsync();

        var validator = new CreateInClassShiftCommandValidator();
        var createCmd = new CreateInClassShiftCommand(
            lecturer.Id, cls.Id, "Ca vượt CLO", DateTime.UtcNow.AddHours(1), DateTime.UtcNow.AddHours(2),
            QuestionPoolMode: "SELECTED_CLOS",
            TotalQuestionsPerStudent: 1,
            SelectedDifficulties: ["easy"],
            SelectedCloIds: [clo1.Id, clo2.Id]);

        var createRes = await new CreateInClassShiftCommandHandler(db, validator).Handle(createCmd, CancellationToken.None);
        createRes.IsSuccess.Should().BeFalse();
        createRes.Error.Should().StartWith("UNPROCESSABLE:");

        var updateRes = await new UpdateInClassShiftCommandHandler(db).Handle(
            new UpdateInClassShiftCommand(
                lecturer.Id, shift.Id, "Ca sửa vượt CLO", shift.StartTime, shift.EndTime,
                QuestionPoolMode: "SELECTED_CLOS",
                TotalQuestionsPerStudent: 1,
                SelectedDifficulties: ["easy"],
                SelectedCloIds: [clo1.Id, clo2.Id]),
            CancellationToken.None);
        updateRes.IsSuccess.Should().BeFalse();
        updateRes.Error.Should().StartWith("UNPROCESSABLE:");
    }

    [Theory(DisplayName = "P1-#2: AbuseProtection gán bucket class-join (15/phút) cho mọi route OTP /enter và /join của MF-05")]
    [InlineData("POST", "/api/v1/in-class-shifts/11111111-1111-1111-1111-111111111111/enter", "class-join")]
    [InlineData("POST", "/api/v1/in-class-shifts/11111111-1111-1111-1111-111111111111/join", "class-join")]
    [InlineData("POST", "/api/v1/student/in-class-shifts/11111111-1111-1111-1111-111111111111/enter", "class-join")]
    [InlineData("POST", "/api/v1/student/in-class-shifts/11111111-1111-1111-1111-111111111111/join", "class-join")]
    [InlineData("POST", "/api/v1/student/in-class-shifts/11111111-1111-1111-1111-111111111111/resume", "general")]
    public void AbuseProtection_ClassifiesInClassShiftOtpRoutesUnderClassJoinBucket(string method, string path, string expectedCategory)
    {
        var httpContext = new DefaultHttpContext();
        httpContext.Request.Method = method;
        httpContext.Request.Path = path;

        AbuseProtection.Category(httpContext).Should().Be(expectedCategory);
    }

    [Fact(DisplayName = "P1-#6: Last-Admin Guard chặn khóa hoặc hạ quyền Admin hoạt động cuối cùng và mở khi có Admin khác đang hoạt động")]
    public async Task LastAdminGuard_BlocksLockOrDemoteLastActiveAdmin_AndAllowsWhenSecondActiveAdminExists()
    {
        await using var db = CreateDbContext();
        var actorId = Guid.NewGuid();
        var lastAdmin = new User
        {
            Id = Guid.NewGuid(),
            Email = "admin1@fpt.edu.vn",
            FullName = "Admin One",
            Role = UserRole.Admin,
            IsActive = true
        };
        var inactiveAdmin = new User
        {
            Id = Guid.NewGuid(),
            Email = "admin.inactive@fpt.edu.vn",
            FullName = "Admin Inactive",
            Role = UserRole.Admin,
            IsActive = false
        };
        db.Users.AddRange(lastAdmin, inactiveAdmin);
        await db.SaveChangesAsync();

        var statusHandler = new UpdateUserStatusCommandHandler(db);
        var roleHandler = new UpdateUserRoleCommandHandler(db);

        // Chỉ còn 1 Admin đang hoạt động (admin còn lại đã inactive) -> chặn cả khóa lẫn hạ quyền
        var lockBlocked = await statusHandler.Handle(new UpdateUserStatusCommand(actorId, lastAdmin.Id, false, "Khóa thử"), CancellationToken.None);
        lockBlocked.IsSuccess.Should().BeFalse();
        lockBlocked.Error.Should().StartWith("CONFLICT:");

        var demoteBlocked = await roleHandler.Handle(new UpdateUserRoleCommand(actorId, lastAdmin.Id, UserRole.Lecturer), CancellationToken.None);
        demoteBlocked.IsSuccess.Should().BeFalse();
        demoteBlocked.Error.Should().StartWith("CONFLICT:");

        // Kích hoạt thêm Admin thứ 2 -> cho phép hạ quyền / khóa Admin 1
        var backupAdmin = new User
        {
            Id = Guid.NewGuid(),
            Email = "admin2@fpt.edu.vn",
            FullName = "Admin Two",
            Role = UserRole.Admin,
            IsActive = true
        };
        db.Users.Add(backupAdmin);
        await db.SaveChangesAsync();

        var lockAllowed = await statusHandler.Handle(new UpdateUserStatusCommand(backupAdmin.Id, lastAdmin.Id, false, "Bàn giao xong"), CancellationToken.None);
        lockAllowed.IsSuccess.Should().BeTrue(lockAllowed.Error);
        lockAllowed.Value.IsActive.Should().BeFalse();

        // Kích hoạt lại rồi thử hạ quyền khi vẫn có backupAdmin active
        await statusHandler.Handle(new UpdateUserStatusCommand(backupAdmin.Id, lastAdmin.Id, true), CancellationToken.None);
        var demoteAllowed = await roleHandler.Handle(new UpdateUserRoleCommand(backupAdmin.Id, lastAdmin.Id, UserRole.Lecturer), CancellationToken.None);
        demoteAllowed.IsSuccess.Should().BeTrue(demoteAllowed.Error);
        demoteAllowed.Value.Role.Should().Be(UserRole.Lecturer);
    }

    [Fact(DisplayName = "P1-#6b: Hai Admin đồng thời khóa/hạ quyền lẫn nhau được tuần tự hóa qua ExecuteAdminPrivilegeMutationAsync, luôn còn ít nhất 1 Admin hoạt động")]
    public async Task LastAdminGuard_ConcurrentMutualLockAndDemote_SerializesViaAdvisoryLockAndPreservesOneActiveAdmin()
    {
        var dbName = $"LastAdminRace_{Guid.NewGuid():N}";
        var adminA = new User { Id = Guid.NewGuid(), Email = "admin.a@fpt.edu.vn", FullName = "Admin A", Role = UserRole.Admin, IsActive = true };
        var adminB = new User { Id = Guid.NewGuid(), Email = "admin.b@fpt.edu.vn", FullName = "Admin B", Role = UserRole.Admin, IsActive = true };

        await using (var seedDb = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options))
        {
            seedDb.Users.AddRange(adminA, adminB);
            await seedDb.SaveChangesAsync();
        }

        using var sharedGate = new SemaphoreSlim(1, 1);
        var lockCallCount = 0;

        await using var proxy1 = new AdminLockSpyDbContext(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options, sharedGate, () => Interlocked.Increment(ref lockCallCount));
        await using var proxy2 = new AdminLockSpyDbContext(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options, sharedGate, () => Interlocked.Increment(ref lockCallCount));

        var statusTask = Task.Run(() => new UpdateUserStatusCommandHandler(proxy1)
            .Handle(new UpdateUserStatusCommand(adminA.Id, adminB.Id, false, "Lock B"), CancellationToken.None));
        var roleTask = Task.Run(() => new UpdateUserRoleCommandHandler(proxy2)
            .Handle(new UpdateUserRoleCommand(adminB.Id, adminA.Id, UserRole.Lecturer), CancellationToken.None));

        var results = await Task.WhenAll(statusTask, roleTask);

        lockCallCount.Should().Be(2, "cả nhánh khóa trạng thái lẫn nhánh hạ quyền đều phải đi qua ExecuteAdminPrivilegeMutationAsync");
        results.Count(r => r.IsSuccess).Should().Be(1, "chỉ 1 trong 2 thao tác đồng thời được phép thành công");
        results.Count(r => !r.IsSuccess && r.Error!.StartsWith("CONFLICT:", StringComparison.Ordinal)).Should().Be(1);

        await using var verifyDb = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options);
        var remainingActiveAdmins = await verifyDb.Users.CountAsync(u => u.Role == UserRole.Admin && u.IsActive);
        remainingActiveAdmins.Should().Be(1, "hệ thống không bao giờ được mất Admin hoạt động cuối cùng");
    }

    [Fact(DisplayName = "P1-#8: SaveOfficialBlueprintCommand chấp nhận MaxReRecordings 0..2 và chặn >= 3")]
    public async Task SaveOfficialBlueprint_EnforcesMaxReRecordingsUpperBoundOf2()
    {
        await using var db = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head.bp@fpt.edu.vn", FullName = "Head BP", Role = UserRole.DepartmentHead, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "English Speaking", DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };
        db.Users.Add(head);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qt);
        await db.SaveChangesAsync();

        var handler = new SaveOfficialBlueprintCommandHandler(db);
        SaveOfficialBlueprintRequest BuildReq(int maxReRecordings) => new()
        {
            Name = "BP Cap Test",
            RequiredSetCount = 2,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Part 1",
                    DurationMinutes = 10,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput
                        {
                            SlotOrderInSection = 1,
                            QuestionTypeId = qt.Id,
                            MaxPoints = 10m,
                            GradingMode = SlotGradingMode.TranscriptRubric,
                            MaxReRecordings = maxReRecordings
                        }
                    ]
                }
            ]
        };

        var tooHigh = await handler.Handle(new(course.Id, BuildReq(3), head.Id, UserRole.DepartmentHead), CancellationToken.None);
        tooHigh.IsSuccess.Should().BeFalse();
        tooHigh.Error.Should().Contain("INVALID_MAX_RE_RECORDINGS");

        var atCap = await handler.Handle(new(course.Id, BuildReq(2), head.Id, UserRole.DepartmentHead), CancellationToken.None);
        atCap.IsSuccess.Should().BeTrue(atCap.Error);
        atCap.Value!.Blueprint.Sections.Single().Slots.Single().MaxReRecordings.Should().Be(2);
    }

    private sealed class StubHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => handler(request, cancellationToken);
    }

    private sealed class AdminLockSpyDbContext(
        DbContextOptions<OralExamDbContext> options,
        SemaphoreSlim gate,
        Action onLock) : OralExamDbContext(options)
    {
        public override async Task<T> ExecuteAdminPrivilegeMutationAsync<T>(
            Func<CancellationToken, Task<T>> mutation,
            CancellationToken cancellationToken = default)
        {
            onLock();
            await gate.WaitAsync(cancellationToken);
            try
            {
                return await mutation(cancellationToken);
            }
            finally
            {
                gate.Release();
            }
        }
    }
}
