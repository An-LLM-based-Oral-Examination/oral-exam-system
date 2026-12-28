using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.ReassignExamShiftStaff;
using OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;
using OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamBusySchedules;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class ThanhScopeMf04AuditRemediationTests
{
    private sealed class FakeTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private static OralExamDbContext CreateDb(string? name = null) =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(name ?? $"thanh-audit-fix-{Guid.NewGuid():N}")
            .Options);

    // =========================================================================
    // P1-4 & P2-3: Wrong word on ORAL_CLOZE_READ_ALOUD + Azure NoSpeech -> NO_SPEECH (not SERVICE_ERROR)
    // =========================================================================

    [Fact(DisplayName = "P1-4/P2-3: Đọc sai từ ở ORAL_CLOZE_READ_ALOUD khi Azure trả NoSpeech hiển thị NO_SPEECH và không lộ marker thô")]
    public async Task OralClozeReadAloud_WrongWordWithAzureNoSpeech_ResolvesNoSpeechWithoutRawMarker()
    {
        var dbName = $"p1-4-nospeech-{Guid.NewGuid():N}";
        var audioBytes = Encoding.UTF8.GetBytes("fake-webm-audio-payload");
        var audioHash = Convert.ToHexString(SHA256.HashData(audioBytes)).ToLowerInvariant();
        const string audioKey = "official-exams/01_SE190101_Q1_I1_F0.webm";

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.VerifySha256Async(audioKey, audioHash, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        storageMock.Setup(s => s.OpenReadStreamAsync(audioKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(audioBytes));
        storageMock.Setup(s => s.GetObjectMetadataAsync(audioKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(audioKey, audioBytes.Length, "audio/webm", "etag", DateTime.UtcNow));
        storageMock.Setup(s => s.CreatePresignedDownloadUrlAsync(audioKey, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult("https://r2.example.test/signed-word.webm", audioKey, DateTime.UtcNow.AddMinutes(15)));

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult("orange", "orange", "Whisper", false, null, 0.92));

        var paMock = new Mock<IPronunciationAssessmentService>();
        paMock.Setup(p => p.IsEnabledForCourse(It.IsAny<string?>(), It.IsAny<string?>())).Returns(true);
        paMock.Setup(p => p.IsEnabledForCourse(It.IsAny<string?>())).Returns(true);
        paMock.Setup(p => p.AssessDetailedAsync(It.IsAny<PronunciationAssessmentRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PronunciationAssessmentOutcome(null, PronunciationAssessmentFailureKind.NoSpeech));

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(o => o.UseInMemoryDatabase(dbName));
        services.AddSingleton(Mock.Of<IAiGradingService>());
        services.AddSingleton(storageMock.Object);
        services.AddSingleton(sttMock.Object);
        services.AddSingleton(paMock.Object);

        Guid shiftId;
        Guid examinerId;
        Guid submissionId;
        Guid jobId;
        await using var provider = services.BuildServiceProvider();
        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.p14@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p14@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv.p14@fpt.edu.vn", FullName = "SV", StudentCode = "SE190101", Role = UserRole.Student, IsActive = true };
            var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN27", Name = "PEN", IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", AcademicProgramId = program.Id, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
            var criterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Pronunciation", MaxScore = 10m, Weight = 1m, OrderIndex = 1 };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "CLOZE_P1", Name = "Part 1", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "PEN401", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 5 };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 5 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10m, GradingMode = SlotGradingMode.AudioNativeRubric, InputMode = ExamInputMode.VoiceOnly };
            var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Word reading", Content = "Read aloud", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var item = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = question.Id, OrderIndex = 1, PromptText = "manners", InternalWeight = 1m };
            var examSet = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "PEN-P14", Status = ExamSetStatus.Official, IsActive = true };
            var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, StructureSlotId = slot.Id, ExamQuestionId = question.Id, OrderIndex = 1 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE", Status = "in_progress" };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = DateTime.UtcNow.AddMinutes(-30), EndTime = DateTime.UtcNow.AddMinutes(-5), ExaminerUserId = examiner.Id, Status = "completed" };
            var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted };
            var submission = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = question.Id, QuestionItemId = item.Id, AudioObjectKey = audioKey, AudioHashSha256 = audioHash, GradingStatus = "pending" };
            var job = new GradingJob { Id = Guid.NewGuid(), SubmissionId = submission.Id, Status = "processing", AttemptCount = 1 };

            shiftId = shift.Id;
            examinerId = examiner.Id;
            submissionId = submission.Id;
            jobId = job.Id;

            db.AddRange(officer, examiner, student, program, course, semester, rubric, criterion, qType, structure, section, slot,
                question, item, examSet, esq, session, sessionSet, shift, candidate, ticket, submission, job);
            await db.SaveChangesAsync();
        }

        var worker = new OfficialExamGradingWorker(
            Mock.Of<IOfficialExamGradingQueue>(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamGradingWorker>.Instance);
        await worker.ProcessAsync(new OfficialExamGradingTask(jobId, submissionId, ClaimedAttemptCount: 1), CancellationToken.None);

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var saved = await verifyDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == submissionId);
        saved.AiScore.Should().Be(0m);
        saved.IsSuspicious.Should().BeFalse();
        saved.SuspiciousReason.Should().Contain(PronunciationAssessmentStatuses.NoSpeechMarker);

        var evidenceResult = await new GetAuditEvidenceQueryHandler(verifyDb, storageMock.Object, paMock.Object)
            .Handle(new GetAuditEvidenceQuery(shiftId, examinerId), CancellationToken.None);
        evidenceResult.IsSuccess.Should().BeTrue(evidenceResult.Error);
        var mainDto = evidenceResult.Value.Single().MainSubmissions!.Single();
        mainDto.PronunciationAssessmentStatus.Should().Be(PronunciationAssessmentStatuses.NoSpeech);
        mainDto.SuspiciousReason.Should().BeNull("marker nội bộ [AZURE_PA_NO_SPEECH] không được lộ thô ra DTO khi bài không nghi ngờ");
    }

    // =========================================================================
    // P1-5: GetAppealEvidenceQueryHandler scopes Lecturer evidence & R2 URLs
    // =========================================================================

    [Fact(DisplayName = "P1-5: GetAppealEvidenceQueryHandler lọc chặt câu hỏi/follow-up/R2 theo phạm vi đơn cho GV và giữ toàn vé cho EO")]
    public async Task GetAppealEvidence_ScopedLecturerAppeal_HidesOutOfScopeSubmissionsAndSkipsOutOfScopeR2Signing()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p15@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.p15@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.p15@fpt.edu.vn", FullName = "SV", StudentCode = "SE190105", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 5m, GradingMode = SlotGradingMode.TranscriptRubric };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, MaxPoints = 5m, GradingMode = SlotGradingMode.TranscriptRubric };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1 Appealed", Content = "Content Q1", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q2 Secret Other", Content = "Secret Content Q2", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-P15", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = new DateOnly(2026, 11, 20), CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed", IsExamPublished = true };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };

        const string q1Key = "official-exams/01_SE190105_Q1_F0.webm";
        const string q1FuKey = "official-exams/01_SE190105_Q1_F1.webm";
        const string q1Fu2Key = "official-exams/01_SE190105_Q1_F2.webm";
        const string q2Key = "official-exams/01_SE190105_Q2_F0.webm";

        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, AudioObjectKey = q1Key, AudioHashSha256 = new string('1', 64), TranscriptWhisper = "Answer Q1", AiScore = 6m, FinalScore = 6m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-40) };
        var sub1Fu = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, IsFollowUp = true, FollowUpIndex = 1, ParentSubmissionId = sub1.Id, FollowUpPrompt = "Follow-up Q1 #1?", AudioObjectKey = q1FuKey, AudioHashSha256 = new string('2', 64), TranscriptWhisper = "FU Answer Q1 #1", AiScore = 7m, FinalScore = 7m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-39) };
        var sub1Fu2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, IsFollowUp = true, FollowUpIndex = 2, ParentSubmissionId = sub1Fu.Id, FollowUpPrompt = "Follow-up Q1 #2?", AudioObjectKey = q1Fu2Key, AudioHashSha256 = new string('4', 64), TranscriptWhisper = "FU Answer Q1 #2", AiScore = 7.5m, FinalScore = 7.5m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-38) };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q2.Id, AudioObjectKey = q2Key, AudioHashSha256 = new string('3', 64), TranscriptWhisper = "SECRET TRANSCRIPT Q2", AiScore = 9m, FinalScore = 9m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-30) };

        var scopedAppeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id, SubmissionId = sub1.Id, Reason = "Phúc khảo câu 1", Status = AppealStatus.AssignedToLecturer, AssignedTo = lecturer.Id };
        var fullAppeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id, SubmissionId = null, TargetQuestionId = null, TargetItemId = null, Reason = "Phúc khảo toàn bài", Status = AppealStatus.AssignedToLecturer, AssignedTo = lecturer.Id };

        db.AddRange(officer, lecturer, student, semester, course, qType, structure, section, slot1, slot2, rubric, q1, q2, examSet, session, sessionSet, candidate, shift, ticket,
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
            sub1, sub1Fu, sub1Fu2, sub2, scopedAppeal, fullAppeal);
        await db.SaveChangesAsync();

        var signedKeys = new List<string>();
        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan _, CancellationToken _) =>
            {
                signedKeys.Add(key);
                return new StoragePresignedDownloadResult($"https://r2.example.test/{key}", key, DateTime.UtcNow.AddMinutes(15));
            });

        var lecturerRes = await new GetAppealEvidenceQueryHandler(db, storageMock.Object)
            .Handle(new GetAppealEvidenceQuery(scopedAppeal.Id, lecturer.Id), CancellationToken.None);
        lecturerRes.IsSuccess.Should().BeTrue(lecturerRes.Error);
        lecturerRes.Value.MainSubmissions.Should().ContainSingle(m => m.SubmissionId == sub1.Id);
        lecturerRes.Value.FollowUpItems.Should().HaveCount(2);
        lecturerRes.Value.FollowUpItems!.Select(f => f.SubmissionId).Should().Contain([sub1Fu.Id, sub1Fu2.Id]);
        lecturerRes.Value.QuestionId.Should().Be(q1.Id);
        lecturerRes.Value.TranscriptWhisper.Should().Be("Answer Q1");
        lecturerRes.Value.AudioR2Url.Should().Be($"https://r2.example.test/{q1Key}");
        signedKeys.Should().Contain(q1Key);
        signedKeys.Should().Contain(q1FuKey);
        signedKeys.Should().Contain(q1Fu2Key);
        signedKeys.Should().NotContain(q2Key, "không được ký URL R2 cho câu hỏi nằm ngoài phạm vi đơn phúc khảo");

        // EO on the same scoped appeal still sees all questions
        signedKeys.Clear();
        var eoRes = await new GetAppealEvidenceQueryHandler(db, storageMock.Object)
            .Handle(new GetAppealEvidenceQuery(scopedAppeal.Id, officer.Id), CancellationToken.None);
        eoRes.IsSuccess.Should().BeTrue(eoRes.Error);
        eoRes.Value.MainSubmissions.Should().HaveCount(2);
        signedKeys.Should().Contain(q2Key);

        // Lecturer on full-ticket appeal still sees all questions
        var fullRes = await new GetAppealEvidenceQueryHandler(db, storageMock.Object)
            .Handle(new GetAppealEvidenceQuery(fullAppeal.Id, lecturer.Id), CancellationToken.None);
        fullRes.IsSuccess.Should().BeTrue(fullRes.Error);
        fullRes.Value.MainSubmissions.Should().HaveCount(2);
    }

    // =========================================================================
    // P1-3: SYNC_ONLY + SaveWritingDraftCommandHandler allows verified emptyApproval and rejects unapproved edits
    // =========================================================================

    [Fact(DisplayName = "P1-3: SYNC_ONLY chặn sửa nháp Writing không xác thực nhưng cho phép xóa nháp rỗng có ALLOW_LATE")]
    public async Task SaveWritingDraft_InSyncOnly_BlocksUnapprovedEditAndAllowsApprovedEmptyDeletion()
    {
        await using var db = CreateDb();
        var now = new DateTime(2026, 12, 23, 10, 0, 0, DateTimeKind.Utc);
        var clock = new FakeTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
        const string deviceId = "BYOD-SYNC-ONLY-00001";
        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p13@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.p13@fpt.edu.vn", FullName = "SV", StudentCode = "SE190103", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PEN401", Name = "PEN401", Credits = 3, IsActive = true };
        var writeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITE", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Writing", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = writeType.Id, MaxPoints = 10m, GradingMode = SlotGradingMode.TextRubric };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var qWrite = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writeType.Id, RubricId = rubric.Id, Title = "Essay", Content = "Write essay", SampleAnswer = new string('W', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-P13", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = new DateOnly(2026, 12, 23), CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = now.AddMinutes(-35), EndTime = now.AddMinutes(-5), Status = "in_progress", IsExamPublished = true };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = now.AddMinutes(-35),
            ExamDeadlineUtc = now.AddMinutes(-5),
            ResumeState = "SYNC_ONLY"
        };
        var sectionState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            AllocatedSeconds = 1800,
            StartedAt = now.AddMinutes(-35),
            DeadlineUtc = now.AddMinutes(-5),
            Status = TicketSectionStatus.Completed
        };
        var existingDraft = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = qWrite.Id,
            WrittenAnswerText = "Old draft text",
            DraftVersion = 1,
            GradingStatus = "draft",
            SubmittedAt = now.AddMinutes(-10)
        };
        var emptyLateApproval = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            Kind = "SYNC_TIMEOUT",
            QuestionId = qWrite.Id,
            QuestionItemId = null,
            CaptureId = RecoveryGate.WritingHash(string.Empty),
            Status = "LATE_ALLOWED",
            DetectedAt = now.AddMinutes(-2),
            ReportedAt = now.AddMinutes(-2),
            ResolvedAt = now.AddMinutes(-1)
        };

        db.AddRange(officer, student, semester, course, writeType, structure, section, slot, rubric, qWrite, examSet, session, sessionSet, candidate, shift, ticket, sectionState, existingDraft, emptyLateApproval,
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qWrite.Id, StructureSlotId = slot.Id, OrderIndex = 1 });
        await db.SaveChangesAsync();

        var handler = new SaveWritingDraftCommandHandler(db, clock);

        // 1. Unapproved non-empty draft edit in SYNC_ONLY -> still rejected with SESSION_SYNC_ONLY
        var blocked = await handler.Handle(new SaveWritingDraftCommand(
            ActorUserId: student.Id, TicketId: ticket.Id, QuestionId: qWrite.Id, QuestionItemId: null,
            WrittenAnswerText: "New unapproved text", DraftVersion: 2, TimeSpentSeconds: 60,
            DeviceId: deviceId, KioskSessionToken: rawToken), CancellationToken.None);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().Contain("SESSION_SYNC_ONLY");

        // 2. Approved empty deletion in SYNC_ONLY -> allowed and clears draft
        var cleared = await handler.Handle(new SaveWritingDraftCommand(
            ActorUserId: student.Id, TicketId: ticket.Id, QuestionId: qWrite.Id, QuestionItemId: null,
            WrittenAnswerText: string.Empty, DraftVersion: 2, TimeSpentSeconds: 60,
            DeviceId: deviceId, KioskSessionToken: rawToken), CancellationToken.None);
        cleared.IsSuccess.Should().BeTrue(cleared.Error);
        cleared.Value.WordCount.Should().Be(0);
    }

    // =========================================================================
    // P1-9: ExamRecoveryController & IncidentCenterController emit RFC 7807 ProblemDetails with errorCode & type
    // =========================================================================

    [Fact(DisplayName = "P1-9: ExamRecoveryController và IncidentCenterController trả chuẩn RFC 7807 kèm errorCode và type URI")]
    public async Task RecoveryAndIncidentControllers_ReturnRfc7807WithErrorCodeAndTypeUri()
    {
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<RecoveryRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Failure("SESSION_NOT_HELD"));
        sender.Setup(s => s.Send(It.IsAny<IncidentInbox>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Failure("FORBIDDEN"));

        var proctorUser = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
            new Claim(ClaimTypes.Role, UserRole.Proctor)
        ], "Test"));

        var recoveryController = new ExamRecoveryController(sender.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = proctorUser } }
        };
        var recoveryResult = await recoveryController.Monitor(Guid.NewGuid(), CancellationToken.None);
        var recoveryObj = recoveryResult.Should().BeOfType<ObjectResult>().Subject;
        recoveryObj.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        var recoveryProblem = recoveryObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        recoveryProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/session-not-held");
        recoveryProblem.Extensions["errorCode"].Should().Be("SESSION_NOT_HELD");
        recoveryProblem.Detail.Should().Be("SESSION_NOT_HELD");

        var incidentController = new IncidentCenterController(
            sender.Object,
            Mock.Of<IServiceScopeFactory>(),
            NullLogger<IncidentCenterController>.Instance)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = proctorUser } }
        };

        var roomForbidden = await incidentController.Room(Guid.NewGuid(), CancellationToken.None);
        var forbiddenObj = roomForbidden.Should().BeOfType<ObjectResult>().Subject;
        forbiddenObj.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        var forbiddenProblem = forbiddenObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        forbiddenProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/forbidden");
        forbiddenProblem.Extensions["errorCode"].Should().Be("FORBIDDEN");

        var singleBatch = await incidentController.Report(
            Guid.NewGuid(),
            new IncidentCenterController.Batch([Guid.NewGuid()], "Mất điện phòng thi"),
            CancellationToken.None);
        var batchObj = singleBatch.Should().BeOfType<ObjectResult>().Subject;
        batchObj.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        var batchProblem = batchObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        batchProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/group-report-min-two-tickets");
        batchProblem.Extensions["errorCode"].Should().Be("GROUP_REPORT_MIN_TWO_TICKETS");
    }

    // =========================================================================
    // P1-11: ExamSetAllocationPlan ignores cancelled shifts
    // =========================================================================

    [Fact(DisplayName = "P1-11: ExamSetAllocationPlan bỏ qua phòng thi đã hủy mềm (cancelled) khi PublishExamShift kiểm tra phân phối đề")]
    public async Task PublishExamShift_IgnoresCancelledShiftTicketsInAllocationPlan()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p11@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.p11@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p11@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student1 = new User { Id = Guid.NewGuid(), Email = "sv1.p11@fpt.edu.vn", FullName = "SV1", StudentCode = "SE190111", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv2.p11@fpt.edu.vn", FullName = "SV2", StudentCode = "SE190112", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "ENT303", Name = "ENT303", Credits = 3, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30 };
        var set1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "ENT-01", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(1)), ExamDistributionMode = ExamDistributionModes.SharedPerShift, Status = "scheduled", CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = set1.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student1.Id, ImportedBy = officer.Id };
        var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student2.Id, ImportedBy = officer.Id };

        var cancelledShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Hủy", RoomLab = "R1", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = "cancelled" };
        var activeShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Chính", RoomLab = "R2", StartTime = DateTime.UtcNow.AddHours(3), EndTime = DateTime.UtcNow.AddHours(4), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = "scheduled" };
        var oldTicketInCancelledShift = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = cancelledShift.Id, StudentId = student1.Id, CandidateId = cand1.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var activeTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = activeShift.Id, StudentId = student2.Id, CandidateId = cand2.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        db.AddRange(officer, proctor, examiner, student1, student2, semester, course, structure, set1, session, sessionSet, cand1, cand2, cancelledShift, activeShift, oldTicketInCancelledShift, activeTicket);
        await db.SaveChangesAsync();

        var result = await new PublishExamShiftCommandHandler(db)
            .Handle(new PublishExamShiftCommand(activeShift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);
    }

    // =========================================================================
    // P2-4 BE: StudentOfficialExamQuestionScorecardDto includes EffectiveMaxPoints
    // =========================================================================

    [Fact(DisplayName = "P2-4: GetOfficialExamGradeQueryHandler điền đúng EffectiveMaxPoints cho câu con và câu đơn")]
    public async Task GetOfficialExamGrade_PopulatesEffectiveMaxPointsForSubItemsAndWholeQuestions()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p24@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.p24@fpt.edu.vn", FullName = "SV", StudentCode = "SE190124", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PRN231", Name = ".NET", Credits = 3, IsActive = true };
        var multiType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "MULTI", Name = "Multi", ArchetypeCode = QuestionArchetype.StimulusMultiOral, CreatedBy = officer.Id };
        var writeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITE", Name = "Write", ArchetypeCode = QuestionArchetype.TextWriting, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30 };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = multiType.Id, MaxPoints = 6.00m, MinSubItems = 2, MaxSubItems = 3, GradingMode = SlotGradingMode.TranscriptRubric };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = writeType.Id, MaxPoints = 4.00m, GradingMode = SlotGradingMode.TextRubric };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var qMulti = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = multiType.Id, RubricId = rubric.Id, Title = "Multi", Content = "Case", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var item1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 1, PromptText = "P1", InternalWeight = 1m };
        var item2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = qMulti.Id, OrderIndex = 2, PromptText = "P2", InternalWeight = 2m };
        var qWrite = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writeType.Id, RubricId = rubric.Id, Title = "Essay", Content = "Write", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-P24", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = new DateOnly(2026, 12, 23), CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed", IsExamPublished = true };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = DateTime.UtcNow.AddMinutes(-5) };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item1.Id, FinalScore = 10m, GradingStatus = "ai_graded" };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qMulti.Id, QuestionItemId = item2.Id, FinalScore = 10m, GradingStatus = "ai_graded" };
        var subWrite = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = qWrite.Id, WrittenAnswerText = "Essay", FinalScore = 10m, GradingStatus = "ai_graded" };

        db.AddRange(officer, student, semester, course, multiType, writeType, structure, sec, slot1, slot2, rubric, qMulti, item1, item2, qWrite, examSet, session, sessionSet, cand, shift, ticket,
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qMulti.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qWrite.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
            sub1, sub2, subWrite);
        await db.SaveChangesAsync();

        var grade = await new GetOfficialExamGradeQueryHandler(db)
            .Handle(new GetOfficialExamGradeQuery(ticket.Id, student.Id), CancellationToken.None);
        grade.IsSuccess.Should().BeTrue(grade.Error);
        grade.Value.DetailedScorecard.Single(x => x.QuestionItemId == item1.Id).EffectiveMaxPoints.Should().Be(2.00m);
        grade.Value.DetailedScorecard.Single(x => x.QuestionItemId == item2.Id).EffectiveMaxPoints.Should().Be(4.00m);
        grade.Value.DetailedScorecard.Single(x => x.QuestionId == qWrite.Id).EffectiveMaxPoints.Should().Be(4.00m);
    }

    // =========================================================================
    // P2-6: each Roleplay turn uses the blueprint limit.
    // =========================================================================

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(2)]
    public async Task SaveOfficialBlueprint_PreservesMaxReRecordingsForAiRoleplay(int limit)
    {
        await using var db = CreateDb();
        var deptHead = new User { Id = Guid.NewGuid(), Email = "tbm.p26@fpt.edu.vn", FullName = "TBM", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PEN401", Name = "PEN401", DepartmentHeadUserId = deptHead.Id, Credits = 3, IsActive = true };
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ROLEPLAY", Name = "Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, CreatedBy = deptHead.Id, IsActive = true };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITING", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, CreatedBy = deptHead.Id, IsActive = true };

        db.AddRange(deptHead, semester, course, roleplayType, writingType);
        await db.SaveChangesAsync();

        var cmd = new SaveOfficialBlueprintCommand(
            CourseId: course.Id,
            Request: new SaveOfficialBlueprintRequest
            {
                Name = "PEN401 Roleplay Blueprint",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 4B Roleplay & Writing",
                        DurationMinutes = 10,
                        HasStrictSlotTimers = false,
                        AllowSlotCarryOver = false,
                        Rubric = new SaveBlueprintRubricInput
                        {
                            Name = "Roleplay Rubric",
                            Criteria =
                            [
                                new SaveBlueprintRubricCriterionInput
                                {
                                    CriterionName = "Interaction",
                                    Description = "Interactive fluency",
                                    MaxScore = 5.00m,
                                    Weight = 0.50m,
                                    OrderIndex = 1
                                },
                                new SaveBlueprintRubricCriterionInput
                                {
                                    CriterionName = "Task Completion",
                                    Description = "Addresses all cues",
                                    MaxScore = 5.00m,
                                    Weight = 0.50m,
                                    OrderIndex = 2
                                }
                            ]
                        },
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = roleplayType.Id,
                                Difficulty = "medium",
                                BloomLevel = "apply",
                                MaxPoints = 5.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                HasFollowUp = true,
                                MaxFollowUpQuestions = 2,
                                GradingMode = SlotGradingMode.AudioNativeRubric,
                                AllowNotepad = false,
                                KeepStimulusVisible = true,
                                MaxReRecordings = limit,
                                AllowRecordingPlayback = true
                            },
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 2,
                                QuestionTypeId = writingType.Id,
                                Difficulty = "medium",
                                BloomLevel = "apply",
                                MaxPoints = 5.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                HasFollowUp = false,
                                MaxFollowUpQuestions = 0,
                                GradingMode = SlotGradingMode.TextRubric,
                                AllowNotepad = false,
                                KeepStimulusVisible = true,
                                MaxReRecordings = 2,
                                AllowRecordingPlayback = true
                            }
                        ]
                    }
                ]
            },
            ActorUserId: deptHead.Id,
            ActorRole: UserRole.DepartmentHead);

        var result = await new SaveOfficialBlueprintCommandHandler(db).Handle(cmd, CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);

        var savedSlots = await db.ExamStructureSlots
            .AsNoTracking()
            .OrderBy(s => s.SlotOrderInSection)
            .ToListAsync();
        savedSlots.Should().HaveCount(2);
        savedSlots[0].MaxReRecordings.Should().Be(limit);
        savedSlots[0].AllowRecordingPlayback.Should().BeTrue();
        savedSlots[1].MaxReRecordings.Should().Be(0);
        savedSlots[1].AllowRecordingPlayback.Should().BeFalse();

        // Also confirm AI_ROLEPLAY accepts 0 cleanly when configured as single recording
        cmd.Request.Sections[0].Slots[0].MaxReRecordings = 0;
        var zeroResult = await new SaveOfficialBlueprintCommandHandler(db).Handle(cmd, CancellationToken.None);
        zeroResult.IsSuccess.Should().BeTrue(zeroResult.Error);

        var updatedRoleplaySlot = await db.ExamStructureSlots
            .AsNoTracking()
            .SingleAsync(s => s.QuestionTypeId == roleplayType.Id);
        updatedRoleplaySlot.MaxReRecordings.Should().Be(0);
    }

    // =========================================================================
    // P2-10: GenerateOfficialExamFollowUpCommandHandler respects injected TimeProvider
    // =========================================================================

    [Fact(DisplayName = "P2-10: GenerateOfficialExamFollowUpCommandHandler dùng TimeProvider được inject thay vì DateTime.UtcNow")]
    public async Task GenerateOfficialExamFollowUp_UsesInjectedTimeProvider()
    {
        await using var db = CreateDb();
        var shiftStart = new DateTime(2026, 12, 23, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = new DateTime(2026, 12, 23, 9, 0, 0, DateTimeKind.Utc);
        var clockPastEnd = new FakeTimeProvider(new DateTimeOffset(shiftEnd.AddMinutes(10), TimeSpan.Zero));

        const string deviceId = "BYOD-CLOCK-TEST-0001";
        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();
        var student = new User { Id = Guid.NewGuid(), Email = "sv.p210@fpt.edu.vn", FullName = "SV", StudentCode = "SE190210", Role = UserRole.Student, IsActive = true };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), ShiftName = "Ca 1", RoomLab = "R1", StartTime = shiftStart, EndTime = shiftEnd, Status = "in_progress", IsExamPublished = true };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = shiftStart,
            ExamDeadlineUtc = shiftEnd
        };

        db.AddRange(student, shift, ticket);
        await db.SaveChangesAsync();

        var handler = new GenerateOfficialExamFollowUpCommandHandler(
            db,
            clock: clockPastEnd);

        var res = await handler.Handle(new GenerateOfficialExamFollowUpCommand(
            ActorUserId: student.Id,
            TicketId: ticket.Id,
            SubmissionId: Guid.NewGuid(),
            DeviceId: deviceId,
            KioskSessionToken: rawToken), CancellationToken.None);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().Be("CONFLICT: Đã hết thời gian làm bài của ca thi (bao gồm 2 phút ân hạn).");

        // Same ticket with injected clock inside the shift window passes the shift-window check and reaches submission lookup
        var clockInWindow = new FakeTimeProvider(new DateTimeOffset(shiftStart.AddMinutes(10), TimeSpan.Zero));
        var inWindowRes = await new GenerateOfficialExamFollowUpCommandHandler(db, clock: clockInWindow)
            .Handle(new GenerateOfficialExamFollowUpCommand(
                ActorUserId: student.Id,
                TicketId: ticket.Id,
                SubmissionId: Guid.NewGuid(),
                DeviceId: deviceId,
                KioskSessionToken: rawToken), CancellationToken.None);

        inWindowRes.IsSuccess.Should().BeFalse();
        inWindowRes.Error.Should().Contain("NOT_FOUND:");
    }

    [Fact(DisplayName = "RT-P0-1: SYNC_ONLY cho phép chốt nháp Writing đã lưu (CanFinalizeSavedDraft) và idempotent replay Oral/Writing khi rớt ACK")]
    public async Task SubmitOfficialQuestionAnswer_InSyncOnly_AllowsCanFinalizeSavedDraftAndIdempotentReplay()
    {
        await using var db = CreateDb();
        var now = new DateTime(2026, 12, 23, 10, 0, 30, DateTimeKind.Utc);
        var deadline = new DateTime(2026, 12, 23, 10, 0, 0, DateTimeKind.Utc);
        var clock = new FakeTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
        const string deviceId = "BYOD-SYNC-REPLAY-001";
        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.rt1@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.rt1@fpt.edu.vn", FullName = "SV", StudentCode = "SE190901", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, Code = "PEN401", Name = "PEN401", Credits = 3, IsActive = true };
        var oralType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = officer.Id };
        var writeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITE", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slotOral = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = oralType.Id, MaxPoints = 5m, GradingMode = SlotGradingMode.TranscriptRubric, HasFollowUp = true, MaxFollowUpQuestions = 2 };
        var slotWrite = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = writeType.Id, MaxPoints = 5m, GradingMode = SlotGradingMode.TextRubric };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var qOral = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = oralType.Id, RubricId = rubric.Id, Title = "Oral Q", Content = "Speak", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var qWrite = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writeType.Id, RubricId = rubric.Id, Title = "Essay", Content = "Write", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-RT1", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, Title = "FE", ExamDate = new DateOnly(2026, 12, 23), CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = deadline.AddMinutes(-30), EndTime = deadline, Status = "in_progress", IsExamPublished = true };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = deadline.AddMinutes(-30),
            ExamDeadlineUtc = deadline,
            LastSyncAt = deadline.AddSeconds(-10),
            ResumeState = "SYNC_ONLY"
        };
        var sectionState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            AllocatedSeconds = 1800,
            StartedAt = deadline.AddMinutes(-30),
            DeadlineUtc = deadline,
            Status = TicketSectionStatus.TimedOut
        };
        var oralKey = OfficialExamAudioObjectKey.CreateForQuestion(shift.Id, ticket.Id, 1, student.StudentCode!, 1, 0, null);
        var oralSha = new string('a', 64);
        var savedOral = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = qOral.Id,
            AudioObjectKey = oralKey,
            AudioHashSha256 = oralSha,
            AudioVerifiedAt = deadline.AddMinutes(-1),
            TranscriptWhisper = "Saved oral answer",
            GradingStatus = "pending",
            SubmittedAt = deadline.AddMinutes(-1)
        };
        var savedWritingDraft = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = qWrite.Id,
            WrittenAnswerText = "Final saved essay draft before deadline.",
            DraftVersion = 3,
            GradingStatus = "draft",
            SubmittedAt = deadline.AddSeconds(-20)
        };

        db.AddRange(officer, student, semester, course, oralType, writeType, structure, section, slotOral, slotWrite, rubric, qOral, qWrite, examSet, session, sessionSet, candidate, shift, ticket, sectionState, savedOral, savedWritingDraft,
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qOral.Id, StructureSlotId = slotOral.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = qWrite.Id, StructureSlotId = slotWrite.Id, OrderIndex = 2 });
        await db.SaveChangesAsync();

        var handler = new SubmitOfficialQuestionAnswerCommandHandler(db, Mock.Of<IStorageService>(), clock: clock);

        // 1. Oral idempotent replay in SYNC_ONLY succeeds with CanRequestFollowUp = false
        var oralReplay = await handler.Handle(new SubmitOfficialQuestionAnswerCommand(
            student.Id, ticket.Id, qOral.Id, 0, null, oralKey, oralSha, "Saved oral answer", "Saved oral answer", null, 30, false, deviceId, rawToken),
            CancellationToken.None);
        oralReplay.IsSuccess.Should().BeTrue(oralReplay.Error);
        oralReplay.Value.SubmissionId.Should().Be(savedOral.Id);
        oralReplay.Value.CanRequestFollowUp.Should().BeFalse();

        // 2. Writing CanFinalizeSavedDraft in SYNC_ONLY finalizes the exact saved draft without needing ALLOW_LATE
        var writeFinalize = await handler.Handle(new SubmitOfficialQuestionAnswerCommand(
            student.Id, ticket.Id, qWrite.Id, 0, null, null, null, null, null, null, 45, false, deviceId, rawToken,
            WrittenAnswerText: "Final saved essay draft before deadline.", DraftVersion: 3),
            CancellationToken.None);
        writeFinalize.IsSuccess.Should().BeTrue(writeFinalize.Error);
        writeFinalize.Value.SubmissionId.Should().Be(savedWritingDraft.Id);

        // 3. Writing idempotent replay in SYNC_ONLY after ACK loss succeeds and suppresses WrittenAnswerText echo
        var writeReplay = await handler.Handle(new SubmitOfficialQuestionAnswerCommand(
            student.Id, ticket.Id, qWrite.Id, 0, null, null, null, null, null, null, 45, false, deviceId, rawToken,
            WrittenAnswerText: "Final saved essay draft before deadline.", DraftVersion: 3),
            CancellationToken.None);
        writeReplay.IsSuccess.Should().BeTrue(writeReplay.Error);
        writeReplay.Value.WrittenAnswerText.Should().BeNull();
    }

    [Fact(DisplayName = "RT-P1-4: GetAuditEvidenceQueryHandler lọc sạch marker [AZURE_PA_NO_SPEECH] kể cả khi IsSuspicious = true và ghép bằng |")]
    public async Task GetAuditEvidence_StripsNoSpeechMarkerEvenWhenCombinedWithFeedbackAndSuspicious()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.rt14@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.rt14@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.rt14@fpt.edu.vn", FullName = "SV", StudentCode = "SE190914", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN27", Name = "PEN", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", AcademicProgramId = program.Id, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "CLOZE", Name = "Part 1", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "PEN401", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 5 };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 5 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10m, GradingMode = SlotGradingMode.AudioNativeRubric, InputMode = ExamInputMode.VoiceOnly };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Word", Content = "Read", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var item = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = question.Id, OrderIndex = 1, PromptText = "manners", InternalWeight = 1m };
        var examSet = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "SET-RT14", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE", Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "R1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), ExaminerUserId = examiner.Id, Status = "completed" };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded };
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            QuestionItemId = item.Id,
            AudioObjectKey = "official-exams/rt14.webm",
            AudioHashSha256 = new string('e', 64),
            TranscriptWhisper = "uh",
            GradingStatus = "ai_graded",
            IsSuspicious = true,
            RequiresPronunciationReview = true,
            SuspiciousReason = $"Cần giảng viên nghe kiểm tra | {PronunciationAssessmentStatuses.NoSpeechMarker}"
        };

        db.AddRange(officer, examiner, student, program, course, semester, rubric, qType, structure, section, slot, question, item, examSet,
            new ExamSetQuestion { ExamSetId = examSet.Id, StructureSlotId = slot.Id, ExamQuestionId = question.Id, OrderIndex = 1 },
            session, sessionSet, shift, candidate, ticket, sub);
        await db.SaveChangesAsync();

        var paMock = new Mock<IPronunciationAssessmentService>();
        paMock.Setup(p => p.IsEnabledForCourse(It.IsAny<string?>(), It.IsAny<string?>())).Returns(true);
        paMock.Setup(p => p.IsEnabledForCourse(It.IsAny<string?>())).Returns(true);

        var res = await new GetAuditEvidenceQueryHandler(db, null, paMock.Object)
            .Handle(new GetAuditEvidenceQuery(shift.Id, examiner.Id), CancellationToken.None);
        res.IsSuccess.Should().BeTrue(res.Error);
        var ticketDto = res.Value.Single();
        var mainDto = ticketDto.MainSubmissions!.Single();
        mainDto.PronunciationAssessmentStatus.Should().Be(PronunciationAssessmentStatuses.NoSpeech);
        mainDto.SuspiciousReason.Should().Be("Cần giảng viên nghe kiểm tra");
        ticketDto.SuspiciousReason.Should().Be("Cần giảng viên nghe kiểm tra");
    }

    // =========================================================================
    // Shift Turnaround Gap (15m minimum for RoomLab & Proctor, not offline Examiner)
    // =========================================================================

    [Fact(DisplayName = "Turnaround-15m: Open/Batch/Update/Reassign/Reorganize chặn trùng phòng & Giám thị < 15 phút, cho phép >= 15 phút và không chặn Giám khảo")]
    public async Task ShiftSchedulingHandlers_Enforce15MinuteTurnaroundGapForRoomAndProctorOnly()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.turn@fpt.edu.vn", FullName = "EO Turnaround", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor1 = new User { Id = Guid.NewGuid(), Email = "p1.turn@fpt.edu.vn", FullName = "Giam Thi 1", Role = UserRole.Proctor, IsActive = true };
        var proctor2 = new User { Id = Guid.NewGuid(), Email = "p2.turn@fpt.edu.vn", FullName = "Giam Thi 2", Role = UserRole.Proctor, IsActive = true };
        var examiner1 = new User { Id = Guid.NewGuid(), Email = "e1.turn@fpt.edu.vn", FullName = "Giam Khao 1", Role = UserRole.Lecturer, IsActive = true };
        var examiner2 = new User { Id = Guid.NewGuid(), Email = "e2.turn@fpt.edu.vn", FullName = "Giam Khao 2", Role = UserRole.Lecturer, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA29", Name = "Fall 2029", StartDate = new DateOnly(2029, 9, 1), EndDate = new DateOnly(2029, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", AcademicProgramId = program.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "SE 45m", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 45, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamStructureId = structure.Id,
            Title = "PRN231 FE",
            ExamDate = new DateOnly(2029, 10, 10),
            Status = "scheduled",
            CreatedBy = officer.Id
        };

        var ca1Start = new DateTime(2029, 10, 10, 1, 0, 0, DateTimeKind.Utc); // 08:00 VN
        var ca1End = new DateTime(2029, 10, 10, 2, 0, 0, DateTimeKind.Utc);   // 09:00 VN
        var existingCa1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 101",
            StartTime = ca1Start,
            EndTime = ca1End,
            OriginalStartTime = ca1Start,
            OriginalEndTime = ca1End,
            ProctorUserId = proctor1.Id,
            ExaminerUserId = examiner1.Id,
            MaxSeats = 24,
            Status = "scheduled"
        };

        db.AddRange(
            officer, proctor1, proctor2, examiner1, examiner2, program, semester, course, structure, session, existingCa1,
            new CourseLecturer { CourseId = course.Id, LecturerUserId = examiner1.Id, AssignedByUserId = officer.Id },
            new CourseLecturer { CourseId = course.Id, LecturerUserId = examiner2.Id, AssignedByUserId = officer.Id });
        await db.SaveChangesAsync();

        var openHandler = new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator());
        var batchHandler = new BatchOpenExamShiftsCommandHandler(db);
        var updateHandler = new UpdateExamShiftCommandHandler(db);
        var reassignHandler = new ReassignExamShiftStaffCommandHandler(db);
        var reorgHandler = new ReorganizeSessionShiftsCommandHandler(db);

        // 1. OpenExamShift: 10m gap (09:10-10:10 VN) sharing RoomLab -> CONFLICT with 15 phút
        var roomGapFail = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 2", "Lab 101",
            ca1End.AddMinutes(10), ca1End.AddMinutes(70),
            proctor2.Id, examiner2.Id, 24), CancellationToken.None);
        roomGapFail.IsSuccess.Should().BeFalse();
        roomGapFail.Error.Should().Contain("CONFLICT").And.Contain("15 phút");

        // 2. OpenExamShift: 10m gap sharing ProctorUserId -> CONFLICT with 15 phút
        var proctorGapFail = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 2", "Lab 102",
            ca1End.AddMinutes(10), ca1End.AddMinutes(70),
            proctor1.Id, examiner2.Id, 24), CancellationToken.None);
        proctorGapFail.IsSuccess.Should().BeFalse();
        proctorGapFail.Error.Should().Contain("CONFLICT").And.Contain("15 phút");

        // 3. OpenExamShift: 5m gap with different Room & Proctor, sharing ExaminerUserId -> ALLOWED
        var examinerGapOk = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 2", "Lab 102",
            ca1End.AddMinutes(5), ca1End.AddMinutes(65),
            proctor2.Id, examiner1.Id, 24), CancellationToken.None);
        examinerGapOk.IsSuccess.Should().BeTrue(examinerGapOk.Error);
        var ca2ShiftId = examinerGapOk.Value.Id;

        // 4. ReassignExamShiftStaff: assigning proctor1 to Ca 2 (only 5m after Ca 1 where proctor1 works) -> CONFLICT 15 phút
        var reassignFail = await reassignHandler.Handle(new ReassignExamShiftStaffCommand(
            officer.Id, UserRole.ExaminationOfficer, ca2ShiftId, proctor1.Id, examiner1.Id, "Đổi thử"),
            CancellationToken.None);
        reassignFail.IsSuccess.Should().BeFalse();
        reassignFail.Error.Should().Contain("CONFLICT").And.Contain("15 phút");

        // 5. UpdateExamShift: changing Ca 2 room to Lab 101 (5m after Ca 1) -> CONFLICT 15 phút
        var updateRoomFail = await updateHandler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, ca2ShiftId,
            "Ca 2", "Lab 101", ca1End.AddMinutes(5), ca1End.AddMinutes(65),
            proctor2.Id, examiner1.Id, MaxSeats: 24), CancellationToken.None);
        updateRoomFail.IsSuccess.Should().BeFalse();
        updateRoomFail.Error.Should().Contain("CONFLICT").And.Contain("15 phút");

        // 6. OpenExamShift: Exact 15m gap (09:15-10:15 VN) sharing BOTH RoomLab AND ProctorUserId -> ALLOWED
        var exact15mOk = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 3", "Lab 101",
            ca1End.AddMinutes(15), ca1End.AddMinutes(75),
            proctor1.Id, examiner2.Id, 24), CancellationToken.None);
        exact15mOk.IsSuccess.Should().BeTrue(exact15mOk.Error);
        var ca3ShiftId = exact15mOk.Value.Id;

        // 7. BatchOpenExamShifts: 10m gap after Ca 3 (end + 10m) sharing RoomLab or Proctor -> CONFLICT 15 phút
        var ca3End = ca1End.AddMinutes(75);
        var batchRoomFail = await batchHandler.Handle(new BatchOpenExamShiftsCommand(
            officer.Id, session.Id, "Ca 4", ca3End.AddMinutes(10), ca3End.AddMinutes(70),
            [new BatchOpenExamShiftRoomDto { RoomLab = "Lab 101", MaxSeats = 24, ProctorUserId = proctor2.Id, ExaminerUserId = examiner2.Id }]), CancellationToken.None);
        batchRoomFail.IsSuccess.Should().BeFalse();
        batchRoomFail.Error.Should().Contain("CONFLICT").And.Contain("15 phút");

        var batchProctorFail = await batchHandler.Handle(new BatchOpenExamShiftsCommand(
            officer.Id, session.Id, "Ca 4", ca3End.AddMinutes(10), ca3End.AddMinutes(70),
            [new BatchOpenExamShiftRoomDto { RoomLab = "Lab 103", MaxSeats = 24, ProctorUserId = proctor1.Id, ExaminerUserId = examiner2.Id }]), CancellationToken.None);
        batchProctorFail.IsSuccess.Should().BeFalse();
        batchProctorFail.Error.Should().Contain("CONFLICT").And.Contain("15 phút");

        // 8a. OpenExamShift reverse direction: new shift ending 10m BEFORE Ca 1 starts -> CONFLICT 15 phút
        var reverseGapFail = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca Truoc Sat", "Lab 109",
            ca1Start.AddMinutes(-70), ca1Start.AddMinutes(-10),
            proctor1.Id, examiner2.Id, 24), CancellationToken.None);
        reverseGapFail.IsSuccess.Should().BeFalse();
        reverseGapFail.Error.Should().Contain("CONFLICT").And.Contain("15 phút");

        // 8b. UpdateExamShift: changing only MaxSeats on a legacy tight shift (no room/time/proctor change) -> ALLOWED
        var legacyTightShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Legacy",
            RoomLab = "Lab 101",
            StartTime = ca1Start.AddMinutes(-70),
            EndTime = ca1Start.AddMinutes(-10), // 10m before Ca 1 on same room & proctor
            OriginalStartTime = ca1Start.AddMinutes(-70),
            OriginalEndTime = ca1Start.AddMinutes(-10),
            ProctorUserId = proctor1.Id,
            ExaminerUserId = examiner2.Id,
            MaxSeats = 24,
            Status = "scheduled"
        };
        db.RealExamSessionShifts.Add(legacyTightShift);
        await db.SaveChangesAsync();

        var updateSeatsOnlyOk = await updateHandler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, legacyTightShift.Id,
            "Ca Legacy", "Lab 101", legacyTightShift.StartTime, legacyTightShift.EndTime,
            proctor1.Id, examiner2.Id, MaxSeats: 20), CancellationToken.None);
        updateSeatsOnlyOk.IsSuccess.Should().BeTrue(updateSeatsOnlyOk.Error);

        // 8c. UpdateExamShift: changing ONLY ProctorUserId to free proctor2 on legacy tight shift (keeping legacy tight RoomLab) -> ALLOWED (parity with FE)
        var updateProctorOnlyOk = await updateHandler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, legacyTightShift.Id,
            "Ca Legacy", "Lab 101", legacyTightShift.StartTime, legacyTightShift.EndTime,
            proctor2.Id, examiner2.Id, MaxSeats: 20), CancellationToken.None);
        updateProctorOnlyOk.IsSuccess.Should().BeTrue(updateProctorOnlyOk.Error);

        // 9. ReorganizeSessionShifts: dry-run & commit SPLIT_TO_NEW_SHIFT targeting 10m after Ca 1 reports/blocks room & proctor 15m conflicts
        var reorgDryRun = await reorgHandler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.SplitToNewShift,
            DryRun: true,
            SourceShiftIds: [ca3ShiftId],
            TargetShiftGroupName: "Ca 3 Moi",
            TargetStartTime: ca1End.AddMinutes(10),
            TargetEndTime: ca1End.AddMinutes(70)), CancellationToken.None);
        reorgDryRun.IsSuccess.Should().BeTrue(reorgDryRun.Error);
        reorgDryRun.Value.Conflicts.Should().Contain(c => c.Field == "roomLab" && c.Message.Contains("15 phút"));
        reorgDryRun.Value.Conflicts.Should().Contain(c => c.Field == "proctorUserId" && c.Message.Contains("15 phút"));
        reorgDryRun.Value.Conflicts.Should().NotContain(c => c.Field == "examinerUserId");

        var reorgCommitFail = await reorgHandler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.SplitToNewShift,
            DryRun: false,
            SourceShiftIds: [ca3ShiftId],
            TargetShiftGroupName: "Ca 3 Moi",
            TargetStartTime: ca1End.AddMinutes(10),
            TargetEndTime: ca1End.AddMinutes(70)), CancellationToken.None);
        reorgCommitFail.IsSuccess.Should().BeFalse();
        reorgCommitFail.Error.Should().Contain("CONFLICT").And.Contain("15 phút");
    }

    // =========================================================================
    // PR #120 Audit Remediation: P0-1, P0-2, Offline Examiner Multi-Room, P1-3, P1-4, P1-10, P1-11
    // =========================================================================

    [Fact(DisplayName = "PR120-P0/P1: Giám khảo chấm sau đa phòng, bù giờ không bị chặn bởi Examiner/completed, lịch ca chặn đè giờ bù +2p, busy-schedules & lý do hủy phòng & mặc định AI_ROLEPLAY=0")]
    public async Task Pr120AuditFixes_OfflineExaminer_RecoveryOccupiedEnd_BusySchedules_CancelReason_AndBlueprintDefaults()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.pr120@fpt.edu.vn", FullName = "EO PR120", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "dh.pr120@fpt.edu.vn", FullName = "DH PR120", Role = UserRole.DepartmentHead, IsActive = true };
        var p1 = new User { Id = Guid.NewGuid(), Email = "p1.pr120@fpt.edu.vn", FullName = "GT 1", Role = UserRole.Proctor, IsActive = true };
        var p2 = new User { Id = Guid.NewGuid(), Email = "p2.pr120@fpt.edu.vn", FullName = "GT 2", Role = UserRole.Proctor, IsActive = true };
        var p3 = new User { Id = Guid.NewGuid(), Email = "p3.pr120@fpt.edu.vn", FullName = "GT 3", Role = UserRole.Proctor, IsActive = true };
        var sharedExaminer = new User { Id = Guid.NewGuid(), Email = "gk.pr120@fpt.edu.vn", FullName = "GK Chung", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.pr120@fpt.edu.vn", FullName = "SV PR120", StudentCode = "SE191120", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN", Name = "PEN", IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA29", Name = "Fall 2029", StartDate = new DateOnly(2029, 9, 1), EndDate = new DateOnly(2029, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN401", AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "PEN 45m", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 45, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamStructureId = structure.Id,
            Title = "PEN401 FE",
            ExamDate = new DateOnly(2029, 10, 10),
            Status = "scheduled",
            CreatedBy = officer.Id
        };

        var ca1Start = new DateTime(2029, 10, 10, 1, 0, 0, DateTimeKind.Utc); // 08:00 VN
        var ca1End = new DateTime(2029, 10, 10, 2, 0, 0, DateTimeKind.Utc);   // 09:00 VN

        db.AddRange(
            officer, head, p1, p2, p3, sharedExaminer, student, program, semester, course, structure, session,
            new CourseLecturer { CourseId = course.Id, LecturerUserId = sharedExaminer.Id, AssignedByUserId = head.Id });
        await db.SaveChangesAsync();

        // 1. Offline Examiner Multi-Room: 3 parallel rooms in Ca 1 with 3 distinct Proctors and 1 shared Examiner -> ALLOWED
        var batchHandler = new BatchOpenExamShiftsCommandHandler(db);
        var multiRoom = await batchHandler.Handle(new BatchOpenExamShiftsCommand(
            officer.Id, session.Id, "Ca 1", ca1Start, ca1End,
            [
                new BatchOpenExamShiftRoomDto { RoomLab = "Lab 101", MaxSeats = 24, ProctorUserId = p1.Id, ExaminerUserId = sharedExaminer.Id },
                new BatchOpenExamShiftRoomDto { RoomLab = "Lab 102", MaxSeats = 24, ProctorUserId = p2.Id, ExaminerUserId = sharedExaminer.Id },
                new BatchOpenExamShiftRoomDto { RoomLab = "Lab 103", MaxSeats = 24, ProctorUserId = p3.Id, ExaminerUserId = sharedExaminer.Id }
            ]), CancellationToken.None);
        multiRoom.IsSuccess.Should().BeTrue(multiRoom.Error);
        var lab101ShiftId = multiRoom.Value.Shifts.Single(s => s.RoomLab == "Lab 101").Id;
        var lab103ShiftId = multiRoom.Value.Shifts.Single(s => s.RoomLab == "Lab 103").Id;

        // 2. P0-1 + P1-11: Next shift at 09:00 sharing ONLY Examiner (Lab 104, p2) + completed shift on Lab 101 at 09:05 do NOT truncate recovery compensation
        var nextExaminerOnlyShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 2 Chung GK",
            RoomLab = "Lab 104",
            StartTime = ca1End, // 09:00 (0m after Ca 1)
            EndTime = ca1End.AddHours(1),
            ProctorUserId = p2.Id,
            ExaminerUserId = sharedExaminer.Id,
            MaxSeats = 24,
            Status = "scheduled"
        };
        var completedNextShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Da Dong",
            RoomLab = "Lab 102",
            StartTime = ca1End.AddMinutes(5),
            EndTime = ca1End.AddMinutes(65),
            ProctorUserId = p1.Id,
            ExaminerUserId = sharedExaminer.Id,
            MaxSeats = 24,
            Status = "completed"
        };
        var lab101Entity = await db.RealExamSessionShifts.SingleAsync(s => s.Id == lab101ShiftId);
        lab101Entity.Status = "in_progress";
        const string deviceId = "DEV-PR120-KIOSK-0001";
        const string rawToken = "tok-pr120";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = lab101ShiftId,
            Shift = lab101Entity,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = ca1Start,
            ExamDeadlineUtc = ca1Start.AddMinutes(45), // Blueprint 45m trong ca 60m (15m buffer CT-6)
            LastSyncAt = ca1Start.AddMinutes(40),
            ResumeState = "RESUME_READY"
        };
        var approvedIncident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            Kind = "SESSION_INTERRUPTED",
            Status = "APPROVED",
            DetectedAt = ca1Start.AddMinutes(40), // 08:40 VN (còn 5m = 300s)
            ReportedAt = ca1Start.AddMinutes(41),
            ResolvedAt = ca1Start.AddMinutes(49),
            ResolvedBy = officer.Id
        };
        db.AuditLogs.Add(RecoveryEvidenceFixture.Fault(ticket, approvedIncident.DetectedAt));
        db.AddRange(nextExaminerOnlyShift, completedNextShift, ticket, approvedIncident);
        await db.SaveChangesAsync();

        var resumeRes = await new RecoveryHandler(db, new FakeTimeProvider(ca1Start.AddMinutes(50)))
            .Handle(new RecoveryRequest(
                student.Id,
                ticket.Id,
                Report: new SyncReport(0),
                DeviceId: deviceId,
                SessionToken: rawToken,
                ResumeId: approvedIncident.Id), CancellationToken.None);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
        var resumedTicket = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        resumedTicket.CompensatedSeconds.Should().Be(600);
        resumedTicket.ExamDeadlineUtc.Should().Be(ca1Start.AddMinutes(55)); // 08:55 <= ca1End (09:00), không bị cắt bởi ca kế hay vượt Shift.EndTime

        // Bảo toàn kiểm chứng tương thích dữ liệu bù giờ cũ trong DB (09:05 deadline + 2m grace + 15m turnaround = 09:22):
        var trackedLegacyCompTicket = await db.StudentExamTickets.SingleAsync(t => t.Id == ticket.Id);
        trackedLegacyCompTicket.CompensatedSeconds = 300;
        trackedLegacyCompTicket.ExamDeadlineUtc = ca1End.AddMinutes(5);
        await db.SaveChangesAsync();

        // 09:05 deadline + 2 minutes for submission + 15 minutes turnaround = 09:22.
        var openHandler = new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator());
        var overlapCompensated = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 2 De Gio Bu", "Lab 101",
            ca1End.AddMinutes(4), ca1End.AddMinutes(64),
            p3.Id, sharedExaminer.Id, 24), CancellationToken.None);
        overlapCompensated.IsSuccess.Should().BeFalse();
        overlapCompensated.Error.Should().Contain("CONFLICT");

        var turnaroundBlocked = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 2 Thieu Dem 15p", "Lab 101",
            ca1End.AddMinutes(21), ca1End.AddMinutes(81),
            p3.Id, sharedExaminer.Id, 24), CancellationToken.None);
        turnaroundBlocked.IsSuccess.Should().BeFalse();
        turnaroundBlocked.Error.Should().Contain("CONFLICT");
        turnaroundBlocked.Error.Should().Contain("15 phút");

        var afterCompensatedOk = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 2 Sau Gio Bu + 15p", "Lab 101",
            ca1End.AddMinutes(22), ca1End.AddMinutes(82),
            p3.Id, sharedExaminer.Id, 24), CancellationToken.None);
        afterCompensatedOk.IsSuccess.Should().BeTrue(afterCompensatedOk.Error);

        // The proctor starting at 09:15 cannot meet the 15-minute turnaround from 09:07.
        var p3ConflictShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca P3 0915",
            RoomLab = "Lab 109",
            StartTime = ca1End.AddMinutes(15),
            EndTime = ca1End.AddMinutes(75),
            ProctorUserId = p3.Id,
            ExaminerUserId = sharedExaminer.Id,
            MaxSeats = 24,
            Status = "scheduled"
        };
        db.RealExamSessionShifts.Add(p3ConflictShift);
        await db.SaveChangesAsync();

        var reassignBlockedByCompensated = await new ReassignExamShiftStaffCommandHandler(db, new FakeTimeProvider(ca1Start.AddMinutes(50)))
            .Handle(new ReassignExamShiftStaffCommand(officer.Id, UserRole.ExaminationOfficer, lab101ShiftId, p3.Id, sharedExaminer.Id, "Đổi GT test bù giờ"), CancellationToken.None);
        reassignBlockedByCompensated.IsSuccess.Should().BeFalse();
        reassignBlockedByCompensated.Error.Should().StartWith("CONFLICT:");

        // 3c. P0-1 (Red-Team): Recovery on a shift with ProctorUserId == null must NOT throw InvalidOperationException
        var nullProctorShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Null Proctor",
            RoomLab = "Lab 199",
            StartTime = ca1Start,
            EndTime = ca1End,
            ProctorUserId = null,
            ExaminerUserId = sharedExaminer.Id,
            MaxSeats = 24,
            Status = "in_progress"
        };
        const string nullProctorDevice = "DEV-PR120-NULLPR-001";
        const string nullProctorToken = "tok-nullpr";
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv2-pr120@fpt.edu.vn", FullName = "SV2 PR120", Role = UserRole.Student, StudentCode = "SE190889", IsActive = true };
        var nullProctorTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = nullProctorShift.Id,
            Shift = nullProctorShift,
            StudentId = student2.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = nullProctorDevice,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(nullProctorToken),
            ExamStartedAt = ca1Start,
            ExamDeadlineUtc = ca1End,
            LastSyncAt = ca1Start.AddMinutes(40),
            ResumeState = "RESUME_READY"
        };
        var nullProctorIncident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = nullProctorTicket.Id,
            Kind = "SESSION_INTERRUPTED",
            Status = "APPROVED",
            DetectedAt = ca1Start.AddMinutes(45),
            ReportedAt = ca1Start.AddMinutes(46),
            ResolvedAt = ca1Start.AddMinutes(55),
            ResolvedBy = officer.Id
        };
        db.AddRange(nullProctorShift, student2, nullProctorTicket, nullProctorIncident);
        await db.SaveChangesAsync();

        var nullProctorResume = await new RecoveryHandler(db, new FakeTimeProvider(ca1End))
            .Handle(new RecoveryRequest(
                student2.Id,
                nullProctorTicket.Id,
                Report: new SyncReport(0),
                DeviceId: nullProctorDevice,
                SessionToken: nullProctorToken,
                ResumeId: nullProctorIncident.Id), CancellationToken.None);
        nullProctorResume.IsSuccess.Should().BeTrue(nullProctorResume.Error);
        nullProctorTicket.CompensatedSeconds.Should().Be(0, "approval without system evidence grants no time");

        // 4. P1-3: GetOfficialExamBusySchedules includes completed shifts AND compensated EndTime (+2m grace)
        var busyRes = await new GetOfficialExamBusySchedulesQueryHandler(db)
            .Handle(new GetOfficialExamBusySchedulesQuery(officer.Id, UserRole.ExaminationOfficer, semester.Id), CancellationToken.None);
        busyRes.IsSuccess.Should().BeTrue(busyRes.Error);
        busyRes.Value.Should().Contain(b => b.ShiftId == completedNextShift.Id);
        busyRes.Value.Single(b => b.ShiftId == lab101ShiftId).EndTime.Should().Be(ca1End.AddMinutes(7));

        // 5. P1-4: Cancelling a shift via UpdateExamShiftStatus requires a non-empty reason
        var statusHandler = new UpdateExamShiftStatusCommandHandler(db);
        var cancelNoReason = await statusHandler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, lab103ShiftId, "cancelled", null),
            CancellationToken.None);
        cancelNoReason.IsSuccess.Should().BeFalse();
        cancelNoReason.Error.Should().StartWith("VALIDATION:");

        var cancelWithReason = await statusHandler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, lab103ShiftId, "cancelled", "Dồn phòng do ít thí sinh"),
            CancellationToken.None);
        cancelWithReason.IsSuccess.Should().BeTrue(cancelWithReason.Error);

        // 6. P1-10: SaveOfficialBlueprint defaults omitted (null) MaxReRecordings to 0 for AI_ROLEPLAY and 1 for ORAL_STANDARD
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "RP", Name = "Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, CreatedBy = head.Id, IsActive = true };
        var oralType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = head.Id, IsActive = true };
        db.AddRange(roleplayType, oralType);
        await db.SaveChangesAsync();

        var saveBpRes = await new SaveOfficialBlueprintCommandHandler(db).Handle(new SaveOfficialBlueprintCommand(
            CourseId: course.Id,
            Request: new SaveOfficialBlueprintRequest
            {
                Name = "Default ReRecording Test",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 10,
                        Rubric = new SaveBlueprintRubricInput
                        {
                            Name = "Default Rubric",
                            Criteria =
                            [
                                new SaveBlueprintRubricCriterionInput
                                {
                                    CriterionName = "Fluency",
                                    Description = "Spoken fluency",
                                    MaxScore = 5m,
                                    Weight = 0.5m,
                                    OrderIndex = 1
                                },
                                new SaveBlueprintRubricCriterionInput
                                {
                                    CriterionName = "Accuracy",
                                    Description = "Content accuracy",
                                    MaxScore = 5m,
                                    Weight = 0.5m,
                                    OrderIndex = 2
                                }
                            ]
                        },
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = roleplayType.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, MaxReRecordings = null },
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 2, QuestionTypeId = oralType.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, MaxReRecordings = null }
                        ]
                    }
                ]
            },
            ActorUserId: head.Id,
            ActorRole: UserRole.DepartmentHead), CancellationToken.None);
        saveBpRes.IsSuccess.Should().BeTrue(saveBpRes.Error);
        var savedSlots = await db.ExamStructureSlots.AsNoTracking()
            .Where(s => s.StructureId == saveBpRes.Value.Blueprint.Id)
            .OrderBy(s => s.GlobalOrderIndex)
            .ToListAsync();
        savedSlots[0].MaxReRecordings.Should().Be(0);
        savedSlots[1].MaxReRecordings.Should().Be(1);
    }
}
