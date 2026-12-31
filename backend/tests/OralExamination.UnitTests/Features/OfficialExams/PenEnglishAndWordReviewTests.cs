using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using OralExamination.API.Workers;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class PenEnglishAndWordReviewTests
{
    private const string BoundDeviceId = "BYOD-PEN-DEVICE-0001";

    // =========================================================================
    // #1: SpeechCourseLanguage.UsesEnglishStt regex ^(ENT|PEN)[0-9]*$
    // =========================================================================

    [Theory]
    [InlineData("SE", "ENTERPRISE101", false)]
    [InlineData("SE", "ENT12", false)]
    [InlineData("SE", "SWD392", false)]
    [InlineData("SE", "ENG101", true)]
    [InlineData("ENT27", "COM101", true)]
    [InlineData("PEN27", "COM101", true)]
    [InlineData("ENG", "COM101", true)]
    public void CourseLanguageMatchesDistributionAndSpeech(string program, string course, bool english)
    {
        ExamDistributionModes.Resolve(program, course).Should().Be(
            english ? ExamDistributionModes.SharedPerShift : ExamDistributionModes.UniquePerStudent);
        SpeechCourseLanguage.UsesEnglishStt(program, course).Should().Be(english);
        SpeechCourseLanguage.IsEnglishAcademicCourse(program, course).Should().Be(english);
        FollowUpPromptBuilder.IsEnglishCourse(course, academicProgramCode: program).Should().Be(english);
    }

    [Theory]
    [InlineData("ENT", true)]
    [InlineData("ent", true)]
    [InlineData("ENT27", true)]
    [InlineData("PEN", true)]
    [InlineData("pen", true)]
    [InlineData("PEN27", true)]
    [InlineData("  PEN401  ", true)]
    [InlineData("SE", false)]
    [InlineData("SE27", false)]
    [InlineData("PRN222", false)]
    [InlineData("ENT_SE", false)]
    [InlineData("PENX", false)]
    [InlineData("", false)]
    [InlineData("   ", false)]
    [InlineData(null, false)]
    public void SpeechCourseLanguage_UsesEnglishStt_MatchesEntAndPenPrograms(string? programCode, bool expected)
    {
        SpeechCourseLanguage.UsesEnglishStt(programCode).Should().Be(expected);
    }

    // =========================================================================
    // #2: AzureSpeechOptions default ["ENT","PEN"] & FollowUpPromptBuilder.IsEnglishCourse
    // =========================================================================

    [Fact]
    public void AzureSpeechOptions_DefaultsIncludeEntAndPen_AndServiceEnablesPenCourses()
    {
        var opts = new AzureSpeechOptions
        {
            Enabled = true,
            SubscriptionKey = "test-subscription-key",
            Region = "eastasia"
        };

        opts.EnabledCoursePrefixes.Should().Equal("ENT", "PEN");

        using var svc = new AzurePronunciationAssessmentService(Options.Create(opts));
        svc.IsEnabledForCourse("ENT303").Should().BeTrue();
        svc.IsEnabledForCourse("PEN401").Should().BeTrue();
        svc.IsEnabledForCourse("pen101").Should().BeTrue();
        svc.IsEnabledForCourse("PRN222").Should().BeFalse();
    }

    [Theory]
    [InlineData("ENT303", true)]
    [InlineData("PEN401", true)]
    [InlineData("pen201", true)]
    [InlineData("ENG102", true)]
    [InlineData("PRN222", false)]
    [InlineData("SWP391", false)]
    public void FollowUpPromptBuilder_IsEnglishCourse_RecognizesEntPenEngOnly(string courseCode, bool expected)
    {
        FollowUpPromptBuilder.IsEnglishCourse(courseCode).Should().Be(expected);

        var course = new Course
        {
            Code = courseCode,
            Name = courseCode,
            AcademicProgram = new AcademicProgram { Code = courseCode.StartsWith("PEN", StringComparison.OrdinalIgnoreCase) ? "PEN27" : "SE" }
        };
        LivePracticeConfigHelper.IsEnglishCourse(course).Should().Be(expected);
    }

    // =========================================================================
    // #3: PronunciationAssessmentStatuses (5 states) & AuditEvidence DTO
    // =========================================================================

    [Fact]
    public void PronunciationAssessmentStatuses_Resolve_DistinguishesAllFiveStates()
    {
        // 1. AVAILABLE
        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: true,
            serviceEnabledForCourse: false,
            slotEligible: false,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: "customs").Should().Be(PronunciationAssessmentStatuses.Available);

        // 2. NOT_ENABLED (disabled service or ineligible slot)
        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: false,
            slotEligible: true,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: "customs").Should().Be(PronunciationAssessmentStatuses.NotEnabled);

        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: false,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: "customs").Should().Be(PronunciationAssessmentStatuses.NotEnabled);

        // 3. PENDING (in-flight job or submission)
        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: true,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "processing",
            gradingStatus: "transcribing",
            transcript: null).Should().Be(PronunciationAssessmentStatuses.Pending);

        // 4. NO_SPEECH (no audio or empty transcript when completed)
        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: true,
            hasAudio: false,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: null).Should().Be(PronunciationAssessmentStatuses.NoSpeech);

        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: true,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: "   ").Should().Be(PronunciationAssessmentStatuses.NoSpeech);

        // 5. SERVICE_ERROR (has audio, enabled, job done with transcript, or failed, but no PA row)
        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: true,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: "customs").Should().Be(PronunciationAssessmentStatuses.ServiceError);

        // Part 1 ORAL_CLOZE_READ_ALOUD is eligible even under TRANSCRIPT_RUBRIC
        PronunciationAssessmentStatuses.IsSlotEligible(SlotGradingMode.TranscriptRubric, QuestionArchetype.OralClozeReadAloud)
            .Should().BeTrue();
        PronunciationAssessmentStatuses.IsSlotEligible(SlotGradingMode.TranscriptRubric, QuestionArchetype.OralStandard)
            .Should().BeFalse();
    }

    [Fact]
    public async Task GetAuditEvidenceQueryHandler_PopulatesAllFivePronunciationAssessmentStatuses()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"pen-audit-pa-status-{Guid.NewGuid():N}")
            .Options;

        await using var db = new OralExamDbContext(options);
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fpt.edu.vn", FullName = "SV", StudentCode = "SE190001", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN27", Name = "PEN", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", AcademicProgramId = program.Id, AcademicProgram = program, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(-1)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(3)), IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R1", TotalMaxScore = 10m };
        var qTypeCloze = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, CreatedBy = officer.Id };
        var qTypeStd = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STANDARD", Name = "Standard", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = officer.Id };

        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "PEN401 Official", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 10 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10 };
        var slotCloze = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qTypeCloze.Id, MaxPoints = 5m, GradingMode = SlotGradingMode.TranscriptRubric, InputMode = ExamInputMode.VoiceOnly };
        var slotStd = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qTypeStd.Id, MaxPoints = 5m, GradingMode = SlotGradingMode.TranscriptRubric, InputMode = ExamInputMode.VoiceOnly };

        var qCloze = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qTypeCloze.Id, RubricId = rubric.Id, Title = "Part 1 Words", Content = "Read aloud", ApprovalStatus = "APPROVED" };
        var itemAvail = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qCloze.Id, OrderIndex = 1, PromptText = "customs", InternalWeight = 1m };
        var itemPending = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qCloze.Id, OrderIndex = 2, PromptText = "nature", InternalWeight = 1m };
        var itemNoSpeech = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qCloze.Id, OrderIndex = 3, PromptText = "weather", InternalWeight = 1m };
        var itemError = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qCloze.Id, OrderIndex = 4, PromptText = "respect", InternalWeight = 1m };
        var itemMissing = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qCloze.Id, OrderIndex = 5, PromptText = "culture", InternalWeight = 1m };
        var qStd = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qTypeStd.Id, RubricId = rubric.Id, Title = "Part 2", Content = "Explain", ApprovalStatus = "APPROVED" };

        var examSet = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "PEN-SET-1", Status = ExamSetStatus.Official };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = slotCloze.Id, ExamQuestionId = qCloze.Id, OrderIndex = 1 };
        var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = slotStd.Id, ExamQuestionId = qStd.Id, OrderIndex = 2 };

        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "PEN401 FE", Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R101", StartTime = DateTime.UtcNow.AddMinutes(-30), EndTime = DateTime.UtcNow.AddMinutes(30), Status = "in_progress" };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded, SubmittedAt = DateTime.UtcNow.AddMinutes(-5) };

        var subAvail = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qCloze.Id, QuestionItemId = itemAvail.Id, AudioObjectKey = "official-exams/s/t/1.webm", TranscriptWhisper = "customs", GradingStatus = "ai_graded", AiScore = 10m, SubmittedAt = DateTime.UtcNow.AddMinutes(-10) };
        var paRow = new PronunciationAssessment { Id = Guid.NewGuid(), ExamSubmissionId = subAvail.Id, AccuracyScore = 92m, FluencyScore = 90m, PronunciationScore = 91m, WordDetailsJson = "[]" };

        var subPending = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qCloze.Id, QuestionItemId = itemPending.Id, AudioObjectKey = "official-exams/s/t/2.webm", GradingStatus = "pending", SubmittedAt = DateTime.UtcNow.AddMinutes(-9) };
        var jobPending = new GradingJob { Id = Guid.NewGuid(), SubmissionId = subPending.Id, Status = "processing" };

        var subNoSpeech = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qCloze.Id, QuestionItemId = itemNoSpeech.Id, AudioObjectKey = "official-exams/s/t/3.webm", TranscriptWhisper = "", GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-8) };
        var subError = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qCloze.Id, QuestionItemId = itemError.Id, AudioObjectKey = "official-exams/s/t/4.webm", TranscriptWhisper = "respect", GradingStatus = "ai_graded", AiScore = 10m, SubmittedAt = DateTime.UtcNow.AddMinutes(-7) };
        var subNotEnabled = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qStd.Id, AudioObjectKey = "official-exams/s/t/5.webm", TranscriptWhisper = "Some answer", GradingStatus = "ai_graded", AiScore = 8m, SubmittedAt = DateTime.UtcNow.AddMinutes(-6) };

        db.AddRange(officer, student, program, course, semester, rubric, qTypeCloze, qTypeStd, structure, section, slotCloze, slotStd,
            qCloze, itemAvail, itemPending, itemNoSpeech, itemError, itemMissing, qStd,
            examSet, esq1, esq2, session, sessionSet, shift, candidate, ticket,
            subAvail, paRow, subPending, jobPending, subNoSpeech, subError, subNotEnabled);
        await db.SaveChangesAsync();

        var paMock = new Mock<IPronunciationAssessmentService>();
        paMock.Setup(p => p.IsEnabledForCourse("PEN401")).Returns(true);

        var handler = new GetAuditEvidenceQueryHandler(db, storageService: null, pronunciationService: paMock.Object);
        var result = await handler.Handle(new GetAuditEvidenceQuery(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        var evidence = result.Value.Should().ContainSingle().Subject;
        evidence.MainSubmissions.Should().NotBeNull();

        evidence.MainSubmissions!.Single(s => s.SubmissionId == subAvail.Id).PronunciationAssessmentStatus
            .Should().Be(PronunciationAssessmentStatuses.Available);
        evidence.MainSubmissions!.Single(s => s.SubmissionId == subPending.Id).PronunciationAssessmentStatus
            .Should().Be(PronunciationAssessmentStatuses.Pending);
        evidence.MainSubmissions!.Single(s => s.SubmissionId == subNoSpeech.Id).PronunciationAssessmentStatus
            .Should().Be(PronunciationAssessmentStatuses.NoSpeech);
        evidence.MainSubmissions!.Single(s => s.SubmissionId == subError.Id).PronunciationAssessmentStatus
            .Should().Be(PronunciationAssessmentStatuses.ServiceError);
        evidence.MainSubmissions!.Single(s => s.SubmissionId == subNotEnabled.Id).PronunciationAssessmentStatus
            .Should().Be(PronunciationAssessmentStatuses.NotEnabled);

        evidence.MissingQuestions.Should().ContainSingle()
            .Which.PronunciationAssessmentStatus.Should().BeNull();
    }

    // =========================================================================
    // #4: Part 1 Cloze + Azure PA (TranscriptRubric, fillers, recovery confidence & feedback persistence)
    // =========================================================================

    [Fact]
    public void AzurePa_SingleWordCloze_FiltersOrdinalAndHesitationInsertions()
    {
        ClozeTargetWordsExtractor.IsOrdinalIndexFiller("one").Should().BeTrue();
        ClozeTargetWordsExtractor.IsOrdinalIndexFiller("uh").Should().BeTrue();
        ClozeTargetWordsExtractor.IsOrdinalIndexFiller("um").Should().BeTrue();
        ClozeTargetWordsExtractor.IsOrdinalIndexFiller("customs").Should().BeFalse();

        var rawJson = """
        {
          "NBest": [
            {
              "PronunciationAssessment": { "AccuracyScore": 50, "FluencyScore": 85, "CompletenessScore": 100, "PronScore": 65 },
              "Words": [
                { "Word": "one", "Offset": 1000000, "Duration": 2000000, "PronunciationAssessment": { "AccuracyScore": 0, "ErrorType": "Insertion" } },
                { "Word": "uh", "Offset": 3500000, "Duration": 1500000, "PronunciationAssessment": { "AccuracyScore": 0, "ErrorType": "Insertion" } },
                { "Word": "customs", "Offset": 6000000, "Duration": 5000000, "PronunciationAssessment": { "AccuracyScore": 94, "ErrorType": "None" } }
              ]
            }
          ]
        }
        """;

        var snapshot = AzurePronunciationAssessmentService.ParseContinuousJsonResults(
            [rawJson],
            "SCRIPTED",
            "en-US",
            filterClozeOrdinalFillers: true,
            DateTime.UtcNow);

        snapshot.Should().NotBeNull();
        snapshot!.Words.Should().ContainSingle().Which.Word.Should().Be("customs");
        snapshot.AccuracyScore.Should().Be(94m);
        snapshot.CompletenessScore.Should().Be(100m);
    }

    [Fact]
    public async Task OfficialExamGradingWorker_WordReading_RunsAzureOnTranscriptRubric_RecoversConfidence_AndPersistsNullScoreFeedback()
    {
        // Case A: Whisper returns empty with low confidence (0.25), Azure recovers "customs" at 92% on TRANSCRIPT_RUBRIC slot -> ContentScore = 10
        var (scoreA, suspiciousA, reasonA, transcriptA, paCountA, paCalledA) = await RunWordReadingWorkerCaseAsync(
            slotGradingMode: SlotGradingMode.TranscriptRubric,
            targetWord: "customs",
            whisperText: "",
            whisperConfidence: 0.25,
            azureSnapshot: new PronunciationAssessmentSnapshot(
                Provider: "azure_speech",
                AssessmentMode: "SCRIPTED",
                Locale: "en-US",
                AccuracyScore: 92m,
                FluencyScore: 88m,
                ProsodyScore: null,
                CompletenessScore: 100m,
                PronunciationScore: 91m,
                SpeechRateWpm: null,
                PauseCount: 0,
                MispronouncedWordCount: 0,
                OmissionCount: 0,
                Words: [new PronunciationWordDetail("customs", 0, 500, 92m, "None")],
                AssessedAtUtc: DateTime.UtcNow));

        paCalledA.Should().BeTrue("ORAL_CLOZE_READ_ALOUD phải chạy Azure PA kể cả khi gradingMode là TRANSCRIPT_RUBRIC");
        transcriptA.Should().Be("customs");
        scoreA.Should().Be(10m);
        suspiciousA.Should().BeFalse();
        reasonA.Should().BeNull();
        paCountA.Should().Be(1);

        // Case B: Whisper returns ambiguous prefix "a customs" -> WordReadingPolicy returns ContentScore = null + Feedback -> preserved in SuspiciousReason
        var (scoreB, suspiciousB, reasonB, _, _, _) = await RunWordReadingWorkerCaseAsync(
            slotGradingMode: SlotGradingMode.TranscriptRubric,
            targetWord: "customs",
            whisperText: "a customs",
            whisperConfidence: 0.90,
            azureSnapshot: null);

        scoreB.Should().BeNull();
        suspiciousB.Should().BeTrue();
        reasonB.Should().Contain("số thứ tự hoặc tiếng ngập ngừng");
    }

    private static async Task<(decimal? AiScore, bool IsSuspicious, string? SuspiciousReason, string? Transcript, int PaCount, bool PaCalled)>
        RunWordReadingWorkerCaseAsync(
            string slotGradingMode,
            string targetWord,
            string whisperText,
            double whisperConfidence,
            PronunciationAssessmentSnapshot? azureSnapshot)
    {
        var dbName = $"pen-worker-word-{Guid.NewGuid():N}";
        var audioBytes = Encoding.UTF8.GetBytes("fake-webm-word-audio");
        var audioHash = Convert.ToHexString(SHA256.HashData(audioBytes)).ToLowerInvariant();
        var audioKey = "official-exams/shift1/ticket1/01_SE190001_W1.webm";

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.VerifySha256Async(audioKey, audioHash, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        storageMock.Setup(s => s.OpenReadStreamAsync(audioKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(audioBytes));

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(whisperText, whisperText, "Whisper", false, null, whisperConfidence));

        var paCalled = false;
        var paMock = new Mock<IPronunciationAssessmentService>();
        paMock.Setup(p => p.IsEnabledForCourse("PEN401")).Returns(true);
        paMock.Setup(p => p.AssessAsync(It.IsAny<PronunciationAssessmentRequest>(), It.IsAny<CancellationToken>()))
            .Callback<PronunciationAssessmentRequest, CancellationToken>((_, _) => paCalled = true)
            .ReturnsAsync(azureSnapshot);

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(o => o.UseInMemoryDatabase(dbName));
        services.AddSingleton(Mock.Of<IAiGradingService>());
        services.AddSingleton(storageMock.Object);
        services.AddSingleton(sttMock.Object);
        services.AddSingleton(paMock.Object);
        var provider = services.BuildServiceProvider();

        Guid submissionId;
        Guid jobId;
        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var officer = new User { Id = Guid.NewGuid(), Email = "eo2@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv2@fpt.edu.vn", FullName = "SV", StudentCode = "SE190002", Role = UserRole.Student, IsActive = true };
            var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN27", Name = "PEN", IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", AcademicProgramId = program.Id, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
            var criterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Pronunciation", MaxScore = 10m, Weight = 1m, OrderIndex = 1 };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 5 };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 5 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10m, GradingMode = slotGradingMode, InputMode = ExamInputMode.VoiceOnly };
            var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Word reading", Content = "Read word", ApprovalStatus = "APPROVED" };
            var item = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = question.Id, OrderIndex = 1, PromptText = targetWord, InternalWeight = 1m };
            var examSet = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "PEN-W1", Status = ExamSetStatus.Official };
            var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = slot.Id, ExamQuestionId = question.Id, OrderIndex = 1 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE", Status = "in_progress" };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = DateTime.UtcNow.AddMinutes(-20), EndTime = DateTime.UtcNow.AddMinutes(40), Status = "in_progress" };
            var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted };
            var submission = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = question.Id, QuestionItemId = item.Id, AudioObjectKey = audioKey, AudioHashSha256 = audioHash, GradingStatus = "pending" };
            var job = new GradingJob { Id = Guid.NewGuid(), SubmissionId = submission.Id, Status = "processing", AttemptCount = 1 };
            submissionId = submission.Id;
            jobId = job.Id;

            db.AddRange(officer, student, program, course, semester, rubric, criterion, qType, structure, section, slot,
                question, item, examSet, esq, session, sessionSet, shift, candidate, ticket, submission, job);
            await db.SaveChangesAsync();
        }

        await using (provider)
        {
            var worker = new OfficialExamGradingWorker(
                Mock.Of<IOfficialExamGradingQueue>(),
                provider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OfficialExamGradingWorker>.Instance);

            await worker.ProcessAsync(new OfficialExamGradingTask(jobId, submissionId, ClaimedAttemptCount: 1), CancellationToken.None);

            using var verifyScope = provider.CreateScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var saved = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == submissionId);
            var paCount = await db.PronunciationAssessments.AsNoTracking().CountAsync(p => p.ExamSubmissionId == submissionId);
            return (saved.AiScore, saved.IsSuspicious, saved.SuspiciousReason, saved.TranscriptWhisper, paCount, paCalled);
        }
    }

    // =========================================================================
    // #5: Part 4B AI_ROLEPLAY refusal guard, RoleplayRulesJson in prompt & split budget
    // =========================================================================

    [Theory]
    [InlineData("I'm not sure but I think we could meet at seven pm at the Italian restaurant.", false)]
    [InlineData("I don't know if the hotel includes breakfast, could you check for me?", false)]
    [InlineData("I'm not sure, maybe Friday?", false)]
    [InlineData("I don't know if it's open", false)]
    [InlineData("Em chưa biết rõ nhưng em nghĩ mình nên đặt phòng sớm hơn.", false)]
    [InlineData("", true)]
    [InlineData("   ", true)]
    [InlineData("I don't know", true)]
    [InlineData("I'm not sure", true)]
    [InlineData("No idea, sorry", true)]
    [InlineData("Em không biết câu này", true)]
    [InlineData("Skip", true)]
    public void FollowUpPromptBuilder_IsStudentRefusalOrBlank_DoesNotCutNaturalSubstantiveTurns(string transcript, bool expectedRefusal)
    {
        FollowUpPromptBuilder.IsStudentRefusalOrBlank(transcript).Should().Be(expectedRefusal);
    }

    [Fact]
    public async Task GenerateOfficialExamFollowUp_AiRoleplay_PassesRoleplayRulesJson_AndAllowsHedgedAnswer()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"pen-roleplay-fu-{Guid.NewGuid():N}")
            .Options;
        await using var db = new OralExamDbContext(options);

        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo3@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv3@fpt.edu.vn", FullName = "SV", StudentCode = "SE190003", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN27", Name = "PEN", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", AcademicProgramId = program.Id, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Roleplay Rubric", TotalMaxScore = 10m };
        var criterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Interaction", MaxScore = 10m, Weight = 1m, OrderIndex = 1 };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Part 4B Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "PEN401", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 5 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 4B", DurationMinutes = 5 };
        var roleplayRulesJson = """{"minCues":2,"maxCues":4}""";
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
            MaxFollowUpQuestions = 3,
            RoleplayRulesJson = roleplayRulesJson
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Hotel booking",
            Content = "You are calling a hotel receptionist to book a room.",
            AuthoringConfigJson = """{"presentation":{"version":1,"studentRole":"Guest","examinerRole":"Receptionist","cues":["Ask price","Ask breakfast"]}}""",
            ApprovalStatus = "APPROVED"
        };
        var examSet = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "PEN-4B", Status = ExamSetStatus.Official };
        var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = slot.Id, ExamQuestionId = question.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE", Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = DateTime.UtcNow.AddMinutes(-10), EndTime = DateTime.UtcNow.AddMinutes(30), Status = "in_progress", IsExamPublished = true };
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
            DeviceId = BoundDeviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = DateTime.UtcNow.AddMinutes(-2),
            ExamDeadlineUtc = DateTime.UtcNow.AddMinutes(18)
        };
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            TranscriptWhisper = "I'm not sure but I think we need a double room for two nights starting Friday.",
            GradingStatus = "pending"
        };

        db.AddRange(officer, student, program, course, semester, rubric, criterion, qType, structure, section, slot,
            question, examSet, esq, session, sessionSet, shift, candidate, ticket, submission);
        await db.SaveChangesAsync();

        AiGradingRequest? capturedRequest = null;
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedRequest = req)
            .ReturnsAsync(new AiGradingResult
            {
                Score = 7.5m,
                ConfidenceScore = 0.90m,
                Feedback = "Good turn.",
                FollowUpPrompt = "Certainly! Would you also like breakfast included with your stay?"
            });

        var handler = new GenerateOfficialExamFollowUpCommandHandler(db, aiMock.Object);
        var result = await handler.Handle(
            new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, submission.Id, BoundDeviceId, rawToken),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.HasMoreFollowUp.Should().BeTrue();
        result.Value.FollowUpPrompt.Should().Contain("breakfast");
        capturedRequest.Should().NotBeNull();
        capturedRequest!.QuestionContent.Should().Contain(roleplayRulesJson);
        capturedRequest.QuestionContent.Should().Contain("Receptionist");

        GenerateOfficialExamFollowUpCommandHandler.VoiceOnlySttBudgetSeconds.Should().BePositive();
        GenerateOfficialExamFollowUpCommandHandler.VoiceOnlyTotalBudgetSeconds
            .Should().BeGreaterThan(OfficialExamRules.FollowUpCutoffSeconds);
    }

    // =========================================================================
    // #6: LivePracticeConfigHelper & GeminiLiveTokenService LiveModel override
    // =========================================================================

    [Fact]
    public void LiveModel_DefaultsToLegacyValue_AndSupportsConfigurationAndEnvOverride()
    {
        var emptyConfig = new ConfigurationBuilder().Build();
        GeminiLiveTokenService.ResolveLiveModel(emptyConfig, _ => null)
            .Should().Be(LivePracticeConfigHelper.LiveModelName);

        var configOverride = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:LiveModel"] = "models/gemini-2.5-flash-native-audio-preview"
            })
            .Build();
        GeminiLiveTokenService.ResolveLiveModel(configOverride, _ => null)
            .Should().Be("gemini-2.5-flash-native-audio-preview");

        var envOverride = GeminiLiveTokenService.ResolveLiveModel(
            emptyConfig,
            key => key == "GEMINI_LIVE_MODEL" ? "gemini-2.5-flash-live-001" : null);
        envOverride.Should().Be("gemini-2.5-flash-live-001");

        var sampleReq = new GeminiLiveTokenRequest(
            CourseCode: "PEN401",
            CourseName: "English Speaking",
            CourseDescription: null,
            ActiveClos: ["CLO1"],
            ReferenceTopics: ["Travel"],
            IsEnglishCourse: true,
            MaxDurationSeconds: 300,
            MaxOffTopicStrikes: 2);

        using var defaultDoc = JsonDocument.Parse(
            GeminiLiveTokenService.BuildCreateAuthTokenPayloadJson(sampleReq, DateTime.UtcNow));
        defaultDoc.RootElement
            .GetProperty("bidiGenerateContentSetup")
            .GetProperty("model")
            .GetString()
            .Should().Be("models/gemini-3.8-live");

        using var customDoc = JsonDocument.Parse(
            GeminiLiveTokenService.BuildCreateAuthTokenPayloadJson(sampleReq, DateTime.UtcNow, "gemini-2.5-flash-live-001"));
        customDoc.RootElement
            .GetProperty("bidiGenerateContentSetup")
            .GetProperty("model")
            .GetString()
            .Should().Be("models/gemini-2.5-flash-live-001");
    }

    // =========================================================================
    // #7: Phase A AI/STT/TTS/Azure Hardening Regression Tests
    // =========================================================================

    [Fact]
    public void AzureSpeechOptions_GetCandidateEndpoints_UsesSecondaryRegionOrFallsBackToPrimary()
    {
        var optsWithDistinctRegion = new AzureSpeechOptions
        {
            SubscriptionKey = "key-primary",
            SecondarySubscriptionKey = "key-secondary",
            Region = "eastasia",
            SecondaryRegion = "southeastasia"
        };

        var endpoints = optsWithDistinctRegion.GetCandidateEndpoints();
        endpoints.Should().HaveCount(2);
        endpoints[0].Should().Be(("key-primary", "eastasia"));
        endpoints[1].Should().Be(("key-secondary", "southeastasia"));

        var optsSameRegion = new AzureSpeechOptions
        {
            SubscriptionKey = "key-primary",
            SecondarySubscriptionKey = "key-secondary",
            Region = "eastasia",
            SecondaryRegion = "   "
        };

        optsSameRegion.GetCandidateEndpoints().Should().Equal(
            ("key-primary", "eastasia"),
            ("key-secondary", "eastasia"));
    }

    [Theory]
    [InlineData("need")]
    [InlineData("speed")]
    [InlineData("hundred")]
    [InlineData("red")]
    public void AzurePa_ParseAssessmentJson_DoesNotFlagBaseEdWordsAsMissingEnding(string baseEdWord)
    {
        var rawJson = $$"""
        {
          "NBest": [
            {
              "PronunciationAssessment": { "AccuracyScore": 80, "FluencyScore": 85, "CompletenessScore": 100, "PronScore": 82 },
              "Words": [
                {
                  "Word": "{{baseEdWord}}",
                  "Offset": 1000000,
                  "Duration": 3000000,
                  "PronunciationAssessment": { "AccuracyScore": 72, "ErrorType": "None" },
                  "Phonemes": [
                    { "Phoneme": "d", "PronunciationAssessment": { "AccuracyScore": 35 } }
                  ]
                }
              ]
            }
          ]
        }
        """;

        var snapshot = AzurePronunciationAssessmentService.ParseContinuousJsonResults(
            [rawJson],
            assessmentMode: "SCRIPTED",
            locale: "en-US",
            filterClozeOrdinalFillers: true,
            assessedAtUtc: DateTime.UtcNow);

        snapshot.Should().NotBeNull();
        snapshot!.Words.Should().ContainSingle();
        snapshot.Words[0].SuspectedMissingEnding.Should().BeFalse(
            $"base English word '{baseEdWord}' is not a past-tense -ed suffix");
    }

    [Fact]
    public void SpeechCourseLanguage_AndNormalizer_AndCouncil_HandlePenAndCrossBlockAndRoleplay()
    {
        // Matches either AcademicProgram or CourseCode consistently with ExamDistributionModes.IsEnglishCourse
        SpeechCourseLanguage.UsesEnglishStt(null, "PEN401").Should().BeTrue();
        SpeechCourseLanguage.UsesEnglishStt("   ", "ENT303").Should().BeTrue();
        SpeechCourseLanguage.UsesEnglishStt("ENG", "ENT403").Should().BeTrue();
        SpeechCourseLanguage.UsesEnglishStt("SE", "ENT303").Should().BeTrue();
        SpeechCourseLanguage.UsesEnglishStt("SE", "SWD392").Should().BeFalse();

        // PEN subject code recognized by SeTerminologyNormalizer
        SeTerminologyNormalizer.IsEnglishCourseHint("PEN401 - Speaking").Should().BeTrue();
        SeTerminologyNormalizer.IsEnglishCourseHint("ENT201").Should().BeTrue();
        SeTerminologyNormalizer.IsEnglishCourseHint("SWD392").Should().BeFalse();

        // CrossBlockCheck with attached student audio is NOT rejected as zero-score when Whisper STT is empty
        var crossBlockReq = new AiGradingRequest
        {
            CourseCode = "PEN401",
            QuestionContent = "Explain your earlier outline",
            Transcript = "",
            GradingMode = SlotGradingMode.CrossBlockCheck,
            Criteria = [new AiGradingCriterion { Id = "c1", Name = "Content", Description = "Detail", MaxScore = 10m }]
        };
        CouncilPromptBuilder.TryBuildPreCheckZeroResult(crossBlockReq, hasAttachedStudentAudio: true)
            .Should().BeNull();

        // AI_ROLEPLAY prompt in CouncilPromptBuilder preserves roleplay examiner guidance
        var roleplayReq = new AiGradingRequest
        {
            CourseCode = "PEN401",
            QuestionContent = "Hotel check-in scenario",
            QuestionArchetype = QuestionArchetype.AiRoleplay,
            Transcript = "Hello, I would like to check in for two nights.",
            Criteria = [new AiGradingCriterion { Id = "c1", Name = "Fluency", Description = "Natural dialogue", MaxScore = 10m }]
        };
        var councilPrompt = CouncilPromptBuilder.BuildRound1Prompt(roleplayReq, roleplayReq.Transcript, isEnglishCourse: true);
        councilPrompt.Should().Contain("examinerRole");
        councilPrompt.Should().Contain("studentRole");

        // Gemini Live model fallback chain resolution
        var liveCfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:LiveModel"] = "gemini-3.8-live",
                ["Gemini:LiveFallbackModels"] = "models/gemini-2.5-flash-native-audio-preview, gemini-2.5-flash-live-001"
            })
            .Build();
        GeminiLiveTokenService.ResolveLiveModelCandidates(liveCfg, _ => null)
            .Should().Equal("gemini-3.8-live", "gemini-2.5-flash-native-audio-preview", "gemini-2.5-flash-live-001");
    }
}
