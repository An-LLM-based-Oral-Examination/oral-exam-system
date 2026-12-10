using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using OralExamination.Application.Features.Analytics.AiCalibration;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class AiCalibrationPostgresIntegrationTests(PostgresFixture fixture)
{
    [Fact]
    public async Task CalibrationAndGoldenExportQueries_TranslateCleanlyOnPostgres16_EnforceRbacFilterAndRedactPii()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var seedContext = database.CreateContext();

        var now = DateTime.UtcNow;
        var official = await TestData.OfficialAsync(seedContext);
        var courseA = official.Academic.Course;
        var semester = courseA.Semester;
        var lecturer = official.Academic.Lecturer;
        var studentA = official.Academic.Student;
        studentA.FullName = "Nguyen Van Secret";
        studentA.Username = "nvsecret99";
        studentA.StudentCode = "SE179999";

        var admin = new User
        {
            Email = "calib-admin@test.local",
            FullName = "Calibration Admin",
            Role = UserRole.Admin,
            IsActive = true
        };
        var deptHeadA = new User
        {
            Email = "calib-head-a@test.local",
            FullName = "Dept Head A",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var deptHeadB = new User
        {
            Email = "calib-head-b@test.local",
            FullName = "Dept Head B",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var examOfficer = new User
        {
            Email = "calib-eo@test.local",
            FullName = "Exam Officer",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };
        var studentLocked = new User
        {
            Email = "locked-student@test.local",
            FullName = "Locked Student",
            StudentCode = "SE178888",
            Role = UserRole.Student,
            IsActive = true
        };
        var studentSuspended = new User
        {
            Email = "suspended-student@test.local",
            FullName = "Suspended Student",
            StudentCode = "SE177777",
            Role = UserRole.Student,
            IsActive = true
        };
        seedContext.Users.AddRange(admin, deptHeadA, deptHeadB, examOfficer, studentLocked, studentSuspended);

        courseA.DepartmentHeadUserId = deptHeadA.Id;

        var courseB = new Course
        {
            Code = "PRN" + Guid.NewGuid().ToString("N")[..5].ToUpperInvariant(),
            Name = "Other Owned Course",
            SemesterId = semester.Id,
            DepartmentHeadUserId = deptHeadB.Id,
            IsActive = true
        };
        var rubricB = new Rubric
        {
            Course = courseB,
            Name = "Rubric Course B",
            TotalMaxScore = 10m
        };
        var criterionA = new RubricCriterion
        {
            RubricId = official.Academic.Rubric.Id,
            CriterionName = "ACID Properties",
            Description = "Explain Atomicity, Consistency, Isolation, Durability",
            MaxScore = 10m,
            Weight = 1.0m,
            OrderIndex = 1
        };
        var criterionB = new RubricCriterion
        {
            Rubric = rubricB,
            CriterionName = "Async Patterns",
            Description = "Explain Task and CancellationToken",
            MaxScore = 10m,
            Weight = 1.0m,
            OrderIndex = 1
        };
        seedContext.AddRange(courseB, rubricB, criterionA, criterionB);

        // 1. Audited & published official ticket (INCLUDED)
        var auditedTicket = official.Ticket;
        auditedTicket.Status = ExamTicketStatus.Published;
        auditedTicket.IsLocked = true;
        auditedTicket.GradesPublishedAt = now.AddMinutes(-10);
        auditedTicket.AssignExamCode("EXAM-PG16-SECRET");

        var auditedSubmission = new ExamQuestionSubmission
        {
            TicketId = auditedTicket.Id,
            ExamQuestionId = official.Question.Id,
            TranscriptWhisper =
                "Em tên là Nguyen Van Secret (nvsecret99), MSSV SE179999, số 0912 345 678. A database transaction ensures ACID atomicity.",
            AiScore = 8.5m,
            FinalScore = 7.0m,
            GradingStatus = "audited",
            IsSuspicious = true,
            SubmittedAt = now.AddMinutes(-20)
        };
        var auditedEval = new AiEvaluation
        {
            AnswerType = "exam",
            ExamSubmission = auditedSubmission,
            StudentId = studentA.Id,
            TotalScore = 8.5m,
            ConfidenceScore = 0.72m,
            EvaluatedAt = now.AddMinutes(-18)
        };
        var auditedLecturerAudit = new LecturerAudit
        {
            TicketId = auditedTicket.Id,
            LecturerId = lecturer.Id,
            OriginalAiScore = 8.5m,
            AuditedScore = 7.0m,
            OverrideReason = "Nguyen Van Secret thiếu ví dụ Isolation Level.",
            IsLocked = true,
            AuditedAt = now.AddMinutes(-12)
        };
        var auditedDetail = new LecturerAuditDetail
        {
            Audit = auditedLecturerAudit,
            Criterion = criterionA,
            Submission = auditedSubmission,
            AiScore = 8.5m,
            AuditedScore = 7.0m,
            LecturerComment = "Missing isolation example"
        };

        // 2. Kiosk anti-cheat LOCKED ticket without LecturerAudit (MUST BE EXCLUDED)
        var lockedCandidate = new OfficialExamCandidate
        {
            SessionId = auditedTicket.Shift.SessionId,
            StudentId = studentLocked.Id,
            ImportedBy = lecturer.Id,
            ImportedAt = now.AddHours(-2)
        };
        var antiCheatLockedTicket = new StudentExamTicket
        {
            ShiftId = auditedTicket.ShiftId,
            StudentId = studentLocked.Id,
            Candidate = lockedCandidate,
            SessionSetId = null,
            SeatNumber = 2,
            IpAddress = "127.0.0.1",
            Status = ExamTicketStatus.Locked,
            IsLocked = false
        };
        var antiCheatSubmission = new ExamQuestionSubmission
        {
            Ticket = antiCheatLockedTicket,
            ExamQuestionId = official.Question.Id,
            TranscriptWhisper = "Student blurred kiosk window more than 3 times.",
            AiScore = 7.5m,
            FinalScore = 0.0m,
            GradingStatus = "ai_graded",
            SubmittedAt = now.AddMinutes(-19)
        };

        // 3. Disciplinary [SUSPENDED] ticket (MUST BE EXCLUDED)
        var suspendedCandidate = new OfficialExamCandidate
        {
            SessionId = auditedTicket.Shift.SessionId,
            StudentId = studentSuspended.Id,
            ImportedBy = lecturer.Id,
            ImportedAt = now.AddHours(-2)
        };
        var suspendedTicket = new StudentExamTicket
        {
            ShiftId = auditedTicket.ShiftId,
            StudentId = studentSuspended.Id,
            Candidate = suspendedCandidate,
            SessionSetId = null,
            SeatNumber = 3,
            IpAddress = "127.0.0.1",
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            GradesPublishedAt = now.AddMinutes(-8)
        };
        var suspendedSubmission = new ExamQuestionSubmission
        {
            Ticket = suspendedTicket,
            ExamQuestionId = official.Question.Id,
            TranscriptWhisper = "Suspended exam submission.",
            AiScore = 6.0m,
            FinalScore = 0.0m,
            GradingStatus = "audited",
            SubmittedAt = now.AddMinutes(-17)
        };
        var suspendedAudit = new LecturerAudit
        {
            Ticket = suspendedTicket,
            LecturerId = lecturer.Id,
            OriginalAiScore = 6.0m,
            AuditedScore = 0.0m,
            OverrideReason = "[SUSPENDED] Cheating verified by proctor",
            IsLocked = true,
            AuditedAt = now.AddMinutes(-9)
        };

        // 4. Audited In-Class submission in Course B (INCLUDED for Admin, EXCLUDED for DeptHeadA and EO)
        var practiceQuestionB = new PracticeQuestion
        {
            CourseId = courseB.Id,
            Rubric = rubricB,
            Title = "Async CancellationToken",
            Content = "Explain cooperative cancellation in .NET.",
            SampleAnswer = "Pass CancellationToken through async calls and honor ThrowIfCancellationRequested.",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var classB = new Class
        {
            Code = "CLS" + Guid.NewGuid().ToString("N")[..5].ToUpperInvariant(),
            Name = "PG16 Calibration Class B",
            JoinCode = "JOIN" + Guid.NewGuid().ToString("N")[..4].ToUpperInvariant(),
            CourseId = courseB.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 30,
            IsActive = true
        };
        var inClassShiftB = new InClassExamShift
        {
            Class = classB,
            LecturerId = lecturer.Id,
            ShiftName = "PG16 Quiz B",
            StartTime = now.AddHours(-3),
            EndTime = now.AddHours(-2),
            TotpSecretKey = "JBSWY3DPEHPK3PXP",
            Status = "FINALIZED",
            IsLocked = true,
            FinalizedAt = now.AddMinutes(-15)
        };
        var inClassSubmissionB = new InClassExamSubmission
        {
            Shift = inClassShiftB,
            StudentId = studentA.Id,
            Question = practiceQuestionB,
            Transcript = "Cooperative cancellation checks CancellationToken inside async methods.",
            AiScore = 8.0m,
            AiConfidenceScore = 0.88m,
            FinalScore = 8.0m,
            LecturerNotes = "Good concise answer",
            Status = "AUDITED",
            GradedAt = now.AddMinutes(-14)
        };

        seedContext.AddRange(
            auditedSubmission,
            auditedEval,
            auditedLecturerAudit,
            auditedDetail,
            lockedCandidate,
            antiCheatLockedTicket,
            antiCheatSubmission,
            suspendedCandidate,
            suspendedTicket,
            suspendedSubmission,
            suspendedAudit,
            practiceQuestionB,
            classB,
            inClassShiftB,
            inClassSubmissionB);

        await seedContext.SaveChangesAsync();

        // Execute handlers against a fresh PostgreSQL 16 DbContext (verifying pure Npgsql SQL translation)
        await using var queryContext = database.CreateContext();
        var calibrationHandler = new GetAiCalibrationQueryHandler(queryContext);
        var exportHandler = new ExportGoldenCalibrationSetQueryHandler(queryContext);

        // 1. Admin sees 1 official + 1 in_class = 2 (anti-cheat LOCKED & [SUSPENDED] excluded)
        var adminRes = await calibrationHandler.Handle(
            new GetAiCalibrationQuery(admin.Id, UserRole.Admin),
            CancellationToken.None);

        adminRes.EffectiveScope.Should().Be("all");
        adminRes.Summary.TotalAuditedSamples.Should().Be(2);
        adminRes.Summary.OfficialSampleCount.Should().Be(1);
        adminRes.Summary.InClassSampleCount.Should().Be(1);
        adminRes.ScatterPoints.Should().NotContain(p => p.SubmissionId == antiCheatSubmission.Id);
        adminRes.ScatterPoints.Should().NotContain(p => p.SubmissionId == suspendedSubmission.Id);
        // Unchanged in-class submission must not expose LecturerNotes as OverrideReason
        adminRes.ScatterPoints.Single(p => p.SubmissionId == inClassSubmissionB.Id).OverrideReason.Should().BeNull();
        // Official OverrideReason must redact student name on dashboard too
        adminRes.ScatterPoints.Single(p => p.SubmissionId == auditedSubmission.Id).OverrideReason
            .Should().NotContain("Nguyen Van Secret");

        // 2. DepartmentHead A sees ONLY Course A (1 official, 0 in_class) and gets 403 on Course B
        var headARes = await calibrationHandler.Handle(
            new GetAiCalibrationQuery(deptHeadA.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        headARes.Summary.TotalAuditedSamples.Should().Be(1);
        headARes.AvailableCourses.Select(c => c.Id).Should().Equal(courseA.Id);

        var headAOtherCourse = () => calibrationHandler.Handle(
            new GetAiCalibrationQuery(deptHeadA.Id, UserRole.DepartmentHead, CourseId: courseB.Id),
            CancellationToken.None);
        await headAOtherCourse.Should().ThrowAsync<UnauthorizedAccessException>();

        // 3. ExaminationOfficer is denied access to both calibration and golden export on all scopes
        var eoOfficial = () => calibrationHandler.Handle(
            new GetAiCalibrationQuery(examOfficer.Id, UserRole.ExaminationOfficer, Scope: "official"),
            CancellationToken.None);
        await eoOfficial.Should().ThrowAsync<UnauthorizedAccessException>();

        var eoAll = () => calibrationHandler.Handle(
            new GetAiCalibrationQuery(examOfficer.Id, UserRole.ExaminationOfficer, Scope: "all"),
            CancellationToken.None);
        await eoAll.Should().ThrowAsync<UnauthorizedAccessException>();

        var eoExport = () => exportHandler.Handle(
            new ExportGoldenCalibrationSetQuery(examOfficer.Id, UserRole.ExaminationOfficer, Scope: "official"),
            CancellationToken.None);
        await eoExport.Should().ThrowAsync<UnauthorizedAccessException>();

        // 4. Golden Export runs cleanly on PG16 and scrubs all PII
        var golden = await exportHandler.Handle(
            new ExportGoldenCalibrationSetQuery(admin.Id, UserRole.Admin, MaxItems: 50),
            CancellationToken.None);

        golden.TotalItems.Should().Be(2);
        golden.Items.Should().NotContain(i => i.SampleId == antiCheatSubmission.Id);
        golden.Items.Should().NotContain(i => i.SampleId == suspendedSubmission.Id);
        golden.Items.Should().AllSatisfy(item => item.RubricCriteria.Should().NotBeEmpty());

        var serialized = JsonSerializer.Serialize(golden);
        serialized.Should().NotContain("Nguyen Van Secret");
        serialized.Should().NotContain("nvsecret99");
        serialized.Should().NotContain("SE179999");
        serialized.Should().NotContain("0912 345 678");
        serialized.Should().NotContain("EXAM-PG16-SECRET");
        serialized.Should().NotContain(studentA.Email);
    }
}
