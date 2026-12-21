using System;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Domain.Entities;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public partial class ResumeAndClozeTests
{
    [Fact]
    public async Task ExpiredSealedRetry_RequiresBoundDevice_ReturnsOnlyRoutingMetadata_AndRejectsNewWork()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var seed = await SeedSessionTicketAsync(db, now.AddMinutes(-40), now.AddMinutes(-5), now.AddMinutes(-10));
        seed.Ticket.PendingAnswerCount = 1;
        await db.SaveChangesAsync();
        var checkIn = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());
        var command = new CheckInExamTicketCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", now,
            seed.DeviceId, "4.1.0", SealedRetry: true);
        var wrongDevice = await checkIn.Handle(command with { DeviceId = "BYOD-RESUME-TEST-0002" }, CancellationToken.None);
        wrongDevice.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

        var result = await checkIn.Handle(command, CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);
        var token = result.Value.ActiveSessionToken!;
        var workstation = new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator());
        var snapshot = await workstation.Handle(new GetMyWorkstationTicketQuery(
            seed.Student.Id, "127.0.0.1", now, seed.DeviceId, token), CancellationToken.None);
        snapshot.IsSuccess.Should().BeTrue(snapshot.Error);
        snapshot.Value.ResumeState.Should().Be("SEALED_SYNC");
        snapshot.Value.FollowUps.Should().BeEmpty();
        var question = snapshot.Value.Questions!.Should().ContainSingle().Which;
        question.QuestionId.Should().Be(seed.Question.Id);
        question.Content.Should().NotBe(seed.Question.Content);
        question.Title.Should().NotBe(seed.Question.Title);
        var item = question.Items!.Should().ContainSingle().Which;
        item.Id.Should().Be(seed.Item.Id);
        item.PromptText.Should().NotBe(seed.Item.PromptText);
        item.SavedWritingDraft.Should().BeNull();

        var advance = await new CompleteTicketSectionCommandHandler(db).Handle(new CompleteTicketSectionCommand(
            seed.Student.Id, seed.Ticket.Id, Guid.NewGuid(), "MANUAL_NEXT", false, seed.DeviceId, token), CancellationToken.None);
        advance.Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");

        var upload = new CreateQuestionAudioUploadAuthorizationCommandHandler(db, Mock.Of<IStorageService>());
        var hash = Convert.ToBase64String(new byte[32]);
        var request = new CreateQuestionAudioUploadAuthorizationCommand(seed.Student.Id, seed.Ticket.Id,
            seed.Question.Id, 0, hash, seed.DeviceId, token, now, seed.Item.Id);
        (await upload.Handle(request, CancellationToken.None)).Error.Should().Be(OfficialExamErrors.SectionLocked);

        var incident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = seed.Ticket.Id, QuestionId = seed.Question.Id,
            QuestionItemId = seed.Item.Id, Kind = "SYNC_TIMEOUT", Status = "LATE_ALLOWED",
            CaptureId = RecoveryGate.DecodeHash(hash)
        };
        db.ExamRecoveryIncidents.Add(incident);
        await db.SaveChangesAsync();
        var mismatch = request with { ExpectedSha256Base64 = Convert.ToBase64String(Convert.FromHexString(new string('f', 64))) };
        (await upload.Handle(mismatch, CancellationToken.None)).Error.Should().Be(OfficialExamErrors.SectionLocked);
        (await RecoveryGate.Approval(db, seed.Ticket.Id, seed.Question.Id, seed.Item.Id,
            incident.CaptureId, CancellationToken.None)).Should().NotBeNull();
        RecoveryGate.Consume(incident, now);
        await db.SaveChangesAsync();
        (await upload.Handle(request, CancellationToken.None)).Error.Should().Be(OfficialExamErrors.SectionLocked);
    }
}
