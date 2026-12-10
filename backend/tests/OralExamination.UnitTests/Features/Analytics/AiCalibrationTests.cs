using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using API.Controllers.v1;
using OralExamination.Application.Features.Analytics.AiCalibration;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Analytics;

public sealed class AiCalibrationTests
{
    private static OralExamDbContext CreateInMemoryContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"AiCalibrationTests_{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static CalibrationSampleRecord MakeSample(
        decimal aiScore,
        decimal finalScore,
        decimal? confidence = 0.88m,
        bool isSuspicious = false,
        string scope = "official",
        Guid? questionId = null,
        Guid? courseId = null,
        string? overrideReason = null,
        DateTime? auditedAtUtc = null)
    {
        return new CalibrationSampleRecord(
            SubmissionId: Guid.NewGuid(),
            Scope: scope,
            CourseId: courseId ?? Guid.Parse("11111111-1111-1111-1111-111111111111"),
            CourseCode: "SWD392",
            QuestionId: questionId ?? Guid.Parse("22222222-2222-2222-2222-222222222222"),
            QuestionPreview: "Explain Clean Architecture",
            AiScore: aiScore,
            FinalScore: finalScore,
            ConfidenceScore: confidence,
            IsSuspicious: isSuspicious,
            OverrideReason: overrideReason,
            AuditedAtUtc: auditedAtUtc ?? DateTime.UtcNow);
    }

    // =========================================================================
    // 1. PURE CALCULATOR MATH TESTS (QWK, SUMMARY, BUCKETS, DRIFT)
    // =========================================================================

    [Fact(DisplayName = "1B-QWK-EXACT: Exact agreement with >= 10 samples and variance returns QWK = 1.0")]
    public void ComputeQwk_ExactAgreement_ReturnsOne()
    {
        var scores = new[] { 2.0m, 3.5m, 4.0m, 5.0m, 5.5m, 6.5m, 7.0m, 8.0m, 8.5m, 9.5m };
        var samples = scores.Select(s => MakeSample(s, s)).ToList();

        var qwk = AiCalibrationCalculator.ComputeQwk(samples);

        qwk.Should().Be(1.0000m);
    }

    [Fact(DisplayName = "1B-QWK-PARTIAL: Partial disagreement yields sensible QWK in (0, 1)")]
    public void ComputeQwk_PartialDisagreement_ReturnsExpectedRange()
    {
        var pairs = new (decimal Ai, decimal Final)[]
        {
            (2.0m, 2.5m), (3.5m, 3.0m), (4.5m, 5.0m), (5.0m, 5.5m), (6.0m, 5.5m),
            (6.5m, 7.0m), (7.5m, 7.0m), (8.0m, 8.5m), (8.5m, 8.0m), (9.5m, 9.0m)
        };
        var samples = pairs.Select(p => MakeSample(p.Ai, p.Final)).ToList();

        var qwk = AiCalibrationCalculator.ComputeQwk(samples);

        qwk.Should().NotBeNull();
        qwk!.Value.Should().BeGreaterThan(0.80m).And.BeLessThan(1.00m);
    }

    [Fact(DisplayName = "1B-QWK-SMALL-N: Fewer than 10 samples returns null QWK")]
    public void ComputeQwk_FewerThanTenSamples_ReturnsNull()
    {
        var samples = Enumerable.Range(1, 9)
            .Select(i => MakeSample(i, i))
            .ToList();

        AiCalibrationCalculator.ComputeQwk(samples).Should().BeNull();
    }

    [Fact(DisplayName = "1B-QWK-ZERO-VARIANCE: All identical ratings returns null instead of NaN/Infinity")]
    public void ComputeQwk_ZeroVariance_ReturnsNull()
    {
        var samples = Enumerable.Range(0, 12)
            .Select(_ => MakeSample(8.0m, 8.0m))
            .ToList();

        AiCalibrationCalculator.ComputeQwk(samples).Should().BeNull();
    }

    [Fact(DisplayName = "1B-SUMMARY-BUCKETS: Computes MAE, MeanBias, OverrideRate, +-0.5/+-1.0, and ConfidenceBuckets accurately")]
    public void ComputeSummaryAndBuckets_ComputesAllMetricsAccurately()
    {
        var samples = new List<CalibrationSampleRecord>
        {
            MakeSample(8.0m, 8.0m, confidence: 0.92m, isSuspicious: false, scope: "official"), // diff 0.0
            MakeSample(7.5m, 7.0m, confidence: 0.80m, isSuspicious: false, scope: "official"), // diff +0.5
            MakeSample(6.0m, 5.0m, confidence: 0.62m, isSuspicious: true, scope: "in_class"),  // diff +1.0
            MakeSample(8.0m, 6.0m, confidence: null, isSuspicious: false, scope: "in_class")   // diff +2.0
        };

        var summary = AiCalibrationCalculator.ComputeSummary(samples);
        var buckets = AiCalibrationCalculator.ComputeConfidenceBuckets(samples);

        summary.TotalAuditedSamples.Should().Be(4);
        summary.OfficialSampleCount.Should().Be(2);
        summary.InClassSampleCount.Should().Be(2);
        summary.Qwk.Should().BeNull(); // n = 4 < 10
        summary.Mae.Should().Be(0.88m); // (0 + 0.5 + 1.0 + 2.0) / 4 = 0.875 -> 0.88
        summary.MeanBias.Should().Be(0.88m);
        summary.OverrideRate.Should().Be(0.7500m); // 3/4
        summary.AgreementWithin05Rate.Should().Be(0.5000m); // 2/4
        summary.AgreementWithin10Rate.Should().Be(0.7500m); // 3/4
        summary.SuspiciousRate.Should().Be(0.2500m); // 1/4

        buckets.Select(b => b.BucketKey).Should().Equal("high", "medium", "low", "unknown");
        buckets.Single(b => b.BucketKey == "high").SampleCount.Should().Be(1);
        buckets.Single(b => b.BucketKey == "medium").SampleCount.Should().Be(1);
        buckets.Single(b => b.BucketKey == "low").SampleCount.Should().Be(1);
        buckets.Single(b => b.BucketKey == "unknown").SampleCount.Should().Be(1);

        // Without null confidence samples, "unknown" bucket must not be added
        var noNullBuckets = AiCalibrationCalculator.ComputeConfidenceBuckets(samples.Take(3).ToList());
        noNullBuckets.Select(b => b.BucketKey).Should().Equal("high", "medium", "low");
    }

    [Fact(DisplayName = "1B-DRIFT: Question with n=4 is not flagged; n=5 with high MAE/override flags with CriterionDrifts")]
    public void ComputeRubricDriftAlerts_EnforcesThresholdAndComputesCriterionDrifts()
    {
        var qSmall = Guid.NewGuid();
        var qDrift = Guid.NewGuid();
        var critA = Guid.NewGuid();
        var critB = Guid.NewGuid();

        var samples = new List<CalibrationSampleRecord>();
        // 4 samples on qSmall (high MAE=3.0) -> must NOT trigger because n < 5
        for (int i = 0; i < 4; i++)
        {
            samples.Add(MakeSample(9.0m, 6.0m, questionId: qSmall, overrideReason: "Rubric chưa rõ"));
        }

        // 5 samples on qDrift (MAE=2.2, overrideRate=1.0) -> MUST trigger critical
        var driftSamples = new List<CalibrationSampleRecord>();
        for (int i = 0; i < 5; i++)
        {
            var reason = i < 3 ? "AI chấm quá tay tiêu chí ví dụ" : "Thiếu giải thích chi tiết";
            var rec = MakeSample(8.2m, 6.0m, questionId: qDrift, overrideReason: reason);
            driftSamples.Add(rec);
            samples.Add(rec);
        }

        var criterionAudits = driftSamples
            .SelectMany(s => new[]
            {
                new CriterionAuditSampleRecord(s.SubmissionId, critA, "Ví dụ thực tế", 4.2m, 2.2m),
                new CriterionAuditSampleRecord(s.SubmissionId, critB, "Khái niệm lõi", 4.0m, 3.8m)
            })
            .ToList();

        var alerts = AiCalibrationCalculator.ComputeRubricDriftAlerts(samples, criterionAudits);

        alerts.Should().HaveCount(1);
        var alert = alerts[0];
        alert.QuestionId.Should().Be(qDrift);
        alert.SampleCount.Should().Be(5);
        alert.Mae.Should().Be(2.20m);
        alert.MeanBias.Should().Be(2.20m);
        alert.OverrideRate.Should().Be(1.0000m);
        alert.Severity.Should().Be("critical");
        alert.TopOverrideReasons.First().Should().Be("AI chấm quá tay tiêu chí ví dụ");
        alert.CriterionDrifts.Should().HaveCount(2);
        alert.CriterionDrifts[0].CriterionName.Should().Be("Ví dụ thực tế");
        alert.CriterionDrifts[0].Mae.Should().Be(2.00m);
    }

    // =========================================================================
    // 2. HANDLER RBAC, REAL EF CORE QUERIES & GOLDEN EXPORT PII SAFETY TESTS
    // =========================================================================

    [Fact(DisplayName = "1B-RBAC: Admin sees all; DeptHead sees own courses only (403 on other); ExaminationOfficer/Student/Lecturer/Proctor 403")]
    public async Task GetAiCalibrationQueryHandler_EnforcesStrictRbacAndDataIsolation()
    {
        await using var context = CreateInMemoryContext();
        var fixture = await SeedCalibrationFixtureAsync(context);
        var handler = new GetAiCalibrationQueryHandler(context);

        // 1. Admin sees both courses and both scopes (6 official [5 overridden + 1 unchanged] + 2 in-class = 8; excludes anti-cheat LOCKED ticket)
        var adminResult = await handler.Handle(
            new GetAiCalibrationQuery(fixture.AdminId, UserRole.Admin),
            CancellationToken.None);

        adminResult.EffectiveScope.Should().Be("all");
        adminResult.Summary.TotalAuditedSamples.Should().Be(8);
        adminResult.Summary.OfficialSampleCount.Should().Be(6);
        adminResult.Summary.InClassSampleCount.Should().Be(2);
        adminResult.AvailableCourses.Should().HaveCount(2);
        adminResult.RubricDriftAlerts.Should().HaveCount(1);
        adminResult.RubricDriftAlerts[0].CriterionDrifts.Should().HaveCount(1);

        // 2. Department Head sees ONLY owned course (Course A: 6 official + 1 in-class = 7)
        var deptHeadResult = await handler.Handle(
            new GetAiCalibrationQuery(fixture.DeptHeadAId, UserRole.DepartmentHead),
            CancellationToken.None);

        deptHeadResult.AvailableCourses.Select(c => c.Id).Should().Equal(fixture.CourseAId);
        deptHeadResult.Summary.TotalAuditedSamples.Should().Be(7);
        deptHeadResult.ScatterPoints.Should().OnlyContain(p => p.CourseId == fixture.CourseAId);

        // 3. Department Head requesting unowned Course B -> 403 UnauthorizedAccessException
        var deptHeadForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.DeptHeadAId, UserRole.DepartmentHead, CourseId: fixture.CourseBId),
            CancellationToken.None);
        await deptHeadForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        // 4. Examination Officer is denied across all scopes (AI Calibration belongs to Admin and DepartmentHead only)
        var eoDefaultForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.ExamOfficerId, UserRole.ExaminationOfficer),
            CancellationToken.None);
        await eoDefaultForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        var eoAllForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.ExamOfficerId, UserRole.ExaminationOfficer, Scope: "all"),
            CancellationToken.None);
        await eoAllForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        var eoOfficialForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.ExamOfficerId, UserRole.ExaminationOfficer, Scope: "official"),
            CancellationToken.None);
        await eoOfficialForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        var eoInClassForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.ExamOfficerId, UserRole.ExaminationOfficer, Scope: "in_class"),
            CancellationToken.None);
        await eoInClassForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        var eoPaddedForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.ExamOfficerId, UserRole.ExaminationOfficer, Scope: " IN_CLASS "),
            CancellationToken.None);
        await eoPaddedForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        // 6. Invalid scope -> ArgumentException (400)
        var invalidScope = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.AdminId, UserRole.Admin, Scope: "invalid_scope"),
            CancellationToken.None);
        await invalidScope.Should().ThrowAsync<ArgumentException>();

        // 7. Student, Lecturer, and Proctor -> 403 UnauthorizedAccessException
        var studentForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.StudentId, UserRole.Student),
            CancellationToken.None);
        await studentForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        var lecturerForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.LecturerId, UserRole.Lecturer),
            CancellationToken.None);
        await lecturerForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        var proctorForbidden = () => handler.Handle(
            new GetAiCalibrationQuery(fixture.ProctorId, UserRole.Proctor),
            CancellationToken.None);
        await proctorForbidden.Should().ThrowAsync<UnauthorizedAccessException>();

        // 8. Verify Kiosk anti-cheat LOCKED ticket without LecturerAudit is excluded, and unchanged-score questions do not inherit ticket OverrideReason
        adminResult.ScatterPoints.Should().NotContain(p => p.SubmissionId == fixture.AntiCheatLockedSubmissionId);
        adminResult.ScatterPoints
            .Single(p => p.SubmissionId == fixture.UnchangedOfficialSubmissionId)
            .OverrideReason.Should().BeNull();
    }

    [Fact(DisplayName = "1B-GOLDEN-EXPORT: Returns structured anonymized golden dataset with zero PII and respects RBAC")]
    public async Task ExportGoldenCalibrationSetQueryHandler_ReturnsAnonymizedDatasetWithoutPii()
    {
        await using var context = CreateInMemoryContext();
        var fixture = await SeedCalibrationFixtureAsync(context);
        var handler = new ExportGoldenCalibrationSetQueryHandler(context);

        var export = await handler.Handle(
            new ExportGoldenCalibrationSetQuery(fixture.AdminId, UserRole.Admin, MaxItems: 50),
            CancellationToken.None);

        export.SchemaVersion.Should().Be("1.0");
        export.EffectiveScope.Should().Be("all");
        export.TotalItems.Should().Be(8);
        export.Items.Should().HaveCount(8);
        export.Items.Should().NotContain(item => item.SampleId == fixture.AntiCheatLockedSubmissionId);
        export.Items.Single(item => item.SampleId == fixture.UnchangedOfficialSubmissionId).OverrideReason.Should().BeNull();
        export.Items.Should().AllSatisfy(item =>
        {
            item.CourseCode.Should().NotBeNullOrWhiteSpace();
            item.QuestionContent.Should().NotBeNullOrWhiteSpace();
            item.RubricCriteria.Should().NotBeEmpty();
            item.StudentTranscript.Should().NotBeNullOrWhiteSpace();
        });

        // Verify ZERO PII in the entire serialized JSON export (including student full name, formatted phone, extra FPT codes)
        var serialized = JsonSerializer.Serialize(export);
        serialized.Should().NotContain("Nguyen Van Secret");
        serialized.Should().NotContain("Tran Thi Intro");
        serialized.Should().NotContain("secret.student@fpt.edu.vn");
        serialized.Should().NotContain("SE179999");
        serialized.Should().NotContain("AI180123");
        serialized.Should().NotContain("0912345678");
        serialized.Should().NotContain("0912 345 678");
        serialized.Should().NotContain("EXAM-CODE-SECRET");

        // Verify RBAC enforcement on Golden Export as well
        var eoOfficialExport = () => handler.Handle(
            new ExportGoldenCalibrationSetQuery(fixture.ExamOfficerId, UserRole.ExaminationOfficer, Scope: "official"),
            CancellationToken.None);
        await eoOfficialExport.Should().ThrowAsync<UnauthorizedAccessException>();

        var eoInClassExport = () => handler.Handle(
            new ExportGoldenCalibrationSetQuery(fixture.ExamOfficerId, UserRole.ExaminationOfficer, Scope: "in_class"),
            CancellationToken.None);
        await eoInClassExport.Should().ThrowAsync<UnauthorizedAccessException>();
    }

    [Fact(DisplayName = "1B-RBAC-CONTROLLER: AnalyticsController restricts AI Calibration endpoints to admin and department_head only")]
    public void AnalyticsController_AuthorizeAttribute_RestrictsCalibrationToAdminAndDepartmentHead()
    {
        var authorizeAttributes = typeof(AnalyticsController)
            .GetCustomAttributes(typeof(AuthorizeAttribute), inherit: true)
            .Cast<AuthorizeAttribute>()
            .ToList();

        authorizeAttributes.Should().ContainSingle();
        var roles = authorizeAttributes[0].Roles!
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        roles.Should().BeEquivalentTo(["admin", "department_head"]);
        roles.Should().NotContain(UserRole.ExaminationOfficer);
    }

    private sealed record SeededFixture(
        Guid AdminId,
        Guid DeptHeadAId,
        Guid ExamOfficerId,
        Guid LecturerId,
        Guid ProctorId,
        Guid StudentId,
        Guid SemesterId,
        Guid CourseAId,
        Guid CourseBId,
        Guid AntiCheatLockedSubmissionId,
        Guid UnchangedOfficialSubmissionId);

    private static async Task<SeededFixture> SeedCalibrationFixtureAsync(OralExamDbContext context)
    {
        var now = DateTime.UtcNow;

        var admin = new User { Id = Guid.NewGuid(), Email = "admin@fpt.edu.vn", FullName = "System Admin", Role = UserRole.Admin, IsActive = true };
        var deptHeadA = new User { Id = Guid.NewGuid(), Email = "head.a@fpt.edu.vn", FullName = "Dept Head A", Role = UserRole.DepartmentHead, IsActive = true };
        var deptHeadB = new User { Id = Guid.NewGuid(), Email = "head.b@fpt.edu.vn", FullName = "Dept Head B", Role = UserRole.DepartmentHead, IsActive = true };
        var examOfficer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "Exam Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@fpt.edu.vn", FullName = "Lecturer One", Role = UserRole.Lecturer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "proctor@fpt.edu.vn", FullName = "Proctor One", Role = UserRole.Proctor, IsActive = true };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "secret.student@fpt.edu.vn",
            FullName = "Nguyen Van Secret",
            StudentCode = "SE179999",
            Role = UserRole.Student,
            IsActive = true
        };

        context.Users.AddRange(admin, deptHeadA, deptHeadB, examOfficer, lecturer, proctor, student);

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        context.Semesters.Add(semester);

        var courseA = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392",
            Name = "Software Architecture",
            SemesterId = semester.Id,
            DepartmentHeadUserId = deptHeadA.Id,
            IsActive = true
        };
        var courseB = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PRN222",
            Name = "Advanced .NET",
            SemesterId = semester.Id,
            DepartmentHeadUserId = deptHeadB.Id,
            IsActive = true
        };
        context.Courses.AddRange(courseA, courseB);

        var rubricA = new Rubric { Id = Guid.NewGuid(), CourseId = courseA.Id, Name = "Rubric SWD", TotalMaxScore = 10m };
        var critA = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubricA.Id, CriterionName = "Kiến trúc tầng", Description = "Phân tích đúng 4 tầng", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        var rubricB = new Rubric { Id = Guid.NewGuid(), CourseId = courseB.Id, Name = "Rubric PRN", TotalMaxScore = 10m };
        var critB = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubricB.Id, CriterionName = "Async/Await", Description = "Giải thích cơ chế bất đồng bộ", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        context.Rubrics.AddRange(rubricA, rubricB);
        context.RubricCriteria.AddRange(critA, critB);

        var qTypeA = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            Code = "ORAL_STD",
            Name = "Oral Standard",
            ArchetypeCode = QuestionArchetype.OralStandard
        };
        context.CourseQuestionTypes.Add(qTypeA);

        var examQuestionA = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            QuestionTypeId = qTypeA.Id,
            RubricId = rubricA.Id,
            Title = "Clean Architecture Dependency Rule",
            Content = "Giải thích Dependency Rule trong Clean Architecture.",
            SampleAnswer = "Các tầng ngoài phụ thuộc tầng trong, Domain không phụ thuộc Infrastructure.",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        context.ExamQuestions.Add(examQuestionA);

        var officialSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            SemesterId = semester.Id,
            Title = "FE SWD392 FA26",
            ExamDate = new DateOnly(2026, 12, 1)
        };
        var officialShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = officialSession.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 201",
            StartTime = now.AddHours(-3),
            EndTime = now.AddHours(-2),
            ExaminerUserId = lecturer.Id,
            Status = "completed"
        };
        context.OfficialExamSessions.Add(officialSession);
        context.RealExamSessionShifts.Add(officialShift);

        // Seed 5 audited official submissions on examQuestionA (triggers drift alert with MAE=2.0)
        for (int i = 0; i < 5; i++)
        {
            var candidate = new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = officialSession.Id,
                StudentId = student.Id
            };
            var ticket = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = officialShift.Id,
                StudentId = student.Id,
                CandidateId = candidate.Id,
                SeatNumber = i + 1,
                Status = ExamTicketStatus.Published,
                IsLocked = true,
                GradesPublishedAt = now.AddMinutes(-10 - i)
            };
            ticket.AssignExamCode($"EXAM-CODE-SECRET-{i}");

            var submission = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = examQuestionA.Id,
                TranscriptWhisper = $"Em tên là Nguyen Van Secret, bạn em là my name is Tran Thi Intro. Domain không phụ thuộc Infrastructure. Liên hệ secret.student@fpt.edu.vn hoặc SE179999, AI180123 số 0912345678 hoặc 0912 345 678.",
                AiScore = 8.5m,
                FinalScore = 6.5m,
                GradingStatus = "audited",
                IsSuspicious = i == 0,
                SubmittedAt = now.AddMinutes(-30 - i)
            };

            var evaluation = new AiEvaluation
            {
                Id = Guid.NewGuid(),
                AnswerType = "exam",
                ExamSubmissionId = submission.Id,
                TotalScore = 8.5m,
                ConfidenceScore = i == 0 ? 0.65m : 0.88m,
                EvaluatedAt = now.AddMinutes(-25 - i)
            };

            var audit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                LecturerId = lecturer.Id,
                OriginalAiScore = 8.5m,
                AuditedScore = 6.5m,
                OverrideReason = "AI chấm hơi cao so với mức giải thích thực tế",
                IsLocked = true,
                AuditedAt = now.AddMinutes(-15 - i)
            };

            var auditDetail = new LecturerAuditDetail
            {
                Id = Guid.NewGuid(),
                AuditId = audit.Id,
                CriterionId = critA.Id,
                SubmissionId = submission.Id,
                AiScore = 8.5m,
                AuditedScore = 6.5m,
                LecturerComment = "Thiếu ví dụ cụ thể."
            };

            context.OfficialExamCandidates.Add(candidate);
            context.StudentExamTickets.Add(ticket);
            context.ExamQuestionSubmissions.Add(submission);
            context.AiEvaluations.Add(evaluation);
            context.LecturerAudits.Add(audit);
            context.LecturerAuditDetails.Add(auditDetail);
        }

        // Seed 1 extra unchanged-score official submission on a 2nd question of an audited ticket (must NOT inherit ticket OverrideReason)
        var examQuestionA2 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            QuestionTypeId = qTypeA.Id,
            RubricId = rubricA.Id,
            Title = "SOLID Open-Closed Principle",
            Content = "Giải thích Open-Closed Principle.",
            SampleAnswer = "Mở để mở rộng, đóng để chỉnh sửa.",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        context.ExamQuestions.Add(examQuestionA2);

        var unchangedCandidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = officialSession.Id, StudentId = student.Id };
        var unchangedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = officialShift.Id,
            StudentId = student.Id,
            CandidateId = unchangedCandidate.Id,
            SeatNumber = 20,
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            GradesPublishedAt = now.AddMinutes(-5)
        };
        var unchangedAudit = new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = unchangedTicket.Id,
            LecturerId = lecturer.Id,
            OriginalAiScore = 8.0m,
            AuditedScore = 7.5m,
            OverrideReason = "Chỉ sửa điểm câu khác trên vé này",
            IsLocked = true,
            AuditedAt = now.AddMinutes(-6)
        };
        var unchangedSubmission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = unchangedTicket.Id,
            ExamQuestionId = examQuestionA2.Id,
            TranscriptWhisper = "Open-Closed Principle mở để mở rộng và đóng để chỉnh sửa.",
            AiScore = 8.0m,
            FinalScore = 8.0m,
            GradingStatus = "audited",
            SubmittedAt = now.AddMinutes(-8)
        };
        context.OfficialExamCandidates.Add(unchangedCandidate);
        context.StudentExamTickets.Add(unchangedTicket);
        context.LecturerAudits.Add(unchangedAudit);
        context.ExamQuestionSubmissions.Add(unchangedSubmission);

        // Seed 1 Kiosk anti-cheat LOCKED ticket without LecturerAudit (MUST BE EXCLUDED from calibration & Golden Export)
        var lockedCandidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = officialSession.Id, StudentId = student.Id };
        var antiCheatLockedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = officialShift.Id,
            StudentId = student.Id,
            CandidateId = lockedCandidate.Id,
            SeatNumber = 21,
            Status = ExamTicketStatus.Locked,
            IsLocked = false
        };
        var antiCheatLockedSubmission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = antiCheatLockedTicket.Id,
            ExamQuestionId = examQuestionA2.Id,
            TranscriptWhisper = "Vi phạm rời màn hình quá 3 lần tại Kiosk.",
            AiScore = 7.0m,
            FinalScore = 0.0m,
            GradingStatus = "ai_graded",
            SubmittedAt = now.AddMinutes(-4)
        };
        context.OfficialExamCandidates.Add(lockedCandidate);
        context.StudentExamTickets.Add(antiCheatLockedTicket);
        context.ExamQuestionSubmissions.Add(antiCheatLockedSubmission);

        // Seed 2 audited in-class submissions: 1 in Course A, 1 in Course B
        var pqA = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            RubricId = rubricA.Id,
            Title = "CQRS Pattern",
            Content = "Trình bày lợi ích của CQRS.",
            SampleAnswer = "Tách luồng đọc và ghi độc lập.",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var pqB = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseB.Id,
            RubricId = rubricB.Id,
            Title = "Async Await in .NET",
            Content = "Giải thích async/await và SynchronizationContext.",
            SampleAnswer = "Async giúp không block thread khi chờ I/O.",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        context.PracticeQuestions.AddRange(pqA, pqB);

        var classA = new Class { Id = Guid.NewGuid(), Code = "SE1801", Name = "SWD Class", CourseId = courseA.Id, SemesterId = semester.Id, LecturerId = lecturer.Id };
        var classB = new Class { Id = Guid.NewGuid(), Code = "SE1802", Name = "PRN Class", CourseId = courseB.Id, SemesterId = semester.Id, LecturerId = lecturer.Id };
        context.Classes.AddRange(classA, classB);

        var inClassShiftA = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classA.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Quiz SWD",
            StartTime = now.AddHours(-4),
            EndTime = now.AddHours(-3),
            TotpSecretKey = "SECRETKEYA",
            Status = "FINALIZED",
            IsLocked = true,
            FinalizedAt = now.AddMinutes(-20)
        };
        var inClassShiftB = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classB.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Quiz PRN",
            StartTime = now.AddHours(-4),
            EndTime = now.AddHours(-3),
            TotpSecretKey = "SECRETKEYB",
            Status = "FINALIZED",
            IsLocked = true,
            FinalizedAt = now.AddMinutes(-18)
        };
        context.InClassExamShifts.AddRange(inClassShiftA, inClassShiftB);

        context.InClassExamSubmissions.AddRange(
            new InClassExamSubmission
            {
                Id = Guid.NewGuid(),
                ShiftId = inClassShiftA.Id,
                StudentId = student.Id,
                QuestionId = pqA.Id,
                Transcript = "CQRS tách biệt Command và Query giúp tối ưu hiệu năng đọc ghi.",
                AiScore = 7.5m,
                AiConfidenceScore = 0.82m,
                FinalScore = 7.5m,
                Status = "AUDITED",
                GradedAt = now.AddMinutes(-22)
            },
            new InClassExamSubmission
            {
                Id = Guid.NewGuid(),
                ShiftId = inClassShiftB.Id,
                StudentId = student.Id,
                QuestionId = pqB.Id,
                Transcript = "Async await giúp giải phóng thread trong lúc chờ I/O hoàn thành.",
                AiScore = 8.0m,
                AiConfidenceScore = 0.90m,
                FinalScore = 7.0m,
                LecturerNotes = "Thiếu phần nói về ConfigureAwait.",
                Status = "AUDITED",
                GradedAt = now.AddMinutes(-19)
            });

        await context.SaveChangesAsync(CancellationToken.None);

        return new SeededFixture(
            AdminId: admin.Id,
            DeptHeadAId: deptHeadA.Id,
            ExamOfficerId: examOfficer.Id,
            LecturerId: lecturer.Id,
            ProctorId: proctor.Id,
            StudentId: student.Id,
            SemesterId: semester.Id,
            CourseAId: courseA.Id,
            CourseBId: courseB.Id,
            AntiCheatLockedSubmissionId: antiCheatLockedSubmission.Id,
            UnchangedOfficialSubmissionId: unchangedSubmission.Id);
    }

    // =========================================================================
    // 3. MILESTONE R2 REGRESSION TESTS
    // =========================================================================

    [Fact(DisplayName = "1B-R2-LOCKED-AND-DISCIPLINARY: Includes agreed Locked+IsLocked tickets and excludes Kiosk violation Locked, [SUSPENDED], and [ABSENT] tickets")]
    public async Task Handlers_IncludeAgreedLockedTickets_AndExcludeDisciplinaryAndViolationTickets()
    {
        await using var context = CreateInMemoryContext();
        var now = DateTime.UtcNow;

        var admin = new User { Id = Guid.NewGuid(), Email = "admin.r2@fpt.edu.vn", FullName = "Admin R2", Role = UserRole.Admin, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = "head.r2@fpt.edu.vn", FullName = "Head R2", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.r2@fpt.edu.vn", FullName = "Lecturer R2", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "stu.r2@fpt.edu.vn", FullName = "Student R2", StudentCode = "SE180111", Role = UserRole.Student, IsActive = true };
        context.Users.AddRange(admin, deptHead, lecturer, student);

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26R2", Name = "Fall 2026 R2", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", SemesterId = semester.Id, DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric R2", TotalMaxScore = 10m };
        var crit = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Architecture", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STD", Name = "Oral Standard", ArchetypeCode = QuestionArchetype.OralStandard };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Clean Architecture",
            Content = "Explain Clean Architecture layers.",
            SampleAnswer = "Domain sits at the center with zero infrastructure dependencies.",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE R2", ExamDate = new DateOnly(2026, 12, 1) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Shift 1", RoomLab = "Lab 1", StartTime = now.AddHours(-2), EndTime = now.AddHours(-1), ExaminerUserId = lecturer.Id, Status = "completed" };

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(crit);
        context.CourseQuestionTypes.Add(qType);
        context.ExamQuestions.Add(question);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);

        // 1. Valid agreed lecturer-locked ticket before PublishGrades (Status == Locked && IsLocked == true && LecturerAudit == null)
        var agreedCand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var agreedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = agreedCand.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true };
        var agreedSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = agreedTicket.Id, ExamQuestionId = question.Id, TranscriptWhisper = "Domain has no outward dependency.", AiScore = 8.0m, FinalScore = 8.0m, GradingStatus = "ai_graded", SubmittedAt = now.AddMinutes(-20) };

        // 2. Kiosk violation-locked ticket (Status == Locked && IsLocked == false && LecturerAudit == null) -> EXCLUDED
        var kioskCand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var kioskTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = kioskCand.Id, SeatNumber = 2, Status = ExamTicketStatus.Locked, IsLocked = false };
        var kioskSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = kioskTicket.Id, ExamQuestionId = question.Id, TranscriptWhisper = "Blur violation", AiScore = 7.0m, FinalScore = 0.0m, GradingStatus = "ai_graded", SubmittedAt = now.AddMinutes(-19) };

        // 3. [SUSPENDED] disciplinary 0-score ticket -> EXCLUDED
        var suspendedCand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var suspendedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = suspendedCand.Id, SeatNumber = 3, Status = ExamTicketStatus.Audited, IsLocked = false };
        var suspendedAudit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = suspendedTicket.Id, LecturerId = lecturer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[SUSPENDED - Blur=4] Gian lận Kiosk", AuditedAt = now.AddMinutes(-18) };
        var suspendedSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = suspendedTicket.Id, ExamQuestionId = question.Id, TranscriptWhisper = "Suspended answer", AiScore = 7.5m, FinalScore = 0.0m, GradingStatus = "audited", SubmittedAt = now.AddMinutes(-18) };

        // 4. [ABSENT] 0-score ticket -> EXCLUDED
        var absentCand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var absentTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = absentCand.Id, SeatNumber = 4, Status = ExamTicketStatus.Audited, IsLocked = false };
        var absentAudit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = absentTicket.Id, LecturerId = lecturer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[ABSENT] Vắng thi không phép", AuditedAt = now.AddMinutes(-17) };
        var absentSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = absentTicket.Id, ExamQuestionId = question.Id, TranscriptWhisper = "No response", AiScore = 6.0m, FinalScore = 0.0m, GradingStatus = "audited", SubmittedAt = now.AddMinutes(-17) };

        context.OfficialExamCandidates.AddRange(agreedCand, kioskCand, suspendedCand, absentCand);
        context.StudentExamTickets.AddRange(agreedTicket, kioskTicket, suspendedTicket, absentTicket);
        context.LecturerAudits.AddRange(suspendedAudit, absentAudit);
        context.ExamQuestionSubmissions.AddRange(agreedSub, kioskSub, suspendedSub, absentSub);
        await context.SaveChangesAsync(CancellationToken.None);

        var calResult = await new GetAiCalibrationQueryHandler(context)
            .Handle(new GetAiCalibrationQuery(admin.Id, UserRole.Admin), CancellationToken.None);
        var exportResult = await new ExportGoldenCalibrationSetQueryHandler(context)
            .Handle(new ExportGoldenCalibrationSetQuery(admin.Id, UserRole.Admin), CancellationToken.None);

        calResult.Summary.TotalAuditedSamples.Should().Be(1);
        calResult.Summary.Mae.Should().Be(0.00m);
        calResult.ScatterPoints.Select(p => p.SubmissionId).Should().Equal(agreedSub.Id);

        exportResult.TotalItems.Should().Be(1);
        exportResult.Items.Select(i => i.SampleId).Should().Equal(agreedSub.Id);
    }

    [Fact(DisplayName = "1B-R2-PAPER-COPY-CANONICAL-DRIFT: Aggregates PaperCopy submissions via ExamSetQuestion.SourceQuestionId and merges CriterionDrifts by normalized name")]
    public async Task Handlers_ResolveCanonicalQuestionIdViaExamSetQuestion_AndMergePaperCopyCriterionDrifts()
    {
        await using var context = CreateInMemoryContext();
        var now = DateTime.UtcNow;

        var admin = new User { Id = Guid.NewGuid(), Email = "admin.pc@fpt.edu.vn", FullName = "Admin PC", Role = UserRole.Admin, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.pc@fpt.edu.vn", FullName = "Lecturer PC", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "stu.pc@fpt.edu.vn", FullName = "Student PC", StudentCode = "SE180222", Role = UserRole.Student, IsActive = true };
        context.Users.AddRange(admin, lecturer, student);

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26PC", Name = "Fall 2026 PC", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", SemesterId = semester.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STD", Name = "Oral Standard", ArchetypeCode = QuestionArchetype.OralStandard };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = lecturer.Id, Name = "Official Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 15 };

        var bankRubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Bank Rubric", TotalMaxScore = 10m };
        var bankCrit = new RubricCriterion { Id = Guid.NewGuid(), RubricId = bankRubric.Id, CriterionName = "Kiến trúc tầng", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        var bankQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = bankRubric.Id,
            Title = "Canonical Bank Clean Architecture",
            Content = "Canonical question content.",
            SampleAnswer = "Canonical sample answer with sufficient length for validation.",
            ApprovalStatus = ApprovalStatus.Approved,
            IsPaperCopy = false,
            OriginQuestionId = null,
            IsActive = true
        };

        var copyRubric1 = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Copy Rubric 1", TotalMaxScore = 10m };
        var copyCrit1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = copyRubric1.Id, CriterionName = "  Kiến trúc tầng  ", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        var copyQuestion1 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = copyRubric1.Id,
            Title = "PaperCopy 1 Title",
            Content = "Canonical question content.",
            SampleAnswer = "Canonical sample answer with sufficient length for validation.",
            IsPaperCopy = true,
            OriginQuestionId = null,
            IsActive = true
        };

        var copyRubric2 = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Copy Rubric 2", TotalMaxScore = 10m };
        var copyCrit2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = copyRubric2.Id, CriterionName = "kiến trúc tầng", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        var copyQuestion2 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = copyRubric2.Id,
            Title = "PaperCopy 2 Title",
            Content = "Canonical question content.",
            SampleAnswer = "Canonical sample answer with sufficient length for validation.",
            IsPaperCopy = true,
            OriginQuestionId = null,
            IsActive = true
        };

        // Non-drifting question with 5 zero-MAE submissions (verifies pre-filtering does not emit false drift)
        var stableQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = bankRubric.Id,
            Title = "Stable Question",
            Content = "Stable question content.",
            SampleAnswer = "Stable sample answer with sufficient length for validation.",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var examSet1 = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "SET-01", Status = ExamSetStatus.HandedOver };
        var examSet2 = new ExamSet { Id = Guid.NewGuid(), StructureId = structure.Id, CourseId = course.Id, SetCode = "SET-02", Status = ExamSetStatus.HandedOver };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet1.Id, ExamQuestionId = copyQuestion1.Id, SourceQuestionId = bankQuestion.Id, IsBankQuestion = true, OrderIndex = 1 };
        var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet2.Id, ExamQuestionId = copyQuestion2.Id, SourceQuestionId = bankQuestion.Id, IsBankQuestion = true, OrderIndex = 1 };

        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE PC", ExamDate = new DateOnly(2026, 12, 2) };
        var sessionSet1 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet1.Id, StructureId = structure.Id, HandedOverBy = admin.Id };
        var sessionSet2 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet2.Id, StructureId = structure.Id, HandedOverBy = admin.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Shift PC", RoomLab = "Lab 2", StartTime = now.AddHours(-2), EndTime = now.AddHours(-1), ExaminerUserId = lecturer.Id, Status = "completed" };

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.CourseQuestionTypes.Add(qType);
        context.ExamStructures.Add(structure);
        context.Rubrics.AddRange(bankRubric, copyRubric1, copyRubric2);
        context.RubricCriteria.AddRange(bankCrit, copyCrit1, copyCrit2);
        context.ExamQuestions.AddRange(bankQuestion, copyQuestion1, copyQuestion2, stableQuestion);
        context.ExamSets.AddRange(examSet1, examSet2);
        context.ExamSetQuestions.AddRange(esq1, esq2);
        context.OfficialExamSessions.Add(session);
        context.OfficialExamSessionSets.AddRange(sessionSet1, sessionSet2);
        context.RealExamSessionShifts.Add(shift);

        for (int i = 0; i < 5; i++)
        {
            var isSet1 = i < 3;
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
            var ticket = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = student.Id,
                CandidateId = cand.Id,
                SessionSetId = isSet1 ? sessionSet1.Id : sessionSet2.Id,
                SeatNumber = i + 1,
                Status = ExamTicketStatus.Published,
                IsLocked = true,
                GradesPublishedAt = now.AddMinutes(-5 - i)
            };
            var sub = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = isSet1 ? copyQuestion1.Id : copyQuestion2.Id,
                TranscriptWhisper = "Clean architecture separates domain from infrastructure.",
                AiScore = 8.5m,
                FinalScore = 6.5m,
                GradingStatus = "audited",
                SubmittedAt = now.AddMinutes(-20 - i)
            };
            var audit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                LecturerId = lecturer.Id,
                OriginalAiScore = 8.5m,
                AuditedScore = 6.5m,
                OverrideReason = "Rubric quá rộng",
                IsLocked = true,
                AuditedAt = now.AddMinutes(-10 - i)
            };
            var detail = new LecturerAuditDetail
            {
                Id = Guid.NewGuid(),
                AuditId = audit.Id,
                CriterionId = isSet1 ? copyCrit1.Id : copyCrit2.Id,
                SubmissionId = sub.Id,
                AiScore = 8.5m,
                AuditedScore = 6.5m
            };

            context.OfficialExamCandidates.Add(cand);
            context.StudentExamTickets.Add(ticket);
            context.ExamQuestionSubmissions.Add(sub);
            context.LecturerAudits.Add(audit);
            context.LecturerAuditDetails.Add(detail);

            // Stable zero-MAE submission on the same ticket
            context.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = stableQuestion.Id,
                TranscriptWhisper = "Stable answer matching rubric.",
                AiScore = 8.0m,
                FinalScore = 8.0m,
                GradingStatus = "audited",
                SubmittedAt = now.AddMinutes(-20 - i)
            });
        }

        await context.SaveChangesAsync(CancellationToken.None);

        var calResult = await new GetAiCalibrationQueryHandler(context)
            .Handle(new GetAiCalibrationQuery(admin.Id, UserRole.Admin), CancellationToken.None);
        var exportResult = await new ExportGoldenCalibrationSetQueryHandler(context)
            .Handle(new ExportGoldenCalibrationSetQuery(admin.Id, UserRole.Admin), CancellationToken.None);

        calResult.RubricDriftAlerts.Should().HaveCount(1);
        var alert = calResult.RubricDriftAlerts[0];
        alert.QuestionId.Should().Be(bankQuestion.Id);
        alert.QuestionPreview.Should().Be("Canonical Bank Clean Architecture");
        alert.SampleCount.Should().Be(5);
        alert.CriterionDrifts.Should().HaveCount(1);
        alert.CriterionDrifts[0].CriterionId.Should().Be(new[] { copyCrit1.Id, copyCrit2.Id }.Min());
        alert.CriterionDrifts[0].SampleCount.Should().Be(5);
        alert.CriterionDrifts[0].Mae.Should().Be(2.00m);

        exportResult.Items.Count(i => i.QuestionId == bankQuestion.Id).Should().Be(5);
    }

    [Fact(DisplayName = "1B-R2-INCLASS-NON-OVERRIDE-AND-PII: Excludes non-override InClass LecturerNotes and redacts PII from Dashboard OverrideReason and TopOverrideReasons")]
    public async Task GetAiCalibrationQueryHandler_ExcludesNonOverrideInClassNotes_AndRedactsOverrideReasonPii()
    {
        await using var context = CreateInMemoryContext();
        var now = DateTime.UtcNow;

        var admin = new User { Id = Guid.NewGuid(), Email = "admin.pii@fpt.edu.vn", FullName = "Admin PII", Role = UserRole.Admin, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.pii@fpt.edu.vn", FullName = "Lecturer PII", Role = UserRole.Lecturer, IsActive = true };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "dat.nguyen@fpt.edu.vn",
            Username = "datnv180333",
            FullName = "Nguyễn Văn Đạt",
            StudentCode = "CE180333",
            Role = UserRole.Student,
            IsActive = true
        };
        context.Users.AddRange(admin, lecturer, student);

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26PII", Name = "Fall 2026 PII", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN222", Name = "Advanced .NET", SemesterId = semester.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric PII", TotalMaxScore = 10m };
        var crit = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STD", Name = "Oral Standard", ArchetypeCode = QuestionArchetype.OralStandard };
        var officialQ = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "DI Container", Content = "Explain DI lifetimes.", SampleAnswer = "Transient, Scoped, Singleton lifetimes in ASP.NET Core.", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var pq = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "EF Core Tracking", Content = "Explain AsNoTracking.", SampleAnswer = "AsNoTracking avoids change tracker overhead.", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE PII", ExamDate = new DateOnly(2026, 12, 3) };
        var officialShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Shift PII", RoomLab = "Lab 3", StartTime = now.AddHours(-2), EndTime = now.AddHours(-1), ExaminerUserId = lecturer.Id, Status = "completed" };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1809", Name = "PRN Class", CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id };
        var inClassShift = new InClassExamShift { Id = Guid.NewGuid(), ClassId = cls.Id, LecturerId = lecturer.Id, ShiftName = "Quiz PII", StartTime = now.AddHours(-3), EndTime = now.AddHours(-2), TotpSecretKey = "SECRETKEYPII", Status = "FINALIZED", IsLocked = true, FinalizedAt = now.AddMinutes(-10) };

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(crit);
        context.CourseQuestionTypes.Add(qType);
        context.ExamQuestions.Add(officialQ);
        context.PracticeQuestions.Add(pq);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(officialShift);
        context.Classes.Add(cls);
        context.InClassExamShifts.Add(inClassShift);

        // 5 official overridden submissions to trigger RubricDriftAlerts + TopOverrideReasons PII redaction
        for (int i = 0; i < 5; i++)
        {
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = officialShift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = i + 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = now.AddMinutes(-5 - i) };
            var sub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = officialQ.Id, TranscriptWhisper = "DI lifetime answer.", AiScore = 9.0m, FinalScore = 6.0m, GradingStatus = "audited", SubmittedAt = now.AddMinutes(-15 - i) };
            var audit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                LecturerId = lecturer.Id,
                OriginalAiScore = 9.0m,
                AuditedScore = 6.0m,
                OverrideReason = "Sinh viên Nguyễn Văn Đạt (CE180333 / datnv180333 / dat.nguyen@fpt.edu.vn / 0987654321) trả lời thiếu Scoped",
                IsLocked = true,
                AuditedAt = now.AddMinutes(-10 - i)
            };
            context.OfficialExamCandidates.Add(cand);
            context.StudentExamTickets.Add(ticket);
            context.ExamQuestionSubmissions.Add(sub);
            context.LecturerAudits.Add(audit);
        }

        // InClass non-override submission with LecturerNotes (must become null OverrideReason)
        var nonOverrideInClass = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = inClassShift.Id,
            StudentId = student.Id,
            QuestionId = pq.Id,
            Transcript = "AsNoTracking skips change tracking.",
            AiScore = 8.00m,
            FinalScore = 8.00m,
            LecturerNotes = "Sinh viên trả lời tốt, giữ nguyên điểm AI.",
            Status = "AUDITED",
            GradedAt = now.AddMinutes(-8)
        };

        // InClass overridden submission with PII in LecturerNotes (must be redacted)
        var overriddenInClass = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = inClassShift.Id,
            StudentId = student.Id,
            QuestionId = pq.Id,
            Transcript = "AsNoTracking skips change tracking.",
            AiScore = 8.50m,
            FinalScore = 6.50m,
            LecturerNotes = "Em Nguyen Van Dat (datnv180333) nhầm với SplitQuery",
            Status = "AUDITED",
            GradedAt = now.AddMinutes(-7)
        };

        context.InClassExamSubmissions.AddRange(nonOverrideInClass, overriddenInClass);
        await context.SaveChangesAsync(CancellationToken.None);

        var calResult = await new GetAiCalibrationQueryHandler(context)
            .Handle(new GetAiCalibrationQuery(admin.Id, UserRole.Admin), CancellationToken.None);
        var exportResult = await new ExportGoldenCalibrationSetQueryHandler(context)
            .Handle(new ExportGoldenCalibrationSetQuery(admin.Id, UserRole.Admin), CancellationToken.None);

        calResult.ScatterPoints.Single(p => p.SubmissionId == nonOverrideInClass.Id).OverrideReason.Should().BeNull();
        exportResult.Items.Single(i => i.SampleId == nonOverrideInClass.Id).OverrideReason.Should().BeNull();

        var serializedDashboard = JsonSerializer.Serialize(calResult);
        serializedDashboard.Should().NotContain("Nguyễn Văn Đạt");
        serializedDashboard.Should().NotContain("Nguyen Van Dat");
        serializedDashboard.Should().NotContain("CE180333");
        serializedDashboard.Should().NotContain("datnv180333");
        serializedDashboard.Should().NotContain("dat.nguyen@fpt.edu.vn");
        serializedDashboard.Should().NotContain("0987654321");

        calResult.RubricDriftAlerts.Should().HaveCount(1);
        calResult.RubricDriftAlerts[0].TopOverrideReasons.Should().NotBeEmpty();
        calResult.RubricDriftAlerts[0].TopOverrideReasons[0].Should().Contain("[STUDENT]");
        calResult.RubricDriftAlerts[0].TopOverrideReasons[0].Should().Contain("[MSSV]");
        calResult.RubricDriftAlerts[0].TopOverrideReasons[0].Should().Contain("[USERNAME]");
        calResult.RubricDriftAlerts[0].TopOverrideReasons[0].Should().Contain("[EMAIL]");
        calResult.RubricDriftAlerts[0].TopOverrideReasons[0].Should().Contain("[PHONE]");
    }

    [Fact(DisplayName = "1B-R2-GOLDEN-EXPORT-DIACRITIC-USERNAME: Redacts diacritic-stripped FullName, Username, and tên em là intros without corrupting technical Vietnamese phrases")]
    public async Task ExportGoldenCalibrationSetQueryHandler_RedactsDiacriticStrippedNameAndUsername_PreservesTechPhrases()
    {
        await using var context = CreateInMemoryContext();
        var now = DateTime.UtcNow;

        var admin = new User { Id = Guid.NewGuid(), Email = "admin.ge@fpt.edu.vn", FullName = "Admin GE", Role = UserRole.Admin, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.ge@fpt.edu.vn", FullName = "Lecturer GE", Role = UserRole.Lecturer, IsActive = true };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "dat.tran@fpt.edu.vn",
            Username = "dattran180456",
            FullName = "Nguyễn Văn Đạt",
            StudentCode = "CE180456",
            Role = UserRole.Student,
            IsActive = true
        };
        context.Users.AddRange(admin, lecturer, student);

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26GE", Name = "Fall 2026 GE", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", SemesterId = semester.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric GE", TotalMaxScore = 10m };
        var crit = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1810", Name = "SWD Class", CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id };
        var pq = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "CQRS", Content = "Explain CQRS.", SampleAnswer = "CQRS separates read and write models.", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var shift = new InClassExamShift { Id = Guid.NewGuid(), ClassId = cls.Id, LecturerId = lecturer.Id, ShiftName = "Quiz GE", StartTime = now.AddHours(-2), EndTime = now.AddHours(-1), TotpSecretKey = "SECRETKEYGE", Status = "FINALIZED", IsLocked = true, FinalizedAt = now.AddMinutes(-10) };

        var submission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = pq.Id,
            Transcript = "Chào thầy, tên em là Nguyen Van Dat, tài khoản dattran180456, tên bạn là tên mình là Pham Minh Khoi. Theo ý của em là Clean Architecture và giải pháp của mình là CQRS.",
            AiScore = 8.0m,
            FinalScore = 8.0m,
            Status = "AUDITED",
            GradedAt = now.AddMinutes(-5)
        };

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(crit);
        context.Classes.Add(cls);
        context.PracticeQuestions.Add(pq);
        context.InClassExamShifts.Add(shift);
        context.InClassExamSubmissions.Add(submission);
        await context.SaveChangesAsync(CancellationToken.None);

        var export = await new ExportGoldenCalibrationSetQueryHandler(context)
            .Handle(new ExportGoldenCalibrationSetQuery(admin.Id, UserRole.Admin), CancellationToken.None);

        export.TotalItems.Should().Be(1);
        var transcript = export.Items[0].StudentTranscript;
        transcript.Should().NotContain("Nguyen Van Dat");
        transcript.Should().NotContain("Nguyễn Văn Đạt");
        transcript.Should().NotContain("dattran180456");
        transcript.Should().NotContain("Pham Minh Khoi");
        transcript.Should().Contain("[USERNAME]");
        transcript.Should().Contain("ý của em là Clean Architecture và giải pháp của mình là CQRS");
    }

    [Fact(DisplayName = "1B-R2-D8-OVERRIDE-THRESHOLD-PARITY: InClass and Official treat exact 0.01m diff as non-override and 0.02m diff as override in both OverrideReason and OverrideRate")]
    public async Task Handlers_InClassAndOfficial_TreatExact001DifferenceConsistently()
    {
        await using var context = CreateInMemoryContext();
        var now = DateTime.UtcNow;

        var admin = new User { Id = Guid.NewGuid(), Email = "admin.d8@fpt.edu.vn", FullName = "Admin D8", Role = UserRole.Admin, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.d8@fpt.edu.vn", FullName = "Lecturer D8", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "stu.d8@fpt.edu.vn", FullName = "Student D8", StudentCode = "SE180999", Role = UserRole.Student, IsActive = true };
        context.Users.AddRange(admin, lecturer, student);

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26D8", Name = "Fall 2026 D8", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", SemesterId = semester.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric D8", TotalMaxScore = 10m };
        var crit = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 10m, Weight = 1.0m, OrderIndex = 1 };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STD", Name = "Oral Standard", ArchetypeCode = QuestionArchetype.OralStandard };
        var eq = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Official Q", Content = "Explain SOLID.", SampleAnswer = "Five OOP design principles for maintainable software.", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var pq = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "InClass Q", Content = "Explain DRY.", SampleAnswer = "Don't Repeat Yourself avoids duplicated business logic.", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE D8", ExamDate = new DateOnly(2026, 12, 4) };
        var officialShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Shift D8", RoomLab = "Lab 4", StartTime = now.AddHours(-2), EndTime = now.AddHours(-1), ExaminerUserId = lecturer.Id, Status = "completed" };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1811", Name = "SWD Class", CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id };
        var inClassShift = new InClassExamShift { Id = Guid.NewGuid(), ClassId = cls.Id, LecturerId = lecturer.Id, ShiftName = "Quiz D8", StartTime = now.AddHours(-2), EndTime = now.AddHours(-1), TotpSecretKey = "SECRETKEYD8", Status = "FINALIZED", IsLocked = true, FinalizedAt = now.AddMinutes(-10) };

        // Official 0.01m diff (at exact threshold -> NOT an override) & 0.02m diff (> threshold -> IS an override)
        var offCand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var offTicket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = officialShift.Id, StudentId = student.Id, CandidateId = offCand1.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = now.AddMinutes(-5) };
        var offSub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = offTicket1.Id, ExamQuestionId = eq.Id, TranscriptWhisper = "SOLID answer one.", AiScore = 8.00m, FinalScore = 7.99m, GradingStatus = "audited", SubmittedAt = now.AddMinutes(-15) };
        var offAudit1 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = offTicket1.Id, LecturerId = lecturer.Id, OriginalAiScore = 8.00m, AuditedScore = 7.99m, OverrideReason = "Official rounding note at 0.01", IsLocked = true, AuditedAt = now.AddMinutes(-10) };

        var offCand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var offTicket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = officialShift.Id, StudentId = student.Id, CandidateId = offCand2.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = now.AddMinutes(-4) };
        var offSub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = offTicket2.Id, ExamQuestionId = eq.Id, TranscriptWhisper = "SOLID answer two.", AiScore = 8.00m, FinalScore = 7.98m, GradingStatus = "audited", SubmittedAt = now.AddMinutes(-14) };
        var offAudit2 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = offTicket2.Id, LecturerId = lecturer.Id, OriginalAiScore = 8.00m, AuditedScore = 7.98m, OverrideReason = "Official override at 0.02", IsLocked = true, AuditedAt = now.AddMinutes(-9) };

        // InClass 0.01m diff (at exact threshold -> NOT an override) & 0.02m diff (> threshold -> IS an override)
        var inClassSub1 = new InClassExamSubmission { Id = Guid.NewGuid(), ShiftId = inClassShift.Id, StudentId = student.Id, QuestionId = pq.Id, Transcript = "DRY answer one.", AiScore = 8.00m, FinalScore = 7.99m, LecturerNotes = "InClass rounding note at 0.01", Status = "AUDITED", GradedAt = now.AddMinutes(-8) };
        var inClassSub2 = new InClassExamSubmission { Id = Guid.NewGuid(), ShiftId = inClassShift.Id, StudentId = student.Id, QuestionId = pq.Id, Transcript = "DRY answer two.", AiScore = 8.00m, FinalScore = 7.98m, LecturerNotes = "InClass override at 0.02", Status = "AUDITED", GradedAt = now.AddMinutes(-7) };

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(crit);
        context.CourseQuestionTypes.Add(qType);
        context.ExamQuestions.Add(eq);
        context.PracticeQuestions.Add(pq);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(officialShift);
        context.Classes.Add(cls);
        context.InClassExamShifts.Add(inClassShift);
        context.OfficialExamCandidates.AddRange(offCand1, offCand2);
        context.StudentExamTickets.AddRange(offTicket1, offTicket2);
        context.ExamQuestionSubmissions.AddRange(offSub1, offSub2);
        context.LecturerAudits.AddRange(offAudit1, offAudit2);
        context.InClassExamSubmissions.AddRange(inClassSub1, inClassSub2);
        await context.SaveChangesAsync(CancellationToken.None);

        AiCalibrationCalculator.OverrideDifferenceThreshold.Should().Be(0.01m);

        var calAll = await new GetAiCalibrationQueryHandler(context)
            .Handle(new GetAiCalibrationQuery(admin.Id, UserRole.Admin), CancellationToken.None);
        var calOfficial = await new GetAiCalibrationQueryHandler(context)
            .Handle(new GetAiCalibrationQuery(admin.Id, UserRole.Admin, Scope: "official"), CancellationToken.None);
        var calInClass = await new GetAiCalibrationQueryHandler(context)
            .Handle(new GetAiCalibrationQuery(admin.Id, UserRole.Admin, Scope: "in_class"), CancellationToken.None);
        var exportAll = await new ExportGoldenCalibrationSetQueryHandler(context)
            .Handle(new ExportGoldenCalibrationSetQuery(admin.Id, UserRole.Admin), CancellationToken.None);

        calOfficial.Summary.OverrideRate.Should().Be(0.5000m);
        calInClass.Summary.OverrideRate.Should().Be(0.5000m);
        calAll.Summary.OverrideRate.Should().Be(0.5000m);

        calAll.ScatterPoints.Single(p => p.SubmissionId == offSub1.Id).OverrideReason.Should().BeNull();
        calAll.ScatterPoints.Single(p => p.SubmissionId == offSub2.Id).OverrideReason.Should().Be("Official override at 0.02");
        calAll.ScatterPoints.Single(p => p.SubmissionId == inClassSub1.Id).OverrideReason.Should().BeNull();
        calAll.ScatterPoints.Single(p => p.SubmissionId == inClassSub2.Id).OverrideReason.Should().Be("InClass override at 0.02");

        exportAll.Items.Single(i => i.SampleId == offSub1.Id).OverrideReason.Should().BeNull();
        exportAll.Items.Single(i => i.SampleId == offSub2.Id).OverrideReason.Should().Be("Official override at 0.02");
        exportAll.Items.Single(i => i.SampleId == inClassSub1.Id).OverrideReason.Should().BeNull();
        exportAll.Items.Single(i => i.SampleId == inClassSub2.Id).OverrideReason.Should().Be("InClass override at 0.02");
    }

    [Fact(DisplayName = "1B-R2-PROGRAM-COURSE-OWNERSHIP: SQL course ownership pushdown respects AcademicProgram.DepartmentHeadUserId precedence and legacy fallback")]
    public async Task GetAiCalibrationQueryHandler_EnforcesProgramAndLegacyCourseOwnershipViaSqlPushdown()
    {
        await using var context = CreateInMemoryContext();

        var deptHeadA = new User { Id = Guid.NewGuid(), Email = "heada.prog@fpt.edu.vn", FullName = "Head A", Role = UserRole.DepartmentHead, IsActive = true };
        var deptHeadB = new User { Id = Guid.NewGuid(), Email = "headb.prog@fpt.edu.vn", FullName = "Head B", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26OWN", Name = "Fall 2026 Own", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var programA = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = deptHeadA.Id, IsActive = true };
        var programEmptyOwner = new AcademicProgram { Id = Guid.NewGuid(), Code = "AI", Name = "AI Engineering", DepartmentHeadUserId = null, IsActive = true };

        // Owned via Program A even though legacy DepartmentHeadUserId points to deptHeadB
        var courseViaProgram = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, AcademicProgramId = programA.Id, DepartmentHeadUserId = deptHeadB.Id, IsActive = true };
        // Owned via legacy fallback when Program has null DepartmentHeadUserId
        var courseViaLegacy = new Course { Id = Guid.NewGuid(), Code = "AIL301", Name = "AIL", SemesterId = semester.Id, AcademicProgramId = programEmptyOwner.Id, DepartmentHeadUserId = deptHeadA.Id, IsActive = true };
        // Owned by deptHeadB directly (no program)
        var courseOther = new Course { Id = Guid.NewGuid(), Code = "PRN222", Name = "PRN", SemesterId = semester.Id, AcademicProgramId = null, DepartmentHeadUserId = deptHeadB.Id, IsActive = true };

        context.Users.AddRange(deptHeadA, deptHeadB);
        context.Semesters.Add(semester);
        context.AcademicPrograms.AddRange(programA, programEmptyOwner);
        context.Courses.AddRange(courseViaProgram, courseViaLegacy, courseOther);
        await context.SaveChangesAsync(CancellationToken.None);

        var handler = new GetAiCalibrationQueryHandler(context);
        var headAResult = await handler.Handle(new GetAiCalibrationQuery(deptHeadA.Id, UserRole.DepartmentHead), CancellationToken.None);

        headAResult.AvailableCourses.Select(c => c.Id).Should().BeEquivalentTo(new[] { courseViaProgram.Id, courseViaLegacy.Id });

        var headBForbiddenOnProgramCourse = () => handler.Handle(
            new GetAiCalibrationQuery(deptHeadB.Id, UserRole.DepartmentHead, CourseId: courseViaProgram.Id),
            CancellationToken.None);
        await headBForbiddenOnProgramCourse.Should().ThrowAsync<UnauthorizedAccessException>();
    }
}
