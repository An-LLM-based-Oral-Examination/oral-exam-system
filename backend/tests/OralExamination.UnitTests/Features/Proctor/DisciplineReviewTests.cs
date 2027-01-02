using MediatR;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Features.Proctor.Commands.RecordProctorViolation;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Proctor;

public class DisciplineReviewTests
{
    [Theory]
    [InlineData(false, false, "Verified evidence")]
    [InlineData(true, false, "Verified evidence")]
    [InlineData(true, false, "")]
    [InlineData(true, false, "Đúng")]
    [InlineData(true, true, "Verified evidence")]
    public async Task ReviewPreservesEvidenceAndSerializesDecisions(bool suspend, bool manual, string note)
    {
        await using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var proctor = MakeUser(UserRole.Proctor);
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student = MakeUser(UserRole.Student);
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = Guid.NewGuid(), ShiftName = "Lab", RoomLab = "Lab",
            ProctorUserId = proctor.Id, IsExamPublished = true, Status = "in_progress",
            StartTime = DateTime.UtcNow.AddMinutes(-10), EndTime = DateTime.UtcNow.AddMinutes(30)
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id,
            SeatNumber = 1, Status = ExamTicketStatus.InProgress
        };
        db.AddRange(proctor, officer, student, shift, ticket);
        await db.SaveChangesAsync();
        var recorder = new RecordProctorViolationCommandHandler(db);
        var report = new RecordProctorViolationCommand(proctor.Id, shift.Id, ticket.Id, null,
            AntiCheatEventType.ProctorReportedViolation, AntiCheatSeverity.High, "Observed device", "proctor-1");
        Assert.True((await recorder.Handle(report, default)).IsSuccess);
        Assert.Empty(await DisciplineReview.Pending(db).ToListAsync());
        var proposal = report with { RequestSuspension = true, ClientEventId = "proctor-2" };
        Assert.False((await recorder.Handle(proposal with { ActorUserId = officer.Id }, default)).IsSuccess);
        Assert.True((await recorder.Handle(proposal, default)).IsSuccess);
        Assert.True((await recorder.Handle(proposal, default)).IsSuccess);
        Assert.Single(await DisciplineReview.Requests(db).ToListAsync());
        var pending = await DisciplineReview.Pending(db).SingleAsync();
        Assert.Equal(ExamTicketStatus.InProgress, ticket.Status);
        var command = new ReviewViolationCommand(officer.Id, pending.Id, suspend, note);
        var handler = new SuspendExamTicketCommandHandler(db);
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<SuspendExamTicketCommand>(), It.IsAny<CancellationToken>()))
            .Returns((SuspendExamTicketCommand c, CancellationToken ct) => handler.Handle(c, ct));
        var review = new ReviewViolationCommandHandler(db, sender.Object);
        Assert.False((await review.Handle(command with { ActorId = proctor.Id }, default)).IsSuccess);
        Assert.False((await review.Handle(command with { Suspend = true, Reason = new string('a', 501) }, default)).IsSuccess);
        Assert.False((await handler.Handle(new SuspendExamTicketCommand(officer.Id, ticket.Id, " "), default)).IsSuccess);
        Assert.False((await handler.Handle(new SuspendExamTicketCommand(officer.Id, ticket.Id, "",
            ReviewLogId: Guid.NewGuid()), default)).IsSuccess);
        foreach (var invalidReason in new[] { "    ", " 123456789 ", new string('a', 501) })
        {
            var invalid = await review.Handle(command with { Suspend = false, Reason = invalidReason }, default);
            Assert.False(invalid.IsSuccess);
            Assert.StartsWith("VALIDATION:", invalid.Error);
            Assert.Single(await DisciplineReview.Pending(db).ToListAsync());
        }
        if (manual)
            Assert.True((await handler.Handle(new SuspendExamTicketCommand(officer.Id, ticket.Id, command.Reason), default)).IsSuccess);
        else
            Assert.True((await review.Handle(command with { Reason = $" {command.Reason} " }, default)).IsSuccess);
        if (suspend)
        {
            var original = await db.LecturerAudits.AsNoTracking().SingleAsync();
            Assert.Equal("[SUSPENDED] " + (note.Length == 0 ? "Theo biên bản của Giám thị" : note), original.OverrideReason);
            var duplicate = await handler.Handle(new SuspendExamTicketCommand(officer.Id, ticket.Id, "Another reason"), default);
            Assert.False(duplicate.IsSuccess);
            var unchanged = await db.LecturerAudits.AsNoTracking().SingleAsync();
            Assert.Equal(original.OverrideReason, unchanged.OverrideReason);
            Assert.Equal(original.AuditedAt, unchanged.AuditedAt);
            Assert.Single(await db.AuditLogs.Where(l => l.Action == "KIOSK_TICKET_SUSPENDED").ToListAsync());
        }
        Assert.False((await review.Handle(command with { Suspend = !suspend }, default)).IsSuccess);
        Assert.Empty(await DisciplineReview.Pending(db).ToListAsync());
        Assert.Equal(suspend ? ExamTicketStatus.Audited : ExamTicketStatus.InProgress, ticket.Status);
        Assert.Equal(2, await db.ExamAntiCheatLogs.CountAsync());
        Assert.Equal(report.Details, (await db.ExamAntiCheatLogs.AsNoTracking().SingleAsync(l => l.Id == pending.Id)).Details);
        var action = suspend ? DisciplineReview.Granted : DisciplineReview.Dismissed;
        var decision = await db.AuditLogs.SingleAsync(a => a.EntityId == pending.Id && a.Action == action);
        Assert.Equal(officer.Id, decision.UserId);
        Assert.Equal(note.Length == 0 ? null : note, decision.NewValues);
    }

    private static User MakeUser(string role) => new()
    {
        Id = Guid.NewGuid(), Email = role + "@qa.invalid", FullName = role, Role = role, IsActive = true
    };
}
