using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using API.Common;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using OralExamination.API.Configuration;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.ApproveExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CurateExamQuestionBank;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions;
using OralExamination.Application.Features.OfficialExams.Queries.GetBankCurationCandidates;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Wave1ThanhMf04FixesTests
{
    private const string ValidSampleAnswer = "A comprehensive model answer explaining the core architectural concepts and concrete trade-offs in detail.";

    private static OralExamDbContext CreateDb(string? dbName = null) =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"wave1-thanh-{Guid.NewGuid():N}")
            .Options);

    private static Rubric BuildRubric(Guid courseId, decimal maxScore = 10m)
    {
        var r = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Name = "Standard Rubric",
            Description = "Rubric",
            TotalMaxScore = maxScore,
            IsActive = true
        };
        r.Criteria.Add(new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = r.Id,
            CriterionName = "Content",
            Description = "Content accuracy",
            MaxScore = maxScore / 2m,
            Weight = 0.5m,
            OrderIndex = 1
        });
        r.Criteria.Add(new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = r.Id,
            CriterionName = "Delivery",
            Description = "Clarity",
            MaxScore = maxScore / 2m,
            Weight = 0.5m,
            OrderIndex = 2
        });
        return r;
    }

    private sealed class WorkerSeedResult
    {
        public required ServiceProvider Provider { get; init; }
        public required Guid TicketId { get; init; }
        public required Guid SubmissionId { get; init; }
        public required Guid JobId { get; init; }
        public required Guid QuestionId { get; init; }
        public required Guid SourceSlotId { get; init; }
        public required Guid TargetSlotId { get; init; }
        public required Guid SourceSubmissionId { get; init; }
        public required Guid SourceJobId { get; init; }
        public required Mock<ISpeechToTextService> SttMock { get; init; }
        public required Mock<IAiGradingService> AiMock { get; init; }
    }

    private static async Task<WorkerSeedResult> SeedWorkerEnvAsync(
        string questionArchetype = QuestionArchetype.OralStandard,
        string gradingMode = SlotGradingMode.TranscriptRubric,
        string inputMode = ExamInputMode.VoiceOnly,
        decimal? existingAuditOriginalAi = null,
        decimal? existingAuditScore = null,
        string? existingOverrideReason = null,
        bool lockTicket = false,
        bool lockAudit = false,
        string followUpStatus = OfficialExamRules.FollowUpStatusGenerated,
        int maxFollowUpQuestions = 3,
        bool hasSpokenAudio = true,
        string? transcriptWhisper = null,
        string submissionStatus = "pending",
        decimal? submissionAiScore = null,
        bool createCrossBlockSource = false,
        string sourceSubmissionStatus = "pending",
        string? sourceTranscript = null,
        DateTime? targetJobCreatedAt = null,
        string sttReturnTranscript = "Transcribed answer text",
        bool registerAudioNativeService = false,
        decimal aiReturnScore = 8.0m,
        DateTime? waitForSectionCompletedAt = null,
        string? waitForSectionStatus = null)
    {
        var dbName = $"wave1-worker-{Guid.NewGuid():N}";
        var audioBytes = Encoding.UTF8.GetBytes("wave1-audio-payload");
        var audioSha = Convert.ToHexString(SHA256.HashData(audioBytes)).ToLowerInvariant();
        var audioKey = $"official-exams/s1/t1/01_SE190101_{Guid.NewGuid():N}.webm";

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.VerifySha256Async(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(true);
        storageMock.Setup(s => s.OpenReadStreamAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(audioBytes));

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(sttReturnTranscript, sttReturnTranscript, "Whisper", false, null, 0.94));

        var aiMock = new Mock<IAiGradingService>();
        AiGradingResult BuildAiResult(AiGradingRequest req)
        {
            var ratio = aiReturnScore / 10m;
            var details = req.Criteria.Select(c => new GradingDetailDto
            {
                CriterionId = c.Id,
                Score = Math.Round(c.MaxScore * ratio, 2, MidpointRounding.AwayFromZero),
                Comment = aiReturnScore > 0m ? "Good" : "No speech detected"
            }).ToList();
            return new AiGradingResult
            {
                Score = aiReturnScore,
                ConfidenceScore = 0.90m,
                Feedback = aiReturnScore > 0m ? "Solid response" : "No speech detected",
                Details = details
            };
        }

        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((AiGradingRequest req, CancellationToken _) => BuildAiResult(req));
        if (registerAudioNativeService)
        {
            aiMock.As<IAudioNativeGradingService>()
                .Setup(a => a.GradeAudioNativeAsync(It.IsAny<AiGradingRequest>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync((AiGradingRequest req, string _, string _, CancellationToken _) => BuildAiResult(req));
        }

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddSingleton(storageMock.Object);
        services.AddSingleton(sttMock.Object);
        services.AddSingleton(Mock.Of<IPronunciationAssessmentService>());
        services.AddSingleton(aiMock.Object);
        services.AddSingleton(Options.Create(new AzureSpeechOptions { Enabled = false }));

        var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();

        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = $"ex.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.{Guid.NewGuid():N}@fpt.edu.vn", StudentCode = "SE190101", FullName = "Student", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "SE", IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, AcademicProgramId = program.Id, Code = "SWD392", Name = "SWD", IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = questionArchetype, Name = questionArchetype, ArchetypeCode = questionArchetype, IsActive = true, CreatedBy = officer.Id };
        var qtSource = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = QuestionArchetype.OralStandard, Name = "Source Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = officer.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = createCrossBlockSource ? 2 : 1, DurationMinutes = 30, IsActive = true };
        var section1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = createCrossBlockSource ? 15 : 30 };
        var section2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "Part 2", DurationMinutes = 15 };
        var sourceSlot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section1.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qtSource.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
        var targetSlot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = createCrossBlockSource ? section2.Id : section1.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = createCrossBlockSource ? 2 : 1,
            QuestionTypeId = qt.Id,
            MaxPoints = createCrossBlockSource ? 5m : 10m,
            InputMode = inputMode,
            GradingMode = gradingMode,
            ContextSourceSlotId = createCrossBlockSource ? sourceSlot.Id : null,
            HasFollowUp = questionArchetype == QuestionArchetype.AiRoleplay,
            MaxFollowUpQuestions = maxFollowUpQuestions
        };
        var qSource = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qtSource.Id, RubricId = rubric.Id, Title = "Source Q", Content = "Describe your architecture", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var qTarget = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Target Q", Content = "Follow-up defense", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-W1", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = new(2026, 12, 20) };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow.AddHours(-2) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = ExamShiftWindow.InProgress, ExaminerUserId = examiner.Id };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Submitted,
            IsLocked = lockTicket
        };

        db.AddRange(officer, examiner, student, program, semester, course, qt, rubric, structure, section1);
        if (createCrossBlockSource)
        {
            db.CourseQuestionTypes.Add(qtSource);
            db.ExamStructureSections.Add(section2);
            db.ExamStructureSlots.Add(sourceSlot);
            db.ExamQuestions.Add(qSource);
            db.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = sourceSlot.Id, ExamQuestionId = qSource.Id, OrderIndex = 1 });
        }
        db.ExamStructureSlots.Add(targetSlot);
        db.ExamQuestions.Add(qTarget);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = targetSlot.Id, ExamQuestionId = qTarget.Id, OrderIndex = createCrossBlockSource ? 2 : 1 });
        db.AddRange(session, sessionSet, shift, candidate, ticket);

        if (existingAuditOriginalAi.HasValue && existingAuditScore.HasValue)
        {
            db.LecturerAudits.Add(new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                LecturerId = examiner.Id,
                OriginalAiScore = existingAuditOriginalAi.Value,
                AuditedScore = existingAuditScore.Value,
                OverrideReason = existingOverrideReason ?? "Hậu kiểm ban đầu",
                IsLocked = lockAudit
            });
        }

        var sourceSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = qSource.Id,
            AudioObjectKey = audioKey,
            AudioR2Url = audioKey,
            AudioHashSha256 = audioSha,
            TranscriptWhisper = sourceTranscript,
            GradingStatus = sourceSubmissionStatus,
            RecordingCount = 1,
            SubmittedAt = DateTime.UtcNow.AddMinutes(-5)
        };
        var sourceJob = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = sourceSub.Id,
            Status = sourceSubmissionStatus is "ai_graded" or "failed" ? "completed" : "pending",
            CreatedAt = DateTime.UtcNow.AddMinutes(-5),
            UpdatedAt = DateTime.UtcNow.AddMinutes(-5)
        };
        if (createCrossBlockSource)
        {
            db.AddRange(sourceSub, sourceJob);
        }

        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = qTarget.Id,
            AudioObjectKey = hasSpokenAudio ? audioKey : null,
            AudioR2Url = hasSpokenAudio ? audioKey : null,
            AudioHashSha256 = hasSpokenAudio ? audioSha : null,
            TranscriptWhisper = transcriptWhisper,
            AiScore = submissionAiScore,
            GradingStatus = submissionStatus,
            FollowUpGenerationStatus = followUpStatus,
            RecordingCount = hasSpokenAudio ? 1 : 0,
            SubmittedAt = DateTime.UtcNow.AddMinutes(-1)
        };
        Guid? waitForSectionStateId = null;
        if (waitForSectionStatus is not null || waitForSectionCompletedAt.HasValue)
        {
            var sectionState = new TicketSectionState
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                SectionId = createCrossBlockSource ? section2.Id : section1.Id,
                SectionOrderIndex = createCrossBlockSource ? 2 : 1,
                Status = waitForSectionStatus ?? TicketSectionStatus.Completed,
                AllocatedSeconds = 900,
                StartedAt = DateTime.UtcNow.AddMinutes(-10),
                DeadlineUtc = DateTime.UtcNow.AddMinutes(5),
                CompletedAt = waitForSectionCompletedAt
            };
            db.TicketSectionStates.Add(sectionState);
            waitForSectionStateId = sectionState.Id;
        }

        var created = targetJobCreatedAt ?? DateTime.UtcNow;
        var job = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = sub.Id,
            WaitForSectionStateId = waitForSectionStateId,
            Status = "processing",
            AttemptCount = 1,
            CreatedAt = created,
            UpdatedAt = created
        };
        db.AddRange(sub, job);
        await db.SaveChangesAsync();

        return new WorkerSeedResult
        {
            Provider = provider,
            TicketId = ticket.Id,
            SubmissionId = sub.Id,
            JobId = job.Id,
            QuestionId = qTarget.Id,
            SourceSlotId = sourceSlot.Id,
            TargetSlotId = targetSlot.Id,
            SourceSubmissionId = sourceSub.Id,
            SourceJobId = sourceJob.Id,
            SttMock = sttMock,
            AiMock = aiMock
        };
    }

    // =========================================================================
    // P0-1: Sync LecturerAudit on OfficialExamGradingWorker re-grade / late grade
    // =========================================================================

    [Fact(DisplayName = "P0-1A: Worker chấm lại đồng bộ OriginalAiScore & AuditedScore khi chưa override, và giữ AuditedScore khi đã override tay")]
    public async Task P0_1_WorkerSyncsLecturerAudit_WhenNotOverridden_AndPreservesManualOverride()
    {
        // Case 1: AuditedScore == previous OriginalAiScore (0m) -> both OriginalAiScore & AuditedScore sync to 8.0m
        var autoSyncEnv = await SeedWorkerEnvAsync(existingAuditOriginalAi: 0.00m, existingAuditScore: 0.00m);
        await using (autoSyncEnv.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                autoSyncEnv.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(autoSyncEnv.JobId, autoSyncEnv.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var verifyScope = autoSyncEnv.Provider.CreateScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var audit = await db.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == autoSyncEnv.TicketId);
            audit.OriginalAiScore.Should().Be(8.00m);
            audit.AuditedScore.Should().Be(8.00m);
        }

        // Case 2: Examiner already overrode AuditedScore (6.5m != previous OriginalAiScore 5.0m) -> OriginalAiScore updates to 8.0m, AuditedScore stays 6.5m
        var overrideEnv = await SeedWorkerEnvAsync(existingAuditOriginalAi: 5.00m, existingAuditScore: 6.50m);
        await using (overrideEnv.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                overrideEnv.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(overrideEnv.JobId, overrideEnv.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var verifyScope = overrideEnv.Provider.CreateScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var audit = await db.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == overrideEnv.TicketId);
            audit.OriginalAiScore.Should().Be(8.00m);
            audit.AuditedScore.Should().Be(6.50m);
        }
    }

    [Theory(DisplayName = "P0-1B (edges): Worker không ghi đè LecturerAudit khi ABSENT/SUSPENDED, đã khóa IsLocked hoặc submission đã audited")]
    [InlineData("[ABSENT] Vắng thi", false, false, "pending", 0)]
    [InlineData("[SUSPENDED] Đình chỉ thi", false, false, "pending", 0)]
    [InlineData("Hậu kiểm khóa", false, true, "pending", 5)]
    [InlineData("Vé đã khóa", true, false, "pending", 5)]
    [InlineData("Bài đã audited", false, false, "audited", 5)]
    public async Task P0_1_WorkerRespectsLocksAbsentAndAuditedGuards(
        string reason,
        bool lockTicket,
        bool lockAudit,
        string submissionStatus,
        int initialScoreInt)
    {
        var initialScore = (decimal)initialScoreInt;
        var env = await SeedWorkerEnvAsync(
            existingAuditOriginalAi: initialScore,
            existingAuditScore: initialScore,
            existingOverrideReason: reason,
            lockTicket: lockTicket,
            lockAudit: lockAudit,
            submissionStatus: submissionStatus,
            submissionAiScore: submissionStatus == "audited" ? initialScore : null);

        await using (env.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                env.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(env.JobId, env.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var verifyScope = env.Provider.CreateScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var audit = await db.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == env.TicketId);
            audit.OriginalAiScore.Should().Be(initialScore);
            audit.AuditedScore.Should().Be(initialScore);

            if (submissionStatus == "audited")
            {
                var sub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == env.SubmissionId);
                sub.GradingStatus.Should().Be("audited");
                sub.AiScore.Should().Be(initialScore);
            }
        }
    }

    // =========================================================================
    // P0-2 & P0-5: Post-handover RequiredSetCount increase, Shift Group Sync & CheckDemand
    // =========================================================================

    [Fact(DisplayName = "P0-2: Tăng RequiredSetCount sau bàn giao Đợt 1 tự xóa HandedOverAt tạm thời, Assign/HandOver Đợt 2 cập nhật lại HandedOverAt mới & CheckDemand kẹp delta âm")]
    public async Task P0_2_AllowsIncreasingRequiredSetCountPostHandover_AndClampsNegativeDeltaInCheckDemand()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p02@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "dh.p02@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.p02@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var proctor1 = new User { Id = Guid.NewGuid(), Email = "p1.p02@fpt.edu.vn", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
        var proctor2 = new User { Id = Guid.NewGuid(), Email = "p2.p02@fpt.edu.vn", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Desc", BloomLevel = BloomLevel.Apply, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q1", Content = "Content 1", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q2", Content = "Content 2", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            Title = "FE SWD",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5)),
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-2),
            PreparationDeadline = DateTime.UtcNow.AddDays(5),
            RequiredSetCount = 1,
            ReusePercent = 100
        };
        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var end = start.AddHours(1);
        var proctor3 = new User { Id = Guid.NewGuid(), Email = "p3.p02@fpt.edu.vn", FullName = "P3", Role = UserRole.Proctor, IsActive = true };
        var shift1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", MaxSeats = 24, StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = proctor1.Id, ExaminerUserId = lec.Id, Status = ExamShiftWindow.Scheduled };
        var shift2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 2", MaxSeats = 24, StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = proctor2.Id, ExaminerUserId = lec.Id, Status = ExamShiftWindow.Scheduled };

        db.AddRange(officer, head, lec, proctor1, proctor2, proctor3, sem, course, clo, qt, rubric, q1, q2, session, shift1, shift2);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        var flow = new ExamPreparationCommandHandler(db);
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Configure,
            Blueprint: new("BP", 1, 30, 0, 1, 0, [clo.Id])), default)).IsSuccess.Should().BeTrue();
        var structureId = session.ExamStructureId!.Value;
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Assign,
            Assignment: new(structureId, lec.Id, 1, DateTime.UtcNow.AddDays(3))), default)).IsSuccess.Should().BeTrue();

        var set1Res = await new CreateExamSetCommandHandler(db).Handle(new(structureId, course.Id, session.Id, "S1", [q1.Id], lec.Id, UserRole.Lecturer), default);
        set1Res.IsSuccess.Should().BeTrue(set1Res.Error);
        var set1Id = set1Res.Value!.Id;
        (await new SubmitExamSetForReviewCommandHandler(db).Handle(new(set1Id, lec.Id, UserRole.Lecturer), default)).IsSuccess.Should().BeTrue();
        (await new ApproveExamSetCommandHandler(db).Handle(new(set1Id, "OK", head.Id, UserRole.DepartmentHead), default)).IsSuccess.Should().BeTrue();

        var handOver1 = await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver, Delivery: new([set1Id])), default);
        handOver1.IsSuccess.Should().BeTrue(handOver1.Error);
        var firstHandedOverAt = session.HandedOverAt;
        firstHandedOverAt.Should().NotBeNull();

        // Quota met (1/1) -> Assign blocked
        var assignBlocked = await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Assign,
            Assignment: new(structureId, lec.Id, 1, DateTime.UtcNow.AddDays(3))), default);
        assignBlocked.IsSuccess.Should().BeFalse();

        // Open 2nd shift group (Ca 2) via REAL OpenExamShiftCommandHandler after handover (no Catch-22 deadlock!)
        var openShift3 = await new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator()).Handle(
            new OpenExamShiftCommand(officer.Id, session.Id, "Ca 2", "Lab 3", end.AddHours(1), end.AddHours(2), proctor3.Id, lec.Id),
            default);
        openShift3.IsSuccess.Should().BeTrue(openShift3.Error);
        var shift3Id = openShift3.Value!.Id;
        session.RequiredSetCount.Should().Be(1);

        // EO increases RequiredSetCount 1 -> 2 after handover -> HandedOverAt clears while quota is incomplete (1/2)
        var increaseReq = await flow.Handle(new(session.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.UpdateRequest,
            Request: new(2, DateTime.UtcNow.AddDays(5))), default);
        increaseReq.IsSuccess.Should().BeTrue(increaseReq.Error);
        session.RequiredSetCount.Should().Be(2);
        session.HandedOverAt.Should().BeNull();

        // Decreasing below deliveredCount (1) -> CONFLICT
        var decreaseBelow = await flow.Handle(new(session.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.UpdateRequest,
            Request: new(0, DateTime.UtcNow.AddDays(5))), default);
        decreaseBelow.IsSuccess.Should().BeFalse();

        // Now deliveredCount (1) < requiredSetCount (2) -> TBM can Assign + HandOver Wave 2
        var prepQuery = await new GetExamPreparationQueryHandler(db).Handle(new(session.Id, officer.Id, UserRole.ExaminationOfficer), default);
        prepQuery.IsSuccess.Should().BeTrue();
        var prepJson = System.Text.Json.JsonSerializer.Serialize(prepQuery.Value);
        prepJson.Should().Contain("\"CanUpdateRequiredSetCount\":true");

        var assignment = await db.ExamAuthoringAssignments.SingleAsync(a => a.SessionId == session.Id);
        var assign2 = await flow.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(2, DateTime.UtcNow.AddDays(3))), default);
        assign2.IsSuccess.Should().BeTrue(assign2.Error);

        var set2Res = await new CreateExamSetCommandHandler(db).Handle(new(structureId, course.Id, session.Id, "S2", [q2.Id], lec.Id, UserRole.Lecturer), default);
        set2Res.IsSuccess.Should().BeTrue(set2Res.Error);
        var set2Id = set2Res.Value!.Id;
        (await new SubmitExamSetForReviewCommandHandler(db).Handle(new(set2Id, lec.Id, UserRole.Lecturer), default)).IsSuccess.Should().BeTrue();
        (await new ApproveExamSetCommandHandler(db).Handle(new(set2Id, "OK", head.Id, UserRole.DepartmentHead), default)).IsSuccess.Should().BeTrue();

        var handOver2 = await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver, Delivery: new([set2Id])), default);
        handOver2.IsSuccess.Should().BeTrue(handOver2.Error);
        session.HandedOverAt.Should().NotBeNull();
        session.HandedOverAt!.Value.Should().BeOnOrAfter(firstHandedOverAt!.Value);
        (await db.OfficialExamSessionSets.CountAsync(x => x.SessionId == session.Id && x.RevokedAt == null)).Should().Be(2);

        // Exercise CheckDemand negative delta clamping via UpdateExamTicketCommandHandler room transfer
        var student = new User { Id = Guid.NewGuid(), Email = "sv.p02@fpt.edu.vn", StudentCode = "SE190202", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ss1 = await db.OfficialExamSessionSets.FirstAsync(x => x.SessionId == session.Id);
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift1.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = ss1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.AddRange(student, cand, ticket);
        await db.SaveChangesAsync();

        var transferTicket = await new UpdateExamTicketCommandHandler(db).Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, shift3Id, null),
            default);
        transferTicket.IsSuccess.Should().BeTrue(transferTicket.Error);
    }

    [Fact(DisplayName = "P0-5: SHARED_PER_SHIFT đồng bộ EndTime & OriginalEndTime sang các phòng anh em và rollback khi phòng anh em xung đột")]
    public async Task P0_5_UpdateExamShift_SyncsSiblingEndTimeInSharedPerShift_AndRollsBackOnSiblingConflict()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p05@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p05@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var p1 = new User { Id = Guid.NewGuid(), Email = "p1.p05@fpt.edu.vn", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
        var p2 = new User { Id = Guid.NewGuid(), Email = "p2.p05@fpt.edu.vn", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
        var p3 = new User { Id = Guid.NewGuid(), Email = "p3.p05@fpt.edu.vn", FullName = "P3", Role = UserRole.Proctor, IsActive = true };
        var p4 = new User { Id = Guid.NewGuid(), Email = "p4.p05@fpt.edu.vn", FullName = "P4", Role = UserRole.Proctor, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE ENT", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)), ExamDistributionMode = ExamDistributionModes.SharedPerShift };
        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var end = start.AddHours(1);

        var s1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = p1.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var s2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R2", StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = p2.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var sCancelled = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R3", StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = p3.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Cancelled };
        // Room R2 has another shift starting at 09:20 UTC -> extending s1/s2 to 09:15 triggers turnaround conflict on s2!
        var blockingLaterShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "R2", StartTime = end.AddMinutes(20), EndTime = end.AddMinutes(80), OriginalStartTime = end.AddMinutes(20), OriginalEndTime = end.AddMinutes(80), ProctorUserId = p4.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };

        db.AddRange(officer, examiner, p1, p2, p3, p4, sem, course, session, s1, s2, sCancelled, blockingLaterShift);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        var handler = new UpdateExamShiftCommandHandler(db);

        // Conflict on sibling R2 -> atomic abort, s1 & s2 stay at original end
        var conflictExtend = await handler.Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, s1.Id, s1.ShiftName, s1.RoomLab, start, end.AddMinutes(15), p1.Id, examiner.Id),
            default);
        conflictExtend.IsSuccess.Should().BeFalse();
        s1.EndTime.Should().Be(end);
        s2.EndTime.Should().Be(end);

        // Remove blocking shift -> extending s1 syncs s2 EndTime + OriginalEndTime while skipping cancelled sCancelled
        db.RealExamSessionShifts.Remove(blockingLaterShift);
        await db.SaveChangesAsync();

        var newEnd = end.AddMinutes(25);
        var okExtend = await handler.Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, s1.Id, s1.ShiftName, s1.RoomLab, start, newEnd, p1.Id, examiner.Id),
            default);
        okExtend.IsSuccess.Should().BeTrue(okExtend.Error);
        s1.EndTime.Should().Be(newEnd);
        s1.OriginalEndTime.Should().Be(newEnd);
        s2.EndTime.Should().Be(newEnd);
        s2.OriginalEndTime.Should().Be(newEnd);
        sCancelled.EndTime.Should().Be(end);
    }

    // =========================================================================
    // P0-3: Similarity / PaperBank / Curation include Items & AudioObjectKey
    // =========================================================================

    [Fact(DisplayName = "P0-3: ExamSimilarityRules, PaperBankRules & GetBankCurationCandidates phát hiện trùng từ Items & AudioObjectKey (không phồng ảo theo prefix path)")]
    public async Task P0_3_SimilarityAndCurationIncludeItemsAndAudioKey_WithoutPrefixInflation()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "dh.p03@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.p03@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AUDIO", Name = "Audio", ArchetypeCode = QuestionArchetype.AudioPromptOral, IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };

        var sharedAudioKey = $"official-exams/{course.Id}/stimulus/listening-part2-airport-announcement.mp3";
        var differentAudioKey = $"official-exams/{course.Id}/stimulus/listening-part2-library-schedule.mp3";

        // Bank question & pending candidate have brief/distinct parent Content, identical AudioObjectKey & sub-items
        var qBank = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Audio Set A",
            Content = "Listen and answer",
            SampleAnswer = "General guide",
            AudioObjectKey = sharedAudioKey,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            IsActive = true,
            Items =
            [
                new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "What gate does flight VN210 depart from?", ExpectedAnswer = "Gate B12 near the international terminal" },
                new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "Why is boarding delayed by twenty minutes?", ExpectedAnswer = "Because of cabin crew rotation and weather checks" }
            ]
        };

        var qCandidateSameAudio = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Audio Set B",
            Content = "Part 2.2 listening prompt",
            SampleAnswer = "Short note",
            AudioObjectKey = sharedAudioKey,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsActive = false,
            Items =
            [
                new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "What gate does flight VN210 depart from?", ExpectedAnswer = "Gate B12 near the international terminal" },
                new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "Why is boarding delayed by twenty minutes?", ExpectedAnswer = "Because of cabin crew rotation and weather checks" }
            ]
        };

        var qDistinctAudioAndEmptyItems = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Completely Different",
            Content = "Discuss renewable energy policies in coastal cities",
            SampleAnswer = "Focus on solar microgrids and tidal storage",
            AudioObjectKey = differentAudioKey,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsActive = false
        };

        var bankSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "OFF-AUDIO",
            Status = ExamSetStatus.Official,
            IsActive = true,
            ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = qBank.Id, SourceQuestionId = qBank.Id, OrderIndex = 1 }]
        };
        var draftSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "DRAFT-AUDIO",
            Status = ExamSetStatus.Draft,
            IsActive = true,
            ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = qCandidateSameAudio.Id, SourceQuestionId = qCandidateSameAudio.Id, OrderIndex = 1 }]
        };

        var officialAudioCandidateSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "OFF-CAND",
            Status = ExamSetStatus.Official,
            IsActive = true,
            ExamSetQuestions =
            [
                new ExamSetQuestion
                {
                    Id = Guid.NewGuid(),
                    ExamQuestion = new ExamQuestion
                    {
                        Id = Guid.NewGuid(),
                        CourseId = course.Id,
                        QuestionTypeId = qt.Id,
                        Rubric = BuildRubric(course.Id),
                        Title = qCandidateSameAudio.Title,
                        Content = qCandidateSameAudio.Content,
                        SampleAnswer = qCandidateSameAudio.SampleAnswer,
                        AudioObjectKey = sharedAudioKey,
                        ApprovalStatus = ApprovalStatus.Approved,
                        IsPaperCopy = true,
                        IsActive = true,
                        Items =
                        [
                            new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "What gate does flight VN210 depart from?", ExpectedAnswer = "Gate B12 near the international terminal" },
                            new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "Why is boarding delayed by twenty minutes?", ExpectedAnswer = "Because of cabin crew rotation and weather checks" }
                        ]
                    },
                    SourceQuestionId = qCandidateSameAudio.Id,
                    IsBankQuestion = false,
                    OrderIndex = 1
                },
                new ExamSetQuestion
                {
                    Id = Guid.NewGuid(),
                    ExamQuestion = new ExamQuestion
                    {
                        Id = Guid.NewGuid(),
                        CourseId = course.Id,
                        QuestionTypeId = qt.Id,
                        Rubric = BuildRubric(course.Id),
                        Title = qDistinctAudioAndEmptyItems.Title,
                        Content = qDistinctAudioAndEmptyItems.Content,
                        SampleAnswer = qDistinctAudioAndEmptyItems.SampleAnswer,
                        AudioObjectKey = differentAudioKey,
                        ApprovalStatus = ApprovalStatus.Approved,
                        IsPaperCopy = true,
                        IsActive = true
                    },
                    SourceQuestionId = qDistinctAudioAndEmptyItems.Id,
                    IsBankQuestion = false,
                    OrderIndex = 2
                }
            ]
        };

        db.AddRange(head, lec, course, qt, rubric, structure, qBank, qCandidateSameAudio, qDistinctAudioAndEmptyItems, bankSet, draftSet, officialAudioCandidateSet);
        await db.SaveChangesAsync();

        var sim = await ExamSimilarityRules.Report(db, draftSet.Id, default);
        sim.SimilarityPercent.Should().BeGreaterThanOrEqualTo(80m);
        sim.Questions.Single().Matches.Should().Contain(m => m.SetCode == "OFF-AUDIO" && m.Percent >= 80m);

        var bankCandidates = await PaperBankRules.Candidates(db, officialAudioCandidateSet.Id, default);
        bankCandidates.Should().HaveCount(2);
        var paperSameAudio = bankCandidates.Single(c => c.SourceQuestionId == qCandidateSameAudio.Id);
        paperSameAudio.SimilarityPercent.Should().BeGreaterThanOrEqualTo(80m);
        paperSameAudio.Recommendation.Should().Be("DO_NOT_ADD_RECOMMENDED");
        var paperDistinct = bankCandidates.Single(c => c.SourceQuestionId == qDistinctAudioAndEmptyItems.Id);
        paperDistinct.SimilarityPercent.Should().BeLessThan(50m);
        paperDistinct.Recommendation.Should().Be("CAN_ADD");

        var curation = await new GetBankCurationCandidatesQueryHandler(db).Handle(
            new GetBankCurationCandidatesQuery(course.Id, head.Id, UserRole.DepartmentHead),
            default);
        curation.IsSuccess.Should().BeTrue(curation.Error);

        var matchedCandidate = curation.Value!.Items.Single(i => i.QuestionId == qCandidateSameAudio.Id);
        matchedCandidate.HasAudio.Should().BeTrue();
        matchedCandidate.AudioObjectKey.Should().Be(sharedAudioKey);
        matchedCandidate.Items.Should().HaveCount(2);
        matchedCandidate.MaxSimilarityPercent.Should().BeGreaterThanOrEqualTo(80m);
        matchedCandidate.HighestBand.Should().Be("RED_80_PLUS");
        var rightMatch = matchedCandidate.Matches.Single(m => m.ComparedQuestionId == qBank.Id);
        rightMatch.HasAudio.Should().BeTrue();
        rightMatch.AudioObjectKey.Should().Be(sharedAudioKey);
        rightMatch.Items.Should().HaveCount(2);

        var distinctCandidate = curation.Value.Items.Single(i => i.QuestionId == qDistinctAudioAndEmptyItems.Id);
        distinctCandidate.HasAudio.Should().BeTrue();
        distinctCandidate.Items.Should().BeEmpty();
        distinctCandidate.MaxSimilarityPercent.Should().BeLessThan(50m);
        distinctCandidate.HighestBand.Should().Be("CLEAR");
    }

    // =========================================================================
    // P0-4 & P1-1: IsSampleSet cleanup, Assignment blueprint drift & outdated v1
    // =========================================================================

    [Fact(DisplayName = "P0-4 & P1-1: CreateExamSet chặn IsSampleSet=true; ExamAuthoringAssignments kích hoạt v1->v2; chặn nộp/duyệt v1 lỗi thời và cho phép hạ SetCount")]
    public async Task P0_4_And_P1_1_PreventsBlueprintDriftWithAssignments_AndAllowsClosingOutdatedAssignment()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "dh.p11@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.p11@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p11@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Desc", BloomLevel = BloomLevel.Apply, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain middleware", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q2", Content = "Explain filters", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            Title = "FE PRN",
            ExamDate = new(2026, 12, 22),
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(5),
            RequiredSetCount = 2
        };

        db.AddRange(head, lec, officer, sem, course, clo, qt, rubric, q1, q2, session);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        // Save blueprint v1 via OfficialBlueprintsFeature
        var bpSave1 = await new SaveOfficialBlueprintCommandHandler(db).Handle(
            new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
            {
                Name = "BP v1",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = qt.Id,
                                CloId = clo.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                BloomLevel = BloomLevel.Apply,
                                MaxPoints = 10.0m,
                                InputMode = ExamInputMode.VoiceOnly,
                                GradingMode = SlotGradingMode.TranscriptRubric
                            }
                        ]
                    }
                ]
            }, head.Id, UserRole.DepartmentHead),
            default);
        bpSave1.IsSuccess.Should().BeTrue(bpSave1.Error);
        var v1Id = bpSave1.Value!.Blueprint.Id;

        // P0-4: CreateExamSet rejects IsSampleSet = true
        var sampleRejected = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(v1Id, course.Id, null, "SAMPLE-BAD", [q1.Id], lec.Id, UserRole.Lecturer, IsSampleSet: true),
            default);
        sampleRejected.IsSuccess.Should().BeFalse();
        sampleRejected.Error.Should().StartWith("FORBIDDEN:");

        // Assign v1 to lecturer (2 sets) -> zero ExamSets exist yet, only assignment
        var flow = new ExamPreparationCommandHandler(db);
        session.ExamStructureId = v1Id;
        await db.SaveChangesAsync();
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Assign,
            Assignment: new(v1Id, lec.Id, 1, DateTime.UtcNow.AddDays(3))), default)).IsSuccess.Should().BeTrue();
        var assignment = await db.ExamAuthoringAssignments.SingleAsync(a => a.SessionId == session.Id);

        // Lecturer creates 2 sets under v1 BEFORE SwitchBlueprint (submits 1, keeps 2nd as Draft)
        var v1Set = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(v1Id, course.Id, session.Id, "V1-S1", [q1.Id], lec.Id, UserRole.Lecturer, assignment.Id),
            default);
        v1Set.IsSuccess.Should().BeTrue(v1Set.Error);
        (await new SubmitExamSetForReviewCommandHandler(db).Handle(new(v1Set.Value!.Id, lec.Id, UserRole.Lecturer), default)).IsSuccess.Should().BeTrue();
        var increaseBeforeVersionChange = await flow.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(2, DateTime.UtcNow.AddDays(3))), default);
        increaseBeforeVersionChange.IsSuccess.Should().BeTrue(increaseBeforeVersionChange.Error);

        var v1Draft2 = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(v1Id, course.Id, session.Id, "V1-S2", [q2.Id], lec.Id, UserRole.Lecturer, assignment.Id),
            default);
        v1Draft2.IsSuccess.Should().BeTrue(v1Draft2.Error);

        // P1-1: Editing v1 blueprint while ExamAuthoringAssignments references it MUST auto-version to v2!
        var bpSave2 = await new SaveOfficialBlueprintCommandHandler(db).Handle(
            new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
            {
                StructureId = v1Id,
                Name = "BP v2",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 25,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = qt.Id,
                                CloId = clo.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                BloomLevel = BloomLevel.Apply,
                                MaxPoints = 10.0m,
                                InputMode = ExamInputMode.VoiceOnly,
                                GradingMode = SlotGradingMode.TranscriptRubric
                            }
                        ]
                    }
                ]
            }, head.Id, UserRole.DepartmentHead),
            default);
        bpSave2.IsSuccess.Should().BeTrue(bpSave2.Error);
        bpSave2.Value!.CreatedNewVersion.Should().BeTrue();
        var v2Id = bpSave2.Value.Blueprint.Id;

        // Point session to v2 (simulate SwitchBlueprint / Configure) while assignment remains on v1
        session.ExamStructureId = v2Id;
        await db.SaveChangesAsync();

        // Outdated v1 assignment cannot create new drafts, nor submit/approve existing v1 drafts
        var createOutdatedDraft = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(v1Id, course.Id, session.Id, "V1-S3-BLOCKED", [q2.Id], lec.Id, UserRole.Lecturer, assignment.Id),
            default);
        createOutdatedDraft.IsSuccess.Should().BeFalse();
        createOutdatedDraft.Error.Should().Contain("ASSIGNMENT_BLUEPRINT_OUTDATED:");

        var approveOutdated = await new ApproveExamSetCommandHandler(db).Handle(new(v1Set.Value.Id, "Approve", head.Id, UserRole.DepartmentHead), default);
        approveOutdated.IsSuccess.Should().BeFalse();
        approveOutdated.Error.Should().Contain("ASSIGNMENT_BLUEPRINT_OUTDATED:");

        var submitOutdated = await new SubmitExamSetForReviewCommandHandler(db).Handle(new(v1Draft2.Value!.Id, lec.Id, UserRole.Lecturer), default);
        submitOutdated.IsSuccess.Should().BeFalse();
        submitOutdated.Error.Should().Contain("ASSIGNMENT_BLUEPRINT_OUTDATED:");

        var submitAssignmentOutdated = await new SubmitExamAssignmentCommandHandler(db).Handle(
            new SubmitExamAssignmentCommand(assignment.Id, [v1Draft2.Value.Id], lec.Id, UserRole.Lecturer),
            default);
        submitAssignmentOutdated.IsSuccess.Should().BeFalse();
        submitAssignmentOutdated.Error.Should().Contain("ASSIGNMENT_BLUEPRINT_OUTDATED:");

        // UpdateAssignment on outdated v1: increasing SetCount (2 -> 3) blocked; reducing below committedCount (1 -> 0) blocked;
        // capping down to committedCount (2 -> 1) allowed EVEN AFTER Deadline & PreparationDeadline have already passed!
        var incOutdated = await flow.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, DateTime.UtcNow.AddDays(3))), default);
        incOutdated.IsSuccess.Should().BeFalse();

        var belowCommitted = await flow.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(0, DateTime.UtcNow.AddDays(3))), default);
        belowCommitted.IsSuccess.Should().BeFalse();

        var pastDeadline = DateTime.UtcNow.AddHours(-4);
        assignment.Deadline = pastDeadline;
        session.PreparationDeadline = pastDeadline;
        await db.SaveChangesAsync();

        var reduceToCommittedAfterDeadline = await flow.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(1, pastDeadline)), default);
        reduceToCommittedAfterDeadline.IsSuccess.Should().BeTrue(reduceToCommittedAfterDeadline.Error);
        assignment.SetCount.Should().Be(1);
    }

    // =========================================================================
    // P1-2: Clean up orphaned inline draft ExamQuestions on removal / deletion
    // =========================================================================

    [Fact(DisplayName = "P1-2: Gỡ câu nháp tự soạn riêng (PendingCuration, kể cả StructureId == null từ FE) khi UpdateExamSet/DeleteExamSet/ArchiveDraft sẽ soft-delete nguồn mồ côi, giữ nguyên câu QuestionBank (BankReady) & câu còn tham chiếu")]
    public async Task P1_2_OrphanedInlineDraftCleanup_DeactivatesUnreferencedInlineDrafts_AndPreservesBankOrReferencedDrafts()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "dh.p12@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.p12@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN232", Name = "PRN", DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, IsActive = true };
        var structureOther = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP2", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };
        var rubric = BuildRubric(course.Id);

        var qBankStandaloneDraft = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = null, // Standalone QuestionBank draft (BankReady) -> MUST survive!
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "QB Draft",
            Content = "Standalone draft",
            SampleAnswer = ValidSampleAnswer,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = lec.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        var qInlineOrphan = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = null, // Matches real FE ExamPaperAuthoringDialog (isPaperPrivate: true, StructureId = null, PendingCuration)
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Inline FE Private Orphan",
            Content = "Inline FE private draft",
            SampleAnswer = ValidSampleAnswer,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        var qInlineShared = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Inline Shared",
            Content = "Shared draft",
            SampleAnswer = ValidSampleAnswer,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        var qApprovedRepl = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Replacement",
            Content = "Approved Q",
            SampleAnswer = ValidSampleAnswer,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            IsActive = true
        };

        var otherSetKeepingShared = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structureOther.Id,
            CreatedBy = lec.Id,
            SetCode = "OTHER-KEEP",
            Status = ExamSetStatus.Draft,
            IsActive = true,
            ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = qInlineShared.Id, SourceQuestionId = qInlineShared.Id, OrderIndex = 1 }]
        };

        db.AddRange(head, lec, course, qt, structure, structureOther, rubric, qBankStandaloneDraft, qInlineOrphan, qInlineShared, qApprovedRepl, otherSetKeepingShared);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        var createSet = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(structure.Id, course.Id, null, "SET-ORPHAN", [qInlineOrphan.Id, qBankStandaloneDraft.Id], lec.Id, UserRole.Lecturer),
            default);
        createSet.IsSuccess.Should().BeTrue(createSet.Error);
        var setId = createSet.Value!.Id;

        // Replace both questions -> qInlineOrphan (StructureId != null, unreferenced) soft-deleted; qBankStandaloneDraft (StructureId == null) preserved!
        var updateRes = await new UpdateExamSetCommandHandler(db).Handle(
            new UpdateExamSetCommand(setId, null, [qInlineShared.Id, qApprovedRepl.Id], lec.Id, UserRole.Lecturer),
            default);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);

        var reloadedOrphan = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qInlineOrphan.Id);
        reloadedOrphan.IsDeleted.Should().BeTrue();
        reloadedOrphan.IsActive.Should().BeFalse();

        var reloadedBankDraft = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qBankStandaloneDraft.Id);
        reloadedBankDraft.IsDeleted.Should().BeFalse();

        // Delete set -> qInlineShared still referenced by otherSetKeepingShared so must NOT be deleted!
        var deleteRes = await new DeleteExamSetCommandHandler(db).Handle(new DeleteExamSetCommand(setId, lec.Id, UserRole.Lecturer), default);
        deleteRes.IsSuccess.Should().BeTrue(deleteRes.Error);

        var reloadedShared = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qInlineShared.Id);
        reloadedShared.IsDeleted.Should().BeFalse();

        // PreparationAction.ArchiveDraft also soft-deletes unreferenced inline drafts (StructureId != null) while keeping standalone QuestionBank drafts (StructureId == null)
        var qArchiveInline = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Inline Archive",
            Content = "Archive inline draft",
            SampleAnswer = ValidSampleAnswer,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        db.ExamQuestions.Add(qArchiveInline);
        await db.SaveChangesAsync();

        var archiveSetRes = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(structure.Id, course.Id, null, "SET-ARCHIVE", [qArchiveInline.Id, qBankStandaloneDraft.Id], lec.Id, UserRole.Lecturer),
            default);
        archiveSetRes.IsSuccess.Should().BeTrue(archiveSetRes.Error);

        var archiveRes = await new ExamPreparationCommandHandler(db).Handle(
            new ExamPreparationCommand(archiveSetRes.Value!.Id, lec.Id, UserRole.Lecturer, PreparationAction.ArchiveDraft),
            default);
        archiveRes.IsSuccess.Should().BeTrue(archiveRes.Error);

        var reloadedArchiveInline = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qArchiveInline.Id);
        reloadedArchiveInline.IsDeleted.Should().BeTrue();
        reloadedArchiveInline.IsActive.Should().BeFalse();
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qBankStandaloneDraft.Id)).IsDeleted.Should().BeFalse();
    }

    // =========================================================================
    // P1-5: ShiftDuration >= BlueprintTotalMinutes & 15-minute BufferWarning
    // =========================================================================

    [Theory(DisplayName = "P1-5: OpenExamShift chặn < Blueprint (422), cảnh báo BufferWarning khi dư 0..14 phút và sạch khi dư >= 15 phút")]
    [InlineData(59, false, false)]
    [InlineData(60, true, true)]
    [InlineData(74, true, true)]
    [InlineData(75, true, false)]
    public async Task P1_5_OpenExamShift_EnforcesBlueprintDurationBoundary_AndBufferWarning(
        int shiftMinutes,
        bool expectSuccess,
        bool expectBufferWarning)
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p15@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.p15@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p15@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP 60m", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 60, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)) };

        db.AddRange(officer, proctor, examiner, sem, course, structure, session);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var end = start.AddMinutes(shiftMinutes);

        var openHandler = new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator());
        var res = await openHandler.Handle(
            new OpenExamShiftCommand(officer.Id, session.Id, "Ca 1", "Lab 101", start, end, proctor.Id, examiner.Id),
            default);

        res.IsSuccess.Should().Be(expectSuccess);
        if (!expectSuccess)
        {
            res.Error.Should().StartWith("UNPROCESSABLE: SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");
        }
        else if (expectBufferWarning)
        {
            res.Value!.BufferWarning.Should().NotBeNullOrWhiteSpace();
        }
        else
        {
            res.Value!.BufferWarning.Should().BeNull();
        }
    }

    [Fact(DisplayName = "P1-5 (siblings): BatchOpen, UpdateExamShift, Reorganize, AutoAllocate, ImportRoster & HandOver kiểm tra BlueprintDuration")]
    public async Task P1_5_AllShiftAndAllocationEntrypoints_EnforceBlueprintDurationAndBufferWarning()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "dh.p15b@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p15b@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.p15b@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p15b@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.p15b@fpt.edu.vn", StudentCode = "SE190555", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP 60m", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 60, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)), RequiredSetCount = 1, PreparationRequestedBy = officer.Id, PreparationRequestedAt = DateTime.UtcNow.AddDays(-1), PreparationDeadline = DateTime.UtcNow.AddDays(3) };

        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var tightShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = start, EndTime = start.AddMinutes(50), OriginalStartTime = start, OriginalEndTime = start.AddMinutes(50), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled, MaxSeats = 24 };
        var qSet = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q60", Content = "Explain", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsPaperCopy = true, IsActive = true };
        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-60M", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = qSet.Id, OrderIndex = 1 }] };

        db.AddRange(head, officer, proctor, examiner, student, sem, course, qt, rubric, structure, session, tightShift, qSet, set);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        // HandOver on tightShift (50m < 60m) -> 422 UNPROCESSABLE SHIFT_DURATION_SHORTER_THAN_BLUEPRINT
        var handOverShort = await new ExamPreparationCommandHandler(db).Handle(
            new ExamPreparationCommand(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver, Delivery: new([set.Id])),
            default);
        handOverShort.IsSuccess.Should().BeFalse();
        handOverShort.Error.Should().Contain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");

        // BatchOpen too short (50m < 60m, while >= MinShiftDurationMinutes 45m)
        var batchShort = await new BatchOpenExamShiftsCommandHandler(db).Handle(
            new BatchOpenExamShiftsCommand(officer.Id, session.Id, "Ca 2", start.AddHours(2), start.AddHours(2).AddMinutes(50), [new BatchOpenExamShiftRoomDto { RoomLab = "Lab 2", ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id }]),
            default);
        batchShort.IsSuccess.Should().BeFalse();
        batchShort.Error.Should().Contain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");

        // UpdateExamShift too short (55m < 60m, scheduleChanged == true)
        var updateShort = await new UpdateExamShiftCommandHandler(db).Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, tightShift.Id, tightShift.ShiftName, tightShift.RoomLab, start, start.AddMinutes(55), proctor.Id, examiner.Id),
            default);
        updateShort.IsSuccess.Should().BeFalse();
        updateShort.Error.Should().Contain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");

        // ImportRoster on tightShift (50m < 60m) -> 422 UNPROCESSABLE
        var importShort = await new CommitExamRosterImportCommandHandler(db).Handle(
            new CommitExamRosterImportCommand(officer.Id, tightShift.Id, [new BulkExamTicketImportRow(1, "SE190555", 1, string.Empty)]),
            default);
        importShort.IsSuccess.Should().BeFalse();
        importShort.Error.Should().Contain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");

        // Reorganize split to 50m -> 422
        var reorgShort = await new ReorganizeSessionShiftsCommandHandler(db).Handle(
            new ReorganizeSessionShiftsCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, ShiftReorganizeOperations.SplitToNewShift, DryRun: true, [tightShift.Id], TargetShiftGroupName: "Ca Split", TargetStartTime: start.AddHours(3), TargetEndTime: start.AddHours(3).AddMinutes(50)),
            default);
        reorgShort.IsSuccess.Should().BeFalse();
        reorgShort.Error.Should().Contain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");

        // AutoAllocate with tightShift -> BufferWarning when 65m (60..74m)
        tightShift.EndTime = start.AddMinutes(65);
        tightShift.OriginalEndTime = start.AddMinutes(65);
        db.OfficialExamCandidates.Add(new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id });
        await db.SaveChangesAsync();

        var allocRes = await new AutoAllocateSessionStudentsCommandHandler(db).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, DryRun: true),
            default);
        allocRes.IsSuccess.Should().BeTrue(allocRes.Error);
        allocRes.Value!.BufferWarning.Should().NotBeNullOrWhiteSpace();
    }

    // =========================================================================
    // P1-6: AI_ROLEPLAY mid-conversation SKIPPED_SYSTEM_ERROR -> STT+Grade or 0-turn failed
    // =========================================================================

    [Fact(DisplayName = "P1-6A: AI_ROLEPLAY SKIPPED_SYSTEM_ERROR với >= 1 lượt nói vẫn chạy STT + AI grading, giữ AiScore và gắn IsSuspicious + nhãn lượt hội thoại")]
    public async Task P1_6_AiRoleplaySkippedSystemError_WithSpokenTurns_RunsSttAndGrading_AndFlagsSuspicious()
    {
        var env = await SeedWorkerEnvAsync(
            questionArchetype: QuestionArchetype.AiRoleplay,
            gradingMode: SlotGradingMode.AudioNativeRubric,
            followUpStatus: OfficialExamRules.FollowUpStatusSkippedSystemError,
            maxFollowUpQuestions: 3,
            hasSpokenAudio: true);

        await using (env.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                env.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(env.JobId, env.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var verifyScope = env.Provider.CreateScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var sub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == env.SubmissionId);
            sub.GradingStatus.Should().Be("ai_graded");
            sub.AiScore.Should().Be(8.0m);
            sub.TranscriptWhisper.Should().Be("Transcribed answer text");
            sub.IsSuspicious.Should().BeTrue();
            sub.SuspiciousReason.Should().Contain("[LỖI AI HỆ THỐNG: Mới thực hiện 1/4 lượt hội thoại");
        }
    }

    [Fact(DisplayName = "P1-6B: AI_ROLEPLAY SKIPPED_SYSTEM_ERROR với 0 lượt nói đặt GradingStatus=failed, AiScore=null, IsSuspicious=true và LastError=AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE")]
    public async Task P1_6_AiRoleplaySkippedSystemError_WithZeroTurns_MarksFailedWithNullScore_AndCompletesJob()
    {
        var env = await SeedWorkerEnvAsync(
            questionArchetype: QuestionArchetype.AiRoleplay,
            gradingMode: SlotGradingMode.AudioNativeRubric,
            followUpStatus: OfficialExamRules.FollowUpStatusSkippedSystemError,
            maxFollowUpQuestions: 3,
            hasSpokenAudio: false,
            transcriptWhisper: null);

        await using (env.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                env.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(env.JobId, env.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var verifyScope = env.Provider.CreateScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var sub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == env.SubmissionId);
            sub.GradingStatus.Should().Be("failed");
            sub.AiScore.Should().BeNull();
            sub.IsSuspicious.Should().BeTrue();
            sub.SuspiciousReason.Should().Contain("[LỖI AI HỆ THỐNG: 0/4 lượt hội thoại");

            var job = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == env.JobId);
            job.Status.Should().Be("completed");
            job.LastError.Should().Be("AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE");
        }
    }

    // =========================================================================
    // P1-7: Nạp kho ngay sau khi duyệt đề, không phụ thuộc trạng thái RE.
    [Theory]
    [InlineData(null)]
    [InlineData("scheduled")]
    [InlineData("in_progress")]
    [InlineData("concluded")]
    [InlineData("cancelled")]
    public async Task P1_7_CurateAndPromoteFeQuestions_RegardlessOfRetakeStatus(string? retakeStatus)
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "dh.p17@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.p17@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };

        var qFe = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "FE Q", Content = "Explain CQRS", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.PendingCuration, SubmittedBy = lec.Id, IsActive = false };
        var qFePromoteSource = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "FE Q Promote", Content = "Explain Event Sourcing", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.PendingCuration, SubmittedBy = lec.Id, IsActive = false };
        var qFePromoteCopyRubric = BuildRubric(course.Id);
        var qFePromoteCopy = new ExamQuestion { Id = Guid.NewGuid(), OriginQuestionId = qFePromoteSource.Id, CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = qFePromoteCopyRubric.Id, Rubric = qFePromoteCopyRubric, Title = "FE Q Promote", Content = "Explain Event Sourcing", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsPaperCopy = true, IsActive = true };
        var feSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "FE-SET",
            Status = ExamSetStatus.Official,
            IsActive = true,
            ExamSetQuestions =
            [
                new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = qFe.Id, SourceQuestionId = qFe.Id, IsBankQuestion = true, OrderIndex = 1 },
                new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = qFePromoteCopy.Id, SourceQuestionId = qFePromoteSource.Id, IsBankQuestion = false, OrderIndex = 2 }
            ]
        };
        var feSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE", ExamAttemptType = OfficialExamAttemptType.FinalExam, Status = "concluded", ExamDate = new(2026, 12, 10) };
        var feSessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = feSession.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = feSet.Id, StructureId = structure.Id, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow.AddDays(-5) };

        db.AddRange(head, lec, sem, course, qt, rubric, structure, qFe, qFePromoteSource, qFePromoteCopy, feSet, feSession, feSessionSet);
        if (retakeStatus is not null)
        {
            db.OfficialExamSessions.Add(new OfficialExamSession
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                SemesterId = sem.Id,
                ExamStructureId = structure.Id,
                Title = "RE",
                ExamAttemptType = OfficialExamAttemptType.RetakeExam,
                Status = retakeStatus,
                ExamDate = new(2026, 12, 20)
            });
        }
        await db.SaveChangesAsync();

        var curateRes = await new CurateExamQuestionBankCommandHandler(db).Handle(
            new CurateExamQuestionBankCommand(course.Id, [qFe.Id], BankCurationStatus.CuratedIntoBank, "Curate", head.Id, UserRole.DepartmentHead),
            default);

        curateRes.IsSuccess.Should().BeTrue(curateRes.Error);

        var promoteRes = await new PromotePaperQuestionsCommandHandler(db).Handle(
            new PromotePaperQuestionsCommand(feSet.Id, [qFePromoteCopy.Id], head.Id, UserRole.DepartmentHead),
            default);

        promoteRes.IsSuccess.Should().BeTrue(promoteRes.Error);
    }

    // =========================================================================
    // P1-8: Cross-section ContextSourceSlotId & Worker STT deferral / timeout
    // =========================================================================

    [Fact(DisplayName = "P1-8A: SaveBlueprint chặn ContextSourceSlotId cùng Section (422) và cho phép Section đứng trước")]
    public async Task P1_8_BlueprintRejectsSameSectionContextSourceSlot_AndAllowsPreviousSection()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "dh.p18@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", DepartmentHeadUserId = head.Id, IsActive = true };
        var qtStd = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STD", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var qtRepro = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "REPRO", Name = "Repro", ArchetypeCode = QuestionArchetype.OralReproduction, IsActive = true, CreatedBy = head.Id };
        db.AddRange(head, course, qtStd, qtRepro);
        await db.SaveChangesAsync();

        var handler = new SaveOfficialBlueprintCommandHandler(db);

        // Same-section ContextSourceGlobalOrderIndex (slot #2 referencing slot #1 in Section 1) -> 422
        var sameSection = await handler.Handle(
            new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
            {
                Name = "Same Section Invalid",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qtStd.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric },
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 2, QuestionTypeId = qtRepro.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.CrossBlockCheck, ContextSourceGlobalOrderIndex = 1 }
                        ]
                    }
                ]
            }, head.Id, UserRole.DepartmentHead),
            default);
        sameSection.IsSuccess.Should().BeFalse();
        sameSection.Error.Should().StartWith("UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF:");
        var (sameSecDetail, sameSecCode) = Mf03ProblemHelper.ParseError(sameSection.Error);
        sameSecCode.Should().Be("SLOT_DAG_CYCLE_OR_BACKWARD_REF");
        sameSecDetail.Should().NotContain("ContextSourceSlotId");

        // Forward reference across sections (Section 1 slot #1 referencing Section 2 slot #2) -> 422 SLOT_DAG_CYCLE_OR_BACKWARD_REF
        var forwardSection = await handler.Handle(
            new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
            {
                Name = "Forward Section Invalid",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 10,
                        Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qtRepro.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.CrossBlockCheck, ContextSourceGlobalOrderIndex = 2 }]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Part 2",
                        DurationMinutes = 10,
                        Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qtStd.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }]
                    }
                ]
            }, head.Id, UserRole.DepartmentHead),
            default);
        forwardSection.IsSuccess.Should().BeFalse();
        var (fwdDetail, fwdCode) = Mf03ProblemHelper.ParseError(forwardSection.Error);
        fwdCode.Should().Be("SLOT_DAG_CYCLE_OR_BACKWARD_REF");
        fwdDetail.Should().NotContain("ContextSourceSlotId");

        // Cross-section (Section 2 slot #2 referencing Section 1 slot #1) -> OK
        var crossSection = await handler.Handle(
            new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
            {
                Name = "Cross Section Valid",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 10,
                        Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qtStd.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Part 2",
                        DurationMinutes = 10,
                        Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qtRepro.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.CrossBlockCheck, ContextSourceGlobalOrderIndex = 1 }]
                    }
                ]
            }, head.Id, UserRole.DepartmentHead),
            default);
        crossSection.IsSuccess.Should().BeTrue(crossSection.Error);
    }

    [Theory(DisplayName = "P1-8B: Worker hoãn target job khi source oral slot chưa xong STT (<120s) và chạy ngay khi source terminal/timeout/missing")]
    [InlineData("pending", null, 10, true)]
    [InlineData("failed", null, 10, false)]
    [InlineData("pending", null, 130, false)]
    public async Task P1_8_WorkerDefersTargetJobUntilSourceOralSlotCompletesStt_OrTimeoutOrTerminal(
        string sourceStatus,
        string? sourceTranscript,
        int targetJobAgeSeconds,
        bool expectDeferred)
    {
        var env = await SeedWorkerEnvAsync(
            questionArchetype: QuestionArchetype.OralReproduction,
            gradingMode: SlotGradingMode.CrossBlockCheck,
            createCrossBlockSource: true,
            sourceSubmissionStatus: sourceStatus,
            sourceTranscript: sourceTranscript,
            targetJobCreatedAt: DateTime.UtcNow.AddSeconds(-targetJobAgeSeconds));

        await using (env.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                env.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(env.JobId, env.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var verifyScope = env.Provider.CreateScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var job = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == env.JobId);
            var sub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == env.SubmissionId);

            if (expectDeferred)
            {
                job.Status.Should().Be("pending");
                job.AttemptCount.Should().Be(0);
                job.NextAttemptAt.Should().NotBeNull();
                sub.GradingStatus.Should().Be("pending");
                env.AiMock.Verify(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Never());
            }
            else
            {
                job.Status.Should().Be("completed");
                sub.GradingStatus.Should().Be("ai_graded");
                env.AiMock.Verify(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Once());
            }
        }
    }

    // =========================================================================
    // Red-Team Round 1 Remediation Regression Tests (All 7 Findings)
    // =========================================================================

    [Fact(DisplayName = "RT-1 (P0-2): SHARED_PER_SHIFT OpenExamShift/BatchOpen tự nâng RequiredSetCount trước bàn giao, cho mở ca sau bàn giao; UNIQUE_PER_STUDENT vẫn chặn CONFLICT")]
    public async Task P0_2_SharedPerShift_OpenAndBatchOpen_AutoBumpPreHandover_AllowPostHandover_AndKeepUniquePerStudentConflict()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.rt1@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "dh.rt1@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.rt1@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var p1 = new User { Id = Guid.NewGuid(), Email = "p1.rt1@fpt.edu.vn", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
        var p2 = new User { Id = Guid.NewGuid(), Email = "p2.rt1@fpt.edu.vn", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
        var p3 = new User { Id = Guid.NewGuid(), Email = "p3.rt1@fpt.edu.vn", FullName = "P3", Role = UserRole.Proctor, IsActive = true };
        var p4 = new User { Id = Guid.NewGuid(), Email = "p4.rt1@fpt.edu.vn", FullName = "P4", Role = UserRole.Proctor, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var entCourse = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var seCourse = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);

        var sharedSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = entCourse.Id,
            SemesterId = sem.Id,
            Title = "FE ENT",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)),
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            Status = "scheduled",
            RequiredSetCount = 1,
            PreparationDeadline = DateTime.UtcNow.AddDays(4)
        };
        var ca1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sharedSession.Id, ShiftName = "Ca 1", RoomLab = "E101", MaxSeats = 24, StartTime = start, EndTime = start.AddHours(1), OriginalStartTime = start, OriginalEndTime = start.AddHours(1), ProctorUserId = p1.Id, ExaminerUserId = lec.Id, Status = ExamShiftWindow.Scheduled };

        var uniqueSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = seCourse.Id,
            SemesterId = sem.Id,
            Title = "FE SWD",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)),
            ExamDistributionMode = ExamDistributionModes.UniquePerStudent,
            Status = "scheduled",
            RequiredSetCount = 24
        };
        var uCa1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = uniqueSession.Id, ShiftName = "Ca 1", RoomLab = "S101", MaxSeats = 24, StartTime = start.AddDays(1), EndTime = start.AddDays(1).AddHours(1), OriginalStartTime = start.AddDays(1), OriginalEndTime = start.AddDays(1).AddHours(1), ProctorUserId = p1.Id, ExaminerUserId = lec.Id, Status = ExamShiftWindow.Scheduled };

        db.AddRange(officer, head, lec, p1, p2, p3, p4, sem, entCourse, seCourse, sharedSession, ca1, uniqueSession, uCa1);
        db.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = entCourse.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = seCourse.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        for (var i = 0; i < 26; i++)
        {
            var sv = new User { Id = Guid.NewGuid(), Email = $"sv{i}.rt1@fpt.edu.vn", StudentCode = $"SE198{i:000}", FullName = $"SV {i}", Role = UserRole.Student, IsActive = true };
            db.Users.Add(sv);
            db.OfficialExamCandidates.Add(new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = uniqueSession.Id, StudentId = sv.Id, ImportedBy = officer.Id });
        }
        await db.SaveChangesAsync();

        // 1) Pre-handover OpenExamShift Ca 2 -> auto-bumps RequiredSetCount 1 -> 2 + AuditLog + Notification
        var openCa2 = await new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator()).Handle(
            new OpenExamShiftCommand(officer.Id, sharedSession.Id, "Ca 2", "E102", start.AddHours(2), start.AddHours(3), p2.Id, lec.Id),
            default);
        openCa2.IsSuccess.Should().BeTrue(openCa2.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == sharedSession.Id)).RequiredSetCount.Should().Be(2);
        (await db.AuditLogs.CountAsync(a => a.EntityId == sharedSession.Id && a.Action == "UPDATE_PREPARATION_COUNT" && a.NewValues == "2")).Should().Be(1);
        (await db.Notifications.CountAsync(n => n.UserId == head.Id && n.Type == WorkflowNotificationTypes.ExamPreparationRequested)).Should().Be(1);

        // 2) Pre-handover BatchOpenExamShifts Ca 3 -> auto-bumps RequiredSetCount 2 -> 3 + AuditLog + Notification
        var batchCa3 = await new BatchOpenExamShiftsCommandHandler(db).Handle(
            new BatchOpenExamShiftsCommand(officer.Id, sharedSession.Id, "Ca 3", start.AddHours(4), start.AddHours(5), [new BatchOpenExamShiftRoomDto { RoomLab = "E103", ProctorUserId = p3.Id, ExaminerUserId = lec.Id }]),
            default);
        batchCa3.IsSuccess.Should().BeTrue(batchCa3.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == sharedSession.Id)).RequiredSetCount.Should().Be(3);
        (await db.AuditLogs.CountAsync(a => a.EntityId == sharedSession.Id && a.Action == "UPDATE_PREPARATION_COUNT" && a.NewValues == "3")).Should().Be(1);

        // 3) Post-handover BatchOpenExamShifts Ca 4 -> allowed without silently bumping RequiredSetCount (EO explicitly calls UpdateRequest)
        sharedSession.HandedOverAt = DateTime.UtcNow.AddMinutes(-5);
        await db.SaveChangesAsync();

        var batchCa4 = await new BatchOpenExamShiftsCommandHandler(db).Handle(
            new BatchOpenExamShiftsCommand(officer.Id, sharedSession.Id, "Ca 4", start.AddHours(6), start.AddHours(7), [new BatchOpenExamShiftRoomDto { RoomLab = "E104", ProctorUserId = p4.Id, ExaminerUserId = lec.Id }]),
            default);
        batchCa4.IsSuccess.Should().BeTrue(batchCa4.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == sharedSession.Id)).RequiredSetCount.Should().Be(3);

        // 4) UNIQUE_PER_STUDENT with 26 candidates & RequiredSetCount = 24 -> opening Ca 2 STILL rejects with CONFLICT
        var uniqueCa2 = await new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator()).Handle(
            new OpenExamShiftCommand(officer.Id, uniqueSession.Id, "Ca 2", "S102", start.AddDays(1).AddHours(2), start.AddDays(1).AddHours(3), p2.Id, lec.Id),
            default);
        uniqueCa2.IsSuccess.Should().BeFalse();
        uniqueCa2.Error.Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "RT-2 (P1-7): Kiểm soát đồng thời trần từng đợt và trần học kỳ (FE+RE) — không khóa chết cấu hình RE và không pha loãng trần riêng của FE")]
    public async Task P1_7_DualSessionAndSemesterReuseCaps_AllowRetakeConfigWithoutDeadlock_AndBlockSingleSessionDilution()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.rt2@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "dh.rt2@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.rt2@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Desc", BloomLevel = BloomLevel.Apply, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 30, IsActive = true };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };

        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q1 Shared", Content = "Explain CAP", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q2 Fresh", Content = "Explain Saga", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };

        // FE: 10 required sets, 20% reuse -> Limit(10, 20) = 2; Q1 already handed over in 2 FE sets
        var feSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "FE",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            Status = "scheduled",
            ExamDate = new(2026, 12, 10),
            RequiredSetCount = 10,
            ReusePercent = 20,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-2),
            PreparationDeadline = DateTime.UtcNow.AddDays(5)
        };
        var reSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "RE",
            ExamAttemptType = OfficialExamAttemptType.RetakeExam,
            Status = "scheduled",
            ExamDate = new(2026, 12, 20),
            RequiredSetCount = 10,
            ReusePercent = 20,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(10)
        };
        var feAssign = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = feSession.Id, StructureId = structure.Id, LecturerId = lec.Id, AssignedBy = head.Id, SetCount = 3, Deadline = DateTime.UtcNow.AddDays(4) };

        var feSet1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, AssignmentId = feAssign.Id, CreatedBy = lec.Id, SetCode = "FE-1", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = q1.Id, SourceQuestionId = q1.Id, OrderIndex = 1 }] };
        var feSet2 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, AssignmentId = feAssign.Id, CreatedBy = lec.Id, SetCode = "FE-2", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = q1.Id, SourceQuestionId = q1.Id, OrderIndex = 1 }] };
        var feSet3Draft = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, AssignmentId = feAssign.Id, CreatedBy = lec.Id, SetCode = "FE-3", Status = ExamSetStatus.Draft, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = q1.Id, SourceQuestionId = q1.Id, OrderIndex = 1 }] };

        db.AddRange(officer, head, lec, sem, course, clo, qt, rubric, structure, slot, q1, q2, feSession, reSession, feAssign, feSet1, feSet2, feSet3Draft);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        db.OfficialExamSessionSets.AddRange(
            new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = feSession.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = feSet1.Id, StructureId = structure.Id, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow.AddHours(-2) },
            new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = feSession.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = feSet2.Id, StructureId = structure.Id, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow.AddHours(-2) });
        await db.SaveChangesAsync();

        // A) RE session (RequiredSetCount = 4, ReusePercent = 20, 0 sets handed over yet): UpdateReuse & Configure must NOT deadlock against FE's 2 uses!
        reSession.RequiredSetCount = 4;
        await db.SaveChangesAsync();
        var flow = new ExamPreparationCommandHandler(db);
        var reUpdateReuse = await flow.Handle(new(reSession.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateReuse, ReusePercent: 20), default);
        reUpdateReuse.IsSuccess.Should().BeTrue(reUpdateReuse.Error);

        // B) Restore RE RequiredSetCount = 10 -> semester denominator = 20 (Limit = 4), BUT FE's single-session cap is still Limit(10, 20) = 2!
        reSession.RequiredSetCount = 10;
        await db.SaveChangesAsync();

        var loadedFeSet3 = await db.ExamSets.Include(s => s.ExamSetQuestions).ThenInclude(q => q.ExamQuestion).SingleAsync(s => s.Id == feSet3Draft.Id);
        var subErr = await ExamReuseRules.ValidateSubmission(db, [loadedFeSet3], default);
        subErr.Should().NotBeNull();
        subErr.Should().Contain("REUSE_PERCENT_EXCEEDED:");

        var hoErr = await ExamReuseRules.ValidateHandOverReuseAsync(db, feSession, [feSet3Draft.Id], default);
        hoErr.Should().NotBeNull();
        hoErr.Should().Contain("REUSE_PERCENT_EXCEEDED:");

        var availRes = await new GetAvailableExamSetQuestionsQueryHandler(db).Handle(
            new GetAvailableExamSetQuestionsQuery(structure.Id, lec.Id, UserRole.Lecturer, SessionId: feSession.Id, ExcludeExamSetId: feSet3Draft.Id),
            default);
        availRes.IsSuccess.Should().BeTrue(availRes.Error);
        var q1Item = availRes.Value!.Items.Single(i => i.QuestionId == q1.Id);
        q1Item.RemainingUses.Should().Be(0);
        q1Item.CanSelect.Should().BeFalse();
        var q2Item = availRes.Value.Items.Single(i => i.QuestionId == q2.Id);
        q2Item.CanSelect.Should().BeTrue();

        var reResult = await new GetAvailableExamSetQuestionsQueryHandler(db).Handle(
            new GetAvailableExamSetQuestionsQuery(structure.Id, lec.Id, UserRole.Lecturer, SessionId: reSession.Id),
            default);
        var blocked = reResult.Value!.Items.Single(i => i.QuestionId == q1.Id);
        blocked.UsedCount.Should().Be(0);
        blocked.MaxUses.Should().Be(2);
        blocked.CanSelect.Should().BeFalse();
        blocked.DisabledReason.Should().Contain("FE");
        reResult.Value.Items.Single(i => i.QuestionId == q2.Id).CanSelect.Should().BeTrue();
        var conflict = await ExamReuseRules.ValidateHandOverReuseAsync(db, reSession, [feSet3Draft.Id], default);
        conflict.Should().Contain("FE_RE_QUESTION_CONFLICT");

        // Hai đợt FE cùng học kỳ không chia sẻ hạn mức.
        reSession.ExamAttemptType = OfficialExamAttemptType.FinalExam;
        await db.SaveChangesAsync();
        (await ExamReuseRules.ValidateHandOverReuseAsync(db, reSession, [feSet3Draft.Id], default))
            .Should().BeNull();
    }

    [Fact(DisplayName = "RT-3 (P1-8): Giới hạn chờ 120s cho Cross-Block STT tính từ thời điểm kết thúc Section (WaitForSectionStateId), không từ job.CreatedAt cũ")]
    public async Task P1_8_CrossBlockDeferral_AnchorsTimeoutOnWaitForSectionCompletion_NotOldJobCreatedAt()
    {
        // Job was created 5 minutes ago (300s > 120s), BUT WaitForSectionStateId only completed 10 seconds ago -> MUST STILL DEFER!
        var recentCompleteEnv = await SeedWorkerEnvAsync(
            questionArchetype: QuestionArchetype.OralReproduction,
            gradingMode: SlotGradingMode.CrossBlockCheck,
            createCrossBlockSource: true,
            sourceSubmissionStatus: "pending",
            sourceTranscript: null,
            targetJobCreatedAt: DateTime.UtcNow.AddMinutes(-5),
            waitForSectionCompletedAt: DateTime.UtcNow.AddSeconds(-10),
            waitForSectionStatus: TicketSectionStatus.Completed);

        await using (recentCompleteEnv.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                recentCompleteEnv.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(recentCompleteEnv.JobId, recentCompleteEnv.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var scope = recentCompleteEnv.Provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var job = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == recentCompleteEnv.JobId);
            job.Status.Should().Be("pending");
            job.AttemptCount.Should().Be(0);
            job.NextAttemptAt.Should().NotBeNull();
            recentCompleteEnv.AiMock.Verify(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Never());
        }

        // Once section completed 130 seconds ago (> 120s) -> proceeds to grade without stalling forever
        var expiredEnv = await SeedWorkerEnvAsync(
            questionArchetype: QuestionArchetype.OralReproduction,
            gradingMode: SlotGradingMode.CrossBlockCheck,
            createCrossBlockSource: true,
            sourceSubmissionStatus: "pending",
            sourceTranscript: null,
            targetJobCreatedAt: DateTime.UtcNow.AddMinutes(-5),
            waitForSectionCompletedAt: DateTime.UtcNow.AddSeconds(-130),
            waitForSectionStatus: TicketSectionStatus.Completed);

        await using (expiredEnv.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                expiredEnv.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(expiredEnv.JobId, expiredEnv.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var scope = expiredEnv.Provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var job = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == expiredEnv.JobId);
            job.Status.Should().Be("completed");
            expiredEnv.AiMock.Verify(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Once());
        }
    }

    [Fact(DisplayName = "RT-4 (RFC 7807): ShiftMutationProblem, Mf03ProblemHelper & OfficialExamProblemHelper tách đúng errorCode và không rò mã máy vào detail")]
    public async Task Rfc7807_Wave1MachineCodes_ExtractCleanErrorCodeAndDetail_AcrossProblemHelpers()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.rt4@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.rt4@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.rt4@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP 60m", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 60, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)) };
        db.AddRange(officer, proctor, examiner, sem, course, structure, session);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var openRes = await new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator()).Handle(
            new OpenExamShiftCommand(officer.Id, session.Id, "Ca 1", "Lab 1", start, start.AddMinutes(50), proctor.Id, examiner.Id),
            default);
        openRes.IsSuccess.Should().BeFalse();
        var shortShiftErr = openRes.Error!;

        var shiftResult = ShiftMutationProblem.Create(shortShiftErr);
        shiftResult.StatusCode.Should().Be(422);
        var shiftProblem = shiftResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        shiftProblem.Extensions["errorCode"].Should().Be("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");
        shiftProblem.Extensions["code"].Should().Be("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");
        shiftProblem.Detail.Should().NotContain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");
        shiftProblem.Detail.Should().Contain("50 phút");

        var reErr = "CONFLICT: FE_RE_QUESTION_CONFLICT: Câu hỏi đã được bàn giao cho FE.";
        var (reDetail, reCode) = Mf03ProblemHelper.ParseError(reErr);
        reCode.Should().Be("FE_RE_QUESTION_CONFLICT");
        reDetail.Should().NotContain("FE_RE_QUESTION_CONFLICT");
        reDetail.Should().StartWith("Câu hỏi đã được bàn giao");

        var outdatedErr = "CONFLICT: ASSIGNMENT_BLUEPRINT_OUTDATED: Phân công này thuộc phiên bản khung đề cũ (v1).";
        var (outdatedDetail, outdatedCode) = Mf03ProblemHelper.ParseError(outdatedErr);
        outdatedCode.Should().Be("ASSIGNMENT_BLUEPRINT_OUTDATED");
        outdatedDetail.Should().NotContain("ASSIGNMENT_BLUEPRINT_OUTDATED");

        var (parsedShortCode, _, parsedShortDetail) = OfficialExamProblemHelper.ParseMachineCodeAndMetadata(
            shortShiftErr["UNPROCESSABLE:".Length..].Trim());
        parsedShortCode.Should().Be("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");
        parsedShortDetail.Should().NotContain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");
    }

    [Theory(DisplayName = "RT-5 (P1-6): AI_ROLEPLAY SKIPPED_SYSTEM_ERROR lượt 1 có file ghi âm nhưng im lặng (STT rỗng) phải ra GradingStatus=failed & AiScore=null")]
    [InlineData(false)]
    [InlineData(true)]
    public async Task P1_6_AiRoleplaySkippedSystemError_SilentTurn1AudioWithEmptyStt_MarksFailedWithNullScore(bool withAudioNativeService)
    {
        var env = await SeedWorkerEnvAsync(
            questionArchetype: QuestionArchetype.AiRoleplay,
            gradingMode: SlotGradingMode.AudioNativeRubric,
            followUpStatus: OfficialExamRules.FollowUpStatusSkippedSystemError,
            maxFollowUpQuestions: 3,
            hasSpokenAudio: true,
            transcriptWhisper: null,
            sttReturnTranscript: string.Empty,
            registerAudioNativeService: withAudioNativeService,
            aiReturnScore: 0.0m);

        await using (env.Provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                env.Provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);
            await worker.ProcessAsync(new OfficialExamGradingTask(env.JobId, env.SubmissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var verifyScope = env.Provider.CreateScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var sub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == env.SubmissionId);
            sub.GradingStatus.Should().Be("failed");
            sub.AiScore.Should().BeNull();
            sub.IsSuspicious.Should().BeTrue();
            sub.SuspiciousReason.Should().Contain("[LỖI AI HỆ THỐNG: 0/4 lượt hội thoại");

            var job = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == env.JobId);
            job.Status.Should().Be("completed");
            job.LastError.Should().Be("AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE");
        }
    }

    [Theory(DisplayName = "RT-6 (P0-5): UpdateExamShift chặn đồng bộ giờ sang phòng anh em nếu phòng anh em đã công bố điểm, đã khóa điểm hoặc có thí sinh đang làm bài")]
    [InlineData("published")]
    [InlineData("finalized")]
    [InlineData("in_progress_ticket")]
    public async Task P0_5_UpdateExamShift_BlocksSiblingSync_WhenSiblingPublishedFinalizedOrHasProtectedTicket(string blockMode)
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.rt6.{blockMode}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = $"ex.rt6.{blockMode}@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var p1 = new User { Id = Guid.NewGuid(), Email = $"p1.rt6.{blockMode}@fpt.edu.vn", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
        var p2 = new User { Id = Guid.NewGuid(), Email = $"p2.rt6.{blockMode}@fpt.edu.vn", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.rt6.{blockMode}@fpt.edu.vn", StudentCode = "SE190999", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE ENT", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)), ExamDistributionMode = ExamDistributionModes.SharedPerShift };
        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var end = start.AddHours(1);

        var s1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = p1.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var s2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "R2",
            StartTime = start,
            EndTime = end,
            OriginalStartTime = start,
            OriginalEndTime = end,
            ProctorUserId = p2.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled,
            PublishedAt = blockMode == "published" ? DateTime.UtcNow.AddMinutes(-10) : null,
            GradingFinalizedAt = blockMode == "finalized" ? DateTime.UtcNow.AddMinutes(-10) : null
        };

        db.AddRange(officer, examiner, p1, p2, student, sem, course, session, s1, s2);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        if (blockMode == "in_progress_ticket")
        {
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
            db.OfficialExamCandidates.Add(cand);
            db.StudentExamTickets.Add(new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = s2.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress });
        }
        await db.SaveChangesAsync();

        var res = await new UpdateExamShiftCommandHandler(db).Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, s1.Id, s1.ShiftName, s1.RoomLab, start, end.AddMinutes(20), p1.Id, examiner.Id),
            default);

        res.IsSuccess.Should().BeFalse();
        s1.EndTime.Should().Be(end);
        s2.EndTime.Should().Be(end);
    }

    // =========================================================================
    // Swarm x Teamwork Dual-Audit Remediation Regression Tests (P0-1 + P1-1..P1-6 + P2-1)
    // =========================================================================

    [Fact(DisplayName = "DA-1 (P0-1 / P1-7): FE dùng ReusePercent cao hơn (40%) không khóa chết Configure, UpdateReuse hay HandOver của RE khi RE dùng câu mới; vẫn chặn nếu RE dùng lại câu FE đã chạm trần")]
    public async Task P1_7_HistoricalHighReuseFe_DoesNotDeadlockRetakeConfigOrFreshHandover_WhileStillBlockingSaturatedReuse()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.da1@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "dh.da1@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.da1@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Desc", BloomLevel = BloomLevel.Apply, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 30, IsActive = true };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };

        var qHistorical = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q1 FE 4x", Content = "Explain CAP", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qFresh1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q99 RE Fresh 1", Content = "Explain Outbox", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qFresh2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q100 RE Fresh 2", Content = "Explain Saga", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };

        // FE: 10 required sets, 40% reuse -> Limit(10, 40) = 4; Q1 legitimately handed over in 4 FE sets
        var feSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "FE",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            Status = "concluded",
            ExamDate = new(2026, 12, 10),
            RequiredSetCount = 10,
            ReusePercent = 40
        };
        // RE: 2 required sets, 20% reuse -> semesterDenominator = 12 -> Limit(12, 20) = 3 (< 4!)
        var reSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "RE",
            ExamAttemptType = OfficialExamAttemptType.RetakeExam,
            Status = "scheduled",
            ExamDate = new(2026, 12, 20),
            RequiredSetCount = 2,
            ReusePercent = 20,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(5)
        };

        db.AddRange(officer, head, lec, sem, course, clo, qt, rubric, structure, slot, qHistorical, qFresh1, qFresh2, feSession, reSession);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });

        for (var i = 1; i <= 4; i++)
        {
            var feSet = new ExamSet
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                StructureId = structure.Id,
                SetCode = $"FE-HIST-{i}",
                Status = ExamSetStatus.Official,
                IsActive = true,
                ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = qHistorical.Id, SourceQuestionId = qHistorical.Id, OrderIndex = 1 }]
            };
            db.ExamSets.Add(feSet);
            db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
            {
                Id = Guid.NewGuid(),
                SessionId = feSession.Id,
                SemesterId = sem.Id,
                CourseId = course.Id,
                ExamSetId = feSet.Id,
                StructureId = structure.Id,
                HandedOverBy = head.Id,
                HandedOverAt = DateTime.UtcNow.AddDays(-4)
            });
        }

        var reFreshSet1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "RE-FRESH-1", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = qFresh1.Id, SourceQuestionId = qFresh1.Id, OrderIndex = 1 }] };
        var reFreshSet2 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "RE-FRESH-2", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = qFresh2.Id, SourceQuestionId = qFresh2.Id, OrderIndex = 1 }] };
        var reSaturatedSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "RE-SATURATED", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = qHistorical.Id, SourceQuestionId = qHistorical.Id, OrderIndex = 1 }] };
        db.AddRange(reFreshSet1, reFreshSet2, reSaturatedSet);
        await db.SaveChangesAsync();

        // 1) UpdateReuse(20) and Configure(20%) on RE must SUCCEED (no false deadlock from historical FE Q1 4 > 3!)
        var flow = new ExamPreparationCommandHandler(db);
        (await flow.Handle(new(reSession.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateReuse, ReusePercent: 20), default))
            .IsSuccess.Should().BeTrue();
        (await flow.Handle(new(reSession.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Configure,
            Blueprint: new("BP RE", 1, 30, 0, 1, 0, [clo.Id], ReusePercent: 20)), default))
            .IsSuccess.Should().BeTrue();

        // 2) HandOver RE with 100% fresh questions must SUCCEED
        var freshHandOverErr = await ExamReuseRules.ValidateHandOverReuseAsync(db, reSession, [reFreshSet1.Id, reFreshSet2.Id], default);
        freshHandOverErr.Should().BeNull();

        // Khóa câu FE kể cả khi đợt RE chưa dùng lượt nào.
        var saturatedHandOverErr = await ExamReuseRules.ValidateHandOverReuseAsync(db, reSession, [reSaturatedSet.Id], default);
        saturatedHandOverErr.Should().NotBeNull();
        saturatedHandOverErr.Should().Contain("FE_RE_QUESTION_CONFLICT:");
    }

    [Fact(DisplayName = "DA-2 (P1-3 / P1-1): Chặn SaveDraft trên phân công v1 cũ (ASSIGNMENT_BLUEPRINT_OUTDATED); cho phép TBM xóa phân công v1 cũ chỉ có Draft (0 bộ đã nộp) và tự dọn câu nháp riêng mồ côi")]
    public async Task P1_1_OutdatedV1Assignment_BlocksSaveDraft_AndDeleteAssignmentAutoArchivesUncommittedDrafts()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.da2@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "dh.da2@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.da2@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Desc", BloomLevel = BloomLevel.Apply, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var qPrivateDraft = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = null,
            CloId = clo.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Private Draft Q",
            Content = "Explain DI lifetimes",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        var qReplacement = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Bank Q",
            Content = "Explain Middleware",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            Title = "FE PRN",
            ExamDate = new(2026, 12, 22),
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(5),
            RequiredSetCount = 1
        };
        db.AddRange(officer, head, lec, sem, course, clo, qt, rubric, qPrivateDraft, qReplacement, session);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        var bpHandler = new SaveOfficialBlueprintCommandHandler(db);
        var v1 = await bpHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
        {
            Name = "BP v1",
            Sections = [new SaveOfficialBlueprintSectionInput { OrderIndex = 1, Title = "Part 1", DurationMinutes = 20, Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qt.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }] }]
        }, head.Id, UserRole.DepartmentHead), default);
        var v1Id = v1.Value!.Blueprint.Id;
        session.ExamStructureId = v1Id;
        await db.SaveChangesAsync();

        var flow = new ExamPreparationCommandHandler(db);
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Assign, Assignment: new(v1Id, lec.Id, 1, DateTime.UtcNow.AddDays(3))), default)).IsSuccess.Should().BeTrue();
        var assignment = await db.ExamAuthoringAssignments.SingleAsync(a => a.SessionId == session.Id);

        var draftRes = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(v1Id, course.Id, session.Id, "V1-UNCOMMITTED", [qPrivateDraft.Id], lec.Id, UserRole.Lecturer, assignment.Id),
            default);
        draftRes.IsSuccess.Should().BeTrue(draftRes.Error);

        // Upgrade blueprint to v2 and switch session
        var v2 = await bpHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
        {
            StructureId = v1Id,
            Name = "BP v2",
            Sections = [new SaveOfficialBlueprintSectionInput { OrderIndex = 1, Title = "Part 1", DurationMinutes = 25, Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qt.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }] }]
        }, head.Id, UserRole.DepartmentHead), default);
        session.ExamStructureId = v2.Value!.Blueprint.Id;
        await db.SaveChangesAsync();

        // 1) SaveDraft on outdated v1 assignment MUST fail with CONFLICT: ASSIGNMENT_BLUEPRINT_OUTDATED:
        var saveDraftRes = await flow.Handle(
            new(draftRes.Value!.Id, lec.Id, UserRole.Lecturer, PreparationAction.SaveDraft, Draft: new([qReplacement.Id])),
            default);
        saveDraftRes.IsSuccess.Should().BeFalse();
        saveDraftRes.Error.Should().Contain("ASSIGNMENT_BLUEPRINT_OUTDATED:");

        // 2) TBM DeleteAssignment on outdated v1 assignment with 0 committed sets auto-archives draft & retires orphan private source!
        var deleteAssignRes = await flow.Handle(
            new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.DeleteAssignment),
            default);
        deleteAssignRes.IsSuccess.Should().BeTrue(deleteAssignRes.Error);

        (await db.ExamAuthoringAssignments.AnyAsync(a => a.Id == assignment.Id)).Should().BeFalse();
        var archivedSet = await db.ExamSets.AsNoTracking().SingleAsync(s => s.Id == draftRes.Value.Id);
        archivedSet.IsActive.Should().BeFalse();
        archivedSet.AssignmentId.Should().BeNull();
        var retiredPrivate = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qPrivateDraft.Id);
        retiredPrivate.IsDeleted.Should().BeTrue();
        retiredPrivate.IsActive.Should().BeFalse();
    }

    [Theory(DisplayName = "DA-3 (P1-4 / P1-5): Mở ca ở Bước 2 (session.ExamStructureId == null) không chặn 422 oan mà trả cảnh báo BufferWarning tham chiếu khung đề đang hoạt động của môn")]
    [InlineData(50, true)]
    [InlineData(65, true)]
    [InlineData(75, false)]
    public async Task P1_5_Step2UnboundSession_ReturnsNonBlockingAdvisoryBufferWarningFromActiveCourseBlueprint(
        int shiftMinutes,
        bool expectAdvisoryWarning)
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.da3@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.da3@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.da3@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, IsActive = true };
        var activeCourseBlueprint = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "Active BP 60m", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 60, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = null, Title = "FE Step 2", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)) };

        db.AddRange(officer, proctor, examiner, sem, course, activeCourseBlueprint, session);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var res = await new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator()).Handle(
            new OpenExamShiftCommand(officer.Id, session.Id, "Ca 1", "Lab 201", start, start.AddMinutes(shiftMinutes), proctor.Id, examiner.Id),
            default);

        res.IsSuccess.Should().BeTrue(res.Error);
        if (expectAdvisoryWarning)
        {
            res.Value!.BufferWarning.Should().NotBeNullOrWhiteSpace();
        }
        else
        {
            res.Value!.BufferWarning.Should().BeNull();
        }
    }

    [Fact(DisplayName = "DA-4 (P1-5 / P1-6 & P2-3): AuditEvidence trả GradingStatus/FollowUpGenerationStatus/GradingFailureCode sạch (không rò stack trace) và ưu tiên nhãn lỗi AI hội thoại trên mức vé dù confidence < 0.70")]
    public async Task P1_6_AuditEvidenceExposesStructuredFailureCodeSafely_AndPrioritizesSubmissionSuspiciousReasonOverLowConfidence()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.da4@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.da4@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var svZero = new User { Id = Guid.NewGuid(), Email = "sv0.da4@fpt.edu.vn", StudentCode = "SE199001", FullName = "SV Zero", Role = UserRole.Student, IsActive = true };
        var svPartial = new User { Id = Guid.NewGuid(), Email = "sv1.da4@fpt.edu.vn", StudentCode = "SE199002", FullName = "SV Partial", Role = UserRole.Student, IsActive = true };
        var svRawErr = new User { Id = Guid.NewGuid(), Email = "sv2.da4@fpt.edu.vn", StudentCode = "SE199003", FullName = "SV RawErr", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", SemesterId = sem.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, IsActive = true, CreatedBy = officer.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var q = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "RP Q", Content = "Roleplay prompt", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "RP-SET", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = q.Id, OrderIndex = 1 }] };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE ENT", ExamDate = new(2026, 12, 20) };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow.AddHours(-2) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = "closed", ExaminerUserId = examiner.Id };

        var cand0 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = svZero.Id, ImportedBy = officer.Id };
        var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = svPartial.Id, ImportedBy = officer.Id };
        var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = svRawErr.Id, ImportedBy = officer.Id };

        var t0 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svZero.Id, CandidateId = cand0.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted, SubmittedAt = DateTime.UtcNow.AddMinutes(-10) };
        var sub0 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t0.Id, ExamQuestionId = q.Id, GradingStatus = "failed", FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError, IsSuspicious = true, SuspiciousReason = "[LỖI AI HỆ THỐNG: 0/4 lượt hội thoại — Đề xuất Khảo thí xem xét khôi phục/thi bù]", SubmittedAt = DateTime.UtcNow.AddMinutes(-10) };
        var job0 = new GradingJob { Id = Guid.NewGuid(), SubmissionId = sub0.Id, Status = "completed", LastError = "AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE" };

        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svPartial.Id, CandidateId = cand1.Id, SessionSetId = sessionSet.Id, SeatNumber = 2, Status = ExamTicketStatus.AiGraded, SubmittedAt = DateTime.UtcNow.AddMinutes(-10) };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t1.Id, ExamQuestionId = q.Id, GradingStatus = "ai_graded", AiScore = 6.0m, TranscriptWhisper = "Hello doctor", FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError, IsSuspicious = true, SuspiciousReason = "[LỖI AI HỆ THỐNG: Mới thực hiện 1/4 lượt hội thoại — Cần Giám khảo chấm xác nhận]", SubmittedAt = DateTime.UtcNow.AddMinutes(-10) };
        var eval1 = new AiEvaluation { Id = Guid.NewGuid(), AnswerType = "exam", StudentId = svPartial.Id, ExamSubmissionId = sub1.Id, TotalScore = 6.0m, ConfidenceScore = 0.55m, Feedback = "Partial", EvaluatedAt = DateTime.UtcNow.AddMinutes(-5) };

        var t2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = svRawErr.Id, CandidateId = cand2.Id, SessionSetId = sessionSet.Id, SeatNumber = 3, Status = ExamTicketStatus.Submitted, SubmittedAt = DateTime.UtcNow.AddMinutes(-10) };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t2.Id, ExamQuestionId = q.Id, GradingStatus = "failed", SubmittedAt = DateTime.UtcNow.AddMinutes(-10) };
        var job2 = new GradingJob { Id = Guid.NewGuid(), SubmissionId = sub2.Id, Status = "failed", LastError = "System.Net.Http.HttpRequestException: connection reset at line 42" };

        db.AddRange(officer, examiner, svZero, svPartial, svRawErr, sem, course, qt, rubric, structure, q, set, session, sessionSet, shift, cand0, cand1, cand2, t0, sub0, job0, t1, sub1, eval1, t2, sub2, job2);
        await db.SaveChangesAsync();

        var evidenceRes = await new GetAuditEvidenceQueryHandler(db).Handle(new GetAuditEvidenceQuery(shift.Id, officer.Id), default);
        evidenceRes.IsSuccess.Should().BeTrue(evidenceRes.Error);

        var ev0 = evidenceRes.Value!.Single(x => x.TicketId == t0.Id);
        ev0.MainSubmissions.Should().NotBeNull();
        ev0.MainSubmissions!.Single().GradingStatus.Should().Be("failed");
        ev0.MainSubmissions!.Single().FollowUpGenerationStatus.Should().Be(OfficialExamRules.FollowUpStatusSkippedSystemError);
        ev0.MainSubmissions!.Single().GradingFailureCode.Should().Be("AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE");

        var ev1 = evidenceRes.Value.Single(x => x.TicketId == t1.Id);
        ev1.IsSuspicious.Should().BeTrue();
        ev1.SuspiciousReason.Should().Contain("[LỖI AI HỆ THỐNG: Mới thực hiện 1/4 lượt hội thoại");
        ev1.SuspiciousReason.Should().Contain("Độ tin cậy AI thấp");

        var ev2 = evidenceRes.Value.Single(x => x.TicketId == t2.Id);
        ev2.MainSubmissions.Should().NotBeNull();
        ev2.MainSubmissions!.Single().GradingStatus.Should().Be("failed");
        ev2.MainSubmissions!.Single().GradingFailureCode.Should().BeNull();
    }

    [Fact(DisplayName = "DA-5 (P2-1 / P0-1): Vé 2 câu — Giám khảo chấm tay Câu 1 qua OverrideExamScore khi Câu 2 đang failed, sau đó Worker chấm bù Câu 2 cập nhật đúng OriginalAiScore & AuditedScore có giữ override Câu 1")]
    public async Task P0_1_TwoQuestionTicket_PreservesQ1ManualOverride_AndSyncsQ2LateDlqGrade()
    {
        var dbName = $"wave1-p01-2q-{Guid.NewGuid():N}";
        var audioBytes = Encoding.UTF8.GetBytes("wave1-2q-audio");
        var audioSha = Convert.ToHexString(SHA256.HashData(audioBytes)).ToLowerInvariant();
        var audioKey = $"official-exams/s2q/t1/02_SE190888_{Guid.NewGuid():N}.webm";

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.VerifySha256Async(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(true);
        storageMock.Setup(s => s.OpenReadStreamAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(() => new MemoryStream(audioBytes));

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult("Transcribed Q2 answer", "Transcribed Q2 answer", "Whisper", false, null, 0.95));

        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((AiGradingRequest req, CancellationToken _) => new AiGradingResult
            {
                Score = 8.0m,
                ConfidenceScore = 0.92m,
                Feedback = "Good Q2",
                Details = req.Criteria.Select(c => new GradingDetailDto { CriterionId = c.Id, Score = c.MaxScore * 0.8m, Comment = "Good" }).ToList()
            });

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddSingleton(storageMock.Object);
        services.AddSingleton(sttMock.Object);
        services.AddSingleton(Mock.Of<IPronunciationAssessmentService>());
        services.AddSingleton(aiMock.Object);
        services.AddSingleton(Options.Create(new AzureSpeechOptions { Enabled = false }));

        await using var provider = services.BuildServiceProvider();
        Guid ticketId, examinerId, sub1Id, sub2Id, job2Id;
        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.2q@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var examiner = new User { Id = Guid.NewGuid(), Email = "ex.2q@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv.2q@fpt.edu.vn", StudentCode = "SE190888", FullName = "SV", Role = UserRole.Student, IsActive = true };
            var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), SemesterId = sem.Id, Code = "SWD392", Name = "SWD", IsActive = true };
            var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = officer.Id };
            var rubric = BuildRubric(course.Id);
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP 2Q", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, MaxPoints = 5.0m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qt.Id, MaxPoints = 5.0m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain SOLID", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Q2", Content = "Explain DDD", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var set = new ExamSet
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                StructureId = structure.Id,
                SetCode = "SET-2Q",
                Status = ExamSetStatus.Official,
                IsActive = true,
                ExamSetQuestions =
                [
                    new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot1.Id, ExamQuestionId = q1.Id, OrderIndex = 1 },
                    new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot2.Id, ExamQuestionId = q2.Id, OrderIndex = 2 }
                ]
            };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE 2Q", ExamDate = new(2026, 12, 20) };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow.AddHours(-2) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = "closed", ExaminerUserId = examiner.Id };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted };
            var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, GradingStatus = "ai_graded", AiScore = 6.0m, TranscriptWhisper = "Q1 answer", SubmittedAt = DateTime.UtcNow.AddMinutes(-5) };
            var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q2.Id, AudioObjectKey = audioKey, AudioR2Url = audioKey, AudioHashSha256 = audioSha, GradingStatus = "failed", RecordingCount = 1, SubmittedAt = DateTime.UtcNow.AddMinutes(-4) };
            var job2 = new GradingJob { Id = Guid.NewGuid(), SubmissionId = sub2.Id, Status = "failed", AttemptCount = 3 };

            db.AddRange(officer, examiner, student, sem, course, qt, rubric, structure, sec, slot1, slot2, q1, q2, set, session, sessionSet, shift, cand, ticket, sub1, sub2, job2);
            await db.SaveChangesAsync();
            ticketId = ticket.Id;
            examinerId = examiner.Id;
            sub1Id = sub1.Id;
            sub2Id = sub2.Id;
            job2Id = job2.Id;
        }

        // Step 1: Examiner manually overrides Q1 (6.0 -> 9.0) while Q2 is still failed (counted as 0.0 -> AuditedScore = 4.5, OriginalAiScore = 3.0)
        using (var overrideScope = provider.CreateScope())
        {
            var db = overrideScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var overrideRes = await new OverrideExamScoreCommandHandler(db).Handle(
                new OverrideExamScoreCommand(examinerId, ticketId, 9.0m, "Chấm lại câu 1 chính xác theo rubric chuẩn.", SubmissionId: sub1Id),
                default);
            overrideRes.IsSuccess.Should().BeTrue(overrideRes.Error);
            overrideRes.Value!.AuditedScore.Should().Be(4.50m);
            overrideRes.Value.OriginalAiScore.Should().Be(3.00m);
        }

        // Step 2: DLQ replays Q2 (re-claims job2 -> processing) and Worker grades Q2 = 8.0m (worth 4.0/5.0 pts)
        // Expected: OriginalAiScore = (6.0*0.5 + 8.0*0.5) = 7.00m; AuditedScore = (9.0*0.5 + 8.0*0.5) = 8.50m (Q1 manual 9.0 preserved!)
        using (var replayScope = provider.CreateScope())
        {
            var db = replayScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var job = await db.GradingJobs.SingleAsync(j => j.Id == job2Id);
            job.Status = "processing";
            job.AttemptCount = 4;
            await db.SaveChangesAsync();
        }

        var worker = new OfficialExamGradingWorker(
            Mock.Of<IOfficialExamGradingQueue>(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamGradingWorker>.Instance);
        await worker.ProcessAsync(new OfficialExamGradingTask(job2Id, sub2Id, ClaimedAttemptCount: 4), CancellationToken.None);

        using (var verifyScope = provider.CreateScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var audit = await db.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == ticketId);
            audit.OriginalAiScore.Should().Be(7.00m);
            audit.AuditedScore.Should().Be(8.50m);
        }
    }

    [Fact(DisplayName = "P0-6A (P1-6): FinalizeShiftGrading & GetShiftOverview chặn tự khóa hàng loạt vé có câu AI_ROLEPLAY SKIPPED_SYSTEM_ERROR chưa xác nhận (kể cả khi đã sửa điểm câu khác trên cùng vé)")]
    public async Task P0_6A_FinalizeShiftGrading_BlocksUnconfirmedAiRoleplayOutage_UntilAuditedOrLockedIndividually()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p06a@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p06a@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.p06a@fpt.edu.vn", StudentCode = "SE199601", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(20)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", SemesterId = sem.Id, IsActive = true };
        var rubric = BuildRubric(course.Id);
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q1", Content = "Q1", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q2 Roleplay", Content = "Q2", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE ENT401", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-3), EndTime = DateTime.UtcNow.AddHours(-1), Status = ExamShiftWindow.Completed, ExaminerUserId = examiner.Id };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded, SubmittedAt = DateTime.UtcNow.AddHours(-1.5) };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, GradingStatus = "ai_graded", AiScore = 8.0m, TranscriptWhisper = "Normal answer", SubmittedAt = DateTime.UtcNow.AddHours(-1.6) };
        var sub2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = q2.Id,
            GradingStatus = "ai_graded",
            AiScore = 5.0m,
            TranscriptWhisper = "Turn 1 only",
            FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError,
            IsSuspicious = true,
            SuspiciousReason = "[LỖI AI HỆ THỐNG: Mới thực hiện 1/3 lượt hội thoại — Cần Giám khảo chấm xác nhận]",
            SubmittedAt = DateTime.UtcNow.AddHours(-1.5)
        };
        db.AddRange(officer, examiner, student, sem, course, rubric, q1, q2, session, shift, cand, ticket, sub1, sub2);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        var finalizeHandler = new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommandHandler(db);
        var overviewHandler = new OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview.GetShiftOverviewQueryHandler(db);

        // 1) Unreviewed outage submission blocks FinalizeShiftGrading & CanFinalizeGrading == false
        var ovBefore = await overviewHandler.Handle(new(shift.Id, examiner.Id, UserRole.Lecturer), default);
        ovBefore.IsSuccess.Should().BeTrue(ovBefore.Error);
        ovBefore.Value!.Summary.CanFinalizeGrading.Should().BeFalse();

        var blocked1 = await finalizeHandler.Handle(new(examiner.Id, shift.Id), default);
        blocked1.IsSuccess.Should().BeFalse();
        blocked1.Error.Should().Contain("AI_ROLEPLAY_OUTAGE_REVIEW_REQUIRED");

        // 2) Overriding Q1 creates ticket.LecturerAudit, but Q2 (outage) is STILL unaudited -> must STILL block!
        var overrideQ1 = await new OverrideExamScoreCommandHandler(db).Handle(
            new OverrideExamScoreCommand(examiner.Id, ticket.Id, 9.0m, "Chỉnh câu 1 theo rubric chuẩn.", SubmissionId: sub1.Id), default);
        overrideQ1.IsSuccess.Should().BeTrue(overrideQ1.Error);

        var blocked2 = await finalizeHandler.Handle(new(examiner.Id, shift.Id), default);
        blocked2.IsSuccess.Should().BeFalse();
        blocked2.Error.Should().Contain("AI_ROLEPLAY_OUTAGE_REVIEW_REQUIRED");

        // 3) Once Examiner audits Q2 (or locks ticket individually), FinalizeShiftGrading succeeds!
        var overrideQ2 = await new OverrideExamScoreCommandHandler(db).Handle(
            new OverrideExamScoreCommand(examiner.Id, ticket.Id, 7.5m, "Xác nhận điểm phần hội thoại đã nói hợp lệ.", SubmissionId: sub2.Id), default);
        overrideQ2.IsSuccess.Should().BeTrue(overrideQ2.Error);

        var finalizeOk = await finalizeHandler.Handle(new(examiner.Id, shift.Id), default);
        finalizeOk.IsSuccess.Should().BeTrue(finalizeOk.Error);
    }

    [Fact(DisplayName = "P0-6B (P1-5 & P0-2): GetExamShifts & GetExamPreparation giữ nguyên BufferWarning sau khi tải lại danh sách ca, và HandedOverAt tự xóa/cập nhật lại khi tăng RequiredSetCount / thu hồi / bàn giao nối tiếp")]
    public async Task P0_6B_GetExamShiftsRetainsBufferWarning_AndHandedOverAtSyncsAcrossIncrementalHandoverLifecycle()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p06b@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "hd.p06b@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.p06b@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p06b@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT303", Name = "ENT", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var rubric = BuildRubric(course.Id);
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "STD", Name = "Std", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var bp = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP 60m", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 60, IsActive = true };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = bp.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 60 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = bp.Id, SectionId = sec.Id, SlotOrderInSection = 1, QuestionTypeId = qt.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q1", Content = "Alpha unique prompt", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsPaperCopy = true, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q2", Content = "Bravo completely distinct prompt", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsPaperCopy = true, IsActive = true };
        var set1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = bp.Id, SetCode = "SET-01", Status = ExamSetStatus.Official, CreatedBy = examiner.Id, ApprovedBy = head.Id, IsActive = true };
        var set2 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = bp.Id, SetCode = "SET-02", Status = ExamSetStatus.Official, CreatedBy = examiner.Id, ApprovedBy = head.Id, IsActive = true };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = set1.Id, ExamQuestionId = q1.Id, StructureSlotId = slot.Id, OrderIndex = 1, IsBankQuestion = true };
        var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = set2.Id, ExamQuestionId = q2.Id, StructureSlotId = slot.Id, OrderIndex = 1, IsBankQuestion = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = null, // Step 2 unbound initially
            Title = "FE ENT303",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)),
            ExamDistributionMode = ExamDistributionModes.SharedPerShift
        };
        var start1 = DateTime.UtcNow.Date.AddDays(3).AddHours(8);
        var shift1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = start1, EndTime = start1.AddMinutes(65), OriginalStartTime = start1, OriginalEndTime = start1.AddMinutes(65), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };

        db.AddRange(officer, head, proctor, examiner, sem, course, rubric, qt, bp, sec, slot, q1, q2, set1, set2, esq1, esq2, session, shift1);
        await db.SaveChangesAsync();

        // 1) GET /shifts on unbound Step-2 session returns advisory BufferWarning (65m vs 60m active course BP -> 5m buffer < 15m)
        var shiftsRes = await new OralExamination.Application.Features.OfficialExams.Queries.GetExamShifts.GetExamShiftsQueryHandler(db)
            .Handle(new(SessionId: session.Id, ActorUserId: officer.Id, ActorRole: UserRole.ExaminationOfficer), default);
        shiftsRes.IsSuccess.Should().BeTrue(shiftsRes.Error);
        shiftsRes.Value!.Single().BufferWarning.Should().NotBeNullOrWhiteSpace();

        // 2) Request 1 set & HandOver set1 -> HandedOverAt is set to T1
        var flow = new ExamPreparationCommandHandler(db);
        (await flow.Handle(new(session.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.Request, Request: new(1, DateTime.UtcNow.AddDays(2), null)), default)).IsSuccess.Should().BeTrue();
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver, Delivery: new([set1.Id])), default)).IsSuccess.Should().BeTrue();

        var afterFirstHandover = (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).HandedOverAt;
        afterFirstHandover.Should().NotBeNull();

        // 3) Open Shift 2 (new group) & UpdateRequest RequiredSetCount 1 -> 2: HandedOverAt MUST clear to null!
        var start2 = start1.AddHours(3);
        db.RealExamSessionShifts.Add(new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "L2", StartTime = start2, EndTime = start2.AddMinutes(75), OriginalStartTime = start2, OriginalEndTime = start2.AddMinutes(75), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled });
        await db.SaveChangesAsync();

        (await flow.Handle(new(session.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.UpdateRequest, Request: new(2, DateTime.UtcNow.AddDays(2), null)), default)).IsSuccess.Should().BeTrue();
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).HandedOverAt.Should().BeNull();

        // 4) Incremental HandOver of set2 -> HandedOverAt is refreshed (>= T1)!
        await Task.Delay(15);
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver, Delivery: new([set2.Id])), default)).IsSuccess.Should().BeTrue();
        var afterSecondHandover = (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).HandedOverAt;
        afterSecondHandover.Should().NotBeNull();
        afterSecondHandover!.Value.Should().BeAfter(afterFirstHandover!.Value);

        // 5) Revoking set2 while RequiredSetCount == 2 drops active sets to 1 < 2 -> HandedOverAt clears back to null!
        var revokeRes = await new OralExamination.Application.Features.OfficialExams.ExamSetBank.RevokeHandedOverSessionSetCommandHandler(db)
            .Handle(new(session.Id, set2.Id, "Đổi bộ đề ca 2", head.Id, UserRole.DepartmentHead), default);
        revokeRes.IsSuccess.Should().BeTrue(revokeRes.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).HandedOverAt.Should().BeNull();
    }

    [Fact(DisplayName = "P0-6C (KT-01 & KT-10): Học kỳ đã đóng/quá hạn chặn mọi thao tác thiết lập mới (SEMESTER_CLOSED_OR_ENDED) nhưng GIỮ MỞ chốt vắng khóa vé Khảo thí, hậu kiểm và công bố điểm ca đã thi")]
    public async Task P0_6C_ClosedOrEndedSemester_BlocksNewSetup_WhileAllowingOfficerMarkAbsentAutoLockAndPublishGrades()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p06c@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.p06c@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p06c@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var svAttended = new User { Id = Guid.NewGuid(), Email = "sv1.p06c@fpt.edu.vn", StudentCode = "SE199611", FullName = "SV1", Role = UserRole.Student, IsActive = true };
        var svAbsent = new User { Id = Guid.NewGuid(), Email = "sv2.p06c@fpt.edu.vn", StudentCode = "SE199612", FullName = "SV2", Role = UserRole.Student, IsActive = true };
        var endedOpenSem = new Semester { Id = Guid.NewGuid(), Code = "SU26", Name = "SU26", StartDate = new(2026, 5, 1), EndDate = new(2026, 8, 31), IsActive = true };
        var closedSem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-60)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = false };
        var courseEnded = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = endedOpenSem.Id, IsActive = true };
        var courseClosed = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = closedSem.Id, IsActive = true };
        var rubric = BuildRubric(courseClosed.Id);
        var q = new ExamQuestion { Id = Guid.NewGuid(), CourseId = courseClosed.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q1", Content = "Q1", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var sessionClosed = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseClosed.Id, SemesterId = closedSem.Id, Title = "FE SWD392", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-1)) };
        var shiftEnded = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionClosed.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-4), EndTime = DateTime.UtcNow.AddHours(-2), Status = ExamShiftWindow.Completed, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id };
        var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionClosed.Id, StudentId = svAttended.Id, ImportedBy = officer.Id };
        var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionClosed.Id, StudentId = svAbsent.Id, ImportedBy = officer.Id };
        // Attended student already locked by Examiner individually; absent student still SCHEDULED!
        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftEnded.Id, StudentId = svAttended.Id, CandidateId = c1.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true, SubmittedAt = DateTime.UtcNow.AddHours(-2.5) };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t1.Id, ExamQuestionId = q.Id, GradingStatus = "audited", AiScore = 8.0m, FinalScore = 8.5m, TranscriptWhisper = "Good", SubmittedAt = DateTime.UtcNow.AddHours(-2.5) };
        var audit1 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = t1.Id, LecturerId = examiner.Id, OriginalAiScore = 8.0m, AuditedScore = 8.5m, OverrideReason = "OK", IsLocked = true, AuditedAt = DateTime.UtcNow.AddHours(-1.5) };
        var t2Absent = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftEnded.Id, StudentId = svAbsent.Id, CandidateId = c2.Id, SeatNumber = 2, Status = ExamTicketStatus.Scheduled, IsLocked = false };

        db.AddRange(officer, proctor, examiner, svAttended, svAbsent, endedOpenSem, closedSem, courseEnded, courseClosed, rubric, q, sessionClosed, shiftEnded, c1, c2, t1, sub1, audit1, t2Absent);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = courseClosed.Id, SemesterId = closedSem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        // 1) Past-EndDate semester (even if Admin forgot IsActive=true) rejects creating new session (even with backdated ExamDate inside semester!)
        var createPastEnd = await new OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession.CreateOfficialExamSessionCommandHandler(
                db, new OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession.CreateOfficialExamSessionCommandValidator())
            .Handle(new(officer.Id, courseEnded.Id, null, "Backdated FE", new DateOnly(2026, 8, 15), false, 2, ExamInputMode.VoiceOnly, 60, "FE", endedOpenSem.Id), default);
        createPastEnd.IsSuccess.Should().BeFalse();
        createPastEnd.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        // 2) Closed semester rejects opening new shift & adding manual candidates
        var futureStart = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var openInClosed = await new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator())
            .Handle(new(officer.Id, sessionClosed.Id, "Ca Mới", "Lab 9", futureStart, futureStart.AddHours(1.5), proctor.Id, examiner.Id), default);
        openInClosed.IsSuccess.Should().BeFalse();
        openInClosed.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        var addCandClosed = await new OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates.AddSessionCandidatesCommandHandler(db)
            .Handle(new(officer.Id, sessionClosed.Id, ["SE199611"], null), default);
        addCandClosed.IsSuccess.Should().BeFalse();
        addCandClosed.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        // 3) Post-exam operations on existing completed shift in closed semester STAY OPEN, and Officer MarkAbsent auto-locks t2Absent & unblocks PublishGrades (KT-10)!
        var markAbsentRes = await new OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets.MarkAbsentTicketsCommandHandler(db)
            .Handle(new(officer.Id, shiftEnded.Id, "Vắng mặt không phép"), default);
        markAbsentRes.IsSuccess.Should().BeTrue(markAbsentRes.Error);
        markAbsentRes.Value!.MarkedCount.Should().Be(1);

        var publishRes = await new OralExamination.Application.Features.OfficialExams.Commands.PublishGrades.PublishGradesCommandHandler(db)
            .Handle(new(shiftEnded.Id, officer.Id), default);
        publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
        publishRes.Value!.TotalPublished.Should().Be(2);
    }

    [Fact(DisplayName = "P0-6D (KT-13): Môn chỉ có 1 Giảng viên trong kỳ mở fallback phân công & chấm lại Phúc khảo cho Trưởng bộ môn (dưới OneWayLockInterceptor), nhưng vẫn chặn khi kỳ có GV độc lập thứ 2")]
    public async Task P0_6D_SingleLecturerCourseAppeal_AllowsDepartmentHeadFallbackAndRegrade_WhilePreservingStrictSameSemesterPriority()
    {
        var dbName = $"wave1-kt13-{Guid.NewGuid():N}";
        await using var db = new OralExamDbContext(
            new DbContextOptionsBuilder<OralExamDbContext>()
                .UseInMemoryDatabase(dbName)
                .AddInterceptors(new OralExamination.Infrastructure.Persistence.Interceptors.OneWayLockInterceptor())
                .Options);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.kt13@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = "hd.kt13@fpt.edu.vn", FullName = "TBM SE", Role = UserRole.DepartmentHead, IsActive = true };
        var soleLecturer = new User { Id = Guid.NewGuid(), Email = "gv1.kt13@fpt.edu.vn", FullName = "GV Duy Nhất", Role = UserRole.Lecturer, IsActive = true };
        var secondLecturer = new User { Id = Guid.NewGuid(), Email = "gv2.kt13@fpt.edu.vn", FullName = "GV Độc Lập 2", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.kt13@fpt.edu.vn", StudentCode = "SE199621", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var rubric = BuildRubric(course.Id);
        var q = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, SubmittedBy = soleLecturer.Id, Title = "Q1", Content = "Q1", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE SWD392", ExamDate = new(2026, 12, 20) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-5), EndTime = DateTime.UtcNow.AddHours(-3), Status = ExamShiftWindow.Completed, ExaminerUserId = soleLecturer.Id, GradingFinalizedAt = DateTime.UtcNow.AddHours(-2) };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = DateTime.UtcNow.AddHours(-1) };
        var sub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q.Id, GradingStatus = "audited", AiScore = 6.0m, FinalScore = 6.0m, TranscriptWhisper = "Answer", SubmittedAt = DateTime.UtcNow.AddHours(-3.5) };
        var audit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket.Id, LecturerId = soleLecturer.Id, OriginalAiScore = 6.0m, AuditedScore = 6.0m, OverrideReason = "Initial audit", IsLocked = true, AuditedAt = DateTime.UtcNow.AddHours(-2) };
        var cl2 = new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = secondLecturer.Id, AssignedByUserId = deptHead.Id, IsActive = true };
        var appeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, SubmissionId = sub.Id, StudentId = student.Id, SessionId = session.Id, OriginalScore = 6.0m, Reason = "Em xin phúc khảo câu trả lời.", Status = AppealStatus.SubmittedToExamOffice };

        db.AddRange(officer, deptHead, soleLecturer, secondLecturer, student, sem, course, rubric, q, session, shift, cand, ticket, sub, audit, appeal,
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = soleLecturer.Id, AssignedByUserId = deptHead.Id, IsActive = true },
            cl2);
        await db.SaveChangesAsync();

        var assignHandler = new OralExamination.Application.Features.Appeals.Commands.AssignAppealLecturer.AssignAppealLecturerCommandHandler(db);

        // 1) When secondLecturer IS active in sem, assigning DeptHead is rejected (same-semester independent lecturer takes strict priority!)
        var blockedWhenSecondExists = await assignHandler.Handle(new(appeal.Id, officer.Id, deptHead.Id), default);
        blockedWhenSecondExists.IsSuccess.Should().BeFalse();

        // 2) Deactivate secondLecturer -> now course has ONLY 1 lecturer (soleLecturer == initialExaminer)!
        cl2.IsActive = false;
        await db.SaveChangesAsync();

        // Initial examiner is STILL rejected (Conflict-of-Interest invariant!)
        (await assignHandler.Handle(new(appeal.Id, officer.Id, soleLecturer.Id), default)).IsSuccess.Should().BeFalse();

        // Proposal automatically surfaces DeptHead fallback!
        var proposal = await new OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal.GetAppealAllocationProposalQueryHandler(db)
            .Handle(new(session.Id, officer.Id, UserRole.ExaminationOfficer), default);
        proposal.IsSuccess.Should().BeTrue(proposal.Error);
        proposal.Value!.Items.Single().ProposedLecturerId.Should().Be(deptHead.Id);

        // Assign to DeptHead succeeds, DeptHead can view AppealEvidence and Regrade under OneWayLockInterceptor!
        var assignHead = await assignHandler.Handle(new(appeal.Id, officer.Id, deptHead.Id), default);
        assignHead.IsSuccess.Should().BeTrue(assignHead.Error);

        var evidence = await new OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence.GetAppealEvidenceQueryHandler(db)
            .Handle(new(appeal.Id, deptHead.Id), default);
        evidence.IsSuccess.Should().BeTrue(evidence.Error);

        var regrade = await new OralExamination.Application.Features.Appeals.Commands.RegradeAppeal.RegradeAppealCommandHandler(db)
            .Handle(new(appeal.Id, deptHead.Id, 8.0m, "Trưởng bộ môn chấm phúc khảo độc lập: bổ sung điểm ý đúng."), default);
        regrade.IsSuccess.Should().BeTrue(regrade.Error);

        (await db.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == ticket.Id)).AuditedScore.Should().Be(8.0m);
    }

    [Fact(DisplayName = "P0-6E (Red-Team Hardening): Học kỳ IsActive=true nhưng quá EndDate chặn thiết lập/thu hồi/tổ chức lại ca; SESSION_CONCLUDED_OR_CANCELLED; Officer chốt vắng sớm + RecoveryGate; khôi phục HandedOverAt khi hạ số đề; xác nhận outage ở lượt phụ AI_ROLEPLAY")]
    public async Task P0_6E_RedTeamHardening_PastEndDateActiveSemester_EarlyOfficerMarkAbsentAndRecoveryGate_RestoreHandedOverAt_AndFollowUpTurnOutageConfirmation()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p06e@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "hd.p06e@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.p06e@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p06e@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var sv1 = new User { Id = Guid.NewGuid(), Email = "sv1.p06e@fpt.edu.vn", StudentCode = "SE199631", FullName = "SV1", Role = UserRole.Student, IsActive = true };
        var sv2 = new User { Id = Guid.NewGuid(), Email = "sv2.p06e@fpt.edu.vn", StudentCode = "SE199632", FullName = "SV2", Role = UserRole.Student, IsActive = true };

        // 1) Active=true but past EndDate semester -> ValidateSemesterOpenForSetupAsync MUST reject with SEMESTER_CLOSED_OR_ENDED
        var endedOpenSem = new Semester { Id = Guid.NewGuid(), Code = "SU26", Name = "SU26", StartDate = new(2026, 5, 1), EndDate = new(2026, 8, 31), IsActive = true };
        var endedCourse = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = endedOpenSem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var endedSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = endedCourse.Id, SemesterId = endedOpenSem.Id, Title = "Stale Scheduled FE", ExamDate = new(2026, 8, 20), Status = "scheduled", RequiredSetCount = 1, PreparationRequestedAt = DateTime.UtcNow.AddDays(-10), PreparationDeadline = DateTime.UtcNow.AddDays(5) };
        var endedShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = endedSession.Id, ShiftName = "Ca 1", RoomLab = "L101", StartTime = DateTime.UtcNow.AddDays(2), EndTime = DateTime.UtcNow.AddDays(2).AddHours(1), Status = ExamShiftWindow.Scheduled, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id };

        // Concluded session -> SESSION_CONCLUDED_OR_CANCELLED
        var activeSem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-15)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var activeCourse = new Course { Id = Guid.NewGuid(), Code = "ENT402", Name = "ENT", SemesterId = activeSem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var concludedSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = activeCourse.Id, SemesterId = activeSem.Id, Title = "Concluded FE", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-1)), Status = "concluded" };

        db.AddRange(officer, head, proctor, examiner, sv1, sv2, endedOpenSem, endedCourse, endedSession, endedShift, activeSem, activeCourse, concludedSession);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = activeCourse.Id, SemesterId = activeSem.Id, LecturerUserId = examiner.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        var addCandEnded = await new OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates.AddSessionCandidatesCommandHandler(db)
            .Handle(new(officer.Id, endedSession.Id, ["SE199631"], null), default);
        addCandEnded.IsSuccess.Should().BeFalse();
        addCandEnded.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        var prepEnded = await new ExamPreparationCommandHandler(db)
            .Handle(new(endedSession.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.UpdateRequest, Request: new(1, DateTime.UtcNow.AddDays(2))), default);
        prepEnded.IsSuccess.Should().BeFalse();
        prepEnded.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        var reorgEnded = await new OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts.ReorganizeSessionShiftsCommandHandler(db)
            .Handle(new(officer.Id, UserRole.ExaminationOfficer, endedSession.Id, "DISSOLVE_SHIFTS", DryRun: false, SourceShiftIds: [endedShift.Id], CancelReason: "Giải tán ca"), default);
        reorgEnded.IsSuccess.Should().BeFalse();
        reorgEnded.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        var addCandConcluded = await new OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates.AddSessionCandidatesCommandHandler(db)
            .Handle(new(officer.Id, concludedSession.Id, ["SE199631"], null), default);
        addCandConcluded.IsSuccess.Should().BeFalse();
        addCandConcluded.Error.Should().Contain("SESSION_CONCLUDED_OR_CANCELLED");

        // 2) UpdateRequest 1 -> 2 clears HandedOverAt, then 2 -> 1 restores HandedOverAt from active OfficialExamSessionSets
        var rubric = BuildRubric(activeCourse.Id);
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = activeCourse.Id, Code = "STD", Name = "Std", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var bp = new ExamStructure { Id = Guid.NewGuid(), CourseId = activeCourse.Id, CreatedBy = head.Id, Name = "BP 45m", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 45, IsActive = true };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = bp.Id, OrderIndex = 1, Title = "P1", DurationMinutes = 45 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = bp.Id, SectionId = sec.Id, SlotOrderInSection = 1, QuestionTypeId = qt.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = activeCourse.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q1", Content = "Prompt one distinct", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsPaperCopy = true, IsActive = true };
        var set1 = new ExamSet { Id = Guid.NewGuid(), CourseId = activeCourse.Id, StructureId = bp.Id, SetCode = "RESTORE-01", Status = ExamSetStatus.Official, CreatedBy = examiner.Id, ApprovedBy = head.Id, IsActive = true };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = set1.Id, ExamQuestionId = q1.Id, StructureSlotId = slot.Id, OrderIndex = 1, IsBankQuestion = true };
        var prepSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = activeCourse.Id, SemesterId = activeSem.Id, ExamStructureId = bp.Id, Title = "RE ENT402", ExamAttemptType = "RE", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)), ExamDistributionMode = ExamDistributionModes.SharedPerShift };
        var sStart = DateTime.UtcNow.Date.AddDays(3).AddHours(8);
        var shA = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = prepSession.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = sStart, EndTime = sStart.AddHours(1), OriginalStartTime = sStart, OriginalEndTime = sStart.AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var shB = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = prepSession.Id, ShiftName = "Ca 2", RoomLab = "R2", StartTime = sStart.AddHours(3), EndTime = sStart.AddHours(4), OriginalStartTime = sStart.AddHours(3), OriginalEndTime = sStart.AddHours(4), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        db.AddRange(rubric, qt, bp, sec, slot, q1, set1, esq1, prepSession, shA);
        await db.SaveChangesAsync();

        var flow = new ExamPreparationCommandHandler(db);
        (await flow.Handle(new(prepSession.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.Request, Request: new(1, DateTime.UtcNow.AddDays(2), null)), default)).IsSuccess.Should().BeTrue();
        (await flow.Handle(new(prepSession.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver, Delivery: new([set1.Id])), default)).IsSuccess.Should().BeTrue();
        var originalHandedAt = (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == prepSession.Id)).HandedOverAt;
        originalHandedAt.Should().NotBeNull();

        db.RealExamSessionShifts.Add(shB);
        await db.SaveChangesAsync();
        (await flow.Handle(new(prepSession.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.UpdateRequest, Request: new(2, DateTime.UtcNow.AddDays(2), null)), default)).IsSuccess.Should().BeTrue();
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == prepSession.Id)).HandedOverAt.Should().BeNull();

        db.RealExamSessionShifts.Remove(shB);
        await db.SaveChangesAsync();
        (await flow.Handle(new(prepSession.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.UpdateRequest, Request: new(1, DateTime.UtcNow.AddDays(2), null)), default)).IsSuccess.Should().BeTrue();
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == prepSession.Id)).HandedOverAt.Should().Be(originalHandedAt);

        // 3) Early Officer MarkAbsent (while attended ticket is AI_GRADED with multi-turn follow-up outage) + RecoveryGate block + Follow-up outage confirmation
        var shiftEndBoundary = DateTime.UtcNow.AddSeconds(-120);
        var gradeShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = prepSession.Id, ShiftName = "Ca Đã Thi", RoomLab = "R3", StartTime = shiftEndBoundary.AddHours(-2), EndTime = shiftEndBoundary, Status = ExamShiftWindow.Completed, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id };
        var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = prepSession.Id, StudentId = sv1.Id, ImportedBy = officer.Id };
        var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = prepSession.Id, StudentId = sv2.Id, ImportedBy = officer.Id };
        var tAttended = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = gradeShift.Id, StudentId = sv1.Id, CandidateId = cand1.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress, ResumeState = "HOLD", IsLocked = false, SubmittedAt = shiftEndBoundary.AddMinutes(-30) };
        var subRoot = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = tAttended.Id, ExamQuestionId = q1.Id, IsFollowUp = false, GradingStatus = "ai_graded", AiScore = 7.0m, TranscriptWhisper = "Root turn", FollowUpGenerationStatus = "COMPLETED", SubmittedAt = shiftEndBoundary.AddMinutes(-35) };
        var subFollowOutage = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = tAttended.Id, ExamQuestionId = q1.Id, IsFollowUp = true, FollowUpIndex = 1, GradingStatus = "ai_graded", AiScore = 6.0m, TranscriptWhisper = "Follow-up turn 1", FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError, IsSuspicious = true, SubmittedAt = shiftEndBoundary.AddMinutes(-30) };
        var tAbsent = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = gradeShift.Id, StudentId = sv2.Id, CandidateId = cand2.Id, SeatNumber = 2, Status = ExamTicketStatus.Scheduled, IsLocked = false };
        var openIncident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = tAttended.Id,
            Kind = "SESSION_INTERRUPTED",
            Status = "OPEN",
            DetectedAt = shiftEndBoundary.AddHours(-1),
            ReportedAt = shiftEndBoundary.AddHours(-1),
            Reason = "Thí sinh báo rớt mạng đang chờ Khảo thí duyệt khôi phục"
        };
        db.AddRange(gradeShift, cand1, cand2, tAttended, subRoot, subFollowOutage, tAbsent, openIncident);
        await db.SaveChangesAsync();

        var markAbsentHandler = new OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets.MarkAbsentTicketsCommandHandler(
            db, new FixedTimeProvider(new DateTimeOffset(shiftEndBoundary.AddSeconds(120), TimeSpan.Zero)));

        // Open recovery incident at exact Shift.EndTime + 120s blocks MarkAbsent!
        var blockedByRecovery = await markAbsentHandler.Handle(new(officer.Id, gradeShift.Id, "Vắng thi"), default);
        blockedByRecovery.IsSuccess.Should().BeFalse();

        // Once incident is denied/closed and ticket finishes AI grading, Officer calling MarkAbsent EARLY immediately seals tAbsent (IsLocked=true) while tAttended is still unlocked!
        openIncident.Status = "DENIED";
        tAttended.ResumeState = null;
        tAttended.Status = ExamTicketStatus.AiGraded;
        await db.SaveChangesAsync();

        var earlyAbsentOk = await markAbsentHandler.Handle(new(officer.Id, gradeShift.Id, "Vắng thi"), default);
        earlyAbsentOk.IsSuccess.Should().BeTrue(earlyAbsentOk.Error);
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == tAbsent.Id)).IsLocked.Should().BeTrue();
        (await db.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == gradeShift.Id)).GradingFinalizedAt.Should().BeNull();

        // Examiner overrides subRoot -> clears pending outage review on subFollowOutage too -> FinalizeShiftGrading & PublishGrades succeed!
        var overrideRoot = await new OverrideExamScoreCommandHandler(db)
            .Handle(new(examiner.Id, tAttended.Id, 8.0m, "Chấm xác nhận câu hội thoại nhiều lượt bị lỗi ở lượt phụ.", SubmissionId: subRoot.Id), default);
        overrideRoot.IsSuccess.Should().BeTrue(overrideRoot.Error);

        var finalizeOk = await new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommandHandler(db)
            .Handle(new(examiner.Id, gradeShift.Id), default);
        finalizeOk.IsSuccess.Should().BeTrue(finalizeOk.Error);

        var earlyBlocked = await new OralExamination.Application.Features.OfficialExams.Commands.PublishGrades.PublishGradesCommandHandler(db)
            .Handle(new(gradeShift.Id, officer.Id), default);
        earlyBlocked.IsSuccess.Should().BeFalse();
        earlyBlocked.Error.Should().Contain("EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED");

        var publishOk = await new OralExamination.Application.Features.OfficialExams.Commands.PublishGrades.PublishGradesCommandHandler(db)
            .Handle(new(gradeShift.Id, officer.Id, ConfirmEarlyPartialPublish: true), default);
        publishOk.IsSuccess.Should().BeTrue(publishOk.Error);
        publishOk.Value!.TotalPublished.Should().Be(2);
    }

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    // =========================================================================
    // KT-13: DepartmentHead Appeal Evidence Scoping & Query Parity
    // =========================================================================

    [Theory(DisplayName = "KT-13: DepartmentHead chấm phúc khảo theo câu chỉ nhận đúng bài nộp được khiếu nại trong MainSubmissions và thấy đơn kèm PaperStatus ở GetAppeals/GetAppealById")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task KT_13_DepartmentHeadAppealEvidenceScoping_AndQueryParity(bool scopeBySubmissionId)
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.kt13scope@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = "hd.kt13scope@fpt.edu.vn", FullName = "TBM SE", Role = UserRole.DepartmentHead, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.kt13scope@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var student1 = new User { Id = Guid.NewGuid(), Email = "sv1.kt13scope@fpt.edu.vn", StudentCode = "SE199701", FullName = "SV1", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv2.kt13scope@fpt.edu.vn", StudentCode = "SE199702", FullName = "SV2", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var rubric = BuildRubric(course.Id);
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = deptHead.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = deptHead.Id, Name = "BP 2Q", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qt.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q1 Appealed", Content = "Explain CQRS", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q2 Other", Content = "Explain Saga", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var set = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "KT13-SET",
            Status = ExamSetStatus.Official,
            IsActive = true,
            ExamSetQuestions =
            [
                new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot1.Id, ExamQuestionId = q1.Id, OrderIndex = 1 },
                new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot2.Id, ExamQuestionId = q2.Id, OrderIndex = 2 }
            ]
        };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE SWD392", ExamDate = new(2026, 12, 20) };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = deptHead.Id, HandedOverAt = DateTime.UtcNow.AddHours(-6) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-5), EndTime = DateTime.UtcNow.AddHours(-3), Status = ExamShiftWindow.Completed, ExaminerUserId = examiner.Id, GradingFinalizedAt = DateTime.UtcNow.AddHours(-2) };
        var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student1.Id, ImportedBy = officer.Id };
        var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student2.Id, ImportedBy = officer.Id };
        var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, CandidateId = cand1.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, SubmittedAt = DateTime.UtcNow.AddHours(-3.5), GradesPublishedAt = DateTime.UtcNow.AddHours(-1) };
        var ticketNoAnswers = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, CandidateId = cand2.Id, SessionSetId = sessionSet.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, IsLocked = true, SubmittedAt = DateTime.UtcNow.AddHours(-3.5), GradesPublishedAt = DateTime.UtcNow.AddHours(-1) };

        var sub1Key = $"official-exams/{session.Id}/{ticket1.Id}/q1.webm";
        var fu1Key = $"official-exams/{session.Id}/{ticket1.Id}/q1_fu1.webm";
        var sub2Key = $"official-exams/{session.Id}/{ticket1.Id}/q2.webm";
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket1.Id, ExamQuestionId = q1.Id, AudioObjectKey = sub1Key, AudioR2Url = sub1Key, GradingStatus = "audited", AiScore = 6.0m, FinalScore = 6.0m, TranscriptWhisper = "Q1 answer", RecordingCount = 1, SubmittedAt = DateTime.UtcNow.AddHours(-3.6) };
        var fu1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket1.Id, ParentSubmissionId = sub1.Id, ExamQuestionId = q1.Id, IsFollowUp = true, FollowUpIndex = 1, FollowUpPrompt = "Follow-up Q1", AudioObjectKey = fu1Key, AudioR2Url = fu1Key, GradingStatus = "audited", AiScore = 6.5m, FinalScore = 6.5m, TranscriptWhisper = "FU1 answer", RecordingCount = 1, SubmittedAt = DateTime.UtcNow.AddHours(-3.55) };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket1.Id, ExamQuestionId = q2.Id, AudioObjectKey = sub2Key, AudioR2Url = sub2Key, GradingStatus = "audited", AiScore = 8.0m, FinalScore = 8.0m, TranscriptWhisper = "Q2 answer", RecordingCount = 1, SubmittedAt = DateTime.UtcNow.AddHours(-3.5) };

        var appealScoped = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket1.Id,
            SubmissionId = scopeBySubmissionId ? sub1.Id : null,
            TargetQuestionId = scopeBySubmissionId ? null : q1.Id,
            StudentId = student1.Id,
            SessionId = session.Id,
            OriginalScore = 7.0m,
            Reason = "Em xin phúc khảo lại câu 1.",
            Status = AppealStatus.AssignedToLecturer,
            AssignedTo = deptHead.Id
        };
        var appealBlankPaper = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticketNoAnswers.Id,
            StudentId = student2.Id,
            SessionId = session.Id,
            OriginalScore = 0.0m,
            Reason = "Em xin kiểm tra lại bài thi không có dữ liệu trả lời.",
            Status = AppealStatus.AssignedToLecturer,
            AssignedTo = deptHead.Id
        };

        db.AddRange(officer, deptHead, examiner, student1, student2, sem, course, rubric, qt, structure, sec, slot1, slot2, q1, q2, set, session, sessionSet, shift, cand1, cand2, ticket1, ticketNoAnswers, sub1, fu1, sub2, appealScoped, appealBlankPaper);
        await db.SaveChangesAsync();

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan _, CancellationToken _) => new StoragePresignedDownloadResult($"https://cdn.test/{key}", key, DateTime.UtcNow.AddMinutes(15)));

        var evidenceRes = await new OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence.GetAppealEvidenceQueryHandler(db, storageMock.Object)
            .Handle(new(appealScoped.Id, deptHead.Id), default);
        evidenceRes.IsSuccess.Should().BeTrue(evidenceRes.Error);
        var ev = evidenceRes.Value!;
        ev.MainSubmissions.Should().ContainSingle();
        ev.MainSubmissions!.Single().SubmissionId.Should().Be(sub1.Id);
        ev.MainSubmissions!.Single().ExamQuestionId.Should().Be(q1.Id);
        ev.MainSubmissions.Should().NotContain(m => m.SubmissionId == sub2.Id || m.ExamQuestionId == q2.Id);
        ev.FollowUpItems.Should().ContainSingle(f => f.SubmissionId == fu1.Id);
        ev.QuestionId.Should().Be(q1.Id);
        storageMock.Verify(s => s.CreatePresignedDownloadUrlAsync(sub2Key, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()), Times.Never);

        var listRes = await new OralExamination.Application.Features.Appeals.Queries.GetAppeals.GetAppealsQueryHandler(db)
            .Handle(new(RequesterId: deptHead.Id, RequesterRole: UserRole.DepartmentHead), default);
        listRes.IsSuccess.Should().BeTrue(listRes.Error);
        listRes.Value.Should().HaveCount(2);
        listRes.Value!.Single(a => a.Id == appealScoped.Id).AssignedTo.Should().Be(deptHead.Id);
        listRes.Value!.Single(a => a.Id == appealBlankPaper.Id).PaperStatus.Should().Be("NO_ANSWERS");

        var byIdRes = await new OralExamination.Application.Features.Appeals.Queries.GetAppealById.GetAppealByIdQueryHandler(db)
            .Handle(new(appealBlankPaper.Id, deptHead.Id, UserRole.DepartmentHead), default);
        byIdRes.IsSuccess.Should().BeTrue(byIdRes.Error);
        byIdRes.Value!.Id.Should().Be(appealBlankPaper.Id);
        byIdRes.Value.AssignedTo.Should().Be(deptHead.Id);
        byIdRes.Value.PaperStatus.Should().Be("NO_ANSWERS");
    }

    // =========================================================================
    // KT-01 & KT-02: Distribute, Shift Status, Assignments & ExamSet Guards
    // =========================================================================

    [Theory(DisplayName = "KT-01 & KT-02: DistributeShiftTickets chặn SESSION_CONCLUDED_OR_CANCELLED trên kỳ thi đã kết thúc/hủy và SEMESTER_CLOSED_OR_ENDED trên học kỳ đã đóng/quá hạn")]
    [InlineData("concluded", true, false, "SESSION_CONCLUDED_OR_CANCELLED")]
    [InlineData("cancelled", true, false, "SESSION_CONCLUDED_OR_CANCELLED")]
    [InlineData("scheduled", false, false, "SEMESTER_CLOSED_OR_ENDED")]
    [InlineData("scheduled", true, true, "SEMESTER_CLOSED_OR_ENDED")]
    public async Task KT_01_KT_02_DistributeShiftTickets_EnforcesSessionAndSemesterGuards(
        string sessionStatus,
        bool semesterIsActive,
        bool semesterPastEndDate,
        string expectedErrorCode)
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.dist@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.dist@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.dist@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.dist@fpt.edu.vn", StudentCode = "SE199711", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var endDate = semesterPastEndDate
            ? DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-2))
            : DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-60)), EndDate = endDate, IsActive = semesterIsActive };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE SWD", Status = sessionStatus, ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(1)) };
        var start = DateTime.UtcNow.AddHours(2);
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = start, EndTime = start.AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.AddRange(officer, proctor, examiner, student, sem, course, session, shift, cand, ticket);
        await db.SaveChangesAsync();

        var res = await new OralExamination.Application.Features.OfficialExams.Commands.DistributeShiftTickets.DistributeShiftTicketsCommandHandler(db)
            .Handle(new(officer.Id, UserRole.ExaminationOfficer, shift.Id), default);
        res.IsSuccess.Should().BeFalse();
        res.Error.Should().Contain(expectedErrorCode);
    }

    [Fact(DisplayName = "KT-01 & KT-02: UpdateExamShiftStatus chặn InProgress & Cancelled khi kỳ thi kết thúc/hủy hoặc kỳ đóng/quá hạn, nhưng GIỮ MỞ chuyển Completed trên học kỳ đã đóng/quá hạn")]
    public async Task KT_01_KT_02_UpdateExamShiftStatus_BlocksInProgressAndCancelled_WhileKeepingCompletedUnblockedOnClosedOrEndedSemester()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.status@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.status@fpt.edu.vn", FullName = "Pr", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.status@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var concludedSem = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "SP27", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)), IsActive = true };
        var closedSem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-60)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(10)), IsActive = false };
        var endedSem = new Semester { Id = Guid.NewGuid(), Code = "SU26", Name = "SU26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-90)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-2)), IsActive = true };
        var courseConcluded = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = concludedSem.Id, IsActive = true };
        var courseClosed = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = closedSem.Id, IsActive = true };
        var courseEnded = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", SemesterId = endedSem.Id, IsActive = true };

        var sessionConcluded = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseConcluded.Id, SemesterId = concludedSem.Id, Title = "FE Concluded", Status = "concluded", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
        var sessionClosed = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseClosed.Id, SemesterId = closedSem.Id, Title = "FE ClosedSem", Status = "scheduled", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
        var sessionEnded = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseEnded.Id, SemesterId = endedSem.Id, Title = "FE EndedSem", Status = "scheduled", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };

        var futureStart = DateTime.UtcNow.AddMinutes(5);
        var shConcluded = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionConcluded.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = futureStart, EndTime = futureStart.AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var shClosedSched = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionClosed.Id, ShiftName = "Ca 1", RoomLab = "L2", StartTime = futureStart, EndTime = futureStart.AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var shClosedInProgress = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionClosed.Id, ShiftName = "Ca 2", RoomLab = "L3", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-10), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var shEndedSched = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionEnded.Id, ShiftName = "Ca 1", RoomLab = "L4", StartTime = futureStart, EndTime = futureStart.AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var shEndedInProgress = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionEnded.Id, ShiftName = "Ca 2", RoomLab = "L5", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-10), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.InProgress, IsExamPublished = true };

        db.AddRange(officer, proctor, examiner, concludedSem, closedSem, endedSem, courseConcluded, courseClosed, courseEnded, sessionConcluded, sessionClosed, sessionEnded, shConcluded, shClosedSched, shClosedInProgress, shEndedSched, shEndedInProgress);
        await db.SaveChangesAsync();

        var handler = new OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus.UpdateExamShiftStatusCommandHandler(db);

        var startConcluded = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer, shConcluded.Id, ExamShiftWindow.InProgress), default);
        startConcluded.IsSuccess.Should().BeFalse();
        startConcluded.Error.Should().Contain("SESSION_CONCLUDED_OR_CANCELLED");

        var cancelConcluded = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer, shConcluded.Id, ExamShiftWindow.Cancelled, "Hủy ca"), default);
        cancelConcluded.IsSuccess.Should().BeFalse();
        cancelConcluded.Error.Should().Contain("SESSION_CONCLUDED_OR_CANCELLED");

        var startClosed = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer, shClosedSched.Id, ExamShiftWindow.InProgress), default);
        startClosed.IsSuccess.Should().BeFalse();
        startClosed.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        var cancelClosed = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer, shClosedSched.Id, ExamShiftWindow.Cancelled, "Hủy ca"), default);
        cancelClosed.IsSuccess.Should().BeFalse();
        cancelClosed.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        var startEnded = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer, shEndedSched.Id, ExamShiftWindow.InProgress), default);
        startEnded.IsSuccess.Should().BeFalse();
        startEnded.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        var cancelEnded = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer, shEndedSched.Id, ExamShiftWindow.Cancelled, "Hủy ca"), default);
        cancelEnded.IsSuccess.Should().BeFalse();
        cancelEnded.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");

        var completeClosed = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer, shClosedInProgress.Id, ExamShiftWindow.Completed), default);
        completeClosed.IsSuccess.Should().BeTrue(completeClosed.Error);
        completeClosed.Value!.Status.Should().Be(ExamShiftWindow.Completed);

        var completeEnded = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer, shEndedInProgress.Id, ExamShiftWindow.Completed), default);
        completeEnded.IsSuccess.Should().BeTrue(completeEnded.Error);
        completeEnded.Value!.Status.Should().Be(ExamShiftWindow.Completed);
    }

    [Theory(DisplayName = "KT-01 & KT-02: CreateCourseAuthoringAssignments, ExamPreparationWorkflow (UpdateAssignment/DeleteAssignment) & CreateExamSet chặn SESSION_CONCLUDED_OR_CANCELLED / SEMESTER_CLOSED_OR_ENDED")]
    [InlineData("concluded", true, false, "SESSION_CONCLUDED_OR_CANCELLED")]
    [InlineData("cancelled", true, false, "SESSION_CONCLUDED_OR_CANCELLED")]
    [InlineData("scheduled", false, false, "SEMESTER_CLOSED_OR_ENDED")]
    [InlineData("scheduled", true, true, "SEMESTER_CLOSED_OR_ENDED")]
    public async Task KT_01_KT_02_AuthoringAssignmentsWorkflowAndCreateExamSet_EnforceSessionAndSemesterGuards(
        string sessionStatus,
        bool semesterIsActive,
        bool semesterPastEndDate,
        string expectedErrorCode)
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.prepguard@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "hd.prepguard@fpt.edu.vn", FullName = "HD", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec.prepguard@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var endDate = semesterPastEndDate
            ? DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-2))
            : DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-60)), EndDate = endDate, IsActive = semesterIsActive };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 30, IsActive = true };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "P1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };
        var q = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, SubmittedBy = lec.Id, Title = "Q1", Content = "Explain", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "FE SWD",
            Status = sessionStatus,
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)),
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(5),
            RequiredSetCount = 1
        };
        var assignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SessionId = session.Id,
            StructureId = structure.Id,
            LecturerId = lec.Id,
            AssignedBy = head.Id,
            SetCount = 1,
            Deadline = DateTime.UtcNow.AddDays(3)
        };
        db.AddRange(officer, head, lec, sem, course, qt, rubric, structure, sec, slot, q, session, assignment,
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        var createAssignRes = await new OralExamination.Application.Features.OfficialExams.ExamSetBank.CreateCourseAuthoringAssignmentsCommandHandler(db)
            .Handle(new(course.Id, new OralExamination.Application.Features.OfficialExams.ExamSetBank.CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = structure.Id,
                SessionId = session.Id,
                Lecturers = [new ExamAuthorAllocation(lec.Id, 1)],
                Deadline = DateTime.UtcNow.AddDays(3)
            }, head.Id, UserRole.DepartmentHead), default);
        createAssignRes.IsSuccess.Should().BeFalse();
        createAssignRes.Error.Should().Contain(expectedErrorCode);

        var prepHandler = new ExamPreparationCommandHandler(db);
        var updateAssignRes = await prepHandler.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(2, DateTime.UtcNow.AddDays(4))), default);
        updateAssignRes.IsSuccess.Should().BeFalse();
        updateAssignRes.Error.Should().Contain(expectedErrorCode);

        var deleteAssignRes = await prepHandler.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.DeleteAssignment), default);
        deleteAssignRes.IsSuccess.Should().BeFalse();
        deleteAssignRes.Error.Should().Contain(expectedErrorCode);

        var createSetWithSessionRes = await new CreateExamSetCommandHandler(db)
            .Handle(new CreateExamSetCommand(structure.Id, course.Id, session.Id, "SET-SESS", [q.Id], lec.Id, UserRole.Lecturer), default);
        createSetWithSessionRes.IsSuccess.Should().BeFalse();
        createSetWithSessionRes.Error.Should().Contain(expectedErrorCode);

        var createSetWithAssignmentRes = await new CreateExamSetCommandHandler(db)
            .Handle(new CreateExamSetCommand(structure.Id, course.Id, null, "SET-ASSG", [q.Id], lec.Id, UserRole.Lecturer, assignment.Id), default);
        createSetWithAssignmentRes.IsSuccess.Should().BeFalse();
        createSetWithAssignmentRes.Error.Should().Contain(expectedErrorCode);
    }

    // =========================================================================
    // P1-5: GetExamPreparation BufferWarning
    // =========================================================================

    [Theory(DisplayName = "P1-5: GetExamPreparation trả BufferWarning khi thời lượng ca thi < tổng thời lượng Khung đề + 15 phút, và null khi >= +15 phút")]
    [InlineData(40, true, true)]
    [InlineData(55, false, true)]
    [InlineData(60, false, false)]
    public async Task P1_5_GetExamPreparation_ReturnsBufferWarning_WhenShiftDurationBelowBlueprintPlus15(
        int shiftMinutes,
        bool expectDurationMismatch,
        bool expectBufferWarning)
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.prepwarn@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "hd.prepwarn@fpt.edu.vn", FullName = "HD", Role = UserRole.DepartmentHead, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var bp = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP 45m", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 45, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = bp.Id,
            Title = "FE ENT401",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)),
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(2),
            RequiredSetCount = 1
        };
        var start = DateTime.UtcNow.Date.AddDays(3).AddHours(8);
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = start, EndTime = start.AddMinutes(shiftMinutes), OriginalStartTime = start, OriginalEndTime = start.AddMinutes(shiftMinutes), Status = ExamShiftWindow.Scheduled };
        db.AddRange(officer, head, sem, course, bp, session, shift);
        await db.SaveChangesAsync();

        var res = await new GetExamPreparationQueryHandler(db)
            .Handle(new(session.Id, officer.Id, UserRole.ExaminationOfficer), default);
        res.IsSuccess.Should().BeTrue(res.Error);

        using var doc = System.Text.Json.JsonDocument.Parse(System.Text.Json.JsonSerializer.Serialize(res.Value));
        var item = doc.RootElement.EnumerateArray().Single();
        item.GetProperty("HasShiftDurationMismatch").GetBoolean().Should().Be(expectDurationMismatch);
        var warningEl = item.GetProperty("BufferWarning");
        if (expectBufferWarning)
        {
            warningEl.ValueKind.Should().Be(System.Text.Json.JsonValueKind.String);
            warningEl.GetString().Should().NotBeNullOrWhiteSpace();
        }
        else
        {
            warningEl.ValueKind.Should().Be(System.Text.Json.JsonValueKind.Null);
        }
    }

    // =========================================================================
    // P1-6: AuditFollowUpEvidenceItemDto Metadata
    // =========================================================================

    [Fact(DisplayName = "P1-6: AuditFollowUpEvidenceItemDto mang đủ GradingStatus, FollowUpGenerationStatus, GradingFailureCode (lọc sạch raw exception), IsSuspicious và SuspiciousReason khi lượt phụ lỗi SKIPPED_SYSTEM_ERROR")]
    public async Task P1_6_AuditFollowUpEvidenceItemDto_CarriesFailureMetadata_OnSkippedSystemError()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.fup16@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.fup16@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.fup16@fpt.edu.vn", StudentCode = "SE199721", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "ENT", SemesterId = sem.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, IsActive = true, CreatedBy = officer.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var q = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "RP Q", Content = "Roleplay prompt", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "FUP16-SET", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = q.Id, OrderIndex = 1 }] };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE ENT", ExamDate = new(2026, 12, 20) };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow.AddHours(-2) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = ExamShiftWindow.Completed, ExaminerUserId = examiner.Id };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted, SubmittedAt = DateTime.UtcNow.AddMinutes(-15) };

        var subMain = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q.Id, GradingStatus = "ai_graded", AiScore = 7.5m, TranscriptWhisper = "Main turn", FollowUpGenerationStatus = "COMPLETED", SubmittedAt = DateTime.UtcNow.AddMinutes(-18) };
        var subFuSafe = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ParentSubmissionId = subMain.Id,
            ExamQuestionId = q.Id,
            IsFollowUp = true,
            FollowUpIndex = 1,
            FollowUpPrompt = "Why did you pick that?",
            GradingStatus = "failed",
            FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError,
            IsSuspicious = true,
            SuspiciousReason = $"[LỖI AI HỆ THỐNG: Lượt phụ 1 mất kết nối dịch vụ hội thoại] | {PronunciationAssessmentStatuses.NoSpeechMarker}",
            SubmittedAt = DateTime.UtcNow.AddMinutes(-16)
        };
        var jobFuSafe = new GradingJob { Id = Guid.NewGuid(), SubmissionId = subFuSafe.Id, Status = "failed", LastError = "AI_ROLEPLAY_TURN_AUDIO_MISSING" };
        var subFuRawErr = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ParentSubmissionId = subMain.Id,
            ExamQuestionId = q.Id,
            IsFollowUp = true,
            FollowUpIndex = 2,
            FollowUpPrompt = "Can you clarify?",
            GradingStatus = "failed",
            FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError,
            IsSuspicious = true,
            SuspiciousReason = "[LỖI AI HỆ THỐNG: Lượt phụ 2 không phản hồi]",
            SubmittedAt = DateTime.UtcNow.AddMinutes(-15)
        };
        var jobFuRawErr = new GradingJob { Id = Guid.NewGuid(), SubmissionId = subFuRawErr.Id, Status = "failed", LastError = "System.InvalidOperationException: raw socket trace at line 99" };

        db.AddRange(officer, examiner, student, sem, course, qt, rubric, structure, q, set, session, sessionSet, shift, cand, ticket, subMain, subFuSafe, jobFuSafe, subFuRawErr, jobFuRawErr);
        await db.SaveChangesAsync();

        var evidenceRes = await new GetAuditEvidenceQueryHandler(db).Handle(new GetAuditEvidenceQuery(shift.Id, officer.Id), default);
        evidenceRes.IsSuccess.Should().BeTrue(evidenceRes.Error);

        var ev = evidenceRes.Value!.Single();
        ev.FollowUpItems.Should().HaveCount(2);

        var fu1 = ev.FollowUpItems!.Single(f => f.SubmissionId == subFuSafe.Id);
        fu1.GradingStatus.Should().Be("failed");
        fu1.FollowUpGenerationStatus.Should().Be(OfficialExamRules.FollowUpStatusSkippedSystemError);
        fu1.GradingFailureCode.Should().Be("AI_ROLEPLAY_TURN_AUDIO_MISSING");
        fu1.IsSuspicious.Should().BeTrue();
        fu1.SuspiciousReason.Should().Be("[LỖI AI HỆ THỐNG: Lượt phụ 1 mất kết nối dịch vụ hội thoại]");

        var fu2 = ev.FollowUpItems!.Single(f => f.SubmissionId == subFuRawErr.Id);
        fu2.GradingStatus.Should().Be("failed");
        fu2.FollowUpGenerationStatus.Should().Be(OfficialExamRules.FollowUpStatusSkippedSystemError);
        fu2.GradingFailureCode.Should().BeNull();
        fu2.IsSuspicious.Should().BeTrue();
        fu2.SuspiciousReason.Should().Be("[LỖI AI HỆ THỐNG: Lượt phụ 2 không phản hồi]");
    }

    // =========================================================================
    // KT-10: GetShiftOverview Parity (CompensatedSeconds & EO Absent Sealing)
    // =========================================================================

    [Fact(DisplayName = "KT-10: GetShiftOverview tính isEnded theo CompensatedSeconds và cho phép ExaminationOfficer chốt khóa vé vắng ngay cả khi vé dự thi khác chưa khóa")]
    public async Task KT_10_GetShiftOverview_RespectsCompensatedSeconds_AndAllowsOfficerSealAbsentWithUnlockedNonAbsentTickets()
    {
        await using var db = CreateDb();
        var t0 = new DateTime(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc);
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.kt10ov@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.kt10ov@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var sv1 = new User { Id = Guid.NewGuid(), Email = "sv1.kt10ov@fpt.edu.vn", StudentCode = "SE199731", FullName = "SV1", Role = UserRole.Student, IsActive = true };
        var sv2 = new User { Id = Guid.NewGuid(), Email = "sv2.kt10ov@fpt.edu.vn", StudentCode = "SE199732", FullName = "SV2", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, IsActive = true };
        var rubric = BuildRubric(course.Id);
        var q = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, SubmittedBy = examiner.Id, Title = "Q1", Content = "Q1", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE SWD", ExamDate = new(2026, 12, 20) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = t0.AddHours(-1), EndTime = t0, Status = ExamShiftWindow.InProgress, ExaminerUserId = examiner.Id, IsExamPublished = true };
        var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv1.Id, ImportedBy = officer.Id };
        var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv2.Id, ImportedBy = officer.Id };

        // Ticket 1 has +600s compensated time (ExamDeadlineUtc = t0 + 10m; +2m grace = t0 + 12m) and is NOT locked yet!
        var tCompensatedUnlocked = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = sv1.Id,
            CandidateId = c1.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            IsLocked = false,
            CompensatedSeconds = 600,
            ExamDeadlineUtc = t0.AddSeconds(600),
            SubmittedAt = t0.AddMinutes(5)
        };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = tCompensatedUnlocked.Id, ExamQuestionId = q.Id, GradingStatus = "ai_graded", AiScore = 8.0m, TranscriptWhisper = "Good answer", SubmittedAt = t0.AddMinutes(5) };

        // Ticket 2 is already marked [ABSENT] but NOT locked yet
        var tAbsentUnlocked = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = sv2.Id,
            CandidateId = c2.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Submitted,
            IsLocked = false
        };
        var absentAudit = new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = tAbsentUnlocked.Id,
            LecturerId = officer.Id,
            OriginalAiScore = 0.0m,
            AuditedScore = 0.0m,
            OverrideReason = "[ABSENT] Vắng thi",
            IsLocked = false
        };

        db.AddRange(officer, examiner, sv1, sv2, sem, course, rubric, q, session, shift, c1, c2, tCompensatedUnlocked, sub1, tAbsentUnlocked, absentAudit);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        // 1) Gói 2: Shift.EndTime là trần cứng (kể cả khi CompensatedSeconds = 600), nên tại t0 + 1m (trong 2 phút ân hạn) ca chưa kết thúc -> CanMarkAbsent == false
        var beforeGraceEnd = new OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview.GetShiftOverviewQueryHandler(
                db, new FixedTimeProvider(new DateTimeOffset(t0.AddMinutes(1), TimeSpan.Zero)))
            .Handle(new(shift.Id, officer.Id, UserRole.ExaminationOfficer), default);
        var ovBefore = await beforeGraceEnd;
        ovBefore.IsSuccess.Should().BeTrue(ovBefore.Error);
        ovBefore.Value!.Summary.CanMarkAbsent.Should().BeFalse();

        // 2) Tại t0 + 3m (đã qua Shift.EndTime + 2m grace): ca đã kết thúc -> EO có thể chốt khóa vé vắng kể cả khi tCompensatedUnlocked.IsLocked == false!
        var afterShiftGraceEo = await new OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview.GetShiftOverviewQueryHandler(
                db, new FixedTimeProvider(new DateTimeOffset(t0.AddMinutes(3), TimeSpan.Zero)))
            .Handle(new(shift.Id, officer.Id, UserRole.ExaminationOfficer), default);
        afterShiftGraceEo.IsSuccess.Should().BeTrue(afterShiftGraceEo.Error);
        afterShiftGraceEo.Value!.Summary.CanMarkAbsent.Should().BeTrue();

        // Contrast: Lecturer cannot seal existing unlocked absent ticket until non-absent tickets are locked or shift grading is finalized
        var afterCompensatedEndLec = await new OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview.GetShiftOverviewQueryHandler(
                db, new FixedTimeProvider(new DateTimeOffset(t0.AddMinutes(13), TimeSpan.Zero)))
            .Handle(new(shift.Id, examiner.Id, UserRole.Lecturer), default);
        afterCompensatedEndLec.IsSuccess.Should().BeTrue(afterCompensatedEndLec.Error);
        afterCompensatedEndLec.Value!.Summary.CanMarkAbsent.Should().BeFalse();
    }
}
