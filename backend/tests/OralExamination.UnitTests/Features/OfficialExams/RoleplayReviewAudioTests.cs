using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class RoleplayReviewAudioTests
{
    [Fact]
    public async Task ConcurrentReview_OneSynthesisForExaminerAndCourseOwner_EvenAfterTransientFailure()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var db = new OralExamDbContext(options);
        await using var other = new OralExamDbContext(options);
        var examiner = new User { Email = "ex@example.invalid", FullName = "Examiner", Role = UserRole.Lecturer };
        var owner = new User { Email = "head@example.invalid", FullName = "Head", Role = UserRole.DepartmentHead };
        var course = new Course { Code = "RP", Name = "Dialogue", DepartmentHeadUserId = owner.Id, SemesterId = Guid.NewGuid() };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = course.SemesterId, Title = "Dialogue" };
        var shift = new RealExamSessionShift
        {
            SessionId = session.Id, RoomLab = "Lab", ShiftName = "Review", ExaminerUserId = examiner.Id
        };
        var ticket = new StudentExamTicket { StudentId = Guid.NewGuid(), ShiftId = shift.Id, SeatNumber = 1 };
        var turn = new ExamQuestionSubmission
        {
            TicketId = ticket.Id, ExamQuestionId = Guid.NewGuid(), GradingStatus = "audited",
            GeneratedFollowUpPrompt = "Hello", RoleplayResponseMode = "TEXT_ONLY"
        };
        db.AddRange(examiner, owner, course, session, shift, ticket, turn);
        await db.SaveChangesAsync();

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var speech = new Mock<ITextToSpeechService>(MockBehavior.Strict);
        var pending = new TaskCompletionSource<SpeechSynthesisResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        speech.SetupSequence(s => s.SynthesizeSpeechAsync("Hello", "en-US-JennyNeural", 1.0, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("Temporary failure"))
            .Returns(pending.Task);
        var handler = new GetRoleplayReviewAudioHandler(db, storage.Object, speech.Object);
        var request = new GetRoleplayReviewAudio(examiner.Id, ticket.Id, turn.Id);
        var failure = await handler.Handle(request, default);
        failure.IsSuccess.Should().BeFalse();
        var retry = handler.Handle(request, default);
        var concurrent = new GetRoleplayReviewAudioHandler(other, storage.Object, speech.Object)
            .Handle(request with { ActorId = owner.Id }, default);
        pending.SetResult(new SpeechSynthesisResult([42], "audio/mpeg", "test", "test", 1, false, false, "test"));
        foreach (var result in await Task.WhenAll(retry, concurrent))
        {
            result.IsSuccess.Should().BeTrue(result.Error);
            result.Value.Bytes.Should().Equal((byte)42);
        }
        speech.Verify(s => s.SynthesizeSpeechAsync("Hello", "en-US-JennyNeural", 1.0, It.IsAny<CancellationToken>()), Times.Exactly(2));
        storage.VerifyNoOtherCalls();
        turn.GeneratedFollowUpAudioObjectKey.Should().BeNull();
        db.ChangeTracker.HasChanges().Should().BeFalse();
    }

    [Fact]
    public async Task ReviewAudio_AuthorizesEvenOnCacheHits_AndNeverWritesStudentState()
    {
        await using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var examiner = new User { Email = "ex@example.invalid", FullName = "Examiner", Role = UserRole.Lecturer };
        var reviewer = new User { Email = "re@example.invalid", FullName = "Reviewer", Role = UserRole.Lecturer };
        var student = new User { Email = "s@example.invalid", FullName = "Student", Role = UserRole.Student };
        var shift = new RealExamSessionShift { RoomLab = "Lab", ShiftName = "Review", ExaminerUserId = examiner.Id };
        var ticket = new StudentExamTicket { StudentId = student.Id, ShiftId = shift.Id, SeatNumber = 2 };
        var text = new ExamQuestionSubmission
        {
            TicketId = ticket.Id, ExamQuestionId = Guid.NewGuid(), GradingStatus = "audited",
            GeneratedFollowUpPrompt = "Hello", RoleplayResponseMode = "TEXT_ONLY"
        };
        var original = new ExamQuestionSubmission
        {
            TicketId = ticket.Id, ExamQuestionId = Guid.NewGuid(), GradingStatus = "audited",
            GeneratedFollowUpPrompt = "Hello", RoleplayResponseMode = "AUDIO_ONLY", RoleplayPlaybackState = "COMPLETED"
        };
        var key = $"official-exams/{ticket.Id:D}/roleplay/{original.Id:D}.mp3";
        original.GeneratedFollowUpAudioObjectKey = key;
        db.AddRange(examiner, reviewer, student, shift, ticket, text, original);
        await db.SaveChangesAsync();

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(new byte[] { 41 }));
        var speech = new Mock<ITextToSpeechService>(MockBehavior.Strict);
        speech.Setup(s => s.SynthesizeSpeechAsync("Hello", "en-US-JennyNeural", 1.0, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechSynthesisResult([42], "audio/mpeg", "test", "test", 1, false, false, "test"));
        var handler = new GetRoleplayReviewAudioHandler(db, storage.Object, speech.Object);
        foreach (var row in new[] { original, text, text })
        {
            var result = await handler.Handle(new(examiner.Id, ticket.Id, row.Id), default);
            result.IsSuccess.Should().BeTrue(result.Error);
            result.Value.Bytes.Single().Should().Be((byte)(row == original ? 41 : 42));
        }
        foreach (var actor in new[] { reviewer, student })
        {
            var denied = await handler.Handle(new(actor.Id, ticket.Id, text.Id), default);
            denied.IsSuccess.Should().BeFalse();
        }
        var crossTicket = await handler.Handle(new(examiner.Id, Guid.NewGuid(), text.Id), default);
        crossTicket.IsSuccess.Should().BeFalse();
        speech.Verify(s => s.SynthesizeSpeechAsync("Hello", "en-US-JennyNeural", 1.0, It.IsAny<CancellationToken>()), Times.Once);
        storage.Verify(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()), Times.Once);
        storage.VerifyNoOtherCalls();
        text.GeneratedFollowUpAudioObjectKey.Should().BeNull();
        original.RoleplayPlaybackState.Should().Be("COMPLETED");
        db.ChangeTracker.HasChanges().Should().BeFalse();
    }
}
