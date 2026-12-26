using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.StartDueOfficialShifts;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class StartDueOfficialShiftsTests
{
    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private static OralExamDbContext CreateContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"start-due-shifts-{Guid.NewGuid()}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static async Task<RealExamSessionShift> SeedShiftAsync(
        OralExamDbContext db,
        string status,
        bool isExamPublished,
        DateTime startUtc,
        DateTime endUtc,
        bool assignPaper = true)
    {
        var proctor = new User
        {
            Id = Guid.NewGuid(),
            Email = $"proctor.{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Giám thị AutoStart",
            Role = UserRole.Proctor,
            IsActive = true
        };
        var examiner = new User
        {
            Id = Guid.NewGuid(),
            Email = $"examiner.{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Giám khảo AutoStart",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = Guid.NewGuid(),
            SemesterId = Guid.NewGuid(),
            Title = "SWD392 · FA26 · Thi thật",
            ExamDate = DateOnly.FromDateTime(startUtc),
            Status = "scheduled",
            CreatedAt = startUtc.AddDays(-2)
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Phòng 101",
            StartTime = startUtc,
            EndTime = endUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = status,
            IsExamPublished = isExamPublished,
            MaxSeats = 24
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = Guid.NewGuid(),
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled,
            SessionSetId = assignPaper ? Guid.NewGuid() : null
        };

        db.Users.AddRange(proctor, examiner);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();
        return shift;
    }

    [Fact]
    public async Task AutoStarts_PublishedDueShift_WithAssignedPapers_AndLogsAudit()
    {
        await using var db = CreateContext();
        var now = new DateTimeOffset(2026, 12, 21, 8, 0, 5, TimeSpan.Zero);
        var shift = await SeedShiftAsync(
            db,
            status: ExamShiftWindow.Scheduled,
            isExamPublished: true,
            startUtc: now.UtcDateTime.AddSeconds(-5),
            endUtc: now.UtcDateTime.AddMinutes(60),
            assignPaper: true);

        var handler = new StartDueOfficialShiftsCommandHandler(db, new FixedTimeProvider(now));
        var started = await handler.Handle(new StartDueOfficialShiftsCommand(), CancellationToken.None);

        started.Should().Be(1);
        var updated = await db.RealExamSessionShifts.SingleAsync(s => s.Id == shift.Id);
        updated.Status.Should().Be(ExamShiftWindow.InProgress);
        var audit = await db.AuditLogs.SingleAsync(a => a.EntityId == shift.Id);
        audit.Action.Should().Be("OFFICIAL_EXAM_SHIFT_AUTO_STARTED");

        // Idempotent on second tick
        var secondTick = await handler.Handle(new StartDueOfficialShiftsCommand(), CancellationToken.None);
        secondTick.Should().Be(0);
    }

    [Fact]
    public async Task DoesNotAutoStart_Unpublished_Future_Ended_OrUnassignedPaperShifts()
    {
        await using var db = CreateContext();
        var now = new DateTimeOffset(2026, 12, 21, 8, 0, 0, TimeSpan.Zero);

        var unpublished = await SeedShiftAsync(db, ExamShiftWindow.Scheduled, isExamPublished: false, now.UtcDateTime.AddMinutes(-1), now.UtcDateTime.AddMinutes(59));
        var future = await SeedShiftAsync(db, ExamShiftWindow.Scheduled, isExamPublished: true, now.UtcDateTime.AddMinutes(10), now.UtcDateTime.AddMinutes(70));
        var ended = await SeedShiftAsync(db, ExamShiftWindow.Scheduled, isExamPublished: true, now.UtcDateTime.AddMinutes(-90), now.UtcDateTime.AddMinutes(-30));
        var noPaper = await SeedShiftAsync(db, ExamShiftWindow.Scheduled, isExamPublished: true, now.UtcDateTime.AddMinutes(-1), now.UtcDateTime.AddMinutes(59), assignPaper: false);

        var handler = new StartDueOfficialShiftsCommandHandler(db, new FixedTimeProvider(now));
        var started = await handler.Handle(new StartDueOfficialShiftsCommand(), CancellationToken.None);

        started.Should().Be(0);
        foreach (var id in new[] { unpublished.Id, future.Id, ended.Id, noPaper.Id })
        {
            var item = await db.RealExamSessionShifts.SingleAsync(s => s.Id == id);
            item.Status.Should().Be(ExamShiftWindow.Scheduled);
        }
    }
}
