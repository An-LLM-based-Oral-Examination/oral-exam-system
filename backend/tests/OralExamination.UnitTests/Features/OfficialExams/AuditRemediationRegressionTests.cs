using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.DeadLetterQueue.Commands.ResolveDlqTask;
using OralExamination.Application.Features.DeadLetterQueue.Queries.GetDlqTasks;
using OralExamination.Application.Features.InClassShifts.Commands.UpdateInClassShift;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;
using DlqEntity = OralExamination.Domain.Entities.DeadLetterQueue;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class AuditRemediationRegressionTests
{
    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"audit-remediation-{Guid.NewGuid():N}")
            .Options);

    private sealed class StubHttpHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(responder(request));
    }

    [Fact(DisplayName = "AR-01: Azure PA1 phân biệt NotEnabled / NoSpeech / ServiceError và PronunciationAssessmentStatuses không gán nhầm NO_SPEECH")]
    public async Task AzurePronunciation_DistinguishesServiceErrorFromNoSpeech()
    {
        using var disabledSvc = new AzurePronunciationAssessmentService(
            Options.Create(new AzureSpeechOptions { Enabled = false }),
            NullLogger<AzurePronunciationAssessmentService>.Instance);

        var disabledOutcome = await disabledSvc.AssessDetailedAsync(new PronunciationAssessmentRequest(
            AudioBytes: [1, 2, 3],
            FileName: "w1.webm",
            CourseCode: "ENT001",
            QuestionArchetype: QuestionArchetype.OralClozeReadAloud,
            ReferenceText: "cities",
            IsIndividualWord: true));
        disabledOutcome.FailureKind.Should().Be(PronunciationAssessmentFailureKind.NotEnabled);

        using var enabledSvc = new AzurePronunciationAssessmentService(
            Options.Create(new AzureSpeechOptions
            {
                Enabled = true,
                SubscriptionKey = "test-key-only",
                Region = "eastasia",
                EnabledCoursePrefixes = ["ENT", "PEN"]
            }),
            NullLogger<AzurePronunciationAssessmentService>.Instance);

        var emptyOutcome = await enabledSvc.AssessDetailedAsync(new PronunciationAssessmentRequest(
            AudioBytes: [],
            FileName: "empty.webm",
            CourseCode: "ENT001",
            QuestionArchetype: QuestionArchetype.OralClozeReadAloud,
            ReferenceText: "cities",
            IsIndividualWord: true));
        emptyOutcome.FailureKind.Should().Be(PronunciationAssessmentFailureKind.NoSpeech);

        var oversizedOutcome = await enabledSvc.AssessDetailedAsync(new PronunciationAssessmentRequest(
            AudioBytes: new byte[AzurePronunciationAssessmentService.MaxInputAudioBytes + 1],
            FileName: "huge.webm",
            CourseCode: "ENT001",
            QuestionArchetype: QuestionArchetype.OralClozeReadAloud,
            ReferenceText: "cities",
            IsIndividualWord: true));
        oversizedOutcome.FailureKind.Should().Be(PronunciationAssessmentFailureKind.ServiceError);
        oversizedOutcome.FailureReason.Should().NotBeNullOrWhiteSpace();

        var resolvedWithMarker = PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: true,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: string.Empty,
            suspiciousReason: $"{PronunciationAssessmentStatuses.ServiceErrorMarker} Azure 429");
        resolvedWithMarker.Should().Be(PronunciationAssessmentStatuses.ServiceError);

        var resolvedTrulyEmpty = PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: true,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: string.Empty,
            suspiciousReason: null);
        resolvedTrulyEmpty.Should().Be(PronunciationAssessmentStatuses.NoSpeech);
    }

    [Fact(DisplayName = "AR-02: DualModelGradingOrchestrator mở fallback single-model khi DualModel tắt hoặc thiếu OpenAI key")]
    public async Task DualModelOrchestrator_RelaxesStrictSingleModel_WhenDualModelDisabled()
    {
        var calledUrls = new List<string>();
        var handler = new StubHttpHandler(req =>
        {
            var url = req.RequestUri!.ToString();
            calledUrls.Add(url);
            if (url.Contains("gemini-3.8-flash", StringComparison.OrdinalIgnoreCase))
            {
                return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
                {
                    Content = new StringContent("{\"error\":\"overloaded\"}", Encoding.UTF8, "application/json")
                };
            }

            const string okPayload = """
            {
              "candidates": [
                {
                  "content": {
                    "parts": [
                      {
                        "text": "{\"CotTrace\":\"Fallback OK\",\"Score\":8.0,\"ConfidenceScore\":0.90,\"IsSuspicious\":false,\"SuspiciousReason\":null,\"Feedback\":\"Good explanation.\",\"FollowUpPrompt\":null,\"Details\":[{\"CriterionId\":\"c-1\",\"EvidenceQuote\":\"DI injects dependencies\",\"Score\":8.0,\"Comment\":\"Good\"}]}"
                      }
                    ]
                  }
                }
              ]
            }
            """;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(okPayload, Encoding.UTF8, "application/json")
            };
        });

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKey"] = "unit-test-key",
                ["Gemini:Model"] = "gemini-3.8-flash",
                ["Gemini:FastModel"] = "gemini-3.5-flash-lite"
            })
            .Build();

        var geminiService = new GeminiAiGradingService(new HttpClient(handler), config);
        var openAiMock = new Mock<ICrossFamilyJudgeClient>();
        openAiMock.SetupGet(x => x.IsConfigured).Returns(false);

        var orchestrator = new DualModelGradingOrchestrator(
            geminiService,
            openAiMock.Object,
            Options.Create(new DualModelGradingOptions { Enabled = false }),
            NullLogger<DualModelGradingOrchestrator>.Instance);

        var input = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Explain DI",
            SampleAnswer = "Dependency injection decouples dependencies.",
            Transcript = "DI injects dependencies into classes cleanly.",
            StrictSingleModel = true,
            EnableBorderlineDualPass = true,
            EnableCrossFamilyCouncil = true,
            Criteria = [new AiGradingCriterion { Id = "c-1", Name = "Core", Description = "DI", MaxScore = 10m, Weight = 1.0m }]
        };

        var result = await orchestrator.GradeAnswerAsync(input, CancellationToken.None);
        result.Score.Should().Be(8.0m);
        calledUrls.Should().Contain(u => u.Contains("gemini-3.8-flash", StringComparison.OrdinalIgnoreCase));
        calledUrls.Should().Contain(u => u.Contains("gemini-3.5-flash-lite", StringComparison.OrdinalIgnoreCase));
    }

    [Fact(DisplayName = "AR-03: UpdateExamSet (ExamSetInlineQuestionHelper) cho phép câu tạo tay môn Tiếng Anh không có CLO dù môn có CLO active")]
    public async Task UpdateExamSet_AllowsMissingCloForEnglishCourse_EvenWhenActiveCloExists()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head@fpt.edu.vn", FullName = "TBM", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENG101", Name = "English 101", Credits = 3, SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var courseLecturer = new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lecturer.Id, SemesterId = semester.Id, AssignedByUserId = head.Id };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Legacy CLO", IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Official", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "ENG-SET-01", Status = ExamSetStatus.Draft, CreatedBy = lecturer.Id, IsActive = true, IsSampleSet = false };
        db.AddRange(head, lecturer, semester, course, courseLecturer, clo, qType, structure, section, slot, examSet);
        await db.SaveChangesAsync();

        var inline = new CreateInlineExamQuestionDto
        {
            Title = "Introduce your hometown",
            Content = "Describe your hometown and what makes it special.",
            SampleAnswer = new string('A', 60),
            KeyPoints = ["Hometown", "Culture"],
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            CloId = null,
            QuestionTypeId = qType.Id,
            StructureSlotId = slot.Id,
            Rubric = new RubricDraftDto(
                "English Rubric",
                null,
                10.00m,
                [
                    new RubricCriterionDraftDto("Fluency", 5.00m, 0.5m, BloomLevel.Understand, "Fluency", 1),
                    new RubricCriterionDraftDto("Pronunciation", 5.00m, 0.5m, BloomLevel.Understand, "Pronunciation", 2)
                ])
        };

        var result = await new UpdateExamSetCommandHandler(db).Handle(
            new UpdateExamSetCommand(examSet.Id, null, [], lecturer.Id, lecturer.Role, [inline]),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        var createdQuestions = await db.ExamQuestions.AsNoTracking().Where(q => q.CourseId == course.Id).ToListAsync();
        createdQuestions.Should().NotBeEmpty();
        createdQuestions.Should().OnlyContain(q => q.CloId == null);
    }

    [Fact(DisplayName = "AR-04: VerifyGradeCertificate ẩn PII với khách ẩn danh & Giám thị (proctor), chặn role lệch, chỉ hiện dòng của chính SV, và hiện đủ cho Khảo thí")]
    public async Task VerifyGradeCertificate_RedactsPiiForAnonymous_AndScopesByViewerRole()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "proctor@fpt.edu.vn", FullName = "Giám thị 1", Role = UserRole.Proctor, IsActive = true };
        var student1 = new User { Id = Guid.NewGuid(), Email = "sv1@fpt.edu.vn", FullName = "Nguyễn Văn Một", StudentCode = "SE180001", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv2@fpt.edu.vn", FullName = "Trần Thị Hai", StudentCode = "SE180002", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", Credits = 3, SemesterId = semester.Id, Semester = semester, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, Course = course, SemesterId = semester.Id, Semester = semester, Title = "FE SWD", ExamDate = new(2026, 11, 20), Status = "published", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, Session = session, ShiftName = "Ca 1", RoomLab = "Lab 1", ProctorUserId = proctor.Id, StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, Shift = shift, Student = student1, StudentId = student1.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
        var t2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, Shift = shift, Student = student2, StudentId = student2.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
        var a1 = new LecturerAudit { Id = Guid.NewGuid(), Ticket = t1, TicketId = t1.Id, LecturerId = officer.Id, OriginalAiScore = 8.5m, AuditedScore = 8.5m, OverrideReason = "OK", IsLocked = true };
        var a2 = new LecturerAudit { Id = Guid.NewGuid(), Ticket = t2, TicketId = t2.Id, LecturerId = officer.Id, OriginalAiScore = 9.0m, AuditedScore = 9.0m, OverrideReason = "OK", IsLocked = true };
        db.AddRange(officer, proctor, student1, student2, semester, course, session, shift, t1, t2, a1, a2);
        await db.SaveChangesAsync();

        shift.StudentExamTickets = [t1, t2];
        var rows = ExamShiftCertificateHashGenerator.BuildGradeRows(shift);
        var hash = ExamShiftCertificateHashGenerator.ComputeCertificateHash(shift, rows);
        shift.CertificateHash = hash;
        await db.SaveChangesAsync();

        var handler = new VerifyGradeCertificateQueryHandler(db);

        // Anonymous public lookup -> valid seal, 0 PII rows exposed
        var anon = await handler.Handle(VerifyGradeCertificateQuery.ForPublicEndpoint(hash), CancellationToken.None);
        anon.IsSuccess.Should().BeTrue(anon.Error);
        anon.Value.Status.Should().Be("VALID");
        anon.Value.TotalStudents.Should().Be(2);
        anon.Value.LockedTicketsCount.Should().Be(2);
        anon.Value.IsPiiRedacted.Should().BeTrue();
        anon.Value.StudentScores.Should().BeEmpty();

        // Assigned Proctor of the shift -> FORBIDDEN from viewing grades (Taboo #14)
        var proctorRes = await handler.Handle(VerifyGradeCertificateQuery.ForPublicEndpoint(hash, proctor.Id, UserRole.Proctor), CancellationToken.None);
        proctorRes.IsSuccess.Should().BeTrue(proctorRes.Error);
        proctorRes.Value.IsPiiRedacted.Should().BeTrue();
        proctorRes.Value.StudentScores.Should().BeEmpty();
        proctorRes.Value.ProctorName.Should().BeEmpty();

        // Stale/mismatched JWT ViewerRole -> fail-closed
        var mismatchedRole = await handler.Handle(VerifyGradeCertificateQuery.ForPublicEndpoint(hash, officer.Id, UserRole.Student), CancellationToken.None);
        mismatchedRole.IsSuccess.Should().BeTrue(mismatchedRole.Error);
        mismatchedRole.Value.IsPiiRedacted.Should().BeTrue();
        mismatchedRole.Value.StudentScores.Should().BeEmpty();

        // Student 1 -> sees ONLY Student 1's own row
        var sv1 = await handler.Handle(VerifyGradeCertificateQuery.ForPublicEndpoint(hash, student1.Id, UserRole.Student), CancellationToken.None);
        sv1.IsSuccess.Should().BeTrue(sv1.Error);
        sv1.Value.IsPiiRedacted.Should().BeTrue();
        sv1.Value.StudentScores.Should().ContainSingle(r => r.StudentCode == "SE180001" && r.FinalScore == 8.5m);

        // Examination Officer -> sees full table unredacted
        var eo = await handler.Handle(VerifyGradeCertificateQuery.ForPublicEndpoint(hash, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        eo.IsSuccess.Should().BeTrue(eo.Error);
        eo.Value.IsPiiRedacted.Should().BeFalse();
        eo.Value.StudentScores.Should().HaveCount(2);
    }

    [Fact(DisplayName = "AR-05: ResolveDlqTask tra GradingJobs qua CorrelationId, chặn đóng câu failed chưa có điểm kể cả khi vé đã có LecturerAudit, và thăng hạng vé khi đủ điểm")]
    public async Task ResolveDlqTask_BlocksUnscoredFailedOfficialSubmission_AndClearsStatusWhenScored()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.dlq@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.dlq@fpt.edu.vn", FullName = "SV DLQ", StudentCode = "SE180999", Role = UserRole.Student, IsActive = true };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = Guid.NewGuid(), ShiftName = "Ca DLQ", RoomLab = "Lab 9", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, Shift = shift, StudentId = student.Id, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Submitted };
        // Multi-question ticket: Q1 already audited (with Ticket.LecturerAudit present), Q2 still failed & unscored!
        var audit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket.Id, Ticket = ticket, LecturerId = officer.Id, OriginalAiScore = 4.0m, AuditedScore = 4.0m, OverrideReason = "Chấm trước câu 1", IsLocked = false };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, Ticket = ticket, ExamQuestionId = Guid.NewGuid(), GradingStatus = "audited", FinalScore = 8.0m, AiScore = 8.0m };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, Ticket = ticket, ExamQuestionId = Guid.NewGuid(), GradingStatus = "failed", FinalScore = null, AiScore = null };
        var job2 = new GradingJob { Id = Guid.NewGuid(), SubmissionId = sub2.Id, Submission = sub2, Status = "failed", AttemptCount = 3 };
        // PayloadJson lacks submissionId -> handler MUST resolve real SubmissionId via GradingJobs.Id == CorrelationId
        var dlq = new DlqEntity
        {
            Id = Guid.NewGuid(),
            TaskType = "OfficialExamGrading",
            FlowType = "OFFICIAL_EXAM",
            ManagedByRole = "examination_officer",
            CorrelationId = job2.Id,
            PayloadJson = "{}",
            ErrorMessage = "Transient timeout",
            Status = "pending"
        };
        db.AddRange(officer, student, shift, ticket, audit, sub1, sub2, job2, dlq);
        await db.SaveChangesAsync();

        // GetDlqTasks resolves real SubmissionId (sub2.Id), NOT CorrelationId (job2.Id)
        var listed = await new GetDlqTasksQueryHandler(db).Handle(
            new GetDlqTasksQuery(Status: "pending", ActorUserId: officer.Id),
            CancellationToken.None);
        listed.IsSuccess.Should().BeTrue(listed.Error);
        listed.Value.Should().ContainSingle(d => d.Id == dlq.Id && d.SubmissionId == sub2.Id && d.StudentCode == "SE180999");

        var handler = new ResolveDlqTaskCommandHandler(db);

        // Even though ticket.LecturerAudit != null, sub2 has no score -> MUST still block with CONFLICT!
        var blocked = await handler.Handle(new ResolveDlqTaskCommand(dlq.Id, "Đóng tạm kiểm tra", officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().StartWith("CONFLICT:");

        // Once examiner overrides score manually on sub2, resolving DLQ transitions sub2 -> audited, job2 -> completed, ticket -> AUDITED
        sub2.FinalScore = 7.5m;
        await db.SaveChangesAsync();

        var resolved = await handler.Handle(new ResolveDlqTaskCommand(dlq.Id, "Giám khảo đã chấm tay", officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        resolved.IsSuccess.Should().BeTrue(resolved.Error);
        (await db.ExamQuestionSubmissions.FindAsync(sub2.Id))!.GradingStatus.Should().Be("audited");
        (await db.GradingJobs.FindAsync(job2.Id))!.Status.Should().Be("completed");
        (await db.StudentExamTickets.FindAsync(ticket.Id))!.Status.Should().Be(ExamTicketStatus.Audited);
    }

    [Fact(DisplayName = "AR-06: UpdateInClassShiftCommand mặc định IsAutoPublishGrades = false")]
    public void UpdateInClassShiftCommand_DefaultsIsAutoPublishGradesToFalse()
    {
        var cmd = new UpdateInClassShiftCommand(
            Guid.NewGuid(),
            Guid.NewGuid(),
            "Ca 1",
            DateTime.UtcNow.AddHours(1),
            DateTime.UtcNow.AddHours(2));
        cmd.IsAutoPublishGrades.Should().BeFalse();
    }
}
