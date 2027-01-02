using System;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

internal static class RecoveryEvidenceFixture
{
    internal static AuditLog Fault(StudentExamTicket ticket, DateTime at) => new()
    {
        EntityName = "ExamSystemFault", EntityId = ticket.Id, UserId = ticket.StudentId,
        Action = "SERVICE_FAILURE", CreatedAt = at
    };
}

public partial class ResumeAndClozeTests
{
    [Theory]
    [InlineData("room", 15, 30, 240)]
    [InlineData("proctor", 15, 30, 240)]
    [InlineData("student", 15, 30, 240)]
    [InlineData("student", 15, 58, 120)]
    [InlineData("examiner", 15, 30, 240)]
    [InlineData("cancelled", 15, 30, 240)]
    public async Task SessionRecovery_FreezesWithinFixedShiftEndTime_WithoutCrushing15mAdjacentShifts(
        string shared, int gapMinutes, int examDurationMinutes, int expectedAppliedFreezeSeconds)
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc);
        var shiftEnd = start.AddMinutes(60); // 60m shift window (e.g. 30m blueprint + 30m in-shift buffer)
        var initialExamDeadline = start.AddMinutes(examDurationMinutes);
        var seed = await SeedSessionTicketAsync(db, start, shiftEnd, initialExamDeadline, "HOLD");
        var next = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = seed.Session.Id, ShiftName = "Next", MaxSeats = 24,
            RoomLab = shared is "room" or "cancelled" ? "  LAB 301 " : "Other",
            StartTime = shiftEnd.AddMinutes(gapMinutes), EndTime = shiftEnd.AddMinutes(gapMinutes + 60),
            ProctorUserId = shared == "proctor" ? seed.Proctor.Id : null,
            ExaminerUserId = shared == "examiner" ? seed.Examiner.Id : null,
            Status = shared == "cancelled" ? ExamShiftWindow.Cancelled : ExamShiftWindow.Scheduled
        };
        db.RealExamSessionShifts.Add(next);
        if (shared == "student")
            db.StudentExamTickets.Add(new StudentExamTicket
            {
                Id = Guid.NewGuid(), StudentId = seed.Student.Id, ShiftId = next.Id,
                SeatNumber = 1, SessionSetId = seed.Ticket.SessionSetId, Status = ExamTicketStatus.Scheduled
            });

        var faultTime = start.AddMinutes(5);
        db.AuditLogs.Add(RecoveryEvidenceFixture.Fault(seed.Ticket, faultTime));
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(new DateTimeOffset(faultTime.AddSeconds(10)));
        var handler = new RecoveryHandler(db, clock);
        var id = Guid.NewGuid();
        var report = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(id, "SESSION_INTERRUPTED", clock.GetUtcNow())),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(report, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, id, Decision: new("FORWARD", "Checked")), default)).IsSuccess.Should().BeTrue();
        (await db.AuditLogs.CountAsync(l => l.EntityId == id && l.EntityName == "ExamRecoveryCause" && l.Action == "SYSTEM")).Should().Be(1);
        var view = await handler.Handle(new RecoveryRequest(seed.Officer.Id, seed.Shift.Id), default);
        var pending = System.Text.Json.JsonSerializer.SerializeToElement(view.Value)[0].GetProperty("incidents")[0];
        pending.GetProperty("remainingAtInterruptionSeconds").GetInt32().Should().Be(
            (int)(initialExamDeadline - pending.GetProperty("DetectedAt").GetDateTime()).TotalSeconds);
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, id, Decision: new("APPROVE_RESUME")), default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(230)); // Total 240s elapsed since faultTime
        var resume = report with { ResumeId = id, Report = new SyncReport(0) };
        (await handler.Handle(resume, default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(20));
        (await handler.Handle(resume, default)).IsSuccess.Should().BeTrue();
        seed.Ticket.CompensatedSeconds.Should().Be(expectedAppliedFreezeSeconds);
        seed.Ticket.ExamDeadlineUtc.Should().Be(initialExamDeadline.AddSeconds(expectedAppliedFreezeSeconds));
        seed.Ticket.ExamDeadlineUtc!.Value.Should().BeOnOrBefore(shiftEnd);
        seed.Shift.EndTime.Should().Be(shiftEnd);
        ExamShiftWindow.EndFor(seed.Ticket, seed.Shift).Should().Be(shiftEnd);
        seed.Ticket.ResumeState.Should().Be("ACTIVE");
    }
}
