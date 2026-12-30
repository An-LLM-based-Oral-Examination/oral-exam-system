using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;
using OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Application.Features.Student.Queries.GetStudentDashboard;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Mf04GradingAppealAuditRegressionTests
{
    private const string ValidSha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public DateTime UtcNow { get; set; } = DateTime.SpecifyKind(utcNow, DateTimeKind.Utc);
        public override DateTimeOffset GetUtcNow() => new(UtcNow, TimeSpan.Zero);
    }

    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"mf04-grading-appeal-audit-{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static User MakeUser(string role, string prefix, string? studentCode = null) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{prefix}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {prefix}",
        StudentCode = studentCode,
        Role = role,
        IsActive = true
    };

    private static (Semester Semester, Course Course, OfficialExamSession Session, RealExamSessionShift Shift)
        SeedBaseShift(OralExamDbContext db, User officer, User examiner, string shiftStatus, DateTime startUtc, DateTime endUtc)
    {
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
            Code = "SWD392",
            Name = "Software Architecture",
            Credits = 3,
            SemesterId = semester.Id,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "SWD392 Final Exam",
            ExamDate = DateOnly.FromDateTime(startUtc),
            Status = "in_progress",
            CreatedBy = officer.Id
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "LAB-301",
            StartTime = startUtc,
            EndTime = endUtc,
            Status = shiftStatus,
            ExaminerUserId = examiner.Id,
            MaxSeats = 24,
            IsExamPublished = true
        };
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        return (semester, course, session, shift);
    }

    [Fact(DisplayName = "MF04-GA-01: Override bài nộp lỗi AI (SUBMITTED + failed/DLQ) nâng vé lên AUDITED, mở khóa chốt ca và công bố điểm")]
    public async Task OverrideFailedSubmissionOnSubmittedTicket_PromotesToAudited_AndUnblocksFinalizeAndPublish()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ga01");
        var examiner = MakeUser(UserRole.Lecturer, "ex-ga01");
        var student = MakeUser(UserRole.Student, "sv-ga01", "SE189001");
        db.Users.AddRange(officer, examiner, student);

        var nowUtc = new DateTime(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc);
        var (_, _, _, shift) = SeedBaseShift(db, officer, examiner, ExamShiftWindow.Completed, nowUtc.AddHours(-2), nowUtc.AddHours(-1));

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Submitted,
            SubmittedAt = nowUtc.AddMinutes(-50),
            IsLocked = false
        };
        var failedSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            GradingStatus = "failed",
            AiScore = null,
            FinalScore = null,
            SubmittedAt = nowUtc.AddMinutes(-50)
        };
        var failedJob = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = failedSub.Id,
            Status = "failed",
            AttemptCount = 5,
            CreatedAt = nowUtc.AddMinutes(-50),
            UpdatedAt = nowUtc.AddMinutes(-40)
        };
        db.StudentExamTickets.Add(ticket);
        db.ExamQuestionSubmissions.Add(failedSub);
        db.GradingJobs.Add(failedJob);
        await db.SaveChangesAsync();

        var overrideHandler = new OverrideExamScoreCommandHandler(db);
        var overrideRes = await overrideHandler.Handle(
            new OverrideExamScoreCommand(
                examiner.Id,
                ticket.Id,
                7.5m,
                "Giám khảo nghe lại audio và chấm thủ công bài bị lỗi AI.",
                SubmissionId: failedSub.Id),
            CancellationToken.None);

        overrideRes.IsSuccess.Should().BeTrue(overrideRes.Error);
        overrideRes.Value!.TicketStatus.Should().Be(ExamTicketStatus.Audited);

        var clock = new FixedTimeProvider(nowUtc);
        var lockRes = await new LockExamTicketCommandHandler(db).Handle(
            new LockExamTicketCommand(examiner.Id, ticket.Id),
            CancellationToken.None);
        lockRes.IsSuccess.Should().BeTrue(lockRes.Error);

        var finalizeRes = await new FinalizeShiftGradingCommandHandler(db, clock).Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift.Id),
            CancellationToken.None);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);

        var publishRes = await new PublishGradesCommandHandler(db, clock: clock).Handle(
            new PublishGradesCommand(shift.Id, officer.Id),
            CancellationToken.None);
        publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
    }

    [Fact(DisplayName = "MF04-GA-02: Override 1 câu trên vé Kiosk tự khóa nhiều câu không được rửa trạng thái khi câu khác còn failed")]
    public async Task PartialOverrideOnMultiQuestionViolationLockedTicket_DoesNotWashStatusUntilFailedSiblingIsAudited()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ga02");
        var examiner = MakeUser(UserRole.Lecturer, "ex-ga02");
        var student = MakeUser(UserRole.Student, "sv-ga02", "SE189002");
        db.Users.AddRange(officer, examiner, student);

        var nowUtc = new DateTime(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc);
        var (_, _, _, shift) = SeedBaseShift(db, officer, examiner, ExamShiftWindow.Completed, nowUtc.AddHours(-2), nowUtc.AddHours(-1));

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Locked,
            SubmittedAt = nowUtc.AddMinutes(-50),
            IsLocked = false
        };
        var sub1 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            GradingStatus = "ai_graded",
            AiScore = 8.0m,
            FinalScore = 8.0m,
            SubmittedAt = nowUtc.AddMinutes(-52)
        };
        var sub2Failed = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            GradingStatus = "failed",
            AiScore = null,
            FinalScore = null,
            SubmittedAt = nowUtc.AddMinutes(-50)
        };
        db.StudentExamTickets.Add(ticket);
        db.ExamQuestionSubmissions.AddRange(sub1, sub2Failed);
        await db.SaveChangesAsync();

        var overrideHandler = new OverrideExamScoreCommandHandler(db);
        var firstOverride = await overrideHandler.Handle(
            new OverrideExamScoreCommand(
                examiner.Id,
                ticket.Id,
                8.5m,
                "Điều chỉnh điểm câu 1 sau khi kiểm tra bằng chứng.",
                SubmissionId: sub1.Id),
            CancellationToken.None);

        firstOverride.IsSuccess.Should().BeTrue(firstOverride.Error);
        firstOverride.Value!.TicketStatus.Should().Be(ExamTicketStatus.Locked);

        var clock = new FixedTimeProvider(nowUtc);
        var prematureFinalize = await new FinalizeShiftGradingCommandHandler(db, clock).Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift.Id),
            CancellationToken.None);
        prematureFinalize.IsSuccess.Should().BeFalse();

        var prematureLock = await new LockExamTicketCommandHandler(db).Handle(
            new LockExamTicketCommand(examiner.Id, ticket.Id),
            CancellationToken.None);
        prematureLock.IsSuccess.Should().BeFalse();

        var secondOverride = await overrideHandler.Handle(
            new OverrideExamScoreCommand(
                examiner.Id,
                ticket.Id,
                6.0m,
                "Chấm tay câu 2 bị lỗi AI để hoàn thiện đủ điểm.",
                SubmissionId: sub2Failed.Id),
            CancellationToken.None);

        secondOverride.IsSuccess.Should().BeTrue(secondOverride.Error);
        secondOverride.Value!.TicketStatus.Should().Be(ExamTicketStatus.Audited);

        var validLock = await new LockExamTicketCommandHandler(db).Handle(
            new LockExamTicketCommand(examiner.Id, ticket.Id),
            CancellationToken.None);
        validLock.IsSuccess.Should().BeTrue(validLock.Error);
    }

    [Fact(DisplayName = "MF04-GA-03: GetOfficialExamAudioPlaybackUrl fallback master audio khớp AuditEvidenceItemBuilder cho vé nhiều câu dùng chung bản ghi")]
    public async Task AudioPlaybackUrl_AllowsSharedMasterFallbackForMultiQuestionAnsweredSub_AndRejectsEmptyOrFollowUp()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ga03");
        var examiner = MakeUser(UserRole.Lecturer, "ex-ga03");
        var student = MakeUser(UserRole.Student, "sv-ga03", "SE189003");
        db.Users.AddRange(officer, examiner, student);

        var nowUtc = new DateTime(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc);
        var (_, _, _, shift) = SeedBaseShift(db, officer, examiner, ExamShiftWindow.Completed, nowUtc.AddHours(-2), nowUtc.AddHours(-1));

        var ticketId = Guid.NewGuid();
        var masterKey = $"official-exams/{shift.Id:D}/{ticketId:D}/01_SE189003.webm";
        var ticket = new StudentExamTicket
        {
            Id = ticketId,
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            AudioObjectKey = masterKey,
            AudioHashSha256 = ValidSha256,
            SubmittedAt = nowUtc.AddMinutes(-50)
        };
        var subAnswered = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticketId,
            ExamQuestionId = Guid.NewGuid(),
            GradingStatus = "ai_graded",
            TranscriptWhisper = "Thí sinh trả lời đầy đủ nguyên lý Clean Architecture.",
            TimeSpentSeconds = 45,
            SubmittedAt = nowUtc.AddMinutes(-52)
        };
        var subSilent = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticketId,
            ExamQuestionId = Guid.NewGuid(),
            GradingStatus = "ai_graded",
            TranscriptWhisper = null,
            TimestampsWhisper = null,
            TimeSpentSeconds = 0,
            SubmittedAt = nowUtc.AddMinutes(-51)
        };
        var subFollowUp = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticketId,
            ExamQuestionId = subAnswered.ExamQuestionId,
            ParentSubmissionId = subAnswered.Id,
            IsFollowUp = true,
            FollowUpIndex = 1,
            GradingStatus = "ai_graded",
            TranscriptWhisper = "Trả lời câu phụ.",
            TimeSpentSeconds = 20,
            SubmittedAt = nowUtc.AddMinutes(-50)
        };
        db.StudentExamTickets.Add(ticket);
        db.ExamQuestionSubmissions.AddRange(subAnswered, subSilent, subFollowUp);
        await db.SaveChangesAsync();

        var storageMock = new Mock<IStorageService>();
        storageMock
            .Setup(s => s.CreatePresignedDownloadUrlAsync(masterKey, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult("https://r2.test/master.webm?sig=1", masterKey, nowUtc.AddMinutes(15)));

        var handler = new GetOfficialExamAudioPlaybackUrlQueryHandler(db, storageMock.Object);

        var answeredRes = await handler.Handle(
            new GetOfficialExamAudioPlaybackUrlQuery(examiner.Id, ticketId, subAnswered.Id),
            CancellationToken.None);
        answeredRes.IsSuccess.Should().BeTrue(answeredRes.Error);
        answeredRes.Value!.DownloadUrl.Should().Be("https://r2.test/master.webm?sig=1");

        var silentRes = await handler.Handle(
            new GetOfficialExamAudioPlaybackUrlQuery(examiner.Id, ticketId, subSilent.Id),
            CancellationToken.None);
        silentRes.IsSuccess.Should().BeFalse();
        silentRes.Error.Should().StartWith("NOT_FOUND:");

        var followUpRes = await handler.Handle(
            new GetOfficialExamAudioPlaybackUrlQuery(examiner.Id, ticketId, subFollowUp.Id),
            CancellationToken.None);
        followUpRes.IsSuccess.Should().BeFalse();
        followUpRes.Error.Should().StartWith("NOT_FOUND:");
    }

    [Fact(DisplayName = "MF04-GA-04: Trạng thái [SUSPENDED] ẩn trước công bố và hiển thị đầy đủ trên StudentDashboard & GetOfficialExamGrade sau công bố")]
    public async Task SuspendedTicket_IsHiddenBeforePublish_AndExposedCleanlyAfterPublish()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ga04");
        var examiner = MakeUser(UserRole.Lecturer, "ex-ga04");
        var student = MakeUser(UserRole.Student, "sv-ga04", "SE189004");
        db.Users.AddRange(officer, examiner, student);

        var nowUtc = new DateTime(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc);
        var (_, _, _, shift) = SeedBaseShift(db, officer, examiner, ExamShiftWindow.Completed, nowUtc.AddHours(-2), nowUtc.AddHours(-1));

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 4,
            Status = ExamTicketStatus.Audited,
            IsLocked = true,
            GradesPublishedAt = null,
            SubmittedAt = nowUtc.AddMinutes(-55)
        };
        var audit = new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            LecturerId = officer.Id,
            OriginalAiScore = 0m,
            AuditedScore = 0m,
            OverrideReason = "[SUSPENDED - Blur=4] Rời cửa sổ thi nhiều lần trong giờ làm bài.\nGhi chú nội bộ không gửi SV.",
            IsLocked = true,
            AuditedAt = nowUtc.AddMinutes(-45)
        };
        db.StudentExamTickets.Add(ticket);
        db.LecturerAudits.Add(audit);
        await db.SaveChangesAsync();

        var dashboardBefore = await new GetStudentDashboardQueryHandler(db).Handle(
            new GetStudentDashboardQuery(student.Id),
            CancellationToken.None);
        dashboardBefore.IsSuccess.Should().BeTrue();
        var summaryBefore = dashboardBefore.Value!.OfficialExamTickets.Single(t => t.TicketId == ticket.Id);
        summaryBefore.IsSuspended.Should().BeFalse();
        summaryBefore.SuspensionReason.Should().BeNull();
        summaryBefore.FinalScore.Should().BeNull();

        var gradeBefore = await new GetOfficialExamGradeQueryHandler(db).Handle(
            new GetOfficialExamGradeQuery(ticket.Id, student.Id),
            CancellationToken.None);
        gradeBefore.IsSuccess.Should().BeFalse();

        ticket.Status = ExamTicketStatus.Published;
        ticket.GradesPublishedAt = nowUtc;
        await db.SaveChangesAsync();

        var dashboardAfter = await new GetStudentDashboardQueryHandler(db).Handle(
            new GetStudentDashboardQuery(student.Id),
            CancellationToken.None);
        var summaryAfter = dashboardAfter.Value!.OfficialExamTickets.Single(t => t.TicketId == ticket.Id);
        summaryAfter.IsSuspended.Should().BeTrue();
        summaryAfter.SuspensionReason.Should().Be("Rời cửa sổ thi nhiều lần trong giờ làm bài.");
        summaryAfter.FinalScore.Should().Be(0m);

        var gradeAfter = await new GetOfficialExamGradeQueryHandler(db, clock: new FixedTimeProvider(nowUtc.AddHours(1))).Handle(
            new GetOfficialExamGradeQuery(ticket.Id, student.Id),
            CancellationToken.None);
        gradeAfter.IsSuccess.Should().BeTrue(gradeAfter.Error);
        gradeAfter.Value!.IsSuspended.Should().BeTrue();
        gradeAfter.Value.IsAbsent.Should().BeFalse();
        gradeAfter.Value.HasNoAnswers.Should().BeFalse();
        gradeAfter.Value.SuspensionReason.Should().Be("Rời cửa sổ thi nhiều lần trong giờ làm bài.");
        gradeAfter.Value.InternalAppeal.CanAppeal.Should().BeFalse();
    }

    [Fact(DisplayName = "MF04-GA-05 (X1): FinalizeShiftGrading trên ca in_progress quá EndTime+2p tự hạ vé điểm danh vật lý về SCHEDULED và chốt vắng 0đ")]
    public async Task FinalizeShiftGrading_OnExpiredInProgressShift_DemotesUntouchedCheckedInTicketAndFinalizes()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ga05");
        var examiner = MakeUser(UserRole.Lecturer, "ex-ga05");
        var studentPresent = MakeUser(UserRole.Student, "sv-ga05a", "SE189005");
        var studentUntouched = MakeUser(UserRole.Student, "sv-ga05b", "SE189006");
        db.Users.AddRange(officer, examiner, studentPresent, studentUntouched);

        var endUtc = new DateTime(2026, 11, 20, 9, 30, 0, DateTimeKind.Utc);
        var nowUtc = endUtc.AddMinutes(3); // Vượt ân hạn 2 phút
        var (_, _, _, shift) = SeedBaseShift(db, officer, examiner, ExamShiftWindow.InProgress, endUtc.AddHours(-1), endUtc);

        var presentTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = studentPresent.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            ExamStartedAt = endUtc.AddMinutes(-55),
            SubmittedAt = endUtc.AddMinutes(-10),
            IsLocked = false
        };
        var presentSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = presentTicket.Id,
            ExamQuestionId = Guid.NewGuid(),
            GradingStatus = "ai_graded",
            AiScore = 8.0m,
            FinalScore = 8.0m,
            SubmittedAt = endUtc.AddMinutes(-10)
        };
        var untouchedCheckedInTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = studentUntouched.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.InProgress,
            CheckedInAt = endUtc.AddMinutes(-58),
            ExamStartedAt = null,
            DeviceId = null,
            DeviceUnlockCount = 0,
            IsLocked = false
        };
        db.StudentExamTickets.AddRange(presentTicket, untouchedCheckedInTicket);
        db.ExamQuestionSubmissions.Add(presentSub);
        await db.SaveChangesAsync();

        var clock = new FixedTimeProvider(nowUtc);
        var finalizeRes = await new FinalizeShiftGradingCommandHandler(db, clock).Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift.Id),
            CancellationToken.None);

        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);

        var updatedShift = await db.RealExamSessionShifts.AsNoTracking().FirstAsync(s => s.Id == shift.Id);
        updatedShift.Status.Should().Be(ExamShiftWindow.Completed);
        updatedShift.GradingFinalizedAt.Should().NotBeNull();

        var updatedUntouched = await db.StudentExamTickets
            .Include(t => t.LecturerAudit)
            .AsNoTracking()
            .FirstAsync(t => t.Id == untouchedCheckedInTicket.Id);
        updatedUntouched.IsLocked.Should().BeTrue();
        updatedUntouched.Status.Should().Be(ExamTicketStatus.Locked);
        updatedUntouched.LecturerAudit.Should().NotBeNull();
        updatedUntouched.LecturerAudit!.AuditedScore.Should().Be(0m);
        updatedUntouched.LecturerAudit.OverrideReason.Should().StartWith("[UNSTARTED_AFTER_CHECKIN]");
    }

    [Fact(DisplayName = "MF04-GA-06: OfficialExamScoreAggregator giữ full decimal precision tới bước tổng vé cho câu có follow-up được chỉnh tay")]
    public void ScoreAggregator_PreservesFullDecimalPrecision_ForManuallyOverriddenMainWithFollowUp()
    {
        var q1Id = Guid.NewGuid();
        var q2Id = Guid.NewGuid();
        var q3Id = Guid.NewGuid();

        var thirdScore = 10m / 3m; // 3.3333333...
        var subs = new List<ExamQuestionSubmission>
        {
            new() { Id = Guid.NewGuid(), ExamQuestionId = q1Id, GradingStatus = "audited", AiScore = 5m, FinalScore = thirdScore, IsFollowUp = false },
            new() { Id = Guid.NewGuid(), ExamQuestionId = q1Id, GradingStatus = "ai_graded", AiScore = 6m, FinalScore = 6m, IsFollowUp = true, FollowUpIndex = 1 },
            new() { Id = Guid.NewGuid(), ExamQuestionId = q2Id, GradingStatus = "audited", AiScore = 5m, FinalScore = thirdScore, IsFollowUp = false },
            new() { Id = Guid.NewGuid(), ExamQuestionId = q2Id, GradingStatus = "ai_graded", AiScore = 6m, FinalScore = 6m, IsFollowUp = true, FollowUpIndex = 1 },
            new() { Id = Guid.NewGuid(), ExamQuestionId = q3Id, GradingStatus = "audited", AiScore = 5m, FinalScore = thirdScore, IsFollowUp = false },
            new() { Id = Guid.NewGuid(), ExamQuestionId = q3Id, GradingStatus = "ai_graded", AiScore = 6m, FinalScore = 6m, IsFollowUp = true, FollowUpIndex = 1 }
        };

        var directEffective = OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(
            subs[0],
            [subs[1]],
            useFinalScore: true);
        directEffective.Should().Be(thirdScore);

        var setQuestions = new List<ExamSetQuestion>
        {
            new() { ExamQuestionId = q1Id, OrderIndex = 1, StructureSlot = new ExamStructureSlot { MaxPoints = 3.00m } },
            new() { ExamQuestionId = q2Id, OrderIndex = 2, StructureSlot = new ExamStructureSlot { MaxPoints = 3.00m } },
            new() { ExamQuestionId = q3Id, OrderIndex = 3, StructureSlot = new ExamStructureSlot { MaxPoints = 4.00m } }
        };

        // 3.333333... * (3+3+4)/10 = 3.333333... -> 3.33 (không bị sai số tích lũy làm tròn sớm)
        var total = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(subs, setQuestions);
        total.Should().Be(3.33m);

        // Kiểm tra thêm ca cộng 3 phần 1/3 * 10: với 10/3 * 3 = 10 -> 3.33333... * 3 / 10 * 3 = 3.00 (nếu làm tròn sớm 3.33 * 0.9 = 2.997 -> 3.00,
        // thử trường hợp 2.004 * 5 = 10.02 vs làm tròn sớm 2.00 * 5 = 10.00 -> rõ ràng khác biệt!)
        var subHighPrecision = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = q1Id,
            GradingStatus = "audited",
            AiScore = 1m,
            FinalScore = 5.004m,
            IsFollowUp = false
        };
        var subFu = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = q1Id,
            GradingStatus = "ai_graded",
            AiScore = 6m,
            FinalScore = 6m,
            IsFollowUp = true,
            FollowUpIndex = 1
        };
        var subHighPrecision2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = q2Id,
            GradingStatus = "audited",
            AiScore = 1m,
            FinalScore = 5.004m,
            IsFollowUp = false
        };
        var subFu2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = q2Id,
            GradingStatus = "ai_graded",
            AiScore = 6m,
            FinalScore = 6m,
            IsFollowUp = true,
            FollowUpIndex = 1
        };
        var twoSlotSet = new List<ExamSetQuestion>
        {
            new() { ExamQuestionId = q1Id, OrderIndex = 1, StructureSlot = new ExamStructureSlot { MaxPoints = 5.00m } },
            new() { ExamQuestionId = q2Id, OrderIndex = 2, StructureSlot = new ExamStructureSlot { MaxPoints = 5.00m } }
        };
        // 5.004 * 0.5 + 5.004 * 0.5 = 5.004 -> 5.00, nhưng 5.006 * 0.5 + 5.006 * 0.5 = 5.006 -> 5.01
        subHighPrecision.FinalScore = 5.006m;
        subHighPrecision2.FinalScore = 5.006m;
        var weightedTwoSlots = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
            [subHighPrecision, subFu, subHighPrecision2, subFu2],
            twoSlotSet);
        weightedTwoSlots.Should().Be(5.01m);
    }

    [Fact(DisplayName = "MF04-GA-07: VerifyGradeCertificate tải GradingJob đồng bộ với OfficialExamReportQuery và xác thực VALID")]
    public async Task VerifyGradeCertificate_LoadsGradingJobAndValidatesPublishedHash()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ga07");
        var examiner = MakeUser(UserRole.Lecturer, "ex-ga07");
        var student = MakeUser(UserRole.Student, "sv-ga07", "SE189007");
        db.Users.AddRange(officer, examiner, student);

        var nowUtc = new DateTime(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc);
        var (_, _, _, shift) = SeedBaseShift(db, officer, examiner, ExamShiftWindow.Completed, nowUtc.AddHours(-2), nowUtc.AddHours(-1));
        shift.GradingFinalizedAt = nowUtc.AddMinutes(-5);

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Locked,
            IsLocked = true,
            SubmittedAt = nowUtc.AddMinutes(-30)
        };
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            GradingStatus = "ai_graded",
            AiScore = 9.0m,
            FinalScore = 9.0m,
            SubmittedAt = nowUtc.AddMinutes(-30)
        };
        var job = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = sub.Id,
            Status = "completed",
            AttemptCount = 1,
            CreatedAt = nowUtc.AddMinutes(-30),
            UpdatedAt = nowUtc.AddMinutes(-29)
        };
        db.StudentExamTickets.Add(ticket);
        db.ExamQuestionSubmissions.Add(sub);
        db.GradingJobs.Add(job);
        await db.SaveChangesAsync();

        var clock = new FixedTimeProvider(nowUtc);
        var publishRes = await new PublishGradesCommandHandler(db, clock: clock).Handle(
            new PublishGradesCommand(shift.Id, officer.Id),
            CancellationToken.None);
        publishRes.IsSuccess.Should().BeTrue(publishRes.Error);

        var publishedShift = await db.RealExamSessionShifts.AsNoTracking().FirstAsync(s => s.Id == shift.Id);
        publishedShift.CertificateHash.Should().NotBeNullOrWhiteSpace();

        var verifyRes = await new VerifyGradeCertificateQueryHandler(db).Handle(
            new VerifyGradeCertificateQuery(publishedShift.CertificateHash!),
            CancellationToken.None);
        verifyRes.IsSuccess.Should().BeTrue(verifyRes.Error);
        verifyRes.Value!.Status.Should().Be("VALID");
        verifyRes.Value.IsTampered.Should().BeFalse();
        verifyRes.Value.StudentScores.Should().ContainSingle(s => s.StudentCode == "SE189007" && s.FinalScore == 9.0m);
    }
}
