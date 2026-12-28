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
    [InlineData("only", 120)]
    [InlineData("other", 15)]
    [InlineData("shared", 60)]
    [InlineData("overlap", 110)]
    [InlineData("next", 10)]
    [InlineData("closed", 0)]
    [InlineData("submitted", 0)]
    [InlineData("expired", 0)]
    [InlineData("legacy", 0)]
    public async Task CreditsOnlyVerifiedUncoveredSecondsWithinTheActiveScope(string situation, int expected)
    {
        using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var start = new DateTime(2026, 12, 1, 9, 59, 30, DateTimeKind.Utc);
        var deadline = start.AddSeconds(30);
        var shift = new RealExamSessionShift
        {
            ShiftName = "PEN401", RoomLab = "LAB1", Status = ExamShiftWindow.InProgress,
            IsExamPublished = true, StartTime = start.AddMinutes(-30), EndTime = deadline
        };
        var ticket = new StudentExamTicket
        {
            Shift = shift, StudentId = Guid.NewGuid(), ExamDeadlineUtc = deadline,
            SessionSet = new OfficialExamSessionSet { ExamSetId = Guid.NewGuid() },
            Status = situation == "submitted" ? ExamTicketStatus.Submitted : ExamTicketStatus.InProgress
        };
        var turn = new ExamQuestionSubmission
        {
            Ticket = ticket, ExamQuestionId = Guid.NewGuid(), SubmittedAt = start,
            RoleplayResponseMode = situation == "legacy" ? null : "AUDIO_ONLY",
            FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusProcessing,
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
        if (situation == "next")
            db.RealExamSessionShifts.Add(new RealExamSessionShift
            {
                RoomLab = shift.RoomLab, ShiftName = "Next", StartTime = deadline.AddMinutes(17).AddSeconds(10),
                EndTime = deadline.AddHours(2)
            });
        if (situation is "shared" or "overlap")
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
                from, start.AddSeconds(120), default);

        Assert.Equal(expected, turn.FollowUpCompensatedSeconds);
        Assert.Equal(deadline.AddSeconds(expected), ticket.ExamDeadlineUtc);
        Assert.Equal(ticket.ExamDeadlineUtc, part.DeadlineUtc);
        if (situation != "other") Assert.Equal(ticket.ExamDeadlineUtc, slot.DeadlineUtc);
        Assert.Equal(ticket.ExamDeadlineUtc, await ExamShiftWindow.MaxEndForShiftAsync(db, shift, default));
        Assert.Equal(expected > 0 ? 1 : 0, await db.AuditLogs.CountAsync());
    }
}
