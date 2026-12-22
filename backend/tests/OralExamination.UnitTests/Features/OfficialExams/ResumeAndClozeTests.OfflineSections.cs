using System;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public partial class ResumeAndClozeTests
{
    [Theory]
    [InlineData(3, 30, false, false, true)]
    [InlineData(6, 30, false, false, true)]
    [InlineData(11, 30, false, false, true)]
    [InlineData(4, 7, false, false, true)]
    [InlineData(5, 30, false, false, true, 12)]
    [InlineData(3, 30, true, false, false)]
    [InlineData(3, 30, false, true, false)]
    public async Task ManualOfflineTransition_ReconcilesElapsedTime_AndReplaysOnce(
        int reconnectMinute, int endMinute, bool strictCurrent, bool strictNext, bool allowed, int compensation = 0)
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 21, 8, 0, 0, DateTimeKind.Utc);
        var next = new ExamStructureSection
        {
            OrderIndex = 2, Title = "Speaking",
            DurationMinutes = 8, HasStrictSlotTimers = true
        };
        var seed = await SeedSessionTicketAsync(db, start, start.AddMinutes(30), start.AddMinutes(endMinute),
            configureSections: section =>
            {
                section.DurationMinutes = 22;
                section.HasStrictSlotTimers = true;
                db.ExamStructureSlots.Local.Single().DurationSeconds = 60;
                next.StructureId = section.StructureId;
                db.ExamStructureSections.Add(next);
            });
        var first = await db.ExamStructureSections.SingleAsync(s => s.OrderIndex == 1);
        db.TicketSectionStates.AddRange(
            new TicketSectionState
            {
                TicketId = seed.Ticket.Id, SectionId = first.Id, SectionOrderIndex = 1, AllocatedSeconds = 300,
                StartedAt = start, DeadlineUtc = start.AddMinutes(5), Status = TicketSectionStatus.InProgress
            },
            new TicketSectionState
            {
                TicketId = seed.Ticket.Id, SectionId = next.Id, SectionOrderIndex = 2, AllocatedSeconds = 480
            });
        foreach (var state in db.TicketSectionStates.Local.ToArray())
        {
            var timed = state.SectionId == first.Id ? strictCurrent : strictNext;
            db.TicketSlotStates.Add(new TicketSlotState
            {
                TicketId = seed.Ticket.Id, SectionStateId = state.Id,
                SlotId = state.SectionId == first.Id ? db.ExamStructureSlots.Local.Single().Id : Guid.NewGuid(),
                AllocatedSeconds = timed ? 60 : null
            });
        }
        if (compensation > 0)
        {
            seed.Ticket.CompensatedSeconds = compensation;
            db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(), TicketId = seed.Ticket.Id, Kind = "SESSION_INTERRUPTED",
                Status = "RESUMED", DetectedAt = start.AddMinutes(3), ReportedAt = start.AddMinutes(3),
                ConsumedAt = start.AddMinutes(3).AddSeconds(compensation), CompensationSeconds = compensation
            });
        }
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(start.AddMinutes(1));
        var report = await new RecoveryHandler(db, clock).Handle(
            new RecoveryRequest(seed.Student.Id, seed.Ticket.Id, new SyncReport(0),
                DeviceId: seed.DeviceId, SessionToken: seed.Token), default);
        report.IsSuccess.Should().BeTrue(report.Error);
        var grant = JsonSerializer.SerializeToElement(report.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web)).GetProperty("offlineSections")[0];
        grant.GetProperty("allocatedSeconds").GetInt32().Should().Be(480);
        grant.GetProperty("allowManualNext").GetBoolean().Should().Be(allowed);

        clock.Set(start.AddMinutes(reconnectMinute));
        var handler = new CompleteTicketSectionCommandHandler(db, clock);
        var command = new CompleteTicketSectionCommand(seed.Student.Id, seed.Ticket.Id, first.Id,
            "MANUAL_NEXT", true, seed.DeviceId, seed.Token, start.AddMinutes(2));
        foreach (var invalid in new[]
        {
            command with { ConfirmUnanswered = false },
            command with { Reason = "SECTION_TIMEOUT" },
            command with { DeviceId = "wrong-machine" },
            command with { OfflineCompletedAtUtc = start.AddSeconds(-1) },
            command with { OfflineCompletedAtUtc = start.AddMinutes(5) },
            command with { OfflineCompletedAtUtc = clock.GetUtcNow().AddMinutes(1) }
        })
            (await handler.Handle(invalid, default)).IsSuccess.Should().BeFalse();

        var result = await handler.Handle(command, default);
        result.IsSuccess.Should().Be(allowed, result.Error);
        if (!allowed) return;
        clock.Advance(TimeSpan.FromSeconds(15));
        (await handler.Handle(command, default)).IsSuccess.Should().BeTrue();
        var completed = await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.SectionId == first.Id);
        completed.CompletedAt.Should().Be(start.AddMinutes(2));
        completed.Status.Should().Be(TicketSectionStatus.Completed);
        var successor = await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.SectionId == next.Id);
        successor.CarryOverSeconds.Should().Be(0);
        if (reconnectMinute >= 10)
        {
            successor.Status.Should().Be(TicketSectionStatus.TimedOut);
            successor.CompletedAt.Should().Be(start.AddMinutes(10));
        }
        else
        {
            successor.StartedAt.Should().Be(start.AddMinutes(2));
            successor.DeadlineUtc.Should().Be(start.AddMinutes(Math.Min(10, endMinute)).AddSeconds(compensation));
        }
    }
}
