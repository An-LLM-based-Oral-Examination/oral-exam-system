using System.Diagnostics;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Proctor.Queries.GetShiftAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.IntegrationTests.Support;
using Xunit;
using Xunit.Abstractions;

namespace OralExamination.IntegrationTests.LoadTests;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class RoleplayRoomMonitorTests(PostgresFixture fixture, ITestOutputHelper output)
{
    [Theory]
    [InlineData(1)]
    [InlineData(3)]
    [InlineData(5)]
    public async Task BothRolesSeeTheSameSeatsBeforeAndAfterReconnection(int rooms)
    {
        const int capacity = 24;
        await using var db = await fixture.CreateDatabaseAsync();
        await using var seed = db.CreateContext();
        var data = await TestData.OfficialAsync(seed, sharedRoleplay: true);
        var original = data.Ticket.Shift;
        var officer = new User { Email = "eo@rooms.test", FullName = "Officer", Role = UserRole.ExaminationOfficer };
        seed.Add(officer);
        var shifts = new List<RealExamSessionShift>();
        var roster = new List<StudentExamTicket>();
        var now = DateTime.UtcNow;
        for (var room = 0; room < rooms; room++)
        {
            var shift = room == 0 ? original : new RealExamSessionShift
            {
                SessionId = original.SessionId, StartTime = original.StartTime, EndTime = original.EndTime,
                ShiftName = $"Shift {room}", RoomLab = $"Room {room}", MaxSeats = capacity
            };
            var proctor = new User
            {
                Email = $"proctor{room}@rooms.test", FullName = $"Proctor {room}", Role = UserRole.Proctor
            };
            seed.Add(proctor);
            shift.ProctorUser = proctor;
            shift.Status = ExamShiftWindow.InProgress;
            shift.IsExamPublished = true;
            shifts.Add(shift);
            for (var seat = 1; seat <= capacity; seat++)
            {
                var ticket = data.Ticket;
                if (room != 0 || seat != 1)
                {
                    var student = new User { Email = $"s{room}-{seat}@rooms.test", FullName = $"Student {room}-{seat}" };
                    ticket = new StudentExamTicket
                    {
                        SeatNumber = seat, Shift = shift, Student = student, SessionSet = data.Ticket.SessionSet,
                        Status = ExamTicketStatus.InProgress, Candidate = new OfficialExamCandidate
                        {
                            Student = student, SessionId = shift.SessionId, ImportedBy = data.Academic.Lecturer.Id
                        }
                    };
                    seed.Add(ticket);
                }
                ticket.CheckedInAt = now.AddMinutes(-10);
                ticket.ExamStartedAt = now.AddMinutes(-9);
                ticket.PendingAnswerCount = 1;
                ticket.ExamDeadlineUtc = seat == capacity ? shift.EndTime : shift.EndTime.AddMinutes(-5);
                roster.Add(ticket);
            }
        }
        await seed.SaveChangesAsync();

        async Task VerifyRoomAsync(RealExamSessionShift room, Guid actor, int submitted)
        {
            await using var reader = db.CreateContext();
            var response = await new GetShiftAttendanceQueryHandler(reader)
                .Handle(new GetShiftAttendanceQuery(room.Id, actor), default);
            response.IsSuccess.Should().BeTrue(response.Error);
            var view = response.Value;
            view.ShiftId.Should().Be(room.Id);
            view.AssignedTicketsCount.Should().Be(capacity);
            view.CheckedInCount.Should().Be(capacity);
            view.SubmittedCount.Should().Be(submitted);
            view.InProgressCount.Should().Be(capacity - submitted);
            view.Seats.Should().HaveCount(capacity);
            foreach (var seat in view.Seats)
            {
                var ticket = roster.Single(t => t.ShiftId == room.Id && t.SeatNumber == seat.SeatNumber);
                seat.TicketId.Should().Be(ticket.Id);
                seat.StudentId.Should().Be(ticket.StudentId);
                seat.Status.Should().Be(ticket.Status);
            }
            JsonSerializer.Serialize(view).Should().NotContain("private-turn");
            var receipts = await new RecoveryHandler(reader).Handle(new RecoveryRequest(actor, room.Id), default);
            receipts.IsSuccess.Should().BeTrue(receipts.Error);
            var snapshot = JsonSerializer.SerializeToElement(receipts.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            snapshot.GetArrayLength().Should().Be(capacity);
            snapshot.GetRawText().Should().NotContain("private-turn");
            foreach (var receipt in snapshot.EnumerateArray())
            {
                var seat = view.Seats.Single(s => s.TicketId == receipt.GetProperty("ticketId").GetGuid());
                receipt.GetProperty("status").GetString().Should().Be(seat.Status);
                var expectedDeadline = seat.SeatNumber == capacity ? room.EndTime : room.EndTime.AddMinutes(-5);
                receipt.GetProperty("examDeadlineUtc").GetDateTime().Should()
                    .BeCloseTo(expectedDeadline, TimeSpan.FromMilliseconds(1)).And.BeOnOrBefore(room.EndTime);
                receipt.GetProperty("pendingCount").GetInt32().Should().Be(seat.Status == ExamTicketStatus.Submitted ? 0 : 1);
            }
        }

        async Task CompareAsync(int submitted)
        {
            var watch = Stopwatch.StartNew();
            await Task.WhenAll(shifts.SelectMany(s => new[]
            {
                VerifyRoomAsync(s, officer.Id, submitted),
                VerifyRoomAsync(s, s.ProctorUserId!.Value, submitted)
            }));
            output.WriteLine($"rooms={rooms} tickets={roster.Count} submittedPerRoom={submitted} concurrentReads={rooms * 2} elapsedMs={watch.ElapsedMilliseconds}");
        }

        await CompareAsync(0);
        // Test the read model against committed changes. The V3 upload path is
        // exercised separately by the browser test, not by these seed writes.
        foreach (var batch in roster.GroupBy(t => t.SeatNumber % 2))
        {
            foreach (var ticket in batch)
            {
                ticket.Status = ExamTicketStatus.Submitted;
                ticket.PendingAnswerCount = 0;
                ticket.SubmittedAt = now;
                seed.Add(new ExamQuestionSubmission
                {
                    TicketId = ticket.Id, ExamQuestionId = data.Question.Id, RoleplayResponseMode = "AUDIO_AND_TEXT",
                    AudioObjectKey = $"private-turn/{ticket.Id}.webm", AudioHashSha256 = new string('c', 64),
                    TranscriptWhisper = "private-turn"
                });
            }
            await seed.SaveChangesAsync();
            await CompareAsync(roster.Count(t => t.Status == ExamTicketStatus.Submitted) / rooms);
        }
        (await seed.ExamQuestionSubmissions.CountAsync()).Should().Be(rooms * capacity);
        if (rooms > 1)
        {
            var denied = await new GetShiftAttendanceQueryHandler(seed)
                .Handle(new GetShiftAttendanceQuery(original.Id, shifts[1].ProctorUserId!.Value), default);
            denied.IsSuccess.Should().BeFalse();
            denied.Error.Should().StartWith("FORBIDDEN");
            var receipts = await new RecoveryHandler(seed).Handle(
                new RecoveryRequest(shifts[1].ProctorUserId!.Value, original.Id), default);
            receipts.IsSuccess.Should().BeFalse();
        }
    }
}
