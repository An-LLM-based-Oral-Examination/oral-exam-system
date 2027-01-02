using System;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public partial class ResumeAndClozeTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Discipline_PendingRequestBlocksDecisionOrUseOfEarlierApproval(bool alreadyApproved)
    {
        await using var db = CreateDb();
        var start = new DateTime(2027, 1, 1, 9, 0, 0, DateTimeKind.Utc);
        var s = await SeedSessionTicketAsync(db, start, start.AddHours(1), start.AddMinutes(40), "HOLD");
        var handler = new RecoveryHandler(db, new MutableTimeProvider(start.AddMinutes(12)));
        var id = Guid.NewGuid();
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident {
            Id = id, TicketId = s.Ticket.Id, Kind = "SESSION_INTERRUPTED", Status = "FORWARDED",
            DetectedAt = start.AddMinutes(10), ReportedAt = start.AddMinutes(11)
        });
        var log = new ExamAntiCheatLog { TicketId = s.Ticket.Id, ShiftId = s.Shift.Id,
            StudentId = s.Student.Id, EventType = "MANUAL", Severity = AntiCheatSeverity.High };
        db.ExamAntiCheatLogs.Add(log);
        await db.SaveChangesAsync();
        var approve = new RecoveryRequest(s.Officer.Id, id, Decision: new("APPROVE_RESUME"));
        var resume = new RecoveryRequest(s.Student.Id, s.Ticket.Id, new SyncReport(0),
            DeviceId: s.DeviceId, SessionToken: s.Token, ResumeId: id);
        if (alreadyApproved) (await handler.Handle(approve, default)).IsSuccess.Should().BeTrue();

        db.AuditLogs.Add(new AuditLog { EntityName = DisciplineReview.Entity, EntityId = log.Id,
            Action = DisciplineReview.Requested, UserId = s.Proctor.Id });
        await db.SaveChangesAsync();
        var view = await handler.Handle(new RecoveryRequest(s.Officer.Id, s.Shift.Id), default);
        JsonSerializer.SerializeToElement(view.Value)[0].GetProperty("incidents")[0]
            .GetProperty("pendingDisciplineId").GetGuid().Should().Be(log.Id);
        var waiting = await handler.Handle(resume with { ResumeId = null }, default);
        JsonSerializer.SerializeToElement(waiting.Value).GetProperty("ResumeState").GetString().Should().Be("HOLD");
        (await handler.Handle(alreadyApproved ? resume : approve, default)).Error.Should().Be("REVIEW_REQUIRED");
        (await handler.Handle(approve with { Decision = new("DENY_RESUME", "Kiểm tra lại") }, default))
            .Error.Should().Be("REVIEW_REQUIRED");
        db.AuditLogs.Add(new AuditLog { EntityName = DisciplineReview.Entity, EntityId = log.Id,
            Action = DisciplineReview.Dismissed, UserId = s.Officer.Id, NewValues = "Xác minh không có vi phạm" });
        await db.SaveChangesAsync();
        s.Ticket.ResumeState.Should().Be(alreadyApproved ? "RESUME_READY" : "HOLD");
        if (!alreadyApproved) (await handler.Handle(approve, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(resume, default)).IsSuccess.Should().BeTrue();
        s.Ticket.ResumeState.Should().Be("ACTIVE");
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    public async Task Discipline_ExpiredRequestAllowsSealedDeliveryAtShiftEnd(int secondsAfterEnd)
    {
        await using var db = CreateDb();
        var start = new DateTime(2027, 1, 1, 9, 0, 0, DateTimeKind.Utc);
        var end = start.AddHours(1);
        var s = await SeedSessionTicketAsync(db, start, end, end, "HOLD");
        var handler = new RecoveryHandler(db, new MutableTimeProvider(end.AddSeconds(secondsAfterEnd)));
        var id = Guid.NewGuid();
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident {
            Id = id, TicketId = s.Ticket.Id, Kind = "SESSION_INTERRUPTED", Status = "FORWARDED",
            DetectedAt = start.AddMinutes(55), ReportedAt = start.AddMinutes(56)
        });
        var log = new ExamAntiCheatLog { TicketId = s.Ticket.Id, ShiftId = s.Shift.Id,
            StudentId = s.Student.Id, EventType = "TAB_SWITCH" };
        db.ExamAntiCheatLogs.Add(log);
        db.AuditLogs.Add(new AuditLog { EntityName = DisciplineReview.Entity, EntityId = log.Id,
            Action = DisciplineReview.Requested, UserId = s.Proctor.Id });
        await db.SaveChangesAsync();
        var decision = await handler.Handle(new RecoveryRequest(s.Officer.Id, id, Decision: new("APPROVE_RESUME")), default);
        decision.IsSuccess.Should().BeTrue(decision.Error);
        s.Ticket.ResumeState.Should().Be("SEALED_SYNC");
    }

    [Theory]
    [InlineData(60, 25)]
    [InlineData(40, 14)]
    public async Task Discipline_UnsuspendRestoresInterruptedClockOnceAtStudentResume(int shiftMinutes, int remaining)
    {
        await using var db = CreateDb();
        var start = new DateTime(2027, 1, 1, 9, 0, 0, DateTimeKind.Utc);
        var s = await SeedSessionTicketAsync(db, start, start.AddMinutes(shiftMinutes), start.AddMinutes(40), "HOLD");
        s.Ticket.PendingAnswerCount = 1;
        var section = new TicketSectionState { Id = Guid.NewGuid(), TicketId = s.Ticket.Id, SectionId = Guid.NewGuid(),
            SectionOrderIndex = 1, StartedAt = start, DeadlineUtc = start.AddMinutes(20),
            Status = TicketSectionStatus.InProgress, AllocatedSeconds = 1200 };
        var slot = new TicketSlotState { Id = Guid.NewGuid(), TicketId = s.Ticket.Id, SectionStateId = section.Id,
            SlotId = Guid.NewGuid(), SlotOrderInSection = 1, StartedAt = start, DeadlineUtc = start.AddMinutes(17),
            Status = TicketSlotStatus.InProgress, AllocatedSeconds = 1020 };
        db.TicketSectionStates.Add(section);
        db.TicketSlotStates.Add(slot);
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident {
            Id = Guid.NewGuid(), TicketId = s.Ticket.Id, Kind = "SESSION_INTERRUPTED", Status = "FORWARDED",
            DetectedAt = start.AddMinutes(15), ReportedAt = start.AddMinutes(16)
        });
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(start.AddMinutes(18));
        var suspend = await new SuspendExamTicketCommandHandler(db, clock).Handle(
            new(s.Officer.Id, s.Ticket.Id, "Đình chỉ để xác minh sự cố."), default);
        suspend.IsSuccess.Should().BeTrue(suspend.Error);
        var beat = await new KioskHeartbeatCommandHandler(db, clock).Handle(
            new(s.Student.Id, s.Ticket.Id, s.DeviceId, s.Token, "0.3.0", null), default);
        beat.IsSuccess.Should().BeTrue(beat.Error);
        beat.Value.IsSuspended.Should().BeTrue();
        beat.Value.Notice.Should().NotContain("xác minh sự cố");
        clock.Advance(TimeSpan.FromMinutes(6));
        var result = await new UnsuspendExamTicketCommandHandler(db, clock).Handle(
            new(s.Officer.Id, s.Ticket.Id, "Đã xác minh không vi phạm.", ReopenForExam: true), default);
        result.IsSuccess.Should().BeTrue(result.Error);
        s.Ticket.ResumeState.Should().Be("RESUME_READY");
        s.Ticket.DeviceId.Should().Be(s.DeviceId);
        s.Ticket.DeviceSessionTokenHash.Should().BeNull();
        s.Ticket.DeviceUnlockCount.Should().Be(0);
        var ready = await db.ExamRecoveryIncidents.SingleAsync(i => i.Status == "APPROVED");
        ready.DetectedAt.Should().Be(start.AddMinutes(15));
        clock.Advance(TimeSpan.FromMinutes(2));
        // Simulate the fresh binding issued by check-in.
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        s.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);
        await db.SaveChangesAsync();
        var handler = new RecoveryHandler(db, clock);
        var resume = new RecoveryRequest(s.Student.Id, s.Ticket.Id, new SyncReport(0),
            DeviceId: s.DeviceId, SessionToken: token, ResumeId: ready.Id);
        (await handler.Handle(resume, default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(20));
        (await handler.Handle(resume, default)).IsSuccess.Should().BeTrue();
        s.Ticket.ResumeState.Should().Be("ACTIVE");
        s.Ticket.ExamDeadlineUtc.Should().Be(start.AddMinutes(26 + remaining));
        section.DeadlineUtc.Should().Be(start.AddMinutes(31));
        slot.DeadlineUtc.Should().Be(start.AddMinutes(28));
    }
}
