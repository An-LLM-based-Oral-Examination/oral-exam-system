using System;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;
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
    public async Task ClosedShift_RequiresVerifiedSealAndApproval_EvenAfterThirtyDays()
    {
        const int captureSeconds = 30;
        await using var db = CreateDb();
        var start = DateTime.UtcNow.AddMinutes(-5);
        var seed = await SeedSessionTicketAsync(db, start, start.AddHours(1), start.AddHours(1));
        var deadline = start.AddSeconds(60);
        db.TicketSectionStates.Add(new TicketSectionState { TicketId = seed.Ticket.Id,
            SectionId = (await db.ExamStructureSections.SingleAsync()).Id,
            Status = TicketSectionStatus.TimedOut, StartedAt = start, DeadlineUtc = deadline });
        await db.SaveChangesAsync();
        using var signer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var key = Convert.ToBase64String(signer.ExportSubjectPublicKeyInfo());
        var recovery = new RecoveryHandler(db, new MutableTimeProvider(start));
        var registered = await recovery.Handle(new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, SealKey: key), DeviceId: seed.DeviceId, SessionToken: seed.Token), CancellationToken.None);
        registered.IsSuccess.Should().BeTrue();
        var data = $"{seed.Ticket.Id}|{seed.Question.Id}|{seed.Item.Id}|{new string('0', 64)}|{captureSeconds * 1000}";
        var signature = signer.SignData(Encoding.UTF8.GetBytes(data), HashAlgorithmName.SHA256);

        var token = seed.Token;
        var now = start.AddDays(30);
        var hash = new byte[32];
        var shift = await db.RealExamSessionShifts.SingleAsync();
        shift.Status = ExamShiftWindow.Completed;
        seed.Ticket.Status = ExamTicketStatus.Submitted;
        seed.Ticket.ResumeState = "SEALED_SYNC";
        seed.Ticket.SubmittedAt = deadline;
        var officer = new User { Id = Guid.NewGuid(), Role = UserRole.ExaminationOfficer, IsActive = true,
            FullName = "Officer", Email = "eo@example.invalid" };
        db.Users.Add(officer);
        await db.SaveChangesAsync();
        var req = new CreateQuestionAudioUploadAuthorizationCommand(seed.Student.Id, seed.Ticket.Id, seed.Question.Id,
            0, Convert.ToBase64String(hash), seed.DeviceId, token, now, seed.Item.Id,
            Seal: new OfflineSeal(key, captureSeconds * 1000, Convert.ToBase64String(signature)));
        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.CreatePresignedUploadUrlAsync(It.IsAny<string>(), "audio/webm", It.IsAny<TimeSpan>(),
            It.IsAny<string?>(), It.IsAny<CancellationToken>())).ReturnsAsync(new StoragePresignedUploadResult(
                "https://r2.test/put", "test", now.AddMinutes(5), new System.Collections.Generic.Dictionary<string, string>()));
        var handler = new CreateQuestionAudioUploadAuthorizationCommandHandler(db, storage.Object, clock: new MutableTimeProvider(now));

        recovery = new RecoveryHandler(db, new MutableTimeProvider(now));
        var proof = new IncidentReport(Guid.NewGuid(), "SYNC_TIMEOUT", now, seed.Question.Id, seed.Item.Id,
            new string('0', 64), Seal: new OfflineSeal(key, captureSeconds * 1000, Convert.ToBase64String(signature)));
        var report = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id, new SyncReport(1, proof),
            DeviceId: seed.DeviceId, SessionToken: token);
        (await recovery.Handle(report with { DeviceId = "different-device-123" }, default)).IsSuccess.Should().BeFalse();
        var registeredLate = await recovery.Handle(report, default);
        registeredLate.IsSuccess.Should().BeTrue(registeredLate.Error);
        (await handler.Handle(req, default)).IsSuccess.Should().BeFalse();
        var incident = await db.ExamRecoveryIncidents.SingleAsync();
        var decision = new RecoveryRequest(officer.Id, incident.Id, Decision: new RecoveryDecision("ALLOW_LATE"));
        var approved = await recovery.Handle(decision, default);
        approved.IsSuccess.Should().BeTrue(approved.Error);
        var result = await handler.Handle(req, default);
        result.IsSuccess.Should().BeTrue(result.Error);
        (await recovery.Handle(decision with { Decision = new RecoveryDecision("REJECT", "Stop delivery") }, default))
            .IsSuccess.Should().BeTrue();
        (await handler.Handle(req, default)).IsSuccess.Should().BeFalse();
    }

    [Theory]
    [InlineData(30, 119, true)]
    [InlineData(60, 120, true)]
    [InlineData(61, 30, false)]
    [InlineData(30, 180, true)] // Gói 3 (03-B): mid-shift sealed retry allowed whenever now <= Shift.EndTime + 120s
    [InlineData(30, 3661, false)] // Gói 3 (04-A): Shift.EndTime (start+1h) + 121s exceeds hard cutoff
    [InlineData(30, 30, false, true)]
    [InlineData(19, -30, true, false, true)]
    [InlineData(21, -30, false, false, true)]
    public async Task OfflineDelivery_RequiresBoundHashAndClock(int captureSeconds, int delay, bool accepted, bool changed = false, bool early = false)
    {
        await using var db = CreateDb();
        var start = DateTime.UtcNow.AddMinutes(-5);
        var seed = await SeedSessionTicketAsync(db, start, start.AddHours(1), start.AddHours(1));
        var deadline = start.AddSeconds(60);
        db.TicketSectionStates.Add(new TicketSectionState { TicketId = seed.Ticket.Id,
            SectionId = (await db.ExamStructureSections.SingleAsync()).Id,
            Status = early ? TicketSectionStatus.InProgress : TicketSectionStatus.TimedOut, StartedAt = start, DeadlineUtc = deadline });
        await db.SaveChangesAsync();
        using var signer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var key = Convert.ToBase64String(signer.ExportSubjectPublicKeyInfo());
        var recovery = new RecoveryHandler(db, new MutableTimeProvider(start));
        var registered = await recovery.Handle(new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, SealKey: key), DeviceId: seed.DeviceId, SessionToken: seed.Token), CancellationToken.None);
        registered.IsSuccess.Should().BeTrue();
        var data = $"{seed.Ticket.Id}|{seed.Question.Id}|{seed.Item.Id}|{new string('0', 64)}|{captureSeconds * 1000}";
        var signature = signer.SignData(Encoding.UTF8.GetBytes(data), HashAlgorithmName.SHA256);
        var token = seed.Token;
        if (early)
        {
            seed.Ticket.PendingAnswerCount = 1;
            await db.SaveChangesAsync();
            var retry = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
                .Handle(new CheckInExamTicketCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1",
                    start.AddSeconds(20), seed.DeviceId, "4.1.0", SealedRetry: true, FinalDelivery: true), CancellationToken.None);
            retry.IsSuccess.Should().BeTrue(retry.Error);
            token = retry.Value.ActiveSessionToken!;
        }
        var now = deadline.AddSeconds(delay);
        var hash = new byte[32];
        if (changed) hash[0] = 1;
        var req = new CreateQuestionAudioUploadAuthorizationCommand(seed.Student.Id, seed.Ticket.Id, seed.Question.Id,
            0, Convert.ToBase64String(hash), seed.DeviceId, token, now, seed.Item.Id,
            Seal: new OfflineSeal(key, captureSeconds * 1000, Convert.ToBase64String(signature)));
        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.CreatePresignedUploadUrlAsync(It.IsAny<string>(), "audio/webm", It.IsAny<TimeSpan>(),
            It.IsAny<string?>(), It.IsAny<CancellationToken>())).ReturnsAsync(new StoragePresignedUploadResult(
                "https://r2.test/put", "test", now.AddMinutes(5), new System.Collections.Generic.Dictionary<string, string>()));
        var handler = new CreateQuestionAudioUploadAuthorizationCommandHandler(db, storage.Object, clock: new MutableTimeProvider(now));
        var result = await handler.Handle(req, CancellationToken.None);
        result.IsSuccess.Should().Be(accepted, result.Error ?? "offline delivery");
        if (!accepted)
        {
            var expectedError = delay > 3600
                ? OfficialExamErrors.ShiftNotOpen
                : OfficialExamErrors.SectionLocked;
            result.Error.Should().Be(expectedError);
        }
    }

    [Theory]
    [InlineData("ACTIVE", true, "SEALED_SYNC")]
    [InlineData("ACTIVE", false, "HOLD")]
    [InlineData("HOLD", true, "HOLD")]
    public async Task EarlyFinalOnlyRestrictsBoundActiveSession(string initial, bool final, string expected)
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var seed = await SeedSessionTicketAsync(db, now.AddMinutes(-10), now.AddMinutes(40), now.AddMinutes(30), resumeState: initial);
        seed.Ticket.PendingAnswerCount = 1;
        await db.SaveChangesAsync();
        var handler = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());
        var command = new CheckInExamTicketCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", now,
            seed.DeviceId, "4.1.0", SealedRetry: true, FinalDelivery: final);
        (await handler.Handle(command with { DeviceId = "BYOD-RESUME-TEST-0002" }, CancellationToken.None))
            .Error.Should().Be(OfficialExamErrors.DeviceMismatch);
        var result = await handler.Handle(command, CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);
        db.StudentExamTickets.Single(t => t.Id == seed.Ticket.Id).ResumeState.Should().Be(expected);
        db.AuditLogs.Count(x => x.Action == "KIOSK_FINAL_HANDOFF").Should().Be(expected == "SEALED_SYNC" ? 1 : 0);
        if (expected != "SEALED_SYNC") return;
        var snapshot = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(seed.Student.Id, "127.0.0.1", now, seed.DeviceId,
                result.Value.ActiveSessionToken!), CancellationToken.None);
        snapshot.IsSuccess.Should().BeTrue(snapshot.Error);
        snapshot.Value.Questions!.Single().Content.Should().NotBe(seed.Question.Content);
    }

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
