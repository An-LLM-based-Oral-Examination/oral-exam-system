using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class RoleplayFaultClockTests
{
    [Theory]
    [InlineData(true, 0, false)]
    [InlineData(true, -1, false)]
    [InlineData(true, 1, true)]
    [InlineData(false, 14, false)]
    [InlineData(false, 15, true)]
    public void FollowUp_UsesEarlierTicketLimitEvenWhenSectionRemainsOpen(
        bool conversation, int remaining, bool allowed)
    {
        var now = new DateTime(2026, 12, 30, 10, 0, 0, DateTimeKind.Utc);
        var part = new TicketSectionState
        {
            SectionId = Guid.NewGuid(), DeadlineUtc = now.AddMinutes(1),
            StartedAt = now.AddMinutes(-10), Status = TicketSectionStatus.InProgress
        };
        Assert.Equal(allowed, TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
            [part], part.SectionId, now, now.AddSeconds(remaining), conversation));
    }

    [Fact]
    public async Task BlocksClose_UsesShiftGraceEvenWhenOldTicketDeadlineExceedsShift()
    {
        using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var end = new DateTime(2026, 12, 29, 10, 0, 0, DateTimeKind.Utc);
        var shift = new RealExamSessionShift
        {
            ShiftName = "PEN401", RoomLab = "LAB1", Status = ExamShiftWindow.InProgress,
            StartTime = end.AddHours(-1), EndTime = end
        };
        var ticket = new StudentExamTicket
        {
            Shift = shift, StudentId = Guid.NewGuid(), Status = ExamTicketStatus.InProgress,
            CompensatedSeconds = 60, ExamDeadlineUtc = end.AddSeconds(60), PendingAnswerCount = 0,
            ResumeState = "ACTIVE", LastSyncAt = null
        };
        db.Add(ticket);
        await db.SaveChangesAsync();

        Assert.True(await RecoveryGate.BlocksClose(db, shift.Id, default, end.AddSeconds(60)));
        Assert.True(await RecoveryGate.BlocksClose(db, shift.Id, default, end.AddSeconds(120)));
        Assert.False(await RecoveryGate.BlocksClose(db, shift.Id, default, end.AddSeconds(121)));
    }

    [Theory]
    [InlineData("m3-overlap", 30)]
    [InlineData("m3-ceiling", 12)]
    [InlineData("only", 120)]
    [InlineData("other", 120)]
    [InlineData("shared", 120)]
    [InlineData("overlap", 110)]
    [InlineData("clamped", 10)]
    [InlineData("long", 360)]
    [InlineData("full", 0)]
    [InlineData("closed", 0)]
    [InlineData("submitted", 0)]
    [InlineData("expired", 0)]
    [InlineData("legacy", 0)]
    [InlineData("superseded", 0)]
    public async Task CreditsOnlyVerifiedUncoveredSecondsWithinTheActiveScope(string situation, int expected)
    {
        using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var start = new DateTime(2026, 12, 1, 9, 59, 30, DateTimeKind.Utc);
        var deadline = start.AddSeconds(30);
        var shift = new RealExamSessionShift
        {
            ShiftName = "PEN401", RoomLab = "LAB1", Status = ExamShiftWindow.InProgress,
            IsExamPublished = true, StartTime = start.AddMinutes(-30), EndTime = deadline.AddSeconds(situation switch { "m3-ceiling" => 12, "clamped" => 10, "full" => 0, _ => 600 })
        };
        var ticket = new StudentExamTicket
        {
            Shift = shift, StudentId = Guid.NewGuid(), ExamDeadlineUtc = deadline,
            SessionSet = new OfficialExamSessionSet { ExamSetId = Guid.NewGuid() },
            Status = situation == "submitted" ? ExamTicketStatus.Submitted : ExamTicketStatus.InProgress
        };
        var correlation = Guid.NewGuid();
        var turn = new ExamQuestionSubmission
        {
            Ticket = ticket, ExamQuestionId = Guid.NewGuid(), SubmittedAt = start,
            RoleplayResponseMode = situation == "legacy" ? null : "AUDIO_ONLY",
            FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusProcessing,
            FollowUpCorrelationId = situation == "superseded" ? Guid.NewGuid() : correlation,
            FollowUpGenerationStartedAt = start
        };
        var part = new TicketSectionState
        {
            Ticket = ticket, SectionId = Guid.NewGuid(), StartedAt = start.AddMinutes(-2),
            Status = situation == "closed" ? TicketSectionStatus.Completed : TicketSectionStatus.InProgress,
            DeadlineUtc = deadline
        };
        var slot = new TicketSlotState
        {
            Ticket = ticket, SectionState = part, SlotId = Guid.NewGuid(), AllocatedSeconds = 150,
            Status = TicketSlotStatus.InProgress, StartedAt = part.StartedAt, DeadlineUtc = deadline
        };
        db.AddRange(turn, part);
        if (situation == "other")
        {
            db.ExamSetQuestions.Add(new ExamSetQuestion
            {
                ExamSetId = ticket.SessionSet.ExamSetId,
                StructureSlot = new ExamStructureSlot { SectionId = part.SectionId, Difficulty = "medium" },
                ExamQuestion = new ExamQuestion { Title = "Other task", Content = "Read" }
            });
        }
        else db.TicketSlotStates.Add(slot);
        if (situation is "shared" or "overlap" or "m3-overlap" or "m3-ceiling")
        {
            var used = situation == "shared" ? 240 : 10;
            var detected = situation == "shared" ? start.AddMinutes(-5) : start.AddSeconds(5);
            ticket.CompensatedSeconds = used;
            db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
            {
                TicketId = ticket.Id, Kind = "SESSION_INTERRUPTED", Status = "RESUMED",
                DetectedAt = detected, ConsumedAt = detected.AddSeconds(used), CompensationSeconds = used
            });
        }
        await db.SaveChangesAsync();
        var from = situation == "expired" ? deadline : start;
        for (var i = 0; i < 2; i++)
            await ExamSystemFault.RecordRoleplayFaultAsync(db, ticket.Id, turn.Id, part.SectionId, slot.SlotId,
                from, start.AddSeconds(situation == "long" ? 360 : situation.StartsWith("m3-", StringComparison.Ordinal) ? 40 : 120), correlation, default);

        Assert.Equal(expected, turn.FollowUpCompensatedSeconds);
        Assert.Equal(deadline.AddSeconds(expected), ticket.ExamDeadlineUtc);
        Assert.Equal(ticket.ExamDeadlineUtc, part.DeadlineUtc);
        if (situation != "other") Assert.Equal(ticket.ExamDeadlineUtc, slot.DeadlineUtc);
        Assert.Equal(shift.EndTime, await ExamShiftWindow.MaxEndForShiftAsync(db, shift, default));
        Assert.Equal(expected > 0 ? 1 : 0, await db.AuditLogs.CountAsync());
    }
}
