using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using OralExamination.Application;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.Appeals;
using OralExamination.Application.Features.Appeals.Queries.GetAppeals;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamShifts;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamShiftStaff;
using OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Ct9OperationalAndAuditWorkflowsTests
{
    private static readonly DateTime FixedNowUtc = new(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc);

    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
    }

    private static TimeProvider Clock(DateTime? nowUtc = null) =>
        new FixedTimeProvider(nowUtc ?? FixedNowUtc);

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Ct9_{Guid.NewGuid():N}")
            .AddInterceptors(new OneWayLockInterceptor())
            .Options);

    private static OfficialExamsController CreateControllerWithPrincipal(
        ISender sender,
        Guid userId,
        string role)
    {
        var controller = new OfficialExamsController(sender);
        var identity = new ClaimsIdentity(
            new[]
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString("D")),
                new Claim("sub", userId.ToString("D")),
                new Claim(ClaimTypes.Role, role)
            },
            authenticationType: "TestAuth");

        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(identity)
            }
        };

        return controller;
    }

    // =========================================================================
    // KT-14: Audit confirmation without premature lock & ShiftOverview score stats
    // =========================================================================

    [Fact]
    public async Task Kt14_ConfirmAudit_PreservesWeightedSubScores_TransitionsToAuditedUnlocked_AllowsReEdit_AndLocksOnFinalize()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;

        var officer = new User { Id = Guid.NewGuid(), Email = "eo-kt14@fpt.edu.vn", FullName = "EO KT14", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = "dh-kt14@fpt.edu.vn", FullName = "TBM KT14", Role = UserRole.DepartmentHead, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex-kt14@fpt.edu.vn", FullName = "Giám khảo KT14", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-kt14@fpt.edu.vn", FullName = "SV KT14", StudentCode = "SE181401", Role = UserRole.Student, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PEN401",
            Name = "English Oral 4",
            SemesterId = semester.Id,
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = deptHead.Id,
            Name = "PEN401 Official Blueprint",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 2,
            DurationMinutes = 30,
            IsActive = true
        };
        var section = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Part 1",
            DurationMinutes = 30
        };
        var slot1 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            GlobalOrderIndex = 1,
            SlotOrderInSection = 1,
            MaxPoints = 3.00m
        };
        var slot2 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            GlobalOrderIndex = 2,
            SlotOrderInSection = 2,
            MaxPoints = 7.00m
        };

        var q1 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Title = "Read Aloud",
            Content = "Read the passage aloud.",
            SampleAnswer = new string('A', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var q2 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Title = "AI Roleplay",
            Content = "Roleplay conversation.",
            SampleAnswer = new string('B', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            CreatedBy = deptHead.Id,
            SetCode = "PEN401-S1",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var esq1 = new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamQuestionId = q1.Id,
            StructureSlotId = slot1.Id,
            OrderIndex = 1
        };
        var esq2 = new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamQuestionId = q2.Id,
            StructureSlotId = slot2.Id,
            OrderIndex = 2
        };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = "PEN401 FE",
            ExamDate = DateOnly.FromDateTime(now),
            Status = "scheduled"
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            HandedOverBy = deptHead.Id,
            HandedOverAt = now.AddDays(-1)
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 201",
            StartTime = now.AddHours(-3),
            EndTime = now.AddHours(-1),
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Completed,
            IsExamPublished = true,
            PublishedAt = now.AddHours(-3)
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            IsLocked = false,
            SubmittedAt = now.AddHours(-1)
        };

        // Q1 (weight 3.0): AiScore = 6.00, RequiresPronunciationReview = true
        // Q2 (weight 7.0): AiScore = 9.00, AI_ROLEPLAY interrupted with SKIPPED_SYSTEM_ERROR
        // Weighted ticket AI score = 6.00 * 0.3 + 9.00 * 0.7 = 8.10
        var sub1 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = q1.Id,
            AiScore = 6.00m,
            GradingStatus = "ai_graded",
            RequiresPronunciationReview = true,
            TranscriptWhisper = "Sample read aloud answer",
            SubmittedAt = now.AddMinutes(-80)
        };
        var sub2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = q2.Id,
            AiScore = 9.00m,
            GradingStatus = "ai_graded",
            FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError,
            TranscriptWhisper = "Roleplay first turn answer",
            SubmittedAt = now.AddMinutes(-70)
        };

        db.AddRange(
            officer, deptHead, examiner, student,
            semester, course, structure, section, slot1, slot2,
            q1, q2, examSet, esq1, esq2,
            session, sessionSet, shift, ticket, sub1, sub2);
        await db.SaveChangesAsync();

        var handler = new OverrideExamScoreCommandHandler(db);
        var confirmHandler = new ConfirmTicketAuditCommandHandler(db);

        // 1a. Whole-ticket confirm without accepting pending pronunciation review -> blocked 422 UNPROCESSABLE
        var missingPronAccept = await confirmHandler.Handle(
            new ConfirmTicketAuditCommand(examiner.Id, ticket.Id),
            CancellationToken.None);
        missingPronAccept.IsSuccess.Should().BeFalse();
        missingPronAccept.Error.Should().StartWith("UNPROCESSABLE:");

        // 1b. Per-submission confirm on sub1 (RequiresPronunciationReview = true) WITHOUT AcceptedPronunciationIds -> ALSO blocked 422 UNPROCESSABLE!
        var missingPerSubPronAccept = await confirmHandler.Handle(
            new ConfirmTicketAuditCommand(
                examiner.Id,
                ticket.Id,
                AuditedScore: null,
                OverrideReason: null,
                SubmissionId: sub1.Id),
            CancellationToken.None);
        missingPerSubPronAccept.IsSuccess.Should().BeFalse();
        missingPerSubPronAccept.Error.Should().StartWith("UNPROCESSABLE:");
        (await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == sub1.Id))
            .RequiresPronunciationReview.Should().BeTrue();

        // 1c. Per-submission confirm on sub1 WITH AcceptedPronunciationIds = [sub1.Id] clears sub1 review,
        // but keeps ticket.Status == AiGraded because sub2 still has unconfirmed AI_ROLEPLAY SKIPPED_SYSTEM_ERROR!
        var perSubConfirmed = await confirmHandler.Handle(
            new ConfirmTicketAuditCommand(
                examiner.Id,
                ticket.Id,
                AuditedScore: null,
                OverrideReason: null,
                SubmissionId: sub1.Id,
                AcceptedPronunciationIds: [sub1.Id]),
            CancellationToken.None);
        perSubConfirmed.IsSuccess.Should().BeTrue(perSubConfirmed.Error);
        perSubConfirmed.Value.TicketStatus.Should().Be(ExamTicketStatus.AiGraded);

        // Reset sub1.RequiresPronunciationReview = true to also test whole-ticket confirmation end-to-end below
        var trackedSub1 = await db.ExamQuestionSubmissions.SingleAsync(s => s.Id == sub1.Id);
        trackedSub1.RequiresPronunciationReview = true;
        trackedSub1.GradingStatus = "ai_graded";
        trackedSub1.FinalScore = null;
        await db.SaveChangesAsync();

        // 2. Confirm whole ticket without changing score (AuditedScore = null, OverrideReason = null, AcceptedPronunciationIds = [sub1.Id])
        var confirmed = await confirmHandler.Handle(
            new ConfirmTicketAuditCommand(
                examiner.Id,
                ticket.Id,
                AuditedScore: null,
                OverrideReason: null,
                AcceptedPronunciationIds: [sub1.Id]),
            CancellationToken.None);

        confirmed.IsSuccess.Should().BeTrue(confirmed.Error);
        confirmed.Value.TicketStatus.Should().Be(ExamTicketStatus.Audited);
        confirmed.Value.IsLocked.Should().BeFalse();
        confirmed.Value.OriginalAiScore.Should().Be(8.10m);
        confirmed.Value.AuditedScore.Should().Be(8.10m);
        confirmed.Value.OverrideReason.Should().Be("[CONFIRMED] Giám khảo đã kiểm tra và xác nhận kết quả hậu kiểm bài thi.");

        var reloadedSub1 = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == sub1.Id);
        var reloadedSub2 = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == sub2.Id);
        reloadedSub1.RequiresPronunciationReview.Should().BeFalse();
        reloadedSub1.FinalScore.Should().Be(6.00m); // NOT flattened to 8.10m!
        reloadedSub1.GradingStatus.Should().Be("audited");
        reloadedSub2.FinalScore.Should().Be(9.00m); // NOT flattened to 8.10m!
        reloadedSub2.GradingStatus.Should().Be("audited");

        var reloadedTicket = await db.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.LecturerAudit)
            .Include(t => t.Submissions)
            .SingleAsync(t => t.Id == ticket.Id);
        reloadedTicket.Status.Should().Be(ExamTicketStatus.Audited);
        reloadedTicket.IsLocked.Should().BeFalse();
        reloadedTicket.LecturerAudit!.IsLocked.Should().BeFalse();

        // 3. Changing score during confirmation without >= 10 char reason -> blocked VALIDATION
        var badChange = await confirmHandler.Handle(
            new ConfirmTicketAuditCommand(examiner.Id, ticket.Id, AuditedScore: 1.00m, OverrideReason: "gõ nhầm"),
            CancellationToken.None);
        badChange.IsSuccess.Should().BeFalse();
        badChange.Error.Should().StartWith("VALIDATION:");

        // 4. Examiner mistakenly enters 1.00m, then freely corrects to 9.50m because IsLocked is still false
        var typoEdit = await handler.Handle(
            new OverrideExamScoreCommand(examiner.Id, ticket.Id, 1.00m, "Giám khảo nhập điểm lần một bị gõ nhầm."),
            CancellationToken.None);
        typoEdit.IsSuccess.Should().BeTrue(typoEdit.Error);
        typoEdit.Value.AuditedScore.Should().Be(1.00m);
        typoEdit.Value.IsLocked.Should().BeFalse();

        var secondCorrection = await handler.Handle(
            new OverrideExamScoreCommand(examiner.Id, ticket.Id, 9.50m, "Giám khảo sửa lại điểm chuẩn 9.50 trước khi khóa sổ ca thi."),
            CancellationToken.None);
        secondCorrection.IsSuccess.Should().BeTrue(secondCorrection.Error);
        secondCorrection.Value.AuditedScore.Should().Be(9.50m);
        secondCorrection.Value.TicketStatus.Should().Be(ExamTicketStatus.Audited);
        secondCorrection.Value.IsLocked.Should().BeFalse();

        // 5. FinalizeShiftGrading seals all tickets (IsLocked = true); subsequent edits blocked by One-Way Lock (LOCKED:)
        var finalizeHandler = new FinalizeShiftGradingCommandHandler(db, Clock(now));
        var finalized = await finalizeHandler.Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift.Id),
            CancellationToken.None);
        finalized.IsSuccess.Should().BeTrue(finalized.Error);
        finalized.Value.FinalizedCount.Should().Be(1);

        var sealedTicket = await db.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.LecturerAudit)
            .SingleAsync(t => t.Id == ticket.Id);
        sealedTicket.IsLocked.Should().BeTrue();
        sealedTicket.LecturerAudit!.IsLocked.Should().BeTrue();

        var blockedAfterFinalize = await handler.Handle(
            new OverrideExamScoreCommand(examiner.Id, ticket.Id, 8.00m, "Thử sửa lại điểm sau khi đã hoàn tất và khóa sổ toàn ca."),
            CancellationToken.None);
        blockedAfterFinalize.IsSuccess.Should().BeFalse();
        blockedAfterFinalize.Error.Should().StartWith("LOCKED:");

        var blockedConfirmAfterFinalize = await confirmHandler.Handle(
            new ConfirmTicketAuditCommand(examiner.Id, ticket.Id),
            CancellationToken.None);
        blockedConfirmAfterFinalize.IsSuccess.Should().BeFalse();
        blockedConfirmAfterFinalize.Error.Should().StartWith("LOCKED:");
    }

    [Fact]
    public async Task Kt14_ConfirmAuditEndpoint_WorksThroughMediatRValidationPipeline_AndRejectsTicketWithoutValidScore()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;

        var examiner = new User { Id = Guid.NewGuid(), Email = "ex-pipe@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var s1 = new User { Id = Guid.NewGuid(), Email = "sv1-pipe@fpt.edu.vn", FullName = "SV 1", StudentCode = "SE181410", Role = UserRole.Student, IsActive = true };
        var s2 = new User { Id = Guid.NewGuid(), Email = "sv2-pipe@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE181411", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "FA26", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, Title = "Q1", Content = "C1", SampleAnswer = new string('X', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "SWD FE", ExamDate = DateOnly.FromDateTime(now), Status = "scheduled" };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = now.AddHours(-2), EndTime = now.AddHours(-1), ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Completed };

        var gradedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = s1.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded };
        var gradedSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = gradedTicket.Id, ExamQuestionId = q1.Id, AiScore = 7.75m, GradingStatus = "ai_graded", SubmittedAt = now.AddMinutes(-70) };

        var failedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = s2.Id, SeatNumber = 2, Status = ExamTicketStatus.Submitted };
        var failedSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = failedTicket.Id, ExamQuestionId = q1.Id, AiScore = null, GradingStatus = "failed", SubmittedAt = now.AddMinutes(-70) };

        db.AddRange(examiner, s1, s2, semester, course, q1, session, shift, gradedTicket, gradedSub, failedTicket, failedSub);
        await db.SaveChangesAsync();

        var services = new ServiceCollection();
        services.AddApplication();
        services.AddScoped<IApplicationDbContext>(_ => db);
        await using var provider = services.BuildServiceProvider();
        var sender = provider.GetRequiredService<ISender>();

        var controller = CreateControllerWithPrincipal(sender, examiner.Id, UserRole.Lecturer);

        // 1. POST /tickets/{ticketId}/confirm-audit with empty body (AuditedScore = null, OverrideReason = null) passes ValidationBehavior
        var okAction = await controller.ConfirmTicketAudit(gradedTicket.Id, new ConfirmTicketAuditRequest(), CancellationToken.None);
        var okResult = okAction.Should().BeOfType<OkObjectResult>().Subject;
        var dto = okResult.Value.Should().BeOfType<OverrideExamScoreResponseDto>().Subject;
        dto.TicketStatus.Should().Be(ExamTicketStatus.Audited);
        dto.AuditedScore.Should().Be(7.75m);
        dto.IsLocked.Should().BeFalse();

        // 2. PUT /tickets/{ticketId}/override-score with IsAuditConfirmation = true and empty OverrideReason also passes ValidationBehavior
        var okViaOverride = await controller.OverrideScore(
            gradedTicket.Id,
            new OverrideExamScoreRequest { IsAuditConfirmation = true },
            CancellationToken.None);
        okViaOverride.Should().BeOfType<OkObjectResult>();

        // 2b. Direct MediatR dispatch of OverrideExamScoreCommand with IsAuditConfirmation = true and empty OverrideReason passes OverrideExamScoreCommandValidator
        var directMediatrConfirm = await sender.Send(
            new OverrideExamScoreCommand(
                examiner.Id,
                gradedTicket.Id,
                AuditedScore: 7.75m,
                OverrideReason: string.Empty,
                IsAuditConfirmation: true),
            CancellationToken.None);
        directMediatrConfirm.IsSuccess.Should().BeTrue(directMediatrConfirm.Error);

        // 3. Unscored failed ticket with AuditedScore = null -> 422 ProblemDetails
        var unprocessableAction = await controller.ConfirmTicketAudit(failedTicket.Id, null, CancellationToken.None);
        var unprocessableObj = unprocessableAction.Should().BeOfType<ObjectResult>().Subject;
        unprocessableObj.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
    }

    [Fact]
    public async Task Kt14_GetShiftOverview_ComputesScoreSummaryForOfficerAndExaminer_AndRedactsCompletelyForProctor()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo-ov@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex-ov@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr-ov@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var sv1 = new User { Id = Guid.NewGuid(), Email = "sv1-ov@fpt.edu.vn", FullName = "SV 1", StudentCode = "SE1801", Role = UserRole.Student, IsActive = true };
        var sv2 = new User { Id = Guid.NewGuid(), Email = "sv2-ov@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE1802", Role = UserRole.Student, IsActive = true };
        var sv3 = new User { Id = Guid.NewGuid(), Email = "sv3-ov@fpt.edu.vn", FullName = "SV 3", StudentCode = "SE1803", Role = UserRole.Student, IsActive = true };
        var sv4 = new User { Id = Guid.NewGuid(), Email = "sv4-ov@fpt.edu.vn", FullName = "SV 4", StudentCode = "SE1804", Role = UserRole.Student, IsActive = true };

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };
        var q = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, Title = "Q", Content = "C", SampleAnswer = new string('S', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "SWD FE", ExamDate = new DateOnly(2026, 11, 18), Status = "scheduled" };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 101",
            StartTime = FixedNowUtc.AddHours(-52),
            EndTime = FixedNowUtc.AddHours(-50),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Completed,
            IsExamPublished = true
        };

        // Ticket 1: Confirmed without score change (8.00 -> 8.00) -> NOT overridden
        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv1.Id, SeatNumber = 1, Status = ExamTicketStatus.Audited, SubmittedAt = FixedNowUtc.AddHours(-50) };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t1.Id, ExamQuestionId = q.Id, AiScore = 8.00m, FinalScore = 8.00m, GradingStatus = "audited" };
        var a1 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = t1.Id, LecturerId = examiner.Id, OriginalAiScore = 8.00m, AuditedScore = 8.00m, OverrideReason = "[CONFIRMED] Giám khảo đã kiểm tra và xác nhận kết quả hậu kiểm bài thi.", AuditedAt = FixedNowUtc.AddHours(-49) };

        // Ticket 2: Score overridden (5.00 -> 9.50) -> OverriddenCount += 1
        var t2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv2.Id, SeatNumber = 2, Status = ExamTicketStatus.Audited, SubmittedAt = FixedNowUtc.AddHours(-50) };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t2.Id, ExamQuestionId = q.Id, AiScore = 5.00m, FinalScore = 9.50m, GradingStatus = "audited" };
        var a2 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = t2.Id, LecturerId = examiner.Id, OriginalAiScore = 5.00m, AuditedScore = 9.50m, OverrideReason = "Thí sinh trình bày đúng kiến trúc nhưng STT nhận diện thiếu thuật ngữ.", AuditedAt = FixedNowUtc.AddHours(-49) };

        // Ticket 3: Absent ([ABSENT] 0.00) -> ZeroScoreCount += 1, NOT overridden
        var t3 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv3.Id, SeatNumber = 3, Status = ExamTicketStatus.Audited, SubmittedAt = FixedNowUtc.AddHours(-50) };
        var a3 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = t3.Id, LecturerId = examiner.Id, OriginalAiScore = 0.00m, AuditedScore = 0.00m, OverrideReason = "[ABSENT] Vắng thi không phép.", AuditedAt = FixedNowUtc.AddHours(-49) };

        // Ticket 4: Kiosk locked ([KIOSK_LOCKED] 0.00 vs OriginalAiScore 4.00) -> ZeroScoreCount += 1, NOT counted as overridden
        var t4 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv4.Id, SeatNumber = 4, Status = ExamTicketStatus.Audited, SubmittedAt = FixedNowUtc.AddHours(-50) };
        var a4 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = t4.Id, LecturerId = examiner.Id, OriginalAiScore = 4.00m, AuditedScore = 0.00m, OverrideReason = "[KIOSK_LOCKED] Vé thi bị Kiosk tự khóa.", AuditedAt = FixedNowUtc.AddHours(-49) };

        db.AddRange(officer, examiner, proctor, sv1, sv2, sv3, sv4, semester, course, q, session, shift, t1, sub1, a1, t2, sub2, a2, t3, a3, t4, a4);
        await db.SaveChangesAsync();

        var overviewHandler = new GetShiftOverviewQueryHandler(db, Clock());

        var eoResult = await overviewHandler.Handle(new GetShiftOverviewQuery(shift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        eoResult.IsSuccess.Should().BeTrue(eoResult.Error);
        eoResult.Value.Summary.HighestScore.Should().Be(9.50m);
        eoResult.Value.Summary.LowestScore.Should().Be(0.00m);
        eoResult.Value.Summary.AverageScore.Should().Be(4.38m);
        eoResult.Value.Summary.ZeroScoreCount.Should().Be(2);
        eoResult.Value.Summary.OverriddenCount.Should().Be(1);
        eoResult.Value.PendingHours.Should().Be(50.0);
        eoResult.Value.IsOverdueSla.Should().BeTrue();

        var proctorResult = await overviewHandler.Handle(new GetShiftOverviewQuery(shift.Id, proctor.Id, UserRole.Proctor), CancellationToken.None);
        proctorResult.IsSuccess.Should().BeTrue(proctorResult.Error);
        proctorResult.Value.Summary.HighestScore.Should().BeNull();
        proctorResult.Value.Summary.LowestScore.Should().BeNull();
        proctorResult.Value.Summary.AverageScore.Should().BeNull();
        proctorResult.Value.Summary.ZeroScoreCount.Should().Be(0);
        proctorResult.Value.Summary.OverriddenCount.Should().Be(0);
        proctorResult.Value.ExaminerTeachingOverlapCount.Should().Be(0);
        proctorResult.Value.PendingHours.Should().BeNull();
        proctorResult.Value.IsOverdueSla.Should().BeFalse();
    }

    // =========================================================================
    // KT-08: Cross-class Examiner recommendation & TeachingClassOverlapCount
    // =========================================================================

    [Fact]
    public async Task Kt08_ShiftStaffAndShiftQueries_PrioritizeCrossClassExaminers_AllowSingleLecturerCourse_AndReportOverlapCounts()
    {
        await using var db = CreateDb();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo-kt08@fpt.edu.vn", FullName = "EO KT08", Role = UserRole.ExaminationOfficer, IsActive = true };
        var headSe = new User { Id = Guid.NewGuid(), Email = "head-se@fpt.edu.vn", FullName = "TBM SE", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "proctor-kt08@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };

        // Alpha teaches SE1801 (2 students in Shift 1) -> alphabetically first ("Alpha") so without cross-class rule would have been #1!
        var lecTeachingRoom = new User { Id = Guid.NewGuid(), Email = "alpha@fpt.edu.vn", FullName = "Alpha GV Đứng Lớp", Role = UserRole.Lecturer, IsActive = true };
        // Beta teaches SE1802 of same course SWD392 (0 students in Shift 1) -> should be prioritized #1!
        var lecCrossClass = new User { Id = Guid.NewGuid(), Email = "beta@fpt.edu.vn", FullName = "Beta GV Chấm Chéo", Role = UserRole.Lecturer, IsActive = true };
        // Gamma teaches PRN231 in same program SE (0 students in Shift 1) -> should rank #2 (before Alpha who has overlap > 0)!
        var lecSameProgram = new User { Id = Guid.NewGuid(), Email = "gamma@fpt.edu.vn", FullName = "Gamma GV Cùng Ngành", Role = UserRole.Lecturer, IsActive = true };

        var sv1 = new User { Id = Guid.NewGuid(), Email = "sv1-kt08@fpt.edu.vn", FullName = "SV 1", StudentCode = "SE180801", Role = UserRole.Student, IsActive = true };
        var sv2 = new User { Id = Guid.NewGuid(), Email = "sv2-kt08@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE180802", Role = UserRole.Student, IsActive = true };
        var sv3 = new User { Id = Guid.NewGuid(), Email = "sv3-kt08@fpt.edu.vn", FullName = "SV 3", StudentCode = "SE180803", Role = UserRole.Student, IsActive = true };

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var programSe = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = headSe.Id, IsActive = true };
        var swdCourse = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, AcademicProgramId = programSe.Id, DepartmentHeadUserId = headSe.Id, IsActive = true };
        var prnCourse = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, AcademicProgramId = programSe.Id, DepartmentHeadUserId = headSe.Id, IsActive = true };

        var classSe1801 = new Class { Id = Guid.NewGuid(), Code = "SE1801", Name = "SE1801", JoinCode = "JOIN01", CourseId = swdCourse.Id, SemesterId = semester.Id, LecturerId = lecTeachingRoom.Id, IsActive = true };
        var classSe1802 = new Class { Id = Guid.NewGuid(), Code = "SE1802", Name = "SE1802", JoinCode = "JOIN02", CourseId = swdCourse.Id, SemesterId = semester.Id, LecturerId = lecCrossClass.Id, IsActive = true };

        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = swdCourse.Id, SemesterId = semester.Id, Title = "SWD392 FE", ExamDate = new DateOnly(2026, 11, 25), Status = "scheduled" };
        var shiftWithTickets = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 101",
            StartTime = FixedNowUtc.AddHours(2),
            EndTime = FixedNowUtc.AddHours(4),
            ProctorUserId = proctor.Id,
            ExaminerUserId = lecTeachingRoom.Id,
            Status = ExamShiftWindow.Scheduled
        };
        var emptyShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 2",
            RoomLab = "Lab 102",
            StartTime = FixedNowUtc.AddHours(5),
            EndTime = FixedNowUtc.AddHours(7),
            ProctorUserId = proctor.Id,
            ExaminerUserId = lecCrossClass.Id,
            Status = ExamShiftWindow.Scheduled
        };

        db.AddRange(
            officer, headSe, proctor, lecTeachingRoom, lecCrossClass, lecSameProgram,
            sv1, sv2, sv3, semester, programSe, swdCourse, prnCourse,
            classSe1801, classSe1802, session, shiftWithTickets, emptyShift);
        db.CourseLecturers.AddRange(
            new CourseLecturer { CourseId = swdCourse.Id, LecturerUserId = lecTeachingRoom.Id, AssignedByUserId = headSe.Id, SemesterId = semester.Id, IsActive = true },
            new CourseLecturer { CourseId = swdCourse.Id, LecturerUserId = lecCrossClass.Id, AssignedByUserId = headSe.Id, SemesterId = semester.Id, IsActive = true },
            new CourseLecturer { CourseId = prnCourse.Id, LecturerUserId = lecSameProgram.Id, AssignedByUserId = headSe.Id, SemesterId = semester.Id, IsActive = true });
        db.ClassEnrollments.AddRange(
            new ClassEnrollment { ClassId = classSe1801.Id, StudentId = sv1.Id, Status = "enrolled" },
            new ClassEnrollment { ClassId = classSe1801.Id, StudentId = sv2.Id, Status = "enrolled" },
            new ClassEnrollment { ClassId = classSe1802.Id, StudentId = sv3.Id, Status = "enrolled" });
        db.OfficialExamCandidates.AddRange(
            new OfficialExamCandidate { SessionId = session.Id, StudentId = sv1.Id, ImportedBy = officer.Id },
            new OfficialExamCandidate { SessionId = session.Id, StudentId = sv2.Id, ImportedBy = officer.Id },
            new OfficialExamCandidate { SessionId = session.Id, StudentId = sv3.Id, ImportedBy = officer.Id });
        db.StudentExamTickets.AddRange(
            new StudentExamTicket { ShiftId = shiftWithTickets.Id, StudentId = sv1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled },
            new StudentExamTicket { ShiftId = shiftWithTickets.Id, StudentId = sv2.Id, SeatNumber = 2, Status = ExamTicketStatus.Scheduled });

        // Single-lecturer course (only 1 lecturer in entire program/course who also teaches the student)
        var headSingle = new User { Id = Guid.NewGuid(), Email = "head-jpn@fpt.edu.vn", FullName = "TBM JPN", Role = UserRole.DepartmentHead, IsActive = true };
        var onlyLecturer = new User { Id = Guid.NewGuid(), Email = "only-jpn@fpt.edu.vn", FullName = "GV Duy Nhất", Role = UserRole.Lecturer, IsActive = true };
        var programJpn = new AcademicProgram { Id = Guid.NewGuid(), Code = "JPN", Name = "Japanese", DepartmentHeadUserId = headSingle.Id, IsActive = true };
        var jpnCourse = new Course { Id = Guid.NewGuid(), Code = "JPD113", Name = "Japanese 1", SemesterId = semester.Id, AcademicProgramId = programJpn.Id, DepartmentHeadUserId = headSingle.Id, IsActive = true };
        var jpnClass = new Class { Id = Guid.NewGuid(), Code = "JPN01", Name = "JPN01", JoinCode = "JPN01", CourseId = jpnCourse.Id, SemesterId = semester.Id, LecturerId = onlyLecturer.Id, IsActive = true };
        var jpnSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = jpnCourse.Id, SemesterId = semester.Id, Title = "JPD113 FE", ExamDate = new DateOnly(2026, 11, 26), Status = "scheduled" };
        db.AddRange(headSingle, onlyLecturer, programJpn, jpnCourse, jpnClass, jpnSession);
        db.ClassEnrollments.Add(new ClassEnrollment { ClassId = jpnClass.Id, StudentId = sv1.Id, Status = "enrolled" });
        db.OfficialExamCandidates.Add(new OfficialExamCandidate { SessionId = jpnSession.Id, StudentId = sv1.Id, ImportedBy = officer.Id });

        await db.SaveChangesAsync();

        var staffHandler = new GetOfficialExamShiftStaffQueryHandler(db);

        // 1. Shift-scoped query (derives CourseId & SemesterId from Shift.Session): Cross-class -> Same-program -> Teaching-room
        var shiftStaff = await staffHandler.Handle(
            new GetOfficialExamShiftStaffQuery(officer.Id, ShiftId: shiftWithTickets.Id),
            CancellationToken.None);
        shiftStaff.IsSuccess.Should().BeTrue(shiftStaff.Error);
        shiftStaff.Value.Examiners.Select(e => e.UserId)
            .Should().Equal(lecCrossClass.Id, lecSameProgram.Id, lecTeachingRoom.Id);

        var overlapExaminer = shiftStaff.Value.Examiners.Single(e => e.UserId == lecTeachingRoom.Id);
        overlapExaminer.TeachingClassOverlapCount.Should().Be(2);
        overlapExaminer.HasTeachingClassOverlap.Should().BeTrue();
        shiftStaff.Value.Examiners.First().TeachingClassOverlapCount.Should().Be(0);
        shiftStaff.Value.Examiners.First().HasTeachingClassOverlap.Should().BeFalse();

        // 2. Unallocated shift falls back to OfficialExamCandidates of Session (sv1 & sv2 taught by Alpha, sv3 taught by Beta)
        var fallbackSessionStaff = await staffHandler.Handle(
            new GetOfficialExamShiftStaffQuery(officer.Id, ShiftId: emptyShift.Id),
            CancellationToken.None);
        fallbackSessionStaff.IsSuccess.Should().BeTrue(fallbackSessionStaff.Error);
        fallbackSessionStaff.Value.Examiners.First().UserId.Should().Be(lecSameProgram.Id); // 0 overlap
        fallbackSessionStaff.Value.Examiners[1].UserId.Should().Be(lecCrossClass.Id); // 1 overlap (sv3)
        fallbackSessionStaff.Value.Examiners[2].UserId.Should().Be(lecTeachingRoom.Id); // 2 overlap (sv1, sv2)

        // 3. Single-lecturer course NEVER blocks or hides the sole lecturer
        var singleLecStaff = await staffHandler.Handle(
            new GetOfficialExamShiftStaffQuery(officer.Id, SessionId: jpnSession.Id),
            CancellationToken.None);
        singleLecStaff.IsSuccess.Should().BeTrue(singleLecStaff.Error);
        singleLecStaff.Value.Examiners.Should().ContainSingle(e =>
            e.UserId == onlyLecturer.Id
            && e.TeachingClassOverlapCount == 1
            && e.HasTeachingClassOverlap);

        // 4. GetExamShifts & GetShiftOverview expose ExaminerTeachingOverlapCount accurately
        var shiftsResult = await new GetExamShiftsQueryHandler(db, Clock()).Handle(
            new GetExamShiftsQuery(session.Id, null, null, null, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        shiftsResult.IsSuccess.Should().BeTrue(shiftsResult.Error);
        shiftsResult.Value.Single(s => s.Id == shiftWithTickets.Id).ExaminerTeachingOverlapCount.Should().Be(2);
        shiftsResult.Value.Single(s => s.Id == emptyShift.Id).ExaminerTeachingOverlapCount.Should().Be(0);

        var overviewResult = await new GetShiftOverviewQueryHandler(db, Clock()).Handle(
            new GetShiftOverviewQuery(shiftWithTickets.Id, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        overviewResult.IsSuccess.Should().BeTrue(overviewResult.Error);
        overviewResult.Value.ExaminerTeachingOverlapCount.Should().Be(2);
    }

    // =========================================================================
    // KT-11 & KT-16: OperationalStage, 48h SLA & Vietnamese technical messages
    // =========================================================================

    [Fact]
    public async Task Kt11_Kt16_SessionsShiftsAndAppeals_ReturnOperationalStages_Overdue48hSla_AndVietnameseProblemDetails()
    {
        await using var db = CreateDb();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo-kt11@fpt.edu.vn", FullName = "EO KT11", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = "dh-kt11@fpt.edu.vn", FullName = "TBM KT11", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec-kt11@fpt.edu.vn", FullName = "GV KT11", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-kt11@fpt.edu.vn", FullName = "SV KT11", StudentCode = "SE181101", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = deptHead.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = deptHead.Id, SetCode = "SET-1", Status = ExamSetStatus.Official, IsActive = true };

        OfficialExamSession NewSession(string title, string status = "scheduled", DateTime? prepReqAt = null) =>
            new()
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                SemesterId = semester.Id,
                ExamStructureId = structure.Id,
                Title = title,
                ExamDate = new DateOnly(2026, 11, 20),
                Status = status,
                RequiredSetCount = 1,
                PreparationRequestedAt = prepReqAt
            };

        // 1. PREPARING (no shifts yet)
        var sPreparing = NewSession("S-PREPARING");
        // 2. READY (candidate allocated, shift future, set handed over)
        var sReady = NewSession("S-READY", prepReqAt: FixedNowUtc.AddDays(-2));
        var shReady = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sReady.Id, ShiftName = "Ca Ready", RoomLab = "L1", StartTime = FixedNowUtc.AddHours(3), EndTime = FixedNowUtc.AddHours(4), Status = ExamShiftWindow.Scheduled };
        var candReady = new OfficialExamCandidate { SessionId = sReady.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var tReady = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shReady.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var ssReady = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sReady.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = deptHead.Id, HandedOverAt = FixedNowUtc.AddDays(-1) };

        // 3. IN_PROGRESS (active shift currently running)
        var sInProgress = NewSession("S-IN-PROGRESS");
        var shInProgress = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sInProgress.Id, ShiftName = "Ca Running", RoomLab = "L2", StartTime = FixedNowUtc.AddMinutes(-20), EndTime = FixedNowUtc.AddMinutes(40), Status = ExamShiftWindow.InProgress };

        // 4. AWAITING_AUDIT (ended 50 hours ago, not finalized -> Overdue SLA > 48h!)
        var sAwaitingAudit = NewSession("S-AWAITING-AUDIT");
        var shAwaitingAudit = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sAwaitingAudit.Id, ShiftName = "Ca Audit", RoomLab = "L3", StartTime = FixedNowUtc.AddHours(-52), EndTime = FixedNowUtc.AddHours(-50), Status = ExamShiftWindow.Completed };
        var tAudit = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shAwaitingAudit.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded };

        // 5. AWAITING_PUBLISH (ended 20 hours ago, finalized, not published -> PendingHours = 20, IsOverdueSla = false)
        var sAwaitingPublish = NewSession("S-AWAITING-PUBLISH");
        var shAwaitingPublish = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sAwaitingPublish.Id, ShiftName = "Ca Publish", RoomLab = "L4", StartTime = FixedNowUtc.AddHours(-22), EndTime = FixedNowUtc.AddHours(-20), Status = ExamShiftWindow.Completed, GradingFinalizedAt = FixedNowUtc.AddHours(-10) };
        var tPublishWait = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shAwaitingPublish.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true };

        // 6. CONCLUDED (all shifts have published tickets -> PendingHours = null, IsOverdueSla = false)
        var sConcluded = NewSession("S-CONCLUDED");
        var shConcluded = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sConcluded.Id, ShiftName = "Ca Done", RoomLab = "L5", StartTime = FixedNowUtc.AddHours(-80), EndTime = FixedNowUtc.AddHours(-78), Status = ExamShiftWindow.Completed, GradingFinalizedAt = FixedNowUtc.AddHours(-75) };
        var tConcluded = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shConcluded.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddHours(-74) };

        // 7. CANCELLED
        var sCancelled = NewSession("S-CANCELLED", status: "cancelled");

        // Appeals SLA: overdue (> 48h) vs recently assigned (< 48h) vs resolved (APPROVED)
        var nowRealUtc = DateTime.UtcNow;
        var overdueSubmittedAppeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = tConcluded.Id,
            StudentId = student.Id,
            SessionId = sConcluded.Id,
            Reason = "Xin phúc khảo bài thi quá hạn SLA 48 giờ.",
            Status = AppealStatus.SubmittedToExamOffice,
            OriginalScore = 6.00m,
            CreatedAt = nowRealUtc.AddHours(-51),
            UpdatedAt = nowRealUtc.AddHours(-51)
        };
        var freshAssignedAppeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = tAudit.Id,
            StudentId = student.Id,
            SessionId = sAwaitingAudit.Id,
            Reason = "Đơn mới phân công GV chấm lại 5 giờ trước.",
            Status = AppealStatus.AssignedToLecturer,
            AssignedTo = lecturer.Id,
            OriginalScore = 6.50m,
            CreatedAt = nowRealUtc.AddHours(-60),
            UpdatedAt = nowRealUtc.AddHours(-5)
        };
        var approvedAppeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = tReady.Id,
            StudentId = student.Id,
            SessionId = sReady.Id,
            Reason = "Đơn đã giải quyết xong.",
            Status = AppealStatus.Approved,
            Decision = "APPROVE",
            OriginalScore = 6.00m,
            ProposedScore = 7.50m,
            CreatedAt = nowRealUtc.AddHours(-90),
            UpdatedAt = nowRealUtc.AddHours(-70),
            ResolvedAt = nowRealUtc.AddHours(-70)
        };

        db.AddRange(
            officer, deptHead, lecturer, student, semester, course, structure, examSet,
            sPreparing, sReady, shReady, candReady, tReady, ssReady,
            sInProgress, shInProgress,
            sAwaitingAudit, shAwaitingAudit, tAudit,
            sAwaitingPublish, shAwaitingPublish, tPublishWait,
            sConcluded, shConcluded, tConcluded,
            sCancelled,
            overdueSubmittedAppeal, freshAssignedAppeal, approvedAppeal);
        await db.SaveChangesAsync();

        // Verify all 7 OperationalStages & Session SLA
        var sessionsRes = await new GetOfficialExamSessionsQueryHandler(db, Clock()).Handle(
            new GetOfficialExamSessionsQuery(course.Id, null, semester.Id, null, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        sessionsRes.IsSuccess.Should().BeTrue(sessionsRes.Error);
        var byTitle = sessionsRes.Value.ToDictionary(s => s.Title);

        byTitle["S-PREPARING"].OperationalStage.Should().Be("PREPARING");
        byTitle["S-READY"].OperationalStage.Should().Be("READY");
        byTitle["S-IN-PROGRESS"].OperationalStage.Should().Be("IN_PROGRESS");
        byTitle["S-AWAITING-AUDIT"].OperationalStage.Should().Be("AWAITING_AUDIT");
        byTitle["S-AWAITING-AUDIT"].PendingHours.Should().Be(50.0);
        byTitle["S-AWAITING-AUDIT"].IsOverdueSla.Should().BeTrue();
        byTitle["S-AWAITING-PUBLISH"].OperationalStage.Should().Be("AWAITING_PUBLISH");
        byTitle["S-AWAITING-PUBLISH"].PendingHours.Should().Be(20.0);
        byTitle["S-AWAITING-PUBLISH"].IsOverdueSla.Should().BeFalse();
        byTitle["S-CONCLUDED"].OperationalStage.Should().Be("CONCLUDED");
        byTitle["S-CONCLUDED"].PendingHours.Should().BeNull();
        byTitle["S-CONCLUDED"].IsOverdueSla.Should().BeFalse();
        byTitle["S-CANCELLED"].OperationalStage.Should().Be("CANCELLED");

        // Verify GetExamShifts SLA
        var shiftsRes = await new GetExamShiftsQueryHandler(db, Clock()).Handle(
            new GetExamShiftsQuery(sAwaitingAudit.Id, null, null, null, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        shiftsRes.IsSuccess.Should().BeTrue(shiftsRes.Error);
        shiftsRes.Value.Single().PendingHours.Should().Be(50.0);
        shiftsRes.Value.Single().IsOverdueSla.Should().BeTrue();

        // Verify Appeals SLA via GetAppealsQueryHandler & OfficialExamOperationalStageHelper
        var appealsRes = await new GetAppealsQueryHandler(db).Handle(
            new GetAppealsQuery(RequesterId: officer.Id, RequesterRole: UserRole.ExaminationOfficer),
            CancellationToken.None);
        appealsRes.IsSuccess.Should().BeTrue(appealsRes.Error);

        var dtoOverdue = appealsRes.Value.Single(a => a.Id == overdueSubmittedAppeal.Id);
        dtoOverdue.IsOverdueSla.Should().BeTrue();
        dtoOverdue.PendingHours.Should().BeGreaterThanOrEqualTo(48.0);

        var dtoFreshAssigned = appealsRes.Value.Single(a => a.Id == freshAssignedAppeal.Id);
        dtoFreshAssigned.IsOverdueSla.Should().BeFalse();
        dtoFreshAssigned.PendingHours.Should().BeLessThan(10.0);

        var dtoApproved = appealsRes.Value.Single(a => a.Id == approvedAppeal.Id);
        dtoApproved.IsOverdueSla.Should().BeFalse();
        dtoApproved.PendingHours.Should().BeNull();

        // Deterministic check for ASSIGNED_TO_LECTURER overdue > 48h
        var (assignedPendingHours, assignedIsOverdue) = OfficialExamOperationalStageHelper.ComputeAppealPendingSla(
            freshAssignedAppeal.Status,
            freshAssignedAppeal.CreatedAt,
            freshAssignedAppeal.UpdatedAt,
            freshAssignedAppeal.ResolvedAt,
            nowRealUtc.AddHours(45));
        assignedIsOverdue.Should().BeTrue();
        assignedPendingHours.Should().Be(50.0);

        // Verify KT-11 Vietnamese ProblemDetails on OfficialExamsController
        var services = new ServiceCollection();
        services.AddApplication();
        services.AddScoped<IApplicationDbContext>(_ => db);
        await using var provider = services.BuildServiceProvider();
        var controller = CreateControllerWithPrincipal(provider.GetRequiredService<ISender>(), officer.Id, UserRole.ExaminationOfficer);

        var missingShiftAudit = await controller.GetAuditEvidence(Guid.NewGuid(), CancellationToken.None);
        var notFoundResult = missingShiftAudit.Should().BeOfType<NotFoundObjectResult>().Subject;
        notFoundResult.Value.Should().BeOfType<ProblemDetails>().Which.Title.Should().Be("Không tìm thấy ca thi.");

        var emptyExcelShift = await controller.ExportShiftExcel(null, null, CancellationToken.None);
        emptyExcelShift.Should().BeOfType<BadRequestObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>()
            .Which.Detail.Should().Be("Mã ca thi không được để trống.");

        var emptyPdfShift = await controller.ExportShiftPdf(null, null, CancellationToken.None);
        emptyPdfShift.Should().BeOfType<BadRequestObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>()
            .Which.Detail.Should().Be("Mã ca thi không được để trống.");

        var emptyStudentAntiCheat = await controller.LogAntiCheat(
            new LogAntiCheatEventRequest
            {
                ShiftId = shInProgress.Id,
                TicketId = Guid.NewGuid(),
                StudentId = Guid.Empty,
                EventType = AntiCheatEventType.WindowBlur,
                Severity = AntiCheatSeverity.Medium
            },
            CancellationToken.None);
        emptyStudentAntiCheat.Should().BeOfType<ObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>()
            .Which.Detail.Should().Be("Mã sinh viên không được để trống.");
    }

    // =========================================================================
    // CT-7 minor fix: ReorganizeSessionShifts turnaround message uses EffectiveOccupiedEndUtc
    // =========================================================================

    [Fact]
    public async Task Ct7_ReorganizeSessionShifts_TurnaroundOverlapMessages_DisplayEffectiveOccupiedEndUtc_ForRoomAndProctor()
    {
        await using var db = CreateDb();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo-reorg@fpt.edu.vn", FullName = "EO Reorg", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctorBusy = new User { Id = Guid.NewGuid(), Email = "pr-busy@fpt.edu.vn", FullName = "Giám thị Bận", Role = UserRole.Proctor, IsActive = true };
        var proctorFree = new User { Id = Guid.NewGuid(), Email = "pr-free@fpt.edu.vn", FullName = "Giám thị Rảnh", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex-reorg@fpt.edu.vn", FullName = "GV Reorg", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-reorg@fpt.edu.vn", FullName = "SV Bù Giờ", StudentCode = "SE189901", Role = UserRole.Student, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };
        var otherSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "Other Session", ExamDate = new DateOnly(2026, 11, 20), Status = "scheduled" };
        var targetSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "Target Session", ExamDate = new DateOnly(2026, 11, 20), Status = "scheduled" };

        // Adjacent in_progress shift: 08:00–09:00 UTC (15:00–16:00 Vietnam time)
        // Compensated ticket deadline: 09:10 UTC + 2m grace => EffectiveOccupiedEndUtc = 09:12 UTC (16:12 Vietnam time)!
        var adjacentStartUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc);
        var adjacentRawEndUtc = new DateTime(2026, 11, 20, 9, 0, 0, DateTimeKind.Utc);
        var compensatedDeadlineUtc = new DateTime(2026, 11, 20, 9, 10, 0, DateTimeKind.Utc);

        var adjacentShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = otherSession.Id,
            ShiftName = "Ca Liền Kề Bù Giờ",
            RoomLab = "Lab 301",
            StartTime = adjacentStartUtc,
            EndTime = adjacentRawEndUtc,
            ProctorUserId = proctorBusy.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var compensatedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = adjacentShift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            CompensatedSeconds = 600,
            ExamDeadlineUtc = compensatedDeadlineUtc
        };

        var sourceShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = targetSession.Id,
            ShiftName = "Ca Nguồn",
            RoomLab = "Lab 301",
            StartTime = new DateTime(2026, 11, 20, 12, 0, 0, DateTimeKind.Utc),
            EndTime = new DateTime(2026, 11, 20, 13, 0, 0, DateTimeKind.Utc),
            ProctorUserId = proctorBusy.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = false
        };

        db.AddRange(
            officer, proctorBusy, proctorFree, examiner, student,
            semester, course, otherSession, targetSession,
            adjacentShift, compensatedTicket, sourceShift);
        db.CourseLecturers.Add(new CourseLecturer
        {
            CourseId = course.Id,
            LecturerUserId = examiner.Id,
            AssignedByUserId = officer.Id,
            SemesterId = semester.Id,
            IsActive = true
        });
        await db.SaveChangesAsync();

        // Gói 2: Bù giờ không vượt trần Shift.EndTime => EffectiveOccupiedEndUtc của adjacentShift giữ nguyên 09:00 UTC (16:00 VN):
        // Target window 09:10–10:10 UTC (16:10–17:10 VN) có khoảng đệm 10m < 15m => hiển thị đúng khung giờ gốc 15:00–16:00 (không còn 16:12).
        var handler = new ReorganizeSessionShiftsCommandHandler(db, clock: Clock());
        var dryRunRes = await handler.Handle(
            new ReorganizeSessionShiftsCommand(
                officer.Id,
                UserRole.ExaminationOfficer,
                targetSession.Id,
                ShiftReorganizeOperations.SplitToNewShift,
                DryRun: true,
                SourceShiftIds: [sourceShift.Id],
                TargetShiftGroupName: "Ca Đích",
                TargetStartTime: new DateTime(2026, 11, 20, 9, 10, 0, DateTimeKind.Utc),
                TargetEndTime: new DateTime(2026, 11, 20, 10, 10, 0, DateTimeKind.Utc)),
            CancellationToken.None);

        dryRunRes.IsSuccess.Should().BeTrue(dryRunRes.Error);
        var roomConflict = dryRunRes.Value.Conflicts.Single(c => c.Field == "roomLab");
        var proctorConflict = dryRunRes.Value.Conflicts.Single(c => c.Field == "proctorUserId");

        roomConflict.Message.Should().Contain("15:00–16:00");
        roomConflict.Message.Should().NotContain("15:00–16:12");
        proctorConflict.Message.Should().Contain("15:00–16:00");
        proctorConflict.Message.Should().NotContain("15:00–16:12");
    }

    [Fact(DisplayName = "CT-9 / P0-1 (M2 T2): Hậu kiểm toàn vé kèm AcceptedPronunciationIds khi bài nộp phát âm có AiScore == null && ContentScore == null -> thành công nếu có ExplicitAuditedScore và trả UNPROCESSABLE nếu thiếu")]
    public async Task Kt14_WholeTicketAuditWithAcceptedPronunciationIds_UnscoredPronunciationSubmission_RequiresExplicitScore()
    {
        await using var db = CreateDb();
        var now = FixedNowUtc;

        var deptHead = new User { Id = Guid.NewGuid(), Email = "dh-t2@fpt.edu.vn", FullName = "TBM T2", Role = UserRole.DepartmentHead, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex-t2@fpt.edu.vn", FullName = "Giám khảo T2", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-t2@fpt.edu.vn", FullName = "SV T2", StudentCode = "SE181499", Role = UserRole.Student, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PEN401",
            Name = "English Oral 4",
            SemesterId = semester.Id,
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };
        var q1 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Title = "Read Aloud",
            Content = "Read the prompt aloud.",
            SampleAnswer = new string('A', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "PEN401 FE",
            ExamDate = DateOnly.FromDateTime(now),
            Status = "scheduled"
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 202",
            StartTime = now.AddHours(-3),
            EndTime = now.AddHours(-1),
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Completed,
            IsExamPublished = true,
            PublishedAt = now.AddHours(-3)
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Submitted,
            IsLocked = false,
            SubmittedAt = now.AddHours(-1)
        };
        var unscoredPronSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = q1.Id,
            AiScore = null,
            FinalScore = null,
            GradingStatus = "failed",
            RequiresPronunciationReview = true,
            TranscriptWhisper = "Sample pronunciation transcript",
            SubmittedAt = now.AddMinutes(-70)
        };

        db.AddRange(deptHead, examiner, student, semester, course, q1, session, shift, ticket, unscoredPronSub);
        await db.SaveChangesAsync();

        var confirmHandler = new ConfirmTicketAuditCommandHandler(db);
        var overrideHandler = new OverrideExamScoreCommandHandler(db);

        // 1. ConfirmTicketAuditCommand toàn vé với AcceptedPronunciationIds nhưng AuditedScore = null -> UNPROCESSABLE, vẫn giữ RequiresPronunciationReview = true
        var missingExplicitScore = await confirmHandler.Handle(
            new ConfirmTicketAuditCommand(
                examiner.Id,
                ticket.Id,
                AuditedScore: null,
                OverrideReason: null,
                SubmissionId: null,
                AcceptedPronunciationIds: [unscoredPronSub.Id]),
            CancellationToken.None);
        missingExplicitScore.IsSuccess.Should().BeFalse();
        missingExplicitScore.Error.Should().StartWith("UNPROCESSABLE:");

        var subAfterReject = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == unscoredPronSub.Id);
        subAfterReject.RequiresPronunciationReview.Should().BeTrue();
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id))
            .Status.Should().Be(ExamTicketStatus.Submitted);

        // 2. ConfirmTicketAuditCommand toàn vé với AuditedScore tường minh + AcceptedPronunciationIds -> AUDITED, IsLocked = false, RequiresPronunciationReview = false
        var confirmedWithScore = await confirmHandler.Handle(
            new ConfirmTicketAuditCommand(
                examiner.Id,
                ticket.Id,
                AuditedScore: 7.50m,
                OverrideReason: "Giám khảo chấm bù điểm phát âm khi AI không trả về điểm gốc.",
                SubmissionId: null,
                AcceptedPronunciationIds: [unscoredPronSub.Id]),
            CancellationToken.None);
        confirmedWithScore.IsSuccess.Should().BeTrue(confirmedWithScore.Error);
        confirmedWithScore.Value.TicketStatus.Should().Be(ExamTicketStatus.Audited);
        confirmedWithScore.Value.IsLocked.Should().BeFalse();
        confirmedWithScore.Value.AuditedScore.Should().Be(7.50m);

        var reloadedSub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == unscoredPronSub.Id);
        reloadedSub.RequiresPronunciationReview.Should().BeFalse();
        var reloadedTicket = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        reloadedTicket.Status.Should().Be(ExamTicketStatus.Audited);
        reloadedTicket.IsLocked.Should().BeFalse();

        // 3. Reset lại trạng thái chưa hậu kiểm để xác minh OverrideExamScoreCommand toàn vé (không IsAuditConfirmation)
        // với AcceptedPronunciationIds cũng xử lý đúng cả 2 nhánh (thiếu OptionalAuditedScore -> UNPROCESSABLE vs có điểm -> AUDITED)
        var trackedSub = await db.ExamQuestionSubmissions.SingleAsync(s => s.Id == unscoredPronSub.Id);
        trackedSub.RequiresPronunciationReview = true;
        trackedSub.AiScore = null;
        trackedSub.FinalScore = null;
        trackedSub.GradingStatus = "failed";
        var trackedTicket = await db.StudentExamTickets.SingleAsync(t => t.Id == ticket.Id);
        trackedTicket.Status = ExamTicketStatus.Submitted;
        trackedTicket.IsLocked = false;
        await db.SaveChangesAsync();

        var overrideWithScore = await overrideHandler.Handle(
            new OverrideExamScoreCommand(
                examiner.Id,
                ticket.Id,
                AuditedScore: 8.25m,
                OverrideReason: "Ghi đè điểm toàn vé sau khi rà soát phát âm khi AI lỗi.",
                AcceptedPronunciationIds: [unscoredPronSub.Id]),
            CancellationToken.None);
        overrideWithScore.IsSuccess.Should().BeTrue(overrideWithScore.Error);
        overrideWithScore.Value.TicketStatus.Should().Be(ExamTicketStatus.Audited);
        overrideWithScore.Value.IsLocked.Should().BeFalse();
        overrideWithScore.Value.AuditedScore.Should().Be(8.25m);

        (await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == unscoredPronSub.Id))
            .RequiresPronunciationReview.Should().BeFalse();
    }

    [Fact(DisplayName = "CT-9 / P0-1 (Gate 2 Bug A): OfficialExamsController.OverrideScore với IsAuditConfirmation=false và AcceptedPronunciationIds chuyển tiếp đủ danh sách ID để hậu kiểm thành công (200 OK, AUDITED, IsLocked=false)")]
    public async Task Kt14_OverrideScoreEndpoint_NonAuditConfirmationWithAcceptedPronunciationIds_SucceedsAndClearsPronunciationReview()
    {
        await using var db = CreateDb();
        var now = FixedNowUtc;

        var deptHead = new User { Id = Guid.NewGuid(), Email = "dh-buga@fpt.edu.vn", FullName = "TBM BugA", Role = UserRole.DepartmentHead, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex-buga@fpt.edu.vn", FullName = "Giám khảo BugA", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-buga@fpt.edu.vn", FullName = "SV BugA", StudentCode = "SE181500", Role = UserRole.Student, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PEN401",
            Name = "English Oral 4",
            SemesterId = semester.Id,
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };
        var q1 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Title = "Read Aloud",
            Content = "Read the prompt aloud.",
            SampleAnswer = new string('A', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "PEN401 FE",
            ExamDate = DateOnly.FromDateTime(now),
            Status = "scheduled"
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 203",
            StartTime = now.AddHours(-3),
            EndTime = now.AddHours(-1),
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Completed,
            IsExamPublished = true,
            PublishedAt = now.AddHours(-3)
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            IsLocked = false,
            SubmittedAt = now.AddHours(-1)
        };
        var pronSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = q1.Id,
            AiScore = 6.50m,
            GradingStatus = "ai_graded",
            RequiresPronunciationReview = true,
            TranscriptWhisper = "Sample read aloud answer",
            SubmittedAt = now.AddMinutes(-70)
        };

        db.AddRange(deptHead, examiner, student, semester, course, q1, session, shift, ticket, pronSub);
        await db.SaveChangesAsync();

        var services = new ServiceCollection();
        services.AddApplication();
        services.AddScoped<IApplicationDbContext>(_ => db);
        await using var provider = services.BuildServiceProvider();
        var controller = CreateControllerWithPrincipal(provider.GetRequiredService<ISender>(), examiner.Id, UserRole.Lecturer);

        var actionResult = await controller.OverrideScore(
            ticket.Id,
            new OverrideExamScoreRequest
            {
                IsAuditConfirmation = false,
                AuditedScore = 8.25m,
                OverrideReason = "Giám khảo hậu kiểm và điều chỉnh điểm sau khi chấp nhận phát âm từng từ.",
                AcceptedPronunciationIds = [pronSub.Id]
            },
            CancellationToken.None);

        var okResult = actionResult.Should().BeOfType<OkObjectResult>().Subject;
        okResult.StatusCode.Should().Be(StatusCodes.Status200OK);
        var dto = okResult.Value.Should().BeOfType<OverrideExamScoreResponseDto>().Subject;
        dto.AuditedScore.Should().Be(8.25m);
        dto.TicketStatus.Should().Be(ExamTicketStatus.AiGraded);
        dto.IsLocked.Should().BeFalse();

        var reloadedSub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == pronSub.Id);
        reloadedSub.RequiresPronunciationReview.Should().BeFalse();

        // Khi RequiresPronunciationReview đã được gỡ qua /override-score, bước xác nhận hậu kiểm sau đó chuyển thẳng sang AUDITED (vẫn giữ IsLocked = false)
        var confirmResult = await controller.ConfirmTicketAudit(ticket.Id, new ConfirmTicketAuditRequest(), CancellationToken.None);
        var confirmOk = confirmResult.Should().BeOfType<OkObjectResult>().Subject;
        var confirmDto = confirmOk.Value.Should().BeOfType<OverrideExamScoreResponseDto>().Subject;
        confirmDto.TicketStatus.Should().Be(ExamTicketStatus.Audited);
        confirmDto.IsLocked.Should().BeFalse();
        confirmDto.AuditedScore.Should().Be(8.25m);
    }
}
