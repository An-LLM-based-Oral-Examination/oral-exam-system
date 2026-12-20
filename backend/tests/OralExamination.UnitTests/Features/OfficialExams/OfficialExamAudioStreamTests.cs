using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class OfficialExamAudioStreamTests
{
    [Fact]
    public async Task Proxy_UsesExactAuthorizedRecording_AndDoesNotReadOtherAnswers()
    {
        await using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var examiner = new User { Email = "ex@example.invalid", FullName = "Examiner", Role = UserRole.Lecturer };
        var reviewer = new User { Email = "re@example.invalid", FullName = "Reviewer", Role = UserRole.Lecturer };
        var student = new User { Email = "s@example.invalid", FullName = "Student", Role = UserRole.Student };
        var shift = new RealExamSessionShift { RoomLab = "Demo", ShiftName = "Test", ExaminerUserId = examiner.Id };
        var ticket = new StudentExamTicket { StudentId = student.Id, ShiftId = shift.Id, SeatNumber = 2 };
        var questionId = Guid.NewGuid();
        var key = OfficialExamAudioObjectKey.CreateForQuestion(shift.Id, ticket.Id, 2, "SE01", 1, 0, 1);
        ExamQuestionSubmission Answer(string audio, string status = "audited") => new()
        {
            Id = Guid.NewGuid(), ExamQuestionId = questionId, QuestionItemId = Guid.NewGuid(),
            TicketId = ticket.Id, GradingStatus = status, AudioObjectKey = audio
        };
        var target = Answer(key);
        var otherItem = Answer(OfficialExamAudioObjectKey.CreateForQuestion(shift.Id, ticket.Id, 2, "SE01", 1, 0, 2));
        var otherTicket = Answer(OfficialExamAudioObjectKey.Create(shift.Id, Guid.NewGuid(), 2, "SE01"));
        var external = Answer("https://example.invalid/file.webm");
        var draft = Answer(key, "draft");
        var appeal = new AppealRequest
        {
            TicketId = ticket.Id, StudentId = student.Id, SubmissionId = target.Id,
            Reason = "Kiểm tra bản ghi", Status = AppealStatus.AssignedToLecturer, AssignedTo = reviewer.Id
        };
        db.AddRange(examiner, reviewer, student, shift, ticket, target, otherItem, otherTicket, external, draft, appeal);
        await db.SaveChangesAsync();

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(key, 1, "audio/webm", null, null, null));
        storage.Setup(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(new byte[] { 42 }));
        var handler = new GetOfficialExamAudioStreamQueryHandler(db, storage.Object);
        foreach (var actor in new[] { examiner, reviewer })
        {
            var result = await handler.Handle(new(actor.Id, ticket.Id, target.Id), default);
            result.IsSuccess.Should().BeTrue(result.Error);
            await using var stream = result.Value!.Stream;
            stream.ReadByte().Should().Be(42);
        }
        foreach (var (actor, sub) in new (User, Guid?)[]
        {
            (student, target.Id), (reviewer, otherItem.Id), (reviewer, null),
            (examiner, Guid.NewGuid()), (examiner, draft.Id), (examiner, otherTicket.Id), (examiner, external.Id)
        })
        {
            var denied = await handler.Handle(new(actor.Id, ticket.Id, sub), default);
            denied.IsSuccess.Should().BeFalse();
        }
        storage.Verify(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()), Times.Exactly(2));
        storage.Verify(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()), Times.Exactly(2));
        storage.VerifyNoOtherCalls();
    }
}
