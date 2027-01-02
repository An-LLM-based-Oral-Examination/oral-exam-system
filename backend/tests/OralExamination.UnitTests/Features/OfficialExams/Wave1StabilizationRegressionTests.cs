using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.CognitiveServices.Speech;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.RefreshTicketMediaUrls;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using OralExamination.Infrastructure.Reporting;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Wave1StabilizationRegressionTests
{
    private const string LaptopA = "WAVE1-BYOD-LAPTOP-A0001";
    private const string LaptopB = "WAVE1-BYOD-LAPTOP-B0002";

    private sealed class MutableTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        private DateTimeOffset _now = utcNow;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now = _now.Add(delta);
        public void Set(DateTime utc) => _now = new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc), TimeSpan.Zero);
    }

    private static OralExamDbContext CreateDb(string? dbName = null, bool withLockInterceptor = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"wave1-stab-{Guid.NewGuid():N}");
        if (withLockInterceptor)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    // =========================================================================
    // D1: OfficialExamGradingWorker clears RequiresPronunciationReview on auto-approve clear match
    // =========================================================================

    [Fact(DisplayName = "D1: OfficialExamGradingWorker chuyển RequiresPronunciationReview từ true -> false khi AutoApproveClearMatches đạt ngưỡng và giữ true khi confidence thấp")]
    public async Task D1_OfficialExamGradingWorker_FlipsRequiresPronunciationReviewToFalse_OnAutoApprovedClearMatch_AndKeepsTrueOnLowConfidence()
    {
        // Case 1: Submitted with RequiresPronunciationReview = true + AutoApproveClearMatches = true + clear Whisper & Azure match -> flips to false
        var clearSaved = await RunClozeWordWorkerAsync(
            initialRequiresReview: true,
            autoApproveClearMatches: true,
            whisperText: "customs",
            whisperConfidence: 0.95,
            azureWordAccuracy: 91m,
            azureMissingEnding: false);

        clearSaved.AiScore.Should().Be(10.0m);
        clearSaved.GradingStatus.Should().Be("ai_graded");
        clearSaved.RequiresPronunciationReview.Should().BeFalse(
            "AutoApproveClearMatches=true with clear Whisper + Azure accuracy >= 70 must clear RequiresPronunciationReview");

        // Case 2: Submitted with RequiresPronunciationReview = true + low Whisper confidence (0.55 < 0.70) -> stays true
        var lowConfSaved = await RunClozeWordWorkerAsync(
            initialRequiresReview: true,
            autoApproveClearMatches: true,
            whisperText: "customs",
            whisperConfidence: 0.55,
            azureWordAccuracy: 91m,
            azureMissingEnding: false);

        lowConfSaved.AiScore.Should().BeNull();
        lowConfSaved.IsSuspicious.Should().BeTrue();
        lowConfSaved.RequiresPronunciationReview.Should().BeTrue(
            "Low Whisper confidence (< 0.70) must keep RequiresPronunciationReview = true");

        // Case 3: Submitted with RequiresPronunciationReview = true + Azure accuracy below 70 threshold -> stays true
        var lowAzureSaved = await RunClozeWordWorkerAsync(
            initialRequiresReview: true,
            autoApproveClearMatches: true,
            whisperText: "customs",
            whisperConfidence: 0.95,
            azureWordAccuracy: 62m,
            azureMissingEnding: false);

        lowAzureSaved.AiScore.Should().Be(10.0m);
        lowAzureSaved.RequiresPronunciationReview.Should().BeTrue(
            "Azure accuracy below FullCreditAccuracyThreshold (70) must keep RequiresPronunciationReview = true");

        // Case 4: Already audited submission must never be overwritten by worker
        var auditedSaved = await RunClozeWordWorkerAsync(
            initialRequiresReview: true,
            autoApproveClearMatches: true,
            whisperText: "customs",
            whisperConfidence: 0.95,
            azureWordAccuracy: 95m,
            azureMissingEnding: false,
            initialGradingStatus: "audited",
            initialAiScore: 9.0m);

        auditedSaved.GradingStatus.Should().Be("audited");
        auditedSaved.RequiresPronunciationReview.Should().BeTrue();
        auditedSaved.AiScore.Should().Be(9.0m);
    }

    private static async Task<ExamQuestionSubmission> RunClozeWordWorkerAsync(
        bool initialRequiresReview,
        bool autoApproveClearMatches,
        string whisperText,
        double whisperConfidence,
        decimal azureWordAccuracy,
        bool azureMissingEnding,
        string initialGradingStatus = "pending",
        decimal? initialAiScore = null)
    {
        var dbName = $"d1-worker-{Guid.NewGuid():N}";
        var audioBytes = Encoding.UTF8.GetBytes("d1-word-audio-payload");
        var audioSha = Convert.ToHexString(SHA256.HashData(audioBytes)).ToLowerInvariant();
        var audioKey = $"official-exams/s1/t1/01_SE190101_{Guid.NewGuid():N}.webm";

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.VerifySha256Async(audioKey, audioSha, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        storageMock.Setup(s => s.OpenReadStreamAsync(audioKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(audioBytes));

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(whisperText, whisperText, "Whisper", false, null, whisperConfidence));

        var paMock = new Mock<IPronunciationAssessmentService>();
        paMock.Setup(p => p.IsEnabledForCourse("PEN401", "PEN")).Returns(true);
        paMock.Setup(p => p.IsEnabledForCourse("PEN401")).Returns(true);
        paMock.Setup(p => p.AssessDetailedAsync(It.IsAny<PronunciationAssessmentRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PronunciationAssessmentOutcome(
                new PronunciationAssessmentSnapshot(
                    Provider: "azure_speech",
                    AssessmentMode: "SCRIPTED",
                    Locale: "en-US",
                    AccuracyScore: azureWordAccuracy,
                    FluencyScore: 88m,
                    ProsodyScore: 85m,
                    CompletenessScore: 100m,
                    PronunciationScore: azureWordAccuracy,
                    SpeechRateWpm: 110m,
                    PauseCount: 0,
                    MispronouncedWordCount: azureWordAccuracy < 60m ? 1 : 0,
                    OmissionCount: 0,
                    Words: [new PronunciationWordDetail("customs", 100, 350, azureWordAccuracy, "None", SuspectedMissingEnding: azureMissingEnding)],
                    AssessedAtUtc: DateTime.UtcNow),
                PronunciationAssessmentFailureKind.None));

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddSingleton(storageMock.Object);
        services.AddSingleton(sttMock.Object);
        services.AddSingleton(paMock.Object);
        services.AddSingleton(Mock.Of<IAiGradingService>(MockBehavior.Strict));
        services.AddSingleton(Options.Create(new AzureSpeechOptions { Enabled = true, SubscriptionKey = "sub-key" }));

        await using var provider = services.BuildServiceProvider();
        Guid submissionId;
        Guid jobId;

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN", Name = "Prep English", IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = $"sv.{Guid.NewGuid():N}@fpt.edu.vn", StudentCode = "SE190101", FullName = "SV D1", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, AcademicProgramId = program.Id, Code = "PEN401", Name = "PEN", Credits = 3, IsActive = true };
            var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = student.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = student.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 15 };
            var slot = new ExamStructureSlot
            {
                Id = Guid.NewGuid(),
                SectionId = section.Id,
                StructureId = structure.Id,
                SlotOrderInSection = 1,
                GlobalOrderIndex = 1,
                QuestionTypeId = qt.Id,
                Difficulty = "medium",
                MaxPoints = 10.0m,
                InputMode = ExamInputMode.VoiceOnly,
                GradingMode = SlotGradingMode.TranscriptRubric,
                ItemGroupsJson = SlotPresentationRules.Serialize(new[]
                {
                    new ItemGroupRule("CLOZE", "Cloze", 1, 1m, PassageCount: 1, MissingEndingScorePercent: 50, FullCreditAccuracyThreshold: 70, AutoApproveClearMatches: autoApproveClearMatches)
                })
            };
            var rubric = new Rubric
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                Name = "R",
                TotalMaxScore = 10m,
                Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Pronunciation", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
            };
            var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Words", Content = "Read word", SampleAnswer = new string('c', 60), ApprovalStatus = "APPROVED", IsActive = true };
            var item = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = question.Id, OrderIndex = 1, PromptText = "customs", ExpectedAnswer = "customs", InternalWeight = 1m };
            question.Items.Add(item);
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-D1", Status = ExamSetStatus.Official, IsActive = true };
            var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = slot.Id, ExamQuestionId = question.Id, OrderIndex = 1 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = new DateOnly(2026, 12, 20) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = ExamShiftWindow.InProgress };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = student.Id, HandedOverAt = DateTime.UtcNow.AddHours(-2) };
            var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = student.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted };
            var submission = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = question.Id,
                QuestionItemId = item.Id,
                AudioObjectKey = audioKey,
                AudioR2Url = audioKey,
                AudioHashSha256 = audioSha,
                RequiresPronunciationReview = initialRequiresReview,
                GradingStatus = initialGradingStatus,
                AiScore = initialAiScore
            };
            var job = new GradingJob { Id = Guid.NewGuid(), SubmissionId = submission.Id, Status = "processing", AttemptCount = 1, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };

            submissionId = submission.Id;
            jobId = job.Id;

            db.AddRange(program, student, semester, course, qt, structure, section, slot, rubric, question, examSet, esq, session, shift, sessionSet, candidate, ticket, submission, job);
            await db.SaveChangesAsync();
        }

        var worker = new OfficialExamGradingWorker(
            Mock.Of<IOfficialExamGradingQueue>(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamGradingWorker>.Instance);

        await worker.ProcessAsync(new OfficialExamGradingTask(jobId, submissionId, ClaimedAttemptCount: 1), CancellationToken.None);

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        return await verifyDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == submissionId);
    }

    // =========================================================================
    // D2: GenerateOfficialExamFollowUp AiRoleplay system error/timeout flags failed + IsSuspicious + Vietnamese reason
    // =========================================================================

    [Theory(DisplayName = "D2 (P1-6): GenerateOfficialExamFollowUp trên slot AiRoleplay khi lỗi hệ thống/timeout giữ GradingStatus=pending & job=pending để Worker chấm lượt đã nói")]
    [InlineData(false)]
    [InlineData(true)]
    public async Task D2_GenerateOfficialExamFollowUp_AiRoleplaySystemErrorOrTimeout_MarksFailedAndSuspiciousWithVietnameseReason(bool simulateTimeout)
    {
        await using var db = CreateDb();
        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.d2.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.d2.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV", StudentCode = "SE190202", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN27", Name = "PEN", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", AcademicProgramId = program.Id, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Roleplay Rubric",
            TotalMaxScore = 10m,
            Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Interaction", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
        };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "PEN401", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 10 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 4B", DurationMinutes = 10 };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = qType.Id,
            MaxPoints = 10m,
            GradingMode = SlotGradingMode.AudioNativeRubric,
            InputMode = ExamInputMode.VoiceOnly,
            HasFollowUp = true,
            MaxFollowUpQuestions = 3
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Hotel booking",
            Content = "You are calling a hotel receptionist to book a room.",
            ApprovalStatus = "APPROVED"
        };
        var examSet = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "PEN-D2", Status = ExamSetStatus.Official };
        var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = slot.Id, ExamQuestionId = question.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE", Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = DateTime.UtcNow.AddMinutes(-10), EndTime = DateTime.UtcNow.AddMinutes(30), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = LaptopA,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = DateTime.UtcNow.AddMinutes(-2),
            ExamDeadlineUtc = DateTime.UtcNow.AddMinutes(18)
        };
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            TranscriptWhisper = "Good morning, I would like to reserve a double room for two nights starting Friday.",
            GradingStatus = "pending"
        };
        var job = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = submission.Id,
            Status = "pending",
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        db.AddRange(officer, student, program, course, semester, rubric, qType, structure, section, slot,
            question, examSet, esq, session, sessionSet, shift, candidate, ticket, submission, job);
        await db.SaveChangesAsync();

        var aiMock = new Mock<IAiGradingService>();
        if (simulateTimeout)
        {
            aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
                .ThrowsAsync(new OperationCanceledException("Simulated LLM timeout"));
        }
        else
        {
            aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
                .ThrowsAsync(new InvalidOperationException("Simulated Gemini 503 outage"));
        }

        var handler = new GenerateOfficialExamFollowUpCommandHandler(db, aiMock.Object);
        var result = await handler.Handle(
            new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, submission.Id, LaptopA, rawToken),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.HasMoreFollowUp.Should().BeFalse();
        result.Value.Outcome.Should().Be(OfficialExamFollowUpOutcome.SystemError);

        var persistedSub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == submission.Id);
        persistedSub.FollowUpGenerationStatus.Should().Be(OfficialExamRules.FollowUpStatusSkippedSystemError);
        persistedSub.GradingStatus.Should().Be("pending");

        var persistedJob = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == job.Id);
        persistedJob.Status.Should().Be("pending");
        persistedJob.LastError.Should().BeNull();
    }

    [Fact(DisplayName = "D2 (edge): AiRoleplay giữ nguyên SuspiciousReason có sẵn khi fallback và slot thường (OralStandard) không bị gắn lỗi AI Roleplay")]
    public async Task D2_GenerateOfficialExamFollowUp_PreservesExistingSuspiciousReason_AndDoesNotFlagNonRoleplaySlots()
    {
        await using var db = CreateDb();
        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.d2e.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.d2e.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV", StudentCode = "SE190209", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN27", Name = "PEN", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", AcademicProgramId = program.Id, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric",
            TotalMaxScore = 10m,
            Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Content", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
        };
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, CreatedBy = officer.Id };
        var stdType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STD", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "PEN401", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 15 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 4", DurationMinutes = 15 };
        var roleplaySlot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = roleplayType.Id, MaxPoints = 5m, GradingMode = SlotGradingMode.AudioNativeRubric, InputMode = ExamInputMode.VoiceOnly, HasFollowUp = true, MaxFollowUpQuestions = 2 };
        var stdSlot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = stdType.Id, MaxPoints = 5m, GradingMode = SlotGradingMode.TranscriptRubric, InputMode = ExamInputMode.VoiceOnly, HasFollowUp = true, MaxFollowUpQuestions = 2 };

        var qRoleplay = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = roleplayType.Id, RubricId = rubric.Id, Title = "Roleplay", Content = "Roleplay prompt", ApprovalStatus = "APPROVED" };
        var qStd = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = stdType.Id, RubricId = rubric.Id, Title = "Std", Content = "Standard oral prompt", ApprovalStatus = "APPROVED" };
        var examSet = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "PEN-D2E", Status = ExamSetStatus.Official };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = roleplaySlot.Id, ExamQuestionId = qRoleplay.Id, OrderIndex = 1 };
        var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = stdSlot.Id, ExamQuestionId = qStd.Id, OrderIndex = 2 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE", Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = DateTime.UtcNow.AddMinutes(-10), EndTime = DateTime.UtcNow.AddMinutes(30), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = LaptopA,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = DateTime.UtcNow.AddMinutes(-2),
            ExamDeadlineUtc = DateTime.UtcNow.AddMinutes(20)
        };
        var subRoleplay = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = qRoleplay.Id,
            TranscriptWhisper = "Could you confirm the check-in time for our booking?",
            GradingStatus = "pending",
            SuspiciousReason = "[EXISTING_NOTE] Đã gắn cờ trước đó."
        };
        var subStd = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = qStd.Id,
            TranscriptWhisper = "Clean Architecture isolates business rules from frameworks.",
            GradingStatus = "pending"
        };

        db.AddRange(officer, student, program, course, semester, rubric, roleplayType, stdType, structure, section, roleplaySlot, stdSlot,
            qRoleplay, qStd, examSet, esq1, esq2, session, sessionSet, shift, candidate, ticket, subRoleplay, subStd);
        await db.SaveChangesAsync();

        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("Upstream LLM failure"));

        var handler = new GenerateOfficialExamFollowUpCommandHandler(db, aiMock.Object);

        var rpRes = await handler.Handle(new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, subRoleplay.Id, LaptopA, rawToken), default);
        rpRes.IsSuccess.Should().BeTrue(rpRes.Error);
        var savedRp = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == subRoleplay.Id);
        savedRp.FollowUpGenerationStatus.Should().Be(OfficialExamRules.FollowUpStatusSkippedSystemError);
        savedRp.GradingStatus.Should().Be("pending");
        savedRp.SuspiciousReason.Should().Be("[EXISTING_NOTE] Đã gắn cờ trước đó.");

        var stdRes = await handler.Handle(new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, subStd.Id, LaptopA, rawToken), default);
        stdRes.IsSuccess.Should().BeTrue(stdRes.Error);
        var savedStd = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == subStd.Id);
        savedStd.FollowUpGenerationStatus.Should().Be(OfficialExamRules.FollowUpStatusSkippedSystemError);
        savedStd.GradingStatus.Should().Be("pending");
        savedStd.IsSuspicious.Should().BeFalse();
        savedStd.SuspiciousReason.Should().BeNull();
    }

    // =========================================================================
    // D4: AzureSpeechOptions MaxConcurrency == 2 & 429 does NOT trigger 5-min primary key cooldown (401/403 does)
    // =========================================================================

    [Fact(DisplayName = "D4: AzureSpeechOptions.MaxConcurrency mặc định = 2 (cả code & appsettings.json), 429 không bật cooldown khóa chính trong khi 401/403 vẫn bật cooldown 5 phút")]
    public void D4_AzureSpeechOptions_MaxConcurrencyIs2_AndOnlyAuthErrorsActivatePrimaryKeyCooldown()
    {
        // 1. Default C# option & SemaphoreSlim gate capacity == 2
        var defaultOptions = new AzureSpeechOptions
        {
            Enabled = true,
            SubscriptionKey = "primary-key",
            SecondarySubscriptionKey = "secondary-key",
            Region = "eastasia"
        };
        defaultOptions.MaxConcurrency.Should().Be(2);
        defaultOptions.GetClampedMaxConcurrency().Should().Be(2);

        var clock = new MutableTimeProvider(new DateTimeOffset(2026, 12, 22, 10, 0, 0, TimeSpan.Zero));
        using var service = new AzurePronunciationAssessmentService(
            Options.Create(defaultOptions),
            NullLogger<AzurePronunciationAssessmentService>.Instance,
            clock);

        var gateField = typeof(AzurePronunciationAssessmentService).GetField("_concurrencyGate", BindingFlags.NonPublic | BindingFlags.Instance);
        gateField.Should().NotBeNull();
        var semaphore = gateField!.GetValue(service).Should().BeOfType<SemaphoreSlim>().Subject;
        semaphore.CurrentCount.Should().Be(2);

        // 2. appsettings.json matches MaxConcurrency == 2
        var repoAppSettingsPath = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "src", "API", "appsettings.json"));
        File.Exists(repoAppSettingsPath).Should().BeTrue($"expected appsettings.json at {repoAppSettingsPath}");
        using (var appSettingsDoc = JsonDocument.Parse(File.ReadAllText(repoAppSettingsPath)))
        {
            appSettingsDoc.RootElement
                .GetProperty("AzureSpeech")
                .GetProperty("MaxConcurrency")
                .GetInt32()
                .Should().Be(2);
        }

        // 3. Cancellation classification: 429 retries backup key with AuthFailed=false; 401/403 set AuthFailed=true
        var keys = new[] { "primary-key", "secondary-key" };

        var rateLimit429 = AzurePronunciationAssessmentService.ClassifyCancellationError(
            CancellationReason.Error, CancellationErrorCode.ServiceError, "HTTP 429 TooManyRequests");
        rateLimit429.HadRecognitionError.Should().BeTrue();
        rateLimit429.RetryWithSecondaryKey.Should().BeTrue();
        rateLimit429.AuthFailed.Should().BeFalse();

        var quota429 = AzurePronunciationAssessmentService.ClassifyCancellationError(
            CancellationReason.Error, CancellationErrorCode.ConnectionFailure, "Quota exceeded (429)");
        quota429.HadRecognitionError.Should().BeTrue();
        quota429.RetryWithSecondaryKey.Should().BeTrue();
        quota429.AuthFailed.Should().BeFalse();

        // Mirrors AssessDetailedAsync cooldown guard: only authFailed activates primary key cooldown
        if (rateLimit429.AuthFailed)
        {
            service.MarkPrimaryKeyAuthCooldown();
        }
        service.GetOrderedCandidateKeys(keys).Should().Equal(
            new[] { "primary-key", "secondary-key" },
            "HTTP 429 rate-limit must NEVER put primary key into 5-minute auth cooldown");

        var auth401 = AzurePronunciationAssessmentService.ClassifyCancellationError(
            CancellationReason.Error, CancellationErrorCode.AuthenticationFailure, "HTTP 401 Unauthorized");
        auth401.HadRecognitionError.Should().BeTrue();
        auth401.RetryWithSecondaryKey.Should().BeTrue();
        auth401.AuthFailed.Should().BeTrue();

        var auth403Forbidden = AzurePronunciationAssessmentService.ClassifyCancellationError(
            CancellationReason.Error, CancellationErrorCode.Forbidden, "HTTP 403 Forbidden");
        auth403Forbidden.AuthFailed.Should().BeTrue();
        auth403Forbidden.RetryWithSecondaryKey.Should().BeTrue();

        var auth403Conn = AzurePronunciationAssessmentService.ClassifyCancellationError(
            CancellationReason.Error, CancellationErrorCode.ConnectionFailure, "WebSocket upgrade failed with 403");
        auth403Conn.AuthFailed.Should().BeTrue();
        auth403Conn.RetryWithSecondaryKey.Should().BeTrue();

        // Auth failure (401/403) activates 5-minute primary key cooldown
        if (auth401.AuthFailed)
        {
            service.MarkPrimaryKeyAuthCooldown();
        }
        clock.Advance(TimeSpan.FromMinutes(4).Add(TimeSpan.FromSeconds(59)));
        service.GetOrderedCandidateKeys(keys).Should().Equal(
            new[] { "secondary-key", "primary-key" },
            "HTTP 401/403 must keep primary key deprioritized for the full 5-minute cooldown");

        clock.Advance(TimeSpan.FromSeconds(2));
        service.GetOrderedCandidateKeys(keys).Should().Equal(
            new[] { "primary-key", "secondary-key" },
            "after 5 minutes cooldown expires and primary key is retried first again");

        // ClearPrimaryKeyAuthCooldown immediately restores primary key order
        service.MarkPrimaryKeyAuthCooldown();
        service.GetOrderedCandidateKeys(keys).Should().Equal(new[] { "secondary-key", "primary-key" });
        service.ClearPrimaryKeyAuthCooldown();
        service.GetOrderedCandidateKeys(keys).Should().Equal(new[] { "primary-key", "secondary-key" });
    }

    // =========================================================================
    // B1: SessionRecovery cumulative 300s cap across multiple incidents + FollowUpCompensatedSeconds isolation + 45s rollback
    // =========================================================================

    [Fact(DisplayName = "B1: SessionRecovery đóng băng lũy kế nhiều sự cố SESSION_INTERRUPTED tới trần cứng Shift.EndTime và chặn lùi > 45s")]
    public async Task B1_SessionRecovery_Cumulative300sCapAcrossMultipleIncidents_PreservesFollowUpBudget_AndRejectsRollbackOver45s()
    {
        OfficialExamRules.MaxRecoveryDetectedRollbackSeconds.Should().Be(45);

        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var examEnd = start.AddMinutes(40);
        var shiftEnd = examEnd.AddSeconds(420); // 420s tổng đệm trong ca (120s đã dùng cho follow-up + còn 300s đệm cho các sự cố)
        var seed = await SeedBasicTicketAsync(db, start, shiftEnd, resumeState: "HOLD");

        db.AuditLogs.Add(RecoveryEvidenceFixture.Fault(seed.Ticket, start.AddMinutes(6)));
        seed.Ticket.CompensatedSeconds = 120;
        seed.Ticket.ExamDeadlineUtc = examEnd.AddSeconds(120);
        seed.Ticket.LastSyncAt = start.AddMinutes(5);
        await db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(6), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);

        // Incident 1: rollback 46s (> 45s) -> INVALID_CAPTURE_TIME audit + server fault is authoritative at 08:06
        var inc1Id = Guid.NewGuid();
        var req1 = new RecoveryRequest(
            seed.Student.Id,
            seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(
                inc1Id, "SESSION_INTERRUPTED",
                new DateTimeOffset(start.AddMinutes(5).AddSeconds(-46), TimeSpan.Zero),
                seed.Question.Id, seed.Item.Id, "cap-1")),
            DeviceId: seed.DeviceId,
            SessionToken: seed.Token);
        (await handler.Handle(req1, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await db.AuditLogs.AnyAsync(a => a.EntityId == inc1Id && a.Action == "INVALID_CAPTURE_TIME")).Should().BeTrue();

        clock.Advance(TimeSpan.FromMinutes(1)); // 08:07
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, inc1Id, Decision: new("FORWARD", "Sự cố lần 1")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == inc1Id)).DetectedAt.Should().Be(start.AddMinutes(6));

        clock.Advance(TimeSpan.FromSeconds(60)); // 08:08 -> 120s elapsed since server fault
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, inc1Id, Decision: new("APPROVE_RESUME", "Duyệt lần 1")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(req1 with { ResumeId = inc1Id, Report = new SyncReport(0) }, CancellationToken.None)).IsSuccess.Should().BeTrue();

        var savedInc1 = await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == inc1Id);
        savedInc1.CompensationSeconds.Should().Be(120);
        seed.Ticket.CompensatedSeconds.Should().Be(120 + 120);

        // Incident 2: 300s downtime -> remaining headroom before Shift.EndTime is 300 - 120 = 180s
        clock.Advance(TimeSpan.FromSeconds(1));
        db.AuditLogs.Add(RecoveryEvidenceFixture.Fault(seed.Ticket, clock.GetUtcNow().UtcDateTime));
        seed.Ticket.ResumeState = "HOLD";
        seed.Ticket.LastSyncAt = clock.GetUtcNow().UtcDateTime;
        await db.SaveChangesAsync();

        var inc2Id = Guid.NewGuid();
        var req2 = new RecoveryRequest(
            seed.Student.Id,
            seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(inc2Id, "SESSION_INTERRUPTED", clock.GetUtcNow(), seed.Question.Id, seed.Item.Id, "cap-2")),
            DeviceId: seed.DeviceId,
            SessionToken: seed.Token);
        (await handler.Handle(req2, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, inc2Id, Decision: new("FORWARD", "Sự cố lần 2")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(300)); // 08:13
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, inc2Id, Decision: new("APPROVE_RESUME", "Duyệt lần 2")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(req2 with { ResumeId = inc2Id, Report = new SyncReport(0) }, CancellationToken.None)).IsSuccess.Should().BeTrue();

        var savedInc2 = await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == inc2Id);
        savedInc2.CompensationSeconds.Should().Be(180);
        seed.Ticket.CompensatedSeconds.Should().Be(120 + 300);
        seed.Ticket.ExamDeadlineUtc.Should().Be(shiftEnd);

        // Incident 3: another 120s downtime -> Shift.EndTime ceiling reached -> 0s added beyond Shift.EndTime, still resumes cleanly
        clock.Advance(TimeSpan.FromSeconds(1));
        db.AuditLogs.Add(RecoveryEvidenceFixture.Fault(seed.Ticket, clock.GetUtcNow().UtcDateTime));
        seed.Ticket.ResumeState = "HOLD";
        seed.Ticket.LastSyncAt = clock.GetUtcNow().UtcDateTime;
        await db.SaveChangesAsync();

        var inc3Id = Guid.NewGuid();
        var req3 = new RecoveryRequest(
            seed.Student.Id,
            seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(inc3Id, "SESSION_INTERRUPTED", clock.GetUtcNow(), seed.Question.Id, seed.Item.Id, "cap-3")),
            DeviceId: seed.DeviceId,
            SessionToken: seed.Token);
        (await handler.Handle(req3, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, inc3Id, Decision: new("FORWARD", "Sự cố lần 3")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(120));
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, inc3Id, Decision: new("APPROVE_RESUME", "Duyệt lần 3")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(req3 with { ResumeId = inc3Id, Report = new SyncReport(0) }, CancellationToken.None)).IsSuccess.Should().BeTrue();

        var savedInc3 = await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == inc3Id);
        savedInc3.CompensationSeconds.Should().Be(0);
        seed.Ticket.CompensatedSeconds.Should().Be(420);
        seed.Ticket.ExamDeadlineUtc.Should().Be(shiftEnd);
        seed.Ticket.ResumeState.Should().Be("ACTIVE");
    }

    // =========================================================================
    // D6: UnlockExamTicketDevice from HOLD -> DENY_RESUME (Locked + BLOCKED) -> Unlock + explicit RequireDeviceChange overrides
    // =========================================================================

    [Theory]
    [InlineData(false, 7, 11)]
    [InlineData(true, 10, 8)]
    public async Task Eo05_Unlock_BindsCorrectDeviceAndFreezesOnceUntilContinue(bool change, int anchor, int delay)
    {
        var start = new DateTime(2027, 1, 2, 8, 0, 0, DateTimeKind.Utc);
        await using var db = CreateDb();
        var s = await SeedBasicTicketAsync(db, start, start.AddMinutes(40),
            ticketStatus: change ? ExamTicketStatus.InProgress : ExamTicketStatus.Locked);
        var clock = new MutableTimeProvider(start.AddMinutes(10));
        s.Ticket.ExamDeadlineUtc = start.AddMinutes(35);
        s.Ticket.PendingAnswerCount = change ? 0 : 2;
        var section = new TicketSectionState
        {
            TicketId = s.Ticket.Id, SectionId = Guid.NewGuid(), Status = TicketSectionStatus.InProgress,
            StartedAt = start, DeadlineUtc = start.AddMinutes(25), AllocatedSeconds = 1500
        };
        var slot = new TicketSlotState
        {
            TicketId = s.Ticket.Id, SectionStateId = section.Id, SlotId = Guid.NewGuid(),
            Status = TicketSlotStatus.InProgress, StartedAt = start, DeadlineUtc = start.AddMinutes(15),
            AllocatedSeconds = 900, AudioPlayCount = 1
        };
        db.AddRange(section, slot, new AuditLog
        {
            UserId = s.Student.Id, Action = "TICKET_AUTO_LOCKED_BLUR_VIOLATION",
            EntityName = "student_exam_tickets", EntityId = s.Ticket.Id, CreatedAt = start.AddMinutes(7)
        });
        await db.SaveChangesAsync();
        var handler = new UnlockExamTicketDeviceCommandHandler(db, clock);
        var cmd = new UnlockExamTicketDeviceCommand(s.Officer.Id, s.Ticket.Id, "Giám thị xác minh tại phòng thi",
            ReconciliationConfirmed: change, RequireDeviceChange: change);
        if (!change)
            (await handler.Handle(cmd with { RequireDeviceChange = true, ReconciliationConfirmed = true }, default))
                .IsSuccess.Should().BeFalse();
        var result = await handler.Handle(cmd, default);
        result.IsSuccess.Should().BeTrue(result.Error);
        (await handler.Handle(cmd, default)).IsSuccess.Should().BeFalse();
        var incident = await db.ExamRecoveryIncidents.SingleAsync();
        incident.DetectedAt.Should().Be(start.AddMinutes(anchor));
        result.Value.RecoveryIncidentId.Should().Be(incident.Id);
        s.Ticket.DeviceId.Should().Be(change ? null : LaptopA);
        s.Ticket.DeviceSessionTokenHash.Should().BeNull();
        s.Ticket.ResumeState.Should().Be("RESUME_READY");
        var recover = new RecoveryHandler(db, clock);
        var resume = new RecoveryRequest(s.Student.Id, s.Ticket.Id, new SyncReport(0, null),
            DeviceId: LaptopA, SessionToken: s.Token, ResumeId: incident.Id);
        (await recover.Handle(resume, default)).IsSuccess.Should().BeFalse();
        var checkIn = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());
        var wrong = new CheckInExamTicketCommand(s.Student.Id, s.Ticket.Id, "10.0.0.2", start.AddMinutes(11), change ? LaptopA : LaptopB);
        (await checkIn.Handle(wrong, default)).IsSuccess.Should().BeFalse();
        var right = wrong with { DeviceId = change ? LaptopB : LaptopA };
        var bound = await checkIn.Handle(right, default);
        bound.IsSuccess.Should().BeTrue(bound.Error);
        s.Ticket.ResumeState.Should().Be("RESUME_READY");
        clock.Advance(TimeSpan.FromMinutes(8));
        resume = resume with { DeviceId = right.DeviceId, SessionToken = bound.Value.ActiveSessionToken };
        var accepted = await recover.Handle(resume, default);
        accepted.IsSuccess.Should().BeTrue(accepted.Error);
        clock.Advance(TimeSpan.FromSeconds(30));
        (await recover.Handle(resume, default)).IsSuccess.Should().BeTrue();
        s.Ticket.PendingAnswerCount.Should().Be(change ? 0 : 2);
        s.Ticket.ResumeState.Should().Be("ACTIVE");
        s.Ticket.ExamDeadlineUtc.Should().Be(s.Shift.EndTime);
        s.Ticket.CompensatedSeconds.Should().Be(300);
        section.DeadlineUtc.Should().Be(start.AddMinutes(25 + delay));
        slot.DeadlineUtc.Should().Be(start.AddMinutes(15 + delay));
        slot.AudioPlayCount.Should().Be(1);
        incident.Status.Should().Be("RESUMED");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Eo05_Unlock_OnlyFormalProposalBlocksDecision(bool change)
    {
        var start = new DateTime(2027, 1, 2, 8, 0, 0, DateTimeKind.Utc);
        await using var db = CreateDb();
        var s = await SeedBasicTicketAsync(db, start, start.AddMinutes(40), ticketStatus: ExamTicketStatus.Locked);
        s.Ticket.CheckedInAt = start;
        var log = new ExamAntiCheatLog
        {
            TicketId = s.Ticket.Id, ShiftId = s.Shift.Id, StudentId = s.Student.Id,
            EventType = AntiCheatEventType.WindowBlur, Severity = AntiCheatSeverity.Critical, OccurredAt = start.AddMinutes(4)
        };
        db.AddRange(log, new AuditLog
        {
            EntityId = log.Id, EntityName = "exam_anti_cheat_logs", Action = "SUSPENSION_REQUESTED",
            UserId = s.Proctor.Id, CreatedAt = start.AddMinutes(5)
        });
        await db.SaveChangesAsync();
        var handler = new UnlockExamTicketDeviceCommandHandler(db, new MutableTimeProvider(start.AddMinutes(10)));
        var cmd = new UnlockExamTicketDeviceCommand(s.Officer.Id, s.Ticket.Id, "Xác minh tại phòng thi",
            ReconciliationConfirmed: change, RequireDeviceChange: change);
        (await handler.Handle(cmd, default)).Error.Should().Contain("đình chỉ");
        s.Ticket.DeviceId.Should().Be(LaptopA);
        s.Ticket.DeviceUnlockCount.Should().Be(0);
        db.Add(new AuditLog
        {
            EntityId = log.Id, EntityName = "exam_anti_cheat_logs", Action = "SUSPENSION_DISMISSED",
            UserId = s.Officer.Id, CreatedAt = start.AddMinutes(9)
        });
        await db.SaveChangesAsync();
        var unlocked = await handler.Handle(cmd, default);
        unlocked.IsSuccess.Should().BeTrue(unlocked.Error);
    }

    [Fact]
    public async Task D6_UnlockExamTicketDevice_DeniedResumeCannotBeOverriddenBySameDeviceUnlock()
    {
        var start = new DateTime(2026, 12, 22, 9, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(40);
        var now = start.AddMinutes(10);

        // Case 1: HOLD -> DENY_RESUME (Status=LOCKED, ResumeState=BLOCKED) -> Unlock (RequireDeviceChange = null -> defaults true)
        await using (var db1 = CreateDb())
        {
            var s1 = await SeedBasicTicketAsync(db1, start, end, resumeState: "HOLD", deviceId: LaptopA);
            var clock1 = new MutableTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
            var rec = new RecoveryHandler(db1, clock1);
            var incId = Guid.NewGuid();
            (await rec.Handle(new RecoveryRequest(s1.Student.Id, s1.Ticket.Id, new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", clock1.GetUtcNow())), DeviceId: s1.DeviceId, SessionToken: s1.Token), default)).IsSuccess.Should().BeTrue();
            (await rec.Handle(new RecoveryRequest(s1.Proctor.Id, incId, Decision: new("FORWARD", "Ngắt kết nối")), default)).IsSuccess.Should().BeTrue();
            (await rec.Handle(new RecoveryRequest(s1.Officer.Id, incId, Decision: new("DENY_RESUME", "Từ chối khôi phục trên máy cũ")), default)).IsSuccess.Should().BeTrue();

            var blockedTicket = await db1.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == s1.Ticket.Id);
            blockedTicket.Status.Should().Be(ExamTicketStatus.Locked);
            blockedTicket.ResumeState.Should().Be("BLOCKED");

            var unlockRes = await new UnlockExamTicketDeviceCommandHandler(db1, clock1).Handle(
                new UnlockExamTicketDeviceCommand(s1.Officer.Id, s1.Ticket.Id, "Mở khóa đổi sang máy dự phòng sau khi từ chối khôi phục.", ReconciliationConfirmed: true),
                CancellationToken.None);
            unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);

            var unlockAudit = await db1.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.Action == "OFFICIAL_TICKET_DEVICE_UNLOCKED" && a.EntityId == s1.Ticket.Id);
            using (var doc = JsonDocument.Parse(unlockAudit.NewValues!))
            {
                doc.RootElement.GetProperty("deviceChangeRequired").GetBoolean().Should().BeTrue();
                doc.RootElement.GetProperty("previousResumeState").GetString().Should().Be("BLOCKED");
            }

            var checkIn = new CheckInExamTicketCommandHandler(db1, new CheckInExamTicketCommandValidator());
            var oldDeviceAttempt = await checkIn.Handle(
                new CheckInExamTicketCommand(s1.Student.Id, s1.Ticket.Id, "10.0.0.1", now.AddMinutes(1), LaptopA),
                CancellationToken.None);
            oldDeviceAttempt.IsSuccess.Should().BeFalse();
            oldDeviceAttempt.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            var newDeviceAttempt = await checkIn.Handle(
                new CheckInExamTicketCommand(s1.Student.Id, s1.Ticket.Id, "10.0.0.2", now.AddMinutes(1), LaptopB),
                CancellationToken.None);
            newDeviceAttempt.IsSuccess.Should().BeTrue(newDeviceAttempt.Error);
            newDeviceAttempt.Value.DeviceId.Should().Be(LaptopB);
            s1.Ticket.ResumeState.Should().Be("HOLD");
        }

        // A denial is not a temporary kiosk lock.
        await using (var db2 = CreateDb())
        {
            var s2 = await SeedBasicTicketAsync(db2, start, end, resumeState: "BLOCKED", ticketStatus: ExamTicketStatus.Locked, deviceId: LaptopA);
            var clock2 = new MutableTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
            var unlockSame = await new UnlockExamTicketDeviceCommandHandler(db2, clock2).Handle(
                new UnlockExamTicketDeviceCommand(s2.Officer.Id, s2.Ticket.Id, "Xác minh máy cũ an toàn, cho phép vào lại chính máy này.", ReconciliationConfirmed: true, RequireDeviceChange: false),
                CancellationToken.None);
            unlockSame.IsSuccess.Should().BeFalse();
            s2.Ticket.ResumeState.Should().Be("BLOCKED");

            var checkIn = new CheckInExamTicketCommandHandler(db2, new CheckInExamTicketCommandValidator());
            var sameDeviceRes = await checkIn.Handle(
                new CheckInExamTicketCommand(s2.Student.Id, s2.Ticket.Id, "10.0.0.1", now.AddMinutes(1), LaptopA),
                CancellationToken.None);
            sameDeviceRes.IsSuccess.Should().BeFalse();
        }

        // Case 3: Anti-cheat LOCKED (ResumeState = null, default false) -> Unlock with explicit RequireDeviceChange = true blocks LaptopA
        await using (var db3 = CreateDb())
        {
            var s3 = await SeedBasicTicketAsync(db3, start, end, resumeState: null, ticketStatus: ExamTicketStatus.Locked, deviceId: LaptopA);
            var clock3 = new MutableTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
            var unlockForceNew = await new UnlockExamTicketDeviceCommandHandler(db3, clock3).Handle(
                new UnlockExamTicketDeviceCommand(s3.Officer.Id, s3.Ticket.Id, "Khóa gian lận và ép thí sinh chuyển sang máy phòng Lab.", ReconciliationConfirmed: true, RequireDeviceChange: true),
                CancellationToken.None);
            unlockForceNew.IsSuccess.Should().BeTrue(unlockForceNew.Error);

            var checkIn = new CheckInExamTicketCommandHandler(db3, new CheckInExamTicketCommandValidator());
            var blockedOld = await checkIn.Handle(
                new CheckInExamTicketCommand(s3.Student.Id, s3.Ticket.Id, "10.0.0.1", now.AddMinutes(1), LaptopA),
                CancellationToken.None);
            blockedOld.IsSuccess.Should().BeFalse();
            blockedOld.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            var allowedNew = await checkIn.Handle(
                new CheckInExamTicketCommand(s3.Student.Id, s3.Ticket.Id, "10.0.0.2", now.AddMinutes(1), LaptopB),
                CancellationToken.None);
            allowedNew.IsSuccess.Should().BeTrue(allowedNew.Error);
        }

        // Case 4: Controller forwards RequireDeviceChange onto UnlockExamTicketDeviceCommand
        UnlockExamTicketDeviceCommand? capturedCmd = null;
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UnlockExamTicketDeviceCommand>(), It.IsAny<CancellationToken>()))
            .Callback<IRequest<Result<UnlockExamTicketDeviceResponse>>, CancellationToken>((c, _) => capturedCmd = (UnlockExamTicketDeviceCommand)c)
            .ReturnsAsync(Result<UnlockExamTicketDeviceResponse>.Success(new UnlockExamTicketDeviceResponse(
                Guid.NewGuid(), Guid.NewGuid(), "SE190001", 1, LaptopA, 1, Guid.NewGuid(), DateTime.UtcNow, "Đổi máy dự phòng trong phòng thi.")));

        var controller = BuildStudentOrStaffController(senderMock.Object, Guid.NewGuid(), UserRole.ExaminationOfficer);
        await controller.UnlockTicketDevice(Guid.NewGuid(), new UnlockExamTicketDeviceRequest
        {
            Reason = "Đổi máy dự phòng trong phòng thi.",
            ReconciliationConfirmed = true,
            RequireDeviceChange = true
        });
        capturedCmd.Should().NotBeNull();
        capturedCmd!.RequireDeviceChange.Should().BeTrue();
    }

    // =========================================================================
    // D5 + D9.3: Kiosk GET endpoints enforce 426 KIOSK_UPGRADE_REQUIRED & CheckIn returns MediaPreCache when ResumeState == ACTIVE
    // =========================================================================

    [Fact(DisplayName = "D5 + D9.3: Kiosk GET endpoints trả 426 KIOSK_UPGRADE_REQUIRED khi phiên bản cũ và CheckInExamTicket trả MediaPreCache khi ResumeState=ACTIVE")]
    public async Task D5_And_D9_3_KioskGetEndpointsEnforce426_AndCheckInReturnsMediaPreCacheWhenResumeStateActive()
    {
        var enforcedOptions = new KioskSecurityOptions
        {
            EnforceMinimumVersion = true,
            MinimumSupportedVersion = "0.3.0"
        };

        // 1. Handlers reject unsupported/missing KioskVersion with UPGRADE_REQUIRED
        await using (var db = CreateDb())
        {
            var wsHandler = new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator(), kioskSecurityOptions: enforcedOptions);
            var wsOld = await wsHandler.Handle(new GetMyWorkstationTicketQuery(Guid.NewGuid(), "10.0.0.1", DateTime.UtcNow, LaptopA, "tok", "0.2.9"), CancellationToken.None);
            wsOld.IsSuccess.Should().BeFalse();
            wsOld.Error.Should().StartWith("UPGRADE_REQUIRED:");

            var wsMissing = await wsHandler.Handle(new GetMyWorkstationTicketQuery(Guid.NewGuid(), "10.0.0.1", DateTime.UtcNow, LaptopA, "tok", null), CancellationToken.None);
            wsMissing.IsSuccess.Should().BeFalse();
            wsMissing.Error.Should().StartWith("UPGRADE_REQUIRED:");

            var stateHandler = new GetOfficialExamTicketStateQueryHandler(db, enforcedOptions);
            var stateOld = await stateHandler.Handle(new GetOfficialExamTicketStateQuery(Guid.NewGuid(), Guid.NewGuid(), LaptopA, "tok", "0.2.9"), CancellationToken.None);
            stateOld.IsSuccess.Should().BeFalse();
            stateOld.Error.Should().StartWith("UPGRADE_REQUIRED:");

            var stateMissing = await stateHandler.Handle(new GetOfficialExamTicketStateQuery(Guid.NewGuid(), Guid.NewGuid(), LaptopA, "tok", null), CancellationToken.None);
            stateMissing.IsSuccess.Should().BeFalse();
            stateMissing.Error.Should().StartWith("UPGRADE_REQUIRED:");

            // Supported version ("0.3.0") clears the 426 version gate (fails downstream on actor lookup, NOT UPGRADE_REQUIRED)
            var wsSupported = await wsHandler.Handle(new GetMyWorkstationTicketQuery(Guid.NewGuid(), "10.0.0.1", DateTime.UtcNow, LaptopA, "tok", "0.3.0"), CancellationToken.None);
            wsSupported.Error.Should().NotStartWith("UPGRADE_REQUIRED:");
            var stateSupported = await stateHandler.Handle(new GetOfficialExamTicketStateQuery(Guid.NewGuid(), Guid.NewGuid(), LaptopA, "tok", "0.3.0"), CancellationToken.None);
            stateSupported.Error.Should().NotStartWith("UPGRADE_REQUIRED:");
        }

        // 2. Controller GET endpoints return HTTP 426 RFC 7807 ProblemDetails before hitting MediatR
        var senderMock = new Mock<ISender>(MockBehavior.Strict);
        var controller = BuildStudentOrStaffController(senderMock.Object, Guid.NewGuid(), UserRole.Student, kioskVersion: "0.2.9", securityOptions: enforcedOptions);

        var wsAction = await controller.GetMyWorkstationTicket(CancellationToken.None);
        var wsObj = wsAction.Should().BeOfType<ObjectResult>().Subject;
        wsObj.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        var wsProblem = wsObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        wsProblem.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");
        wsProblem.Extensions["minimumSupportedVersion"].Should().Be("0.3.0");

        var stateAction = await controller.GetTicketState(Guid.NewGuid(), CancellationToken.None);
        var stateObj = stateAction.Should().BeOfType<ObjectResult>().Subject;
        stateObj.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        var stateProblem = stateObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        stateProblem.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");
        stateProblem.Extensions["minimumSupportedVersion"].Should().Be("0.3.0");

        // 3. D9.3: CheckInExamTicket returns MediaPreCache when ResumeState == "ACTIVE" (pre-start IN_PROGRESS ticket) and hides when HOLD or pre-StartTime
        await using (var dbMedia = CreateDb())
        {
            var start = new DateTime(2026, 12, 22, 9, 0, 0, DateTimeKind.Utc);
            var end = start.AddMinutes(40);
            var s = await SeedBasicTicketAsync(dbMedia, start, end, resumeState: "ACTIVE", ticketStatus: ExamTicketStatus.InProgress, examStarted: false, deviceId: LaptopA);

            var storageMock = new Mock<IStorageService>();
            storageMock.Setup(st => st.CreatePresignedDownloadUrlAsync(s.Question.AudioObjectKey!, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new StoragePresignedDownloadResult("https://r2.test/precache-active", s.Question.AudioObjectKey!, start.AddMinutes(10)));

            var checkInHandler = new CheckInExamTicketCommandHandler(dbMedia, new CheckInExamTicketCommandValidator(), storageMock.Object);

            // Pre-start Lobby (ExamStartedAt == null) -> MediaPreCache MUST be empty (Gói 1 P0-1 anti-leak)
            var preStartLobbyCheckIn = await checkInHandler.Handle(
                new CheckInExamTicketCommand(s.Student.Id, s.Ticket.Id, "10.0.0.1", start.AddMinutes(1), LaptopA),
                CancellationToken.None);
            preStartLobbyCheckIn.IsSuccess.Should().BeTrue(preStartLobbyCheckIn.Error);
            preStartLobbyCheckIn.Value.MediaPreCache.Should().BeEmpty();

            // Started ticket (ExamStartedAt != null, non-recovery ResumeState == null) after shift StartTime -> includes MediaPreCache
            s.Ticket.ExamStartedAt = start;
            s.Ticket.ExamDeadlineUtc = end;
            s.Ticket.ResumeState = null;
            await dbMedia.SaveChangesAsync();
            var activeCheckIn = await checkInHandler.Handle(
                new CheckInExamTicketCommand(s.Student.Id, s.Ticket.Id, "10.0.0.1", start.AddMinutes(2), LaptopA),
                CancellationToken.None);
            activeCheckIn.IsSuccess.Should().BeTrue(activeCheckIn.Error);
            activeCheckIn.Value.MediaPreCache.Should().ContainSingle(m => m.DownloadUrl == "https://r2.test/precache-active");

            // Security check preserved: BEFORE shift StartTime -> MediaPreCache MUST be empty
            var beforeStartCheckIn = await checkInHandler.Handle(
                new CheckInExamTicketCommand(s.Student.Id, s.Ticket.Id, "10.0.0.1", start.AddMinutes(-1), LaptopA),
                CancellationToken.None);
            beforeStartCheckIn.IsSuccess.Should().BeTrue(beforeStartCheckIn.Error);
            beforeStartCheckIn.Value.MediaPreCache.Should().BeEmpty();

            // Security check preserved: HOLD ticket -> MediaPreCache MUST be empty
            s.Ticket.ResumeState = "HOLD";
            await dbMedia.SaveChangesAsync();
            var holdCheckIn = await checkInHandler.Handle(
                new CheckInExamTicketCommand(s.Student.Id, s.Ticket.Id, "10.0.0.1", start.AddMinutes(3), LaptopA),
                CancellationToken.None);
            holdCheckIn.IsSuccess.Should().BeTrue(holdCheckIn.Error);
            holdCheckIn.Value.MediaPreCache.Should().BeEmpty();
        }
    }

    // =========================================================================
    // D3 + D8 + B6: Appeal certificate supersede + PII redaction + cross-scope Rejected blocking + CanAppeal parity
    // =========================================================================

    [Fact(DisplayName = "D3: Duyệt phúc khảo ghi OFFICIAL_SHIFT_CERTIFICATE_SUPERSEDED, tra cứu H1 trả SUPERSEDED (ẩn PII với khách/SV khác), H2 trả VALID và sửa DB trực tiếp vẫn bắt TAMPERED")]
    public async Task D3_AppealApprovalLogsSupersededCertificate_VerifyH1ReturnsSupersededWithPiiRedaction_AndTamperStillDetected()
    {
        var dbName = $"d3-cert-{Guid.NewGuid():N}";
        Guid shiftId;
        Guid appealId;
        Guid officerId;
        Guid studentId;
        Guid otherStudentId;
        Guid regradeLecturerId;
        string hash1;
        string hash2;

        using var signer = new PadesPdfDigitalSigner();

        await using (var db = CreateDb(dbName, withLockInterceptor: true))
        {
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.d3@fpt.edu.vn", FullName = "EO D3", Role = UserRole.ExaminationOfficer, IsActive = true };
            var examiner = new User { Id = Guid.NewGuid(), Email = "ex.d3@fpt.edu.vn", FullName = "Examiner D3", Role = UserRole.Lecturer, IsActive = true };
            var regrader = new User { Id = Guid.NewGuid(), Email = "re.d3@fpt.edu.vn", FullName = "Regrader D3", Role = UserRole.Lecturer, IsActive = true };
            var proctor = new User { Id = Guid.NewGuid(), Email = "pr.d3@fpt.edu.vn", FullName = "Proctor Secret Name", Role = UserRole.Proctor, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv.d3@fpt.edu.vn", FullName = "Nguyễn Văn D3", StudentCode = "SE190301", Role = UserRole.Student, IsActive = true };
            var otherStudent = new User { Id = Guid.NewGuid(), Email = "other.d3@fpt.edu.vn", FullName = "Trần Thị Khác", StudentCode = "SE190302", Role = UserRole.Student, IsActive = true };

            var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", Credits = 3, SemesterId = sem.Id, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 12, 20), Status = "completed" };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 201", ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, StartTime = DateTime.UtcNow.AddHours(-3), EndTime = DateTime.UtcNow.AddHours(-1), Status = ExamShiftWindow.Completed };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Audited };
            var sub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = Guid.NewGuid(), AiScore = 7.0m, FinalScore = 7.0m, GradingStatus = "audited" };
            var audit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket.Id, LecturerId = examiner.Id, OriginalAiScore = 7.0m, AuditedScore = 7.0m, OverrideReason = "OK", IsLocked = false };

            db.AddRange(officer, examiner, regrader, proctor, student, otherStudent, sem, course, session, shift, ticket, sub, audit);
            await db.SaveChangesAsync();

            (await new FinalizeShiftGradingCommandHandler(db).Handle(new FinalizeShiftGradingCommand(examiner.Id, shift.Id), default)).IsSuccess.Should().BeTrue();
            (await new PublishGradesCommandHandler(db, signer).Handle(new PublishGradesCommand(shift.Id, officer.Id), default)).IsSuccess.Should().BeTrue();

            hash1 = (await db.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shift.Id)).CertificateHash!;
            hash1.Should().HaveLength(64);

            var appeal = new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = student.Id,
                SessionId = session.Id,
                SubmissionId = sub.Id,
                Reason = "Xin chấm lại câu 1.",
                Status = AppealStatus.AssignedToLecturer,
                AssignedTo = regrader.Id,
                OriginalScore = 7.0m
            };
            db.AppealRequests.Add(appeal);
            await db.SaveChangesAsync();
            db.ChangeTracker.Clear();

            var regradeRes = await new RegradeAppealCommandHandler(db, signer).Handle(
                new RegradeAppealCommand(appeal.Id, regrader.Id, 8.75m, "Chấm lại nâng lên 8.75 theo rubric."),
                CancellationToken.None);
            regradeRes.IsSuccess.Should().BeTrue(regradeRes.Error);

            hash2 = (await db.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shift.Id)).CertificateHash!;
            hash2.Should().HaveLength(64).And.NotBe(hash1);

            shiftId = shift.Id;
            appealId = appeal.Id;
            officerId = officer.Id;
            studentId = student.Id;
            otherStudentId = otherStudent.Id;
            regradeLecturerId = regrader.Id;
        }

        await using (var verifyDb = CreateDb(dbName))
        {
            var supAudit = await verifyDb.AuditLogs.AsNoTracking()
                .SingleOrDefaultAsync(a => a.Action == "OFFICIAL_SHIFT_CERTIFICATE_SUPERSEDED" && a.EntityId == shiftId);
            supAudit.Should().NotBeNull();
            supAudit!.EntityName.Should().Be(nameof(RealExamSessionShift));
            supAudit.UserId.Should().Be(regradeLecturerId);
            supAudit.OldValues.Should().Be(hash1);
            using (var doc = JsonDocument.Parse(supAudit.NewValues!))
            {
                doc.RootElement.GetProperty("previousCertificateHash").GetString().Should().Be(hash1);
                doc.RootElement.GetProperty("newCertificateHash").GetString().Should().Be(hash2);
                doc.RootElement.GetProperty("appealId").GetGuid().Should().Be(appealId);
            }

            var verifyHandler = new VerifyGradeCertificateQueryHandler(verifyDb);

            // H2 is VALID
            var h2Res = await verifyHandler.Handle(new VerifyGradeCertificateQuery(hash2, EnforceViewerPrivacy: true, ViewerUserId: officerId, ViewerRole: UserRole.ExaminationOfficer), default);
            h2Res.IsSuccess.Should().BeTrue(h2Res.Error);
            h2Res.Value.Status.Should().Be("VALID");
            h2Res.Value.IsValid.Should().BeTrue();
            h2Res.Value.IsTampered.Should().BeFalse();
            h2Res.Value.SupersededByCertificateHash.Should().BeNull();
            h2Res.Value.StudentScores.Single().FinalScore.Should().Be(8.75m);

            // H1 for EO -> SUPERSEDED pointing to H2 with full roster
            var h1Eo = await verifyHandler.Handle(new VerifyGradeCertificateQuery(hash1, EnforceViewerPrivacy: true, ViewerUserId: officerId, ViewerRole: UserRole.ExaminationOfficer), default);
            h1Eo.IsSuccess.Should().BeTrue(h1Eo.Error);
            h1Eo.Value.Status.Should().Be("SUPERSEDED");
            h1Eo.Value.IsValid.Should().BeFalse();
            h1Eo.Value.IsTampered.Should().BeFalse();
            h1Eo.Value.CertificateHash.Should().Be(hash1);
            h1Eo.Value.SupersededByCertificateHash.Should().Be(hash2);
            h1Eo.Value.SupersededAtUtc.Should().NotBeNull();
            h1Eo.Value.IsPiiRedacted.Should().BeFalse();
            h1Eo.Value.StudentScores.Should().ContainSingle(r => r.StudentCode == "SE190301");

            // H1 for anonymous public viewer -> SUPERSEDED with full PII redaction!
            var h1Anon = await verifyHandler.Handle(new VerifyGradeCertificateQuery(hash1, EnforceViewerPrivacy: true, ViewerUserId: null, ViewerRole: null), default);
            h1Anon.IsSuccess.Should().BeTrue(h1Anon.Error);
            h1Anon.Value.Status.Should().Be("SUPERSEDED");
            h1Anon.Value.SupersededByCertificateHash.Should().Be(hash2);
            h1Anon.Value.IsPiiRedacted.Should().BeTrue();
            h1Anon.Value.StudentScores.Should().BeEmpty();
            h1Anon.Value.ProctorName.Should().BeEmpty();

            // H1 for another student -> SUPERSEDED with PII redaction (0 visible rows)
            var h1OtherStudent = await verifyHandler.Handle(new VerifyGradeCertificateQuery(hash1, EnforceViewerPrivacy: true, ViewerUserId: otherStudentId, ViewerRole: UserRole.Student), default);
            h1OtherStudent.IsSuccess.Should().BeTrue(h1OtherStudent.Error);
            h1OtherStudent.Value.Status.Should().Be("SUPERSEDED");
            h1OtherStudent.Value.IsPiiRedacted.Should().BeTrue();
            h1OtherStudent.Value.StudentScores.Should().BeEmpty();

            // H1 for own student -> SUPERSEDED showing only own row
            var h1OwnStudent = await verifyHandler.Handle(new VerifyGradeCertificateQuery(hash1, EnforceViewerPrivacy: true, ViewerUserId: studentId, ViewerRole: UserRole.Student), default);
            h1OwnStudent.IsSuccess.Should().BeTrue(h1OwnStudent.Error);
            h1OwnStudent.Value.Status.Should().Be("SUPERSEDED");
            h1OwnStudent.Value.IsPiiRedacted.Should().BeTrue();
            h1OwnStudent.Value.StudentScores.Should().ContainSingle(r => r.StudentCode == "SE190301");

            // Raw DB tamper after appeal -> verifying H1 MUST catch TAMPERED!
            var liveAudit = await verifyDb.LecturerAudits.SingleAsync();
            liveAudit.AuditedScore = 10.0m;
            await verifyDb.SaveChangesAsync();

            var h1Tampered = await verifyHandler.Handle(new VerifyGradeCertificateQuery(hash1, EnforceViewerPrivacy: true, ViewerUserId: null, ViewerRole: null), default);
            h1Tampered.IsSuccess.Should().BeTrue(h1Tampered.Error);
            h1Tampered.Value.Status.Should().Be("TAMPERED");
            h1Tampered.Value.IsTampered.Should().BeTrue();
            h1Tampered.Value.IsValid.Should().BeFalse();
            h1Tampered.Value.SupersededByCertificateHash.Should().BeNull();
        }
    }

    [Fact(DisplayName = "D8 + B6: CreateAppeal chặn trùng/chéo phạm vi sau đơn Rejected và GetOfficialExamGrade trả CanAppeal=false khi toàn bộ phạm vi câu hỏi đã có quyết định")]
    public async Task D8_And_B6_CreateAppealBlocksCrossScopeAfterRejected_AndGetOfficialExamGradeReturnsCanAppealFalseWhenAllScopesResolved()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.d8@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.d8@fpt.edu.vn", FullName = "SV D8", StudentCode = "SE190801", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", Credits = 3, SemesterId = sem.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 3, DurationMinutes = 30 };

        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "Q1 content", ApprovalStatus = "APPROVED", IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q2", Content = "Q2 content", ApprovalStatus = "APPROVED", IsActive = true };
        var q3Missing = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q3", Content = "Q3 missing content", ApprovalStatus = "APPROVED", IsActive = true };

        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-D8", Status = ExamSetStatus.Official, IsActive = true };
        examSet.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q1.Id, OrderIndex = 1 });
        examSet.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q2.Id, OrderIndex = 2 });
        examSet.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q3Missing.Id, OrderIndex = 3 });

        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = new DateOnly(2026, 12, 20), Status = "published" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-3), EndTime = DateTime.UtcNow.AddHours(-1), Status = ExamShiftWindow.Completed };

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Published,
            GradesPublishedAt = DateTime.UtcNow.AddHours(-1),
            IsLocked = true
        };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, TranscriptWhisper = "Ans 1", AiScore = 6.0m, FinalScore = 6.0m, GradingStatus = "audited" };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q2.Id, TranscriptWhisper = "Ans 2", AiScore = 7.0m, FinalScore = 7.0m, GradingStatus = "audited" };

        // Ticket 2 for testing whole-ticket Rejected blocking per-question appeal
        var ticketWholeRejected = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Published,
            GradesPublishedAt = DateTime.UtcNow.AddHours(-1),
            IsLocked = true
        };
        var subWhole = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketWholeRejected.Id, ExamQuestionId = q1.Id, TranscriptWhisper = "Ans W", AiScore = 6.0m, FinalScore = 6.0m, GradingStatus = "audited" };

        db.AddRange(officer, student, sem, course, rubric, structure, q1, q2, q3Missing, examSet, session, sessionSet, shift,
            ticket, sub1, sub2, ticketWholeRejected, subWhole);
        await db.SaveChangesAsync();

        var createHandler = new CreateAppealCommandHandler(db);
        var gradeHandler = new GetOfficialExamGradeQueryHandler(db);

        // Part 1: Whole-ticket Rejected -> blocks both duplicate whole-ticket AND cross-scope per-question appeal, CanAppeal == false
        db.AppealRequests.Add(new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticketWholeRejected.Id,
            StudentId = student.Id,
            SessionId = session.Id,
            SubmissionId = null,
            Reason = "Phúc khảo toàn bài trước đó bị từ chối.",
            Status = AppealStatus.Rejected
        });
        await db.SaveChangesAsync();

        var dupWhole = await createHandler.Handle(new CreateAppealCommand(student.Id, ticketWholeRejected.Id, null, "Nộp lại toàn bài."), default);
        dupWhole.IsSuccess.Should().BeFalse();
        dupWhole.Error.Should().StartWith("CONFLICT:");

        var crossFromWholeRejected = await createHandler.Handle(new CreateAppealCommand(student.Id, ticketWholeRejected.Id, subWhole.Id, "Nộp câu lẻ sau khi toàn bài bị từ chối."), default);
        crossFromWholeRejected.IsSuccess.Should().BeFalse();
        crossFromWholeRejected.Error.Should().StartWith("CONFLICT:");

        var gradeWholeRejected = await gradeHandler.Handle(new GetOfficialExamGradeQuery(ticketWholeRejected.Id, student.Id), default);
        gradeWholeRejected.IsSuccess.Should().BeTrue(gradeWholeRejected.Error);
        gradeWholeRejected.Value.InternalAppeal.CanAppeal.Should().BeFalse();

        // Part 2: Scoped appeal Rejected on sub1 -> blocks duplicate sub1 AND blocks cross-scope whole-ticket, while sub2 & q3Missing remain appealable
        db.AppealRequests.Add(new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = student.Id,
            SessionId = session.Id,
            SubmissionId = sub1.Id,
            Reason = "Đơn câu 1 đã bị từ chối.",
            Status = AppealStatus.Rejected
        });
        await db.SaveChangesAsync();

        var crossWholeAfterScopedRejected = await createHandler.Handle(new CreateAppealCommand(student.Id, ticket.Id, null, "Nộp toàn bài sau khi câu 1 bị từ chối."), default);
        crossWholeAfterScopedRejected.IsSuccess.Should().BeFalse();
        crossWholeAfterScopedRejected.Error.Should().StartWith("CONFLICT:");

        var gradeAfter1 = await gradeHandler.Handle(new GetOfficialExamGradeQuery(ticket.Id, student.Id), default);
        gradeAfter1.IsSuccess.Should().BeTrue(gradeAfter1.Error);
        gradeAfter1.Value.InternalAppeal.CanAppeal.Should().BeTrue("sub2 and q3Missing are still unresolved");

        // Resolve sub2 (Approved) -> q3Missing still unresolved -> CanAppeal stays true
        db.AppealRequests.Add(new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = student.Id,
            SessionId = session.Id,
            SubmissionId = sub2.Id,
            Reason = "Đơn câu 2 được duyệt.",
            Status = AppealStatus.Approved
        });
        await db.SaveChangesAsync();

        var gradeAfter2 = await gradeHandler.Handle(new GetOfficialExamGradeQuery(ticket.Id, student.Id), default);
        gradeAfter2.IsSuccess.Should().BeTrue(gradeAfter2.Error);
        gradeAfter2.Value.InternalAppeal.CanAppeal.Should().BeTrue("q3Missing is still unresolved");

        // Resolve q3Missing (Rejected) -> ALL scopes resolved -> CanAppeal MUST become false
        db.AppealRequests.Add(new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = student.Id,
            SessionId = session.Id,
            SubmissionId = null,
            TargetQuestionId = q3Missing.Id,
            Reason = "Đơn câu 3 bỏ trống bị từ chối.",
            Status = AppealStatus.Rejected
        });
        await db.SaveChangesAsync();

        var gradeAllResolved = await gradeHandler.Handle(new GetOfficialExamGradeQuery(ticket.Id, student.Id), default);
        gradeAllResolved.IsSuccess.Should().BeTrue(gradeAllResolved.Error);
        gradeAllResolved.Value.InternalAppeal.CanAppeal.Should().BeFalse();
        gradeAllResolved.Value.InternalAppeal.Instruction.Should().Contain("Tất cả các phạm vi câu hỏi");
    }

    // =========================================================================
    // Shared helpers
    // =========================================================================

    private static OfficialExamsController BuildStudentOrStaffController(
        ISender sender,
        Guid actorId,
        string role,
        string? kioskVersion = null,
        KioskSecurityOptions? securityOptions = null)
    {
        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, actorId.ToString()),
                new Claim(ClaimTypes.Role, role)
            ], "Test"))
        };
        if (kioskVersion is not null)
        {
            httpContext.Request.Headers[OfficialExamDeviceGuard.KioskVersionHeaderName] = kioskVersion;
        }

        return new OfficialExamsController(sender, kioskSecurityOptions: securityOptions)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };
    }

    private static async Task<(User Officer, User Proctor, User Examiner, User Student, OfficialExamSession Session, RealExamSessionShift Shift, StudentExamTicket Ticket, ExamQuestion Question, ExamQuestionItem Item, string DeviceId, string Token)> SeedBasicTicketAsync(
        OralExamDbContext db,
        DateTime startUtc,
        DateTime endUtc,
        string? resumeState = "ACTIVE",
        string ticketStatus = ExamTicketStatus.InProgress,
        bool examStarted = true,
        string deviceId = LaptopA)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = $"pr.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = $"ex.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Student", StudentCode = $"SE{Random.Shared.Next(100000, 999999)}", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", Credits = 3, SemesterId = sem.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STD", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10m, GradingMode = SlotGradingMode.TranscriptRubric, InputMode = ExamInputMode.VoiceOnly };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Q1",
            Content = "Content",
            SampleAnswer = new string('A', 60),
            ApprovalStatus = "APPROVED",
            AudioObjectKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3",
            IsActive = true
        };
        var item = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = question.Id, OrderIndex = 1, PromptText = "Sub 1", ExpectedAnswer = "Ans", InternalWeight = 1m };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = $"SET-{Guid.NewGuid():N}"[..12], Status = ExamSetStatus.Official, IsActive = true };
        var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = slot.Id, ExamQuestionId = question.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = sem.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(startUtc) };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 301",
            StartTime = startUtc,
            EndTime = endUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true,
            MaxSeats = 24
        };
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ticketStatus,
            DeviceId = deviceId,
            DeviceLockedAt = startUtc,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token),
            ExamStartedAt = examStarted ? startUtc : null,
            ExamDeadlineUtc = examStarted ? endUtc : null,
            ResumeState = resumeState
        };

        db.AddRange(officer, proctor, examiner, student, sem, course, qType, structure, section, slot, rubric, question, item, examSet, esq, session, sessionSet, shift, ticket);
        await db.SaveChangesAsync();
        return (officer, proctor, examiner, student, session, shift, ticket, question, item, deviceId, token);
    }
}
