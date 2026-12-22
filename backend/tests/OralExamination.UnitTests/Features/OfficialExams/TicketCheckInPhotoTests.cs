using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.DirectCheckInVerification;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.UploadTicketCheckInPhoto;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;
using OralExamination.Application.Features.OfficialExams.Queries.GetTicketCheckInPhotoUrl;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Application.Features.Proctor.Queries.GetShiftAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class TicketCheckInPhotoTests
{
    private static readonly byte[] ValidJpegBytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];
    private static readonly byte[] ValidWebpBytes =
    [
        0x52, 0x49, 0x46, 0x46, // RIFF
        0x24, 0x00, 0x00, 0x00, // size
        0x57, 0x45, 0x42, 0x50, // WEBP
        0x56, 0x50, 0x38, 0x20
    ];
    private static readonly byte[] FakePngBytes = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D];
    private static readonly byte[] FakeSvgBytes = Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>");

    private static OralExamDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"checkin-photo-{Guid.NewGuid():N}")
            .Options);

    private static User MakeUser(string role, string prefix, string? studentCode = null) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{prefix}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {prefix}",
        StudentCode = studentCode,
        Role = role,
        IsActive = true
    };

    private static async Task<(
        User Student,
        User Proctor,
        User Examiner,
        User Officer,
        RealExamSessionShift Shift,
        StudentExamTicket Ticket)> SeedOfficialScenarioAsync(
        OralExamDbContext context,
        string ticketStatus = ExamTicketStatus.Scheduled,
        bool isLocked = false,
        string? deviceId = null,
        string? sessionToken = null,
        string studentCode = "SE18-00/01")
    {
        var student = MakeUser(UserRole.Student, "student", studentCode);
        var proctor = MakeUser(UserRole.Proctor, "proctor");
        var examiner = MakeUser(UserRole.Lecturer, "examiner");
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026" };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", SemesterId = semester.Id };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Course = course,
            SemesterId = semester.Id,
            Semester = semester,
            Title = "SWD392 Final Exam",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow),
            Status = "in_progress"
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            Session = session,
            ShiftName = "Ca 1",
            RoomLab = "AL-R201",
            StartTime = DateTime.UtcNow.AddMinutes(-15),
            EndTime = DateTime.UtcNow.AddMinutes(45),
            Status = "in_progress",
            IsExamPublished = true,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            MaxSeats = 24
        };
        var candidate = new OfficialExamCandidate
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            StudentId = student.Id,
            ImportedBy = officer.Id,
            ImportedAt = DateTime.UtcNow
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            CandidateId = candidate.Id,
            SeatNumber = 7,
            Status = ticketStatus,
            IsLocked = isLocked,
            DeviceId = deviceId,
            DeviceLockedAt = deviceId is null ? null : DateTime.UtcNow.AddMinutes(-5),
            DeviceSessionTokenHash = sessionToken is null ? null : OfficialExamDeviceGuard.HashSessionToken(sessionToken)
        };

        context.Users.AddRange(student, proctor, examiner, officer);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);
        context.OfficialExamCandidates.Add(candidate);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        return (student, proctor, examiner, officer, shift, ticket);
    }

    public static IEnumerable<object[]> DeviceReuseCases()
    {
        foreach (var status in ExamTicketStatus.All)
        foreach (var enforceUniqueDevice in new[] { false, true })
            yield return new object[] { status, enforceUniqueDevice };
    }

    [Theory]
    [MemberData(nameof(DeviceReuseCases))]
    public async Task UploadCheckInPhoto_ReuseOnlyTerminalBindingsWhenPolicyAllows(
        string previousStatus, bool enforceUniqueDevice)
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, shift, ticket) = await SeedOfficialScenarioAsync(context);
        shift.EnforceUniqueDevice = enforceUniqueDevice;
        var otherStudent = MakeUser(UserRole.Student, "previous-student", "SE180099");
        context.Users.Add(otherStudent);
        context.StudentExamTickets.Add(new StudentExamTicket
        {
            ShiftId = shift.Id, StudentId = otherStudent.Id, SeatNumber = 8,
            Status = previousStatus, DeviceId = "BYOD-PHOTO-REUSE-0001",
            DeviceLockedAt = DateTime.UtcNow.AddMinutes(-5)
        });
        await context.SaveChangesAsync();
        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), "image/jpeg"))
            .ReturnsAsync((Stream _, string key, string _) => key);
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan _, CancellationToken _) =>
                new StoragePresignedDownloadResult("https://r2.private.test/reuse", key, DateTime.UtcNow.AddMinutes(5)));
        using var stream = new MemoryStream(ValidJpegBytes);

        var result = await new UploadTicketCheckInPhotoCommandHandler(context, storage.Object).Handle(
            new(student.Id, ticket.Id, stream, ValidJpegBytes.Length, "BYOD-PHOTO-REUSE-0001"), default);

        var previousEnded = previousStatus is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded
            or ExamTicketStatus.Audited or ExamTicketStatus.Published;
        if (!enforceUniqueDevice && previousEnded)
        {
            result.IsSuccess.Should().BeTrue(result.Error);
            ticket.CheckInPhotoObjectKey.Should().NotBeNullOrWhiteSpace();
        }
        else
        {
            result.Error.Should().Be(OfficialExamErrors.DeviceInUseOtherTicket);
            ticket.CheckInPhotoObjectKey.Should().BeNull();
            storage.Verify(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()), Times.Never());
        }
    }

    [Fact(DisplayName = "PHOTO-01: Upload JPEG hợp lệ lưu 3 cột 3NF + SHA-256 + R2 Private key và trả presigned GET 5 phút")]
    public async Task UploadCheckInPhoto_ValidJpeg_ShouldPersist3NfColumnsAndReturnPresignedPreview()
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, shift, ticket) = await SeedOfficialScenarioAsync(context, studentCode: "SE18-00/01");

        var capturedAt = new DateTimeOffset(2026, 12, 7, 10, 0, 0, TimeSpan.Zero);
        shift.StartTime = capturedAt.UtcDateTime.AddMinutes(-5);
        shift.EndTime = capturedAt.UtcDateTime.AddMinutes(55);
        await context.SaveChangesAsync();
        var clock = new FixedClock(capturedAt);
        var expectedKeyPrefix = $"official-exams/shifts/{shift.Id:D}/check-in/07_SE18-0001_{ticket.Id:N}_";
        var expectedSha = Convert.ToHexString(SHA256.HashData(ValidJpegBytes)).ToLowerInvariant();
        var presignedExpires = capturedAt.UtcDateTime.AddMinutes(5);
        string? uploadedKey = null;

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(s => s.UploadFileAsync(
                It.IsAny<Stream>(),
                It.Is<string>(k => k.StartsWith(expectedKeyPrefix, StringComparison.Ordinal) && k.EndsWith(".jpg", StringComparison.Ordinal)),
                "image/jpeg"))
            .Callback<Stream, string, string>((_, k, _) => uploadedKey = k)
            .ReturnsAsync((Stream _, string k, string _) => k);
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(
                It.Is<string>(k => k.StartsWith(expectedKeyPrefix, StringComparison.Ordinal) && k.EndsWith(".jpg", StringComparison.Ordinal)),
                TimeSpan.FromMinutes(5),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((string k, TimeSpan _, CancellationToken _) =>
                new StoragePresignedDownloadResult("https://r2.private.test/signed-jpeg", k, presignedExpires));

        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object, clock);
        using var stream = new MemoryStream(ValidJpegBytes);

        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, stream, ValidJpegBytes.Length, "BYOD-PRECHECK-DEVICE-0001", null, "1.0.0"),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.TicketId.Should().Be(ticket.Id);
        result.Value.HasCheckInPhoto.Should().BeTrue();
        result.Value.CapturedAtUtc.Should().Be(capturedAt.UtcDateTime);
        result.Value.Sha256.Should().Be(expectedSha);
        result.Value.PreviewUrl.Should().Be("https://r2.private.test/signed-jpeg");
        result.Value.PreviewExpiresAtUtc.Should().Be(presignedExpires);
        result.Value.ContentType.Should().Be("image/jpeg");
        result.Value.SizeBytes.Should().Be(ValidJpegBytes.Length);

        var savedTicket = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        uploadedKey.Should().NotBeNullOrWhiteSpace();
        savedTicket.CheckInPhotoObjectKey.Should().Be(uploadedKey);
        savedTicket.CheckInPhotoObjectKey.Should().StartWith(expectedKeyPrefix).And.EndWith(".jpg");
        savedTicket.CheckInPhotoObjectKey.Should().NotStartWith("http");
        savedTicket.CheckInPhotoSha256.Should().Be(expectedSha);
        savedTicket.CheckInPhotoCapturedAt.Should().Be(capturedAt.UtcDateTime);

        storage.VerifyAll();
    }

    [Fact(DisplayName = "PHOTO-02: Chụp lại bằng WebP thay cho JPEG cũ sẽ xóa best-effort object cũ và không làm hỏng upload nếu xóa lỗi")]
    public async Task UploadCheckInPhoto_RecaptureWebp_ShouldBestEffortDeleteOldKeyWithoutFailingUpload()
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, shift, ticket) = await SeedOfficialScenarioAsync(context, studentCode: "SE180002");
        const string oldKey = "official-exams/shifts/old/check-in/07_SE180002_old.jpg";
        ticket.CheckInPhotoObjectKey = oldKey;
        ticket.CheckInPhotoSha256 = new string('a', 64);
        ticket.CheckInPhotoCapturedAt = DateTime.UtcNow.AddMinutes(-2);
        await context.SaveChangesAsync();

        var expectedNewKeyPrefix = $"official-exams/shifts/{shift.Id:D}/check-in/07_SE180002_{ticket.Id:N}_";
        var expectedSha = Convert.ToHexString(SHA256.HashData(ValidWebpBytes)).ToLowerInvariant();
        string? uploadedKey = null;

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(s => s.UploadFileAsync(
                It.IsAny<Stream>(),
                It.Is<string>(k => k.StartsWith(expectedNewKeyPrefix, StringComparison.Ordinal) && k.EndsWith(".webp", StringComparison.Ordinal)),
                "image/webp"))
            .Callback<Stream, string, string>((_, k, _) => uploadedKey = k)
            .ReturnsAsync((Stream _, string k, string _) => k);
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(
                It.Is<string>(k => k.StartsWith(expectedNewKeyPrefix, StringComparison.Ordinal) && k.EndsWith(".webp", StringComparison.Ordinal)),
                TimeSpan.FromMinutes(5),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((string k, TimeSpan _, CancellationToken _) =>
                new StoragePresignedDownloadResult("https://r2.private.test/signed-webp", k, DateTime.UtcNow.AddMinutes(5)));
        storage.Setup(s => s.DeleteObjectAsync(oldKey, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("R2 delete transient error"));

        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object);
        using var stream = new MemoryStream(ValidWebpBytes);

        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, stream, ValidWebpBytes.Length),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.TicketId.Should().Be(ticket.Id);
        result.Value.ContentType.Should().Be("image/webp");
        result.Value.SizeBytes.Should().Be(ValidWebpBytes.Length);
        result.Value.Sha256.Should().Be(expectedSha);

        var savedTicket = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        uploadedKey.Should().NotBeNullOrWhiteSpace();
        savedTicket.CheckInPhotoObjectKey.Should().Be(uploadedKey);
        savedTicket.CheckInPhotoObjectKey.Should().StartWith(expectedNewKeyPrefix).And.EndWith(".webp");
        savedTicket.CheckInPhotoSha256.Should().Be(expectedSha);

        storage.Verify(s => s.DeleteObjectAsync(oldKey, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Theory(DisplayName = "PHOTO-03: Chặn magic-bytes giả mạo (SVG/PNG/HTML) với UNSUPPORTED_MEDIA_TYPE (HTTP 415)")]
    [InlineData("svg")]
    [InlineData("png")]
    [InlineData("html")]
    public async Task UploadCheckInPhoto_InvalidMagicBytes_ShouldReturn415(string payloadKind)
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, _, ticket) = await SeedOfficialScenarioAsync(context);

        var bytes = payloadKind switch
        {
            "svg" => FakeSvgBytes,
            "png" => FakePngBytes,
            _ => Encoding.UTF8.GetBytes("<html><body>spoof</body></html>")
        };

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object);
        using var stream = new MemoryStream(bytes);

        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, stream, bytes.Length),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("UNSUPPORTED_MEDIA_TYPE:");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UploadTicketCheckInPhotoCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(result);
        var controller = BuildKioskController(senderMock.Object, student.Id);
        var formFile = new FormFile(new MemoryStream(bytes), 0, bytes.Length, "photo", "fake.jpg")
        {
            Headers = new HeaderDictionary(),
            ContentType = "image/jpeg"
        };

        var httpResult = await controller.UploadCheckInPhoto(
            ticket.Id,
            new UploadTicketCheckInPhotoFormRequest { Photo = formFile },
            CancellationToken.None);

        var objectResult = httpResult.Should().BeOfType<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(StatusCodes.Status415UnsupportedMediaType);
        var problem = objectResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"].Should().Be("UNSUPPORTED_IMAGE_MEDIA_TYPE");
    }

    [Fact(DisplayName = "PHOTO-04: Chặn tệp vượt quá 1 MB (HTTP 413 PAYLOAD_TOO_LARGE) và tệp rỗng (HTTP 400)")]
    public async Task UploadCheckInPhoto_OversizedAndEmpty_ShouldReturn413And400()
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, _, ticket) = await SeedOfficialScenarioAsync(context);

        var oversized = new byte[UploadTicketCheckInPhotoCommandHandler.MaxPhotoBytes + 1];
        Array.Copy(ValidJpegBytes, oversized, ValidJpegBytes.Length);

        var handler = new UploadTicketCheckInPhotoCommandHandler(context, Mock.Of<IStorageService>());
        using var oversizedStream = new MemoryStream(oversized);
        var oversizedRes = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, oversizedStream, oversized.Length),
            CancellationToken.None);
        oversizedRes.IsSuccess.Should().BeFalse();
        oversizedRes.Error.Should().StartWith("PAYLOAD_TOO_LARGE:");

        var controller = BuildKioskController(Mock.Of<ISender>(), student.Id);
        var bigFormFile = new FormFile(new MemoryStream(oversized), 0, oversized.Length, "photo", "big.jpg");
        var http413 = await controller.UploadCheckInPhoto(
            ticket.Id,
            new UploadTicketCheckInPhotoFormRequest { Photo = bigFormFile },
            CancellationToken.None);
        var obj413 = http413.Should().BeOfType<ObjectResult>().Subject;
        obj413.StatusCode.Should().Be(StatusCodes.Status413PayloadTooLarge);
        obj413.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"].Should().Be("PAYLOAD_TOO_LARGE");

        var emptyFormFile = new FormFile(new MemoryStream([]), 0, 0, "photo", "empty.jpg");
        var http400 = await controller.UploadCheckInPhoto(
            ticket.Id,
            new UploadTicketCheckInPhotoFormRequest { Photo = emptyFormFile },
            CancellationToken.None);
        var obj400 = http400.Should().BeOfType<ObjectResult>().Subject;
        obj400.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        obj400.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"].Should().Be("CHECK_IN_PHOTO_REQUIRED");
    }

    [Theory(DisplayName = "PHOTO-05: Chặn tải ảnh khi vé đã nộp hoặc bị khóa (HTTP 409 CONFLICT)")]
    [InlineData(ExamTicketStatus.Submitted, false)]
    [InlineData(ExamTicketStatus.AiGraded, false)]
    [InlineData(ExamTicketStatus.Audited, false)]
    [InlineData(ExamTicketStatus.Published, true)]
    [InlineData(ExamTicketStatus.Locked, false)]
    [InlineData(ExamTicketStatus.InProgress, true)]
    public async Task UploadCheckInPhoto_LockedOrNonActiveTicket_ShouldReturn409Conflict(string status, bool isLocked)
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, _, ticket) = await SeedOfficialScenarioAsync(context, ticketStatus: status, isLocked: isLocked);

        var handler = new UploadTicketCheckInPhotoCommandHandler(context, Mock.Of<IStorageService>());
        using var stream = new MemoryStream(ValidJpegBytes);
        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, stream, ValidJpegBytes.Length),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT: TICKET_CHECK_IN_PHOTO_LOCKED");
    }

    [Fact(DisplayName = "PHOTO-06: Khi R2 không khả dụng hoặc chưa cấu hình trả HTTP 503 STORAGE_UNAVAILABLE")]
    public async Task UploadCheckInPhoto_StorageUnavailable_ShouldReturn503ProblemDetails()
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, _, ticket) = await SeedOfficialScenarioAsync(context);

        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storageService: null);
        using var stream = new MemoryStream(ValidJpegBytes);
        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, stream, ValidJpegBytes.Length),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("STORAGE_UNAVAILABLE:");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UploadTicketCheckInPhotoCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(result);
        var controller = BuildKioskController(senderMock.Object, student.Id);
        var formFile = new FormFile(new MemoryStream(ValidJpegBytes), 0, ValidJpegBytes.Length, "photo", "selfie.jpg");

        var http503 = await controller.UploadCheckInPhoto(
            ticket.Id,
            new UploadTicketCheckInPhotoFormRequest { Photo = formFile },
            CancellationToken.None);
        var obj503 = http503.Should().BeOfType<ObjectResult>().Subject;
        obj503.StatusCode.Should().Be(StatusCodes.Status503ServiceUnavailable);
        obj503.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"].Should().Be("STORAGE_UNAVAILABLE");
    }

    [Fact(DisplayName = "PHOTO-07: Kiểm soát chặt thiết bị/phiên Kiosk khi vé đã khóa DeviceId")]
    public async Task UploadCheckInPhoto_BoundDevice_ShouldEnforceDeviceAndSessionHeaders()
    {
        await using var context = CreateDbContext();
        const string deviceId = "BYOD-PHOTO-DEVICE-0001";
        const string token = "photo-kiosk-session-token-001";
        var (student, _, _, _, shift, ticket) = await SeedOfficialScenarioAsync(
            context,
            ticketStatus: ExamTicketStatus.InProgress,
            deviceId: deviceId,
            sessionToken: token);

        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), "image/jpeg"))
            .ReturnsAsync("key");
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), TimeSpan.FromMinutes(5), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult("https://r2.test/p", "key", DateTime.UtcNow.AddMinutes(5)));

        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object);

        using (var s1 = new MemoryStream(ValidJpegBytes))
        {
            var wrongDevice = await handler.Handle(
                new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, s1, ValidJpegBytes.Length, "BYOD-OTHER-DEVICE-9999", token),
                CancellationToken.None);
            wrongDevice.IsSuccess.Should().BeFalse();
            wrongDevice.Error.Should().Contain("DEVICE_MISMATCH");
        }

        using (var s2 = new MemoryStream(ValidJpegBytes))
        {
            var wrongSession = await handler.Handle(
                new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, s2, ValidJpegBytes.Length, deviceId, "wrong-session-token"),
                CancellationToken.None);
            wrongSession.IsSuccess.Should().BeFalse();
            wrongSession.Error.Should().Contain("ACTIVE_SESSION_CONFLICT");
        }

        using (var s3 = new MemoryStream(ValidJpegBytes))
        {
            var ok = await handler.Handle(
                new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, s3, ValidJpegBytes.Length, deviceId, token),
                CancellationToken.None);
            ok.IsSuccess.Should().BeTrue(ok.Error);
            ok.Value.HasCheckInPhoto.Should().BeTrue();
        }
    }

    [Fact(DisplayName = "PHOTO-08: Ma trận RBAC 6 roles trên GET check-in-photo-url (403 chéo SV/Giám thị/GV, 200 chủ vé/Proctor/EO/Examiner/GV phúc khảo, 404 thiếu ảnh)")]
    public async Task GetTicketCheckInPhotoUrl_ShouldEnforceStrict6RoleRbacMatrix()
    {
        await using var context = CreateDbContext();
        var (ownerStudent, assignedProctor, assignedExaminer, officer, shift, ticket) = await SeedOfficialScenarioAsync(context);

        var otherStudent = MakeUser(UserRole.Student, "other-student", "SE180999");
        var otherProctor = MakeUser(UserRole.Proctor, "other-proctor");
        var unassignedLecturer = MakeUser(UserRole.Lecturer, "unassigned-lec");
        var appealLecturer = MakeUser(UserRole.Lecturer, "appeal-lec");
        var approvedAppealLecturer = MakeUser(UserRole.Lecturer, "approved-appeal-lec");
        var cancelledAppealLecturer = MakeUser(UserRole.Lecturer, "cancelled-appeal-lec");
        var deptHead = MakeUser(UserRole.DepartmentHead, "dept-head");
        var admin = MakeUser(UserRole.Admin, "admin");

        context.Users.AddRange(otherStudent, otherProctor, unassignedLecturer, appealLecturer, approvedAppealLecturer, cancelledAppealLecturer, deptHead, admin);
        context.AppealRequests.AddRange(
            new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = ownerStudent.Id,
                SessionId = shift.SessionId,
                Reason = "Đề nghị phúc khảo điểm nói",
                Status = AppealStatus.AssignedToLecturer,
                AssignedTo = appealLecturer.Id
            },
            new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = ownerStudent.Id,
                SessionId = shift.SessionId,
                Reason = "Đơn đã chấm lại và chốt điểm trực tiếp",
                Status = AppealStatus.Approved,
                AssignedTo = approvedAppealLecturer.Id
            },
            new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = ownerStudent.Id,
                SessionId = shift.SessionId,
                Reason = "Đơn đã hủy",
                Status = AppealStatus.Cancelled,
                AssignedTo = cancelledAppealLecturer.Id
            });
        await context.SaveChangesAsync();

        var expiresAt = new DateTime(2026, 12, 7, 10, 5, 0, DateTimeKind.Utc);
        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), TimeSpan.FromMinutes(5), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan _, CancellationToken _) =>
                new StoragePresignedDownloadResult($"https://r2.private.test/{key}", key, expiresAt));

        var handler = new GetTicketCheckInPhotoUrlQueryHandler(context, storage.Object);

        // Chưa có ảnh -> 404 CHECK_IN_PHOTO_NOT_FOUND cho người có quyền
        var missingRes = await handler.Handle(new GetTicketCheckInPhotoUrlQuery(officer.Id, ticket.Id), CancellationToken.None);
        missingRes.IsSuccess.Should().BeFalse();
        missingRes.Error.Should().StartWith("NOT_FOUND: CHECK_IN_PHOTO_NOT_FOUND");

        // Vé không tồn tại -> 404 TICKET_NOT_FOUND
        var notFoundTicketRes = await handler.Handle(new GetTicketCheckInPhotoUrlQuery(officer.Id, Guid.NewGuid()), CancellationToken.None);
        notFoundTicketRes.IsSuccess.Should().BeFalse();
        notFoundTicketRes.Error.Should().StartWith("NOT_FOUND: TICKET_NOT_FOUND");

        // Gắn ảnh 3NF vào vé
        var capturedAt = new DateTime(2026, 12, 7, 10, 0, 0, DateTimeKind.Utc);
        var sha = new string('f', 64);
        ticket.CheckInPhotoObjectKey = $"official-exams/shifts/{shift.Id:D}/check-in/07_SE180001_{ticket.Id:N}.jpg";
        ticket.CheckInPhotoSha256 = sha;
        ticket.CheckInPhotoCapturedAt = capturedAt;
        await context.SaveChangesAsync();

        // Allowed roles -> 200 OK
        foreach (var allowedActorId in new[] { ownerStudent.Id, assignedProctor.Id, officer.Id, assignedExaminer.Id, appealLecturer.Id, approvedAppealLecturer.Id })
        {
            var res = await handler.Handle(new GetTicketCheckInPhotoUrlQuery(allowedActorId, ticket.Id), CancellationToken.None);
            res.IsSuccess.Should().BeTrue($"Actor {allowedActorId} must be authorized");
            res.Value.TicketId.Should().Be(ticket.Id);
            res.Value.PreviewUrl.Should().Contain(ticket.CheckInPhotoObjectKey);
            res.Value.ExpiresAtUtc.Should().Be(expiresAt);
            res.Value.CapturedAtUtc.Should().Be(capturedAt);
            res.Value.Sha256.Should().Be(sha);
        }

        // Denied roles / cross-scope -> 403 TICKET_ACCESS_DENIED
        foreach (var deniedActorId in new[] { otherStudent.Id, otherProctor.Id, unassignedLecturer.Id, cancelledAppealLecturer.Id, deptHead.Id, admin.Id })
        {
            var res = await handler.Handle(new GetTicketCheckInPhotoUrlQuery(deniedActorId, ticket.Id), CancellationToken.None);
            res.IsSuccess.Should().BeFalse($"Actor {deniedActorId} must be denied");
            res.Error.Should().StartWith("FORBIDDEN: TICKET_ACCESS_DENIED");
        }
    }

    [Fact(DisplayName = "PHOTO-09: CAMERA_UNAVAILABLE_AT_CHECKIN luôn lưu severity='low', không tăng strike tự khóa và không khóa vé")]
    public async Task LogAntiCheatEvent_CameraUnavailableAtCheckIn_ShouldStayLowAndNeverLockOrConsumeStrikes()
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, shift, ticket) = await SeedOfficialScenarioAsync(context, ticketStatus: ExamTicketStatus.Scheduled);

        var validator = new LogAntiCheatEventCommandValidator();
        var handler = new LogAntiCheatEventCommandHandler(context);

        for (var i = 1; i <= 5; i++)
        {
            var cmd = new LogAntiCheatEventCommand(
                student.Id,
                ticket.Id,
                i == 1 ? Guid.Empty : shift.Id, // Contract v2.2 §2.5 cho phép bỏ qua shiftId khi ghi CAMERA_UNAVAILABLE_AT_CHECKIN
                student.Id,
                AntiCheatEventType.CameraUnavailableAtCheckIn,
                AntiCheatSeverity.High, // Kể cả client gửi high, server luôn ép về low
                "Không tìm thấy thiết bị webcam tại bước kiểm tra tiền thi",
                $"cam-unavail-{i}");

            validator.Validate(cmd).IsValid.Should().BeTrue();
            var res = await handler.Handle(cmd, CancellationToken.None);

            res.IsSuccess.Should().BeTrue(res.Error);
            res.Value.ShiftId.Should().Be(shift.Id);
            res.Value.EventType.Should().Be(AntiCheatEventType.CameraUnavailableAtCheckIn);
            res.Value.Severity.Should().Be(AntiCheatSeverity.Low);
            res.Value.IsLocked.Should().BeFalse();
            res.Value.RemainingStrikes.Should().Be(OfficialExamRules.WindowBlurLockThreshold);
        }

        var reloaded = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        reloaded.Status.Should().Be(ExamTicketStatus.Scheduled);
        reloaded.IsLocked.Should().BeFalse();
    }

    [Fact(DisplayName = "PHOTO-10: Cờ OfficialExam:RequireCheckInPhoto & trường hasCheckInPhoto/checkInPhotoCapturedAt trên Kiosk + Proctor + EO + Examiner DTOs")]
    public async Task CheckInPhotoFlags_ShouldPropagateAcrossKioskAndStaffDtos_AndEnforceRequireCheckInPhotoGate()
    {
        await using var context = CreateDbContext();
        var (student, proctor, examiner, officer, shift, ticket) = await SeedOfficialScenarioAsync(context, ticketStatus: ExamTicketStatus.Scheduled);
        shift.CheckInPhotoPolicy = CheckInPhotoPolicy.RequiredPhotoOnly;

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = shift.Session.CourseId,
            Name = "Official Struct",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = shift.Session.CourseId,
            StructureId = structure.Id,
            SetCode = "SET-PHOTO-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = shift.SessionId,
            SemesterId = shift.Session.SemesterId,
            CourseId = shift.Session.CourseId,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = officer.Id,
            HandedOverAt = DateTime.UtcNow
        };
        shift.Session.ExamStructureId = structure.Id;
        ticket.SessionSetId = sessionSet.Id;
        context.ExamStructures.Add(structure);
        context.ExamSets.Add(examSet);
        context.OfficialExamSessionSets.Add(sessionSet);
        await context.SaveChangesAsync();

        var strictOptions = new KioskSecurityOptions { RequireCheckInPhoto = true };
        const string deviceId = "BYOD-REQUIRE-PHOTO-0001";

        // Khi RequireCheckInPhoto = true và chưa có ảnh -> CheckIn bị chặn 409 CHECK_IN_PHOTO_REQUIRED
        var checkInHandler = new CheckInExamTicketCommandHandler(
            context,
            new CheckInExamTicketCommandValidator(),
            kioskSecurityOptions: strictOptions);
        var blockedCheckIn = await checkInHandler.Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, deviceId, "1.0.0"),
            CancellationToken.None);
        blockedCheckIn.IsSuccess.Should().BeFalse();
        blockedCheckIn.Error.Should().Contain("CHECK_IN_PHOTO_REQUIRED");

        // Trước khi chụp ảnh: Kiosk DTO báo hasCheckInPhoto = false, requireCheckInPhoto = true
        var workstationHandler = new GetMyWorkstationTicketQueryHandler(
            context,
            new GetMyWorkstationTicketQueryValidator(),
            kioskSecurityOptions: strictOptions);
        var beforeWs = await workstationHandler.Handle(
            new GetMyWorkstationTicketQuery(student.Id, "127.0.0.1", DateTime.UtcNow, deviceId, null),
            CancellationToken.None);
        beforeWs.IsSuccess.Should().BeTrue(beforeWs.Error);
        beforeWs.Value.HasCheckInPhoto.Should().BeFalse();
        beforeWs.Value.CheckInPhotoCapturedAtUtc.Should().BeNull();
        beforeWs.Value.RequireCheckInPhoto.Should().BeTrue();

        // Gắn ảnh check-in -> CheckIn thành công và tất cả Kiosk + Staff DTOs đều phản ánh đúng
        var capturedAt = new DateTime(2026, 12, 7, 10, 15, 0, DateTimeKind.Utc);
        ticket.CheckInPhotoObjectKey = $"official-exams/shifts/{shift.Id:D}/check-in/07_SE180001_{ticket.Id:N}.jpg";
        ticket.CheckInPhotoSha256 = new string('c', 64);
        ticket.CheckInPhotoCapturedAt = capturedAt;
        await context.SaveChangesAsync();

        var allowedCheckIn = await checkInHandler.Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, deviceId, "1.0.0"),
            CancellationToken.None);
        allowedCheckIn.IsSuccess.Should().BeTrue(allowedCheckIn.Error);
        allowedCheckIn.Value.HasCheckInPhoto.Should().BeTrue();
        allowedCheckIn.Value.CheckInPhotoCapturedAtUtc.Should().Be(capturedAt);
        allowedCheckIn.Value.RequireCheckInPhoto.Should().BeTrue();

        var stateRes = await new GetOfficialExamTicketStateQueryHandler(context, strictOptions).Handle(
            new GetOfficialExamTicketStateQuery(student.Id, ticket.Id, deviceId, allowedCheckIn.Value.ActiveSessionToken),
            CancellationToken.None);
        stateRes.IsSuccess.Should().BeTrue(stateRes.Error);
        stateRes.Value.HasCheckInPhoto.Should().BeTrue();
        stateRes.Value.CheckInPhotoCapturedAtUtc.Should().Be(capturedAt);
        stateRes.Value.RequireCheckInPhoto.Should().BeTrue();

        var proctorRes = await new GetShiftAttendanceQueryHandler(context).Handle(
            new GetShiftAttendanceQuery(shift.Id, proctor.Id),
            CancellationToken.None);
        proctorRes.IsSuccess.Should().BeTrue(proctorRes.Error);
        var seat = proctorRes.Value.Seats.Should().ContainSingle(s => s.TicketId == ticket.Id).Subject;
        seat.HasCheckInPhoto.Should().BeTrue();
        seat.CheckInPhotoCapturedAtUtc.Should().Be(capturedAt);

        var eoOverviewRes = await new GetShiftOverviewQueryHandler(context).Handle(
            new GetShiftOverviewQuery(shift.Id, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        eoOverviewRes.IsSuccess.Should().BeTrue(eoOverviewRes.Error);
        var overviewStudent = eoOverviewRes.Value.Students.Should().ContainSingle(s => s.TicketId == ticket.Id).Subject;
        overviewStudent.HasCheckInPhoto.Should().BeTrue();
        overviewStudent.CheckInPhotoCapturedAtUtc.Should().Be(capturedAt);

        var auditRes = await new GetAuditEvidenceQueryHandler(context).Handle(
            new GetAuditEvidenceQuery(shift.Id, examiner.Id),
            CancellationToken.None);
        auditRes.IsSuccess.Should().BeTrue(auditRes.Error);
        var evidence = auditRes.Value.Should().ContainSingle(e => e.TicketId == ticket.Id).Subject;
        evidence.HasCheckInPhoto.Should().BeTrue();
        evidence.CheckInPhotoCapturedAtUtc.Should().Be(capturedAt);
    }

    [Fact(DisplayName = "PHOTO-11: Phiên bản Desktop Kiosk cũ gửi X-Kiosk-Version dưới ngưỡng trả 426 KIOSK_UPGRADE_REQUIRED")]
    public async Task UploadCheckInPhoto_OutdatedKioskVersion_ShouldReturn426UpgradeRequired()
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, _, ticket) = await SeedOfficialScenarioAsync(context);

        var options = new KioskSecurityOptions
        {
            EnforceMinimumVersion = true,
            MinimumSupportedVersion = "2.2.0"
        };
        var handler = new UploadTicketCheckInPhotoCommandHandler(
            context,
            Mock.Of<IStorageService>(),
            kioskSecurityOptions: options);
        using var stream = new MemoryStream(ValidJpegBytes);

        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, stream, ValidJpegBytes.Length, "BYOD-VERSION-TEST-0001", null, "1.9.0"),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("UPGRADE_REQUIRED:");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UploadTicketCheckInPhotoCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(result);
        var controller = BuildKioskController(senderMock.Object, student.Id);
        var formFile = new FormFile(new MemoryStream(ValidJpegBytes), 0, ValidJpegBytes.Length, "photo", "selfie.jpg");

        var http426 = await controller.UploadCheckInPhoto(
            ticket.Id,
            new UploadTicketCheckInPhotoFormRequest { Photo = formFile },
            CancellationToken.None);
        var obj426 = http426.Should().BeOfType<ObjectResult>().Subject;
        obj426.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        var problem426 = obj426.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem426.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");
        problem426.Extensions["minimumSupportedVersion"].Should().Be("2.2.0");

        // Khi EnforceMinimumVersion = true mà thiếu hẳn header X-Kiosk-Version cũng bị chặn 426 (không được bypass)
        using var missingHeaderStream = new MemoryStream(ValidJpegBytes);
        var missingHeaderResult = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, missingHeaderStream, ValidJpegBytes.Length, "BYOD-VERSION-TEST-0001", null, null),
            CancellationToken.None);
        missingHeaderResult.IsSuccess.Should().BeFalse();
        missingHeaderResult.Error.Should().StartWith("UPGRADE_REQUIRED:");
    }

    [Fact(DisplayName = "PHOTO-12: Chống IDOR chéo sinh viên trên POST check-in-photo (403) và chặn thiết bị đã gắn vé khác (409 DEVICE_IN_USE_OTHER_TICKET)")]
    public async Task UploadCheckInPhoto_CrossStudentIdorAndDeviceInUse_ShouldReject()
    {
        await using var context = CreateDbContext();
        var (student, _, _, officer, shift, ticket) = await SeedOfficialScenarioAsync(context);
        var intruder = MakeUser(UserRole.Student, "intruder", "SE189999");
        var otherCandidate = new OfficialExamCandidate
        {
            Id = Guid.NewGuid(),
            SessionId = shift.SessionId,
            StudentId = intruder.Id,
            ImportedBy = officer.Id,
            ImportedAt = DateTime.UtcNow
        };
        const string occupiedDeviceId = "BYOD-SHARED-OCCUPIED-0009";
        var otherTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = intruder.Id,
            CandidateId = otherCandidate.Id,
            SeatNumber = 8,
            Status = ExamTicketStatus.InProgress,
            DeviceId = occupiedDeviceId,
            DeviceLockedAt = DateTime.UtcNow
        };
        context.Users.Add(intruder);
        context.OfficialExamCandidates.Add(otherCandidate);
        context.StudentExamTickets.Add(otherTicket);
        await context.SaveChangesAsync();

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object);

        // 1. Intruder tries to upload photo to victim's ticket -> 403 FORBIDDEN
        using var idorStream = new MemoryStream(ValidJpegBytes);
        var idorResult = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(intruder.Id, ticket.Id, idorStream, ValidJpegBytes.Length),
            CancellationToken.None);
        idorResult.IsSuccess.Should().BeFalse();
        idorResult.Error.Should().StartWith("FORBIDDEN:");

        // 2. Owner tries to upload from device already locked to another ticket in same shift -> 409 DEVICE_IN_USE_OTHER_TICKET
        using var deviceStream = new MemoryStream(ValidJpegBytes);
        var deviceResult = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, deviceStream, ValidJpegBytes.Length, occupiedDeviceId),
            CancellationToken.None);
        deviceResult.IsSuccess.Should().BeFalse();
        deviceResult.Error.Should().Be(OfficialExamErrors.DeviceInUseOtherTicket);
    }

    [Theory(DisplayName = "PHOTO-13: Từ chối upload ảnh check-in khi ca thi đã kết thúc (completed) hoặc hủy (cancelled) với 409 SHIFT_CLOSED")]
    [InlineData("completed")]
    [InlineData("cancelled")]
    public async Task UploadCheckInPhoto_WhenShiftClosedOrCancelled_ShouldReturn409ShiftClosed(string shiftStatus)
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, shift, ticket) = await SeedOfficialScenarioAsync(context, ticketStatus: ExamTicketStatus.Scheduled);
        shift.Status = shiftStatus;
        await context.SaveChangesAsync();

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object);
        using var stream = new MemoryStream(ValidJpegBytes);

        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, stream, ValidJpegBytes.Length),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT: SHIFT_CLOSED");
    }

    [Fact(DisplayName = "PHOTO-14: Chụp lại JPEG dùng objectKey bất biến có uploadId riêng (chống TOCTOU ghi đè ảnh niêm phong cũ) và dọn object mới nếu lỗi presign")]
    public async Task UploadCheckInPhoto_UsesUniqueUploadIdKeyAndCleansUpNewObjectOnPresignFailure()
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, shift, ticket) = await SeedOfficialScenarioAsync(context, studentCode: "SE180014");
        var sealedKey = $"official-exams/shifts/{shift.Id:D}/check-in/07_SE180014_{ticket.Id:N}_sealed01.jpg";
        var sealedSha = new string('d', 64);
        ticket.CheckInPhotoObjectKey = sealedKey;
        ticket.CheckInPhotoSha256 = sealedSha;
        ticket.CheckInPhotoCapturedAt = DateTime.UtcNow.AddMinutes(-3);
        await context.SaveChangesAsync();

        var uploadedKeys = new List<string>();
        var deletedKeys = new List<string>();
        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), "image/jpeg"))
            .Callback<Stream, string, string>((_, k, _) => uploadedKeys.Add(k))
            .ReturnsAsync((Stream _, string k, string _) => k);
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), TimeSpan.FromMinutes(5), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("R2 presign outage"));
        storage.Setup(s => s.DeleteObjectAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Callback<string, CancellationToken>((k, _) => deletedKeys.Add(k))
            .ReturnsAsync(true);

        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object);
        using var stream = new MemoryStream(ValidJpegBytes);

        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, stream, ValidJpegBytes.Length),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("STORAGE_UNAVAILABLE:");
        uploadedKeys.Should().ContainSingle();
        uploadedKeys[0].Should().NotBe(sealedKey);
        deletedKeys.Should().ContainSingle().Which.Should().Be(uploadedKeys[0]);

        var preserved = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        preserved.CheckInPhotoObjectKey.Should().Be(sealedKey);
        preserved.CheckInPhotoSha256.Should().Be(sealedSha);
    }

    [Fact(DisplayName = "PHOTO-15: CAMERA_UNAVAILABLE_AT_CHECKIN không làm tăng ViolationCount trên màn Proctor và ExaminationOfficer")]
    public async Task CameraUnavailableAtCheckIn_ShouldNotIncrementViolationCountInProctorOrShiftOverview()
    {
        await using var context = CreateDbContext();
        var (student, proctor, _, officer, shift, ticket) = await SeedOfficialScenarioAsync(context, ticketStatus: ExamTicketStatus.InProgress);

        context.ExamAntiCheatLogs.Add(new ExamAntiCheatLog
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ShiftId = shift.Id,
            StudentId = student.Id,
            EventType = AntiCheatEventType.CameraUnavailableAtCheckIn,
            Severity = AntiCheatSeverity.Low,
            Details = "No webcam at check-in",
            ClientEventId = Guid.NewGuid().ToString("D"),
            ViolationCount = 1,
            OccurredAt = DateTime.UtcNow
        });
        await context.SaveChangesAsync();

        var proctorRes = await new GetShiftAttendanceQueryHandler(context).Handle(
            new GetShiftAttendanceQuery(shift.Id, proctor.Id),
            CancellationToken.None);
        proctorRes.IsSuccess.Should().BeTrue(proctorRes.Error);
        proctorRes.Value.Seats.Should().ContainSingle(s => s.TicketId == ticket.Id)
            .Which.ViolationCount.Should().Be(0);

        var eoRes = await new GetShiftOverviewQueryHandler(context).Handle(
            new GetShiftOverviewQuery(shift.Id, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        eoRes.IsSuccess.Should().BeTrue(eoRes.Error);
        eoRes.Value.Students.Should().ContainSingle(s => s.TicketId == ticket.Id)
            .Which.ViolationCount.Should().Be(0);
    }

    [Fact(DisplayName = "PHOTO-16: Proctor điểm danh sớm (InProgress, ExamStartedAt=null) + RequireCheckInPhoto=true chặn CHECK_IN_PHOTO_REQUIRED khi thiếu ảnh, cho qua khi RequireCheckInPhoto=false hoặc sau khi chụp ảnh")]
    public async Task CheckIn_AfterProctorEarlyAttendance_ShouldEnforceRequireCheckInPhotoGate()
    {
        await using var context = CreateDbContext();
        var (student, proctor, _, officer, shift, ticket) = await SeedOfficialScenarioAsync(context, ticketStatus: ExamTicketStatus.Scheduled);

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = shift.Session.CourseId,
            Name = "Official Struct Proctor Gate",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = shift.Session.CourseId,
            StructureId = structure.Id,
            SetCode = "SET-PHOTO-PROCTOR-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = shift.SessionId,
            SemesterId = shift.Session.SemesterId,
            CourseId = shift.Session.CourseId,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = officer.Id,
            HandedOverAt = DateTime.UtcNow
        };
        shift.Session.ExamStructureId = structure.Id;
        ticket.SessionSetId = sessionSet.Id;
        context.ExamStructures.Add(structure);
        context.ExamSets.Add(examSet);
        context.OfficialExamSessionSets.Add(sessionSet);
        await context.SaveChangesAsync();

        // 1. Giám thị điểm danh trước -> vé chuyển InProgress nhưng DeviceId = null, ExamStartedAt = null
        var proctorHandler = new UpdateTicketAttendanceCommandHandler(context);
        var attendanceRes = await proctorHandler.Handle(
            new UpdateTicketAttendanceCommand(proctor.Id, ticket.Id, IsPresent: true, ExpectedShiftId: shift.Id),
            CancellationToken.None);
        attendanceRes.IsSuccess.Should().BeTrue(attendanceRes.Error);

        var afterProctorTicket = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        afterProctorTicket.Status.Should().Be(ExamTicketStatus.InProgress);
        afterProctorTicket.DeviceId.Should().BeNull();
        afterProctorTicket.ExamStartedAt.Should().BeNull();

        // 2. Khi RequireCheckInPhoto = true và chưa có ảnh -> CheckIn nhánh InProgress PHẢI chặn CHECK_IN_PHOTO_REQUIRED
        shift.CheckInPhotoPolicy = CheckInPhotoPolicy.RequiredPhotoOnly;
        await context.SaveChangesAsync();
        const string deviceId = "BYOD-PROCTOR-EARLY-0001";
        var strictCheckInHandler = new CheckInExamTicketCommandHandler(
            context,
            new CheckInExamTicketCommandValidator(),
            kioskSecurityOptions: new KioskSecurityOptions { RequireCheckInPhoto = true });
        var blocked = await strictCheckInHandler.Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, deviceId, "1.0.0"),
            CancellationToken.None);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().StartWith("CONFLICT: CHECK_IN_PHOTO_REQUIRED");

        var stillUnbound = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        stillUnbound.DeviceId.Should().BeNull();
        stillUnbound.ExamStartedAt.Should().BeNull();

        // 3. Khi RequireCheckInPhoto = false (mặc định) -> SV thiếu/lỗi camera vẫn bỏ qua và check-in vào thi bình thường
        await using var permissiveContext = CreateDbContext();
        var (student2, proctor2, _, officer2, shift2, ticket2) = await SeedOfficialScenarioAsync(permissiveContext, ticketStatus: ExamTicketStatus.Scheduled);
        var structure2 = new ExamStructure { Id = Guid.NewGuid(), CourseId = shift2.Session.CourseId, Name = "Permissive Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var examSet2 = new ExamSet { Id = Guid.NewGuid(), CourseId = shift2.Session.CourseId, StructureId = structure2.Id, SetCode = "SET-PHOTO-PROCTOR-02", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet2 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = shift2.SessionId, SemesterId = shift2.Session.SemesterId, CourseId = shift2.Session.CourseId, ExamSetId = examSet2.Id, StructureId = structure2.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer2.Id, HandedOverAt = DateTime.UtcNow };
        shift2.Session.ExamStructureId = structure2.Id;
        shift2.CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled;
        ticket2.SessionSetId = sessionSet2.Id;
        permissiveContext.ExamStructures.Add(structure2);
        permissiveContext.ExamSets.Add(examSet2);
        permissiveContext.OfficialExamSessionSets.Add(sessionSet2);
        await permissiveContext.SaveChangesAsync();

        var attendanceRes2 = await new UpdateTicketAttendanceCommandHandler(permissiveContext).Handle(
            new UpdateTicketAttendanceCommand(proctor2.Id, ticket2.Id, IsPresent: true, ExpectedShiftId: shift2.Id),
            CancellationToken.None);
        attendanceRes2.IsSuccess.Should().BeTrue(attendanceRes2.Error);

        var permissiveCheckInHandler = new CheckInExamTicketCommandHandler(
            permissiveContext,
            new CheckInExamTicketCommandValidator(),
            kioskSecurityOptions: new KioskSecurityOptions { RequireCheckInPhoto = false });
        var allowedWithoutPhoto = await permissiveCheckInHandler.Handle(
            new CheckInExamTicketCommand(student2.Id, ticket2.Id, "127.0.0.1", DateTime.UtcNow, "BYOD-PROCTOR-NO-CAM-0002", "1.0.0"),
            CancellationToken.None);
        allowedWithoutPhoto.IsSuccess.Should().BeTrue(allowedWithoutPhoto.Error);
        allowedWithoutPhoto.Value.DeviceId.Should().Be("BYOD-PROCTOR-NO-CAM-0002");

        // 4. Sau khi SV chụp ảnh trên vé đã được Proctor điểm danh sớm (ExamStartedAt vẫn null) -> CheckIn strict thành công
        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), "image/jpeg"))
            .ReturnsAsync((Stream _, string k, string _) => k);
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), TimeSpan.FromMinutes(5), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string k, TimeSpan _, CancellationToken _) =>
                new StoragePresignedDownloadResult("https://r2.private.test/ok", k, DateTime.UtcNow.AddMinutes(5)));

        using var photoStream = new MemoryStream(ValidJpegBytes);
        var uploadRes = await new UploadTicketCheckInPhotoCommandHandler(context, storage.Object).Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, photoStream, ValidJpegBytes.Length, deviceId, null, "1.0.0"),
            CancellationToken.None);
        uploadRes.IsSuccess.Should().BeTrue(uploadRes.Error);

        var allowedAfterPhoto = await strictCheckInHandler.Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, deviceId, "1.0.0"),
            CancellationToken.None);
        allowedAfterPhoto.IsSuccess.Should().BeTrue(allowedAfterPhoto.Error);
        allowedAfterPhoto.Value.HasCheckInPhoto.Should().BeTrue();
        allowedAfterPhoto.Value.DeviceId.Should().Be(deviceId);
    }

    [Fact(DisplayName = "A02: Sinh viên yêu cầu đối chiếu, đúng Giám thị xác nhận, sau đó mới được check-in")]
    public async Task DirectVerification_RequiresAssignedProctorConfirmationBeforeCheckIn()
    {
        await using var context = CreateDbContext();
        var (student, proctor, examiner, officer, shift, ticket) = await SeedOfficialScenarioAsync(context);
        shift.CheckInPhotoPolicy = CheckInPhotoPolicy.RequiredWithProctorFallback;
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = shift.Session.CourseId,
            Name = "A02 Direct Verification Structure",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = shift.Session.CourseId,
            StructureId = structure.Id,
            SetCode = "SET-A02-DIRECT-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = shift.SessionId,
            SemesterId = shift.Session.SemesterId,
            CourseId = shift.Session.CourseId,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = officer.Id,
            HandedOverAt = DateTime.UtcNow
        };
        shift.Session.ExamStructureId = structure.Id;
        ticket.SessionSetId = sessionSet.Id;
        context.ExamStructures.Add(structure);
        context.ExamSets.Add(examSet);
        context.OfficialExamSessionSets.Add(sessionSet);
        await context.SaveChangesAsync();

        var request = await new RequestDirectCheckInVerificationCommandHandler(context).Handle(
            new RequestDirectCheckInVerificationCommand(student.Id, ticket.Id, "Camera laptop không cung cấp khung hình"),
            CancellationToken.None);
        request.IsSuccess.Should().BeTrue(request.Error);
        request.Value.Status.Should().Be(DirectCheckInVerificationStatus.Pending);

        var blocked = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator()).Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, "A02-DIRECT-DEVICE-0001", "1.0.0"),
            CancellationToken.None);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().StartWith("CONFLICT: CHECK_IN_PHOTO_REQUIRED");

        var wrongProctor = await new ConfirmDirectCheckInVerificationCommandHandler(context).Handle(
            new ConfirmDirectCheckInVerificationCommand(examiner.Id, ticket.Id, null),
            CancellationToken.None);
        wrongProctor.IsSuccess.Should().BeFalse();
        wrongProctor.Error.Should().Be(OfficialExamErrors.Forbidden);

        var confirmed = await new ConfirmDirectCheckInVerificationCommandHandler(context).Handle(
            new ConfirmDirectCheckInVerificationCommand(proctor.Id, ticket.Id, "Đã đối chiếu trực tiếp"),
            CancellationToken.None);
        confirmed.IsSuccess.Should().BeTrue(confirmed.Error);
        confirmed.Value.Status.Should().Be(DirectCheckInVerificationStatus.Confirmed);

        var allowed = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator()).Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, "A02-DIRECT-DEVICE-0001", "1.0.0"),
            CancellationToken.None);
        allowed.IsSuccess.Should().BeTrue(allowed.Error);
        allowed.Value.DirectCheckInVerificationStatus.Should().Be(DirectCheckInVerificationStatus.Confirmed);
        var directVerificationAuditCount = await context.AuditLogs.CountAsync(log =>
            log.EntityId == ticket.Id
            && (log.Action == "DIRECT_CHECK_IN_VERIFICATION_REQUESTED"
                || log.Action == "DIRECT_CHECK_IN_VERIFICATION_CONFIRMED"));
        directVerificationAuditCount.Should().Be(2);
    }

    [Theory(DisplayName = "PHOTO-17: Trước khi bài thi bắt đầu (ExamStartedAt=null), SV được chụp mới và chụp lại nhiều lần ở cả Scheduled & InProgress (Proctor điểm danh sớm)")]
    [InlineData(ExamTicketStatus.Scheduled)]
    [InlineData(ExamTicketStatus.InProgress)]
    public async Task UploadCheckInPhoto_BeforeExamStarted_ShouldAllowMultipleRecaptures(string initialTicketStatus)
    {
        await using var context = CreateDbContext();
        var (student, _, _, _, _, ticket) = await SeedOfficialScenarioAsync(
            context,
            ticketStatus: initialTicketStatus,
            deviceId: null,
            sessionToken: null,
            studentCode: "SE180017");
        ticket.ExamStartedAt.Should().BeNull();

        var uploadedKeys = new List<string>();
        var deletedKeys = new List<string>();
        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()))
            .Callback<Stream, string, string>((_, k, _) => uploadedKeys.Add(k))
            .ReturnsAsync((Stream _, string k, string _) => k);
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), TimeSpan.FromMinutes(5), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string k, TimeSpan _, CancellationToken _) =>
                new StoragePresignedDownloadResult($"https://r2.private.test/{k}", k, DateTime.UtcNow.AddMinutes(5)));
        storage.Setup(s => s.DeleteObjectAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Callback<string, CancellationToken>((k, _) => deletedKeys.Add(k))
            .ReturnsAsync(true);

        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object);
        const string deviceId = "BYOD-RECAPTURE-TEST-0017";

        using (var firstStream = new MemoryStream(ValidJpegBytes))
        {
            var first = await handler.Handle(
                new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, firstStream, ValidJpegBytes.Length, deviceId, null, "1.0.0"),
                CancellationToken.None);
            first.IsSuccess.Should().BeTrue(first.Error);
            first.Value.ContentType.Should().Be("image/jpeg");
        }

        using (var secondStream = new MemoryStream(ValidWebpBytes))
        {
            var second = await handler.Handle(
                new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, secondStream, ValidWebpBytes.Length, deviceId, null, "1.0.0"),
                CancellationToken.None);
            second.IsSuccess.Should().BeTrue(second.Error);
            second.Value.ContentType.Should().Be("image/webp");
        }

        using (var thirdStream = new MemoryStream(ValidJpegBytes))
        {
            var third = await handler.Handle(
                new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, thirdStream, ValidJpegBytes.Length, deviceId, null, "1.0.0"),
                CancellationToken.None);
            third.IsSuccess.Should().BeTrue(third.Error);
            third.Value.ContentType.Should().Be("image/jpeg");
        }

        uploadedKeys.Should().HaveCount(3);
        deletedKeys.Should().Equal(uploadedKeys[0], uploadedKeys[1]);

        var saved = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        saved.CheckInPhotoObjectKey.Should().Be(uploadedKeys[2]);
        saved.CheckInPhotoSha256.Should().Be(Convert.ToHexString(SHA256.HashData(ValidJpegBytes)).ToLowerInvariant());
    }

    [Fact(DisplayName = "PHOTO-18: Sau khi bài thi đã bắt đầu (ExamStartedAt!=null) và vé đã có ảnh gốc -> khóa cứng 409 TICKET_CHECK_IN_PHOTO_LOCKED và KHÔNG xóa ảnh cũ trên R2")]
    public async Task UploadCheckInPhoto_AfterExamStartedWithExistingPhoto_ShouldReturn409LockedAndPreserveR2Evidence()
    {
        await using var context = CreateDbContext();
        const string deviceId = "BYOD-SEALED-PHOTO-0018";
        const string sessionToken = "sealed-photo-session-token-018";
        var (student, _, _, _, shift, ticket) = await SeedOfficialScenarioAsync(
            context,
            ticketStatus: ExamTicketStatus.InProgress,
            deviceId: deviceId,
            sessionToken: sessionToken,
            studentCode: "SE180018");

        var originalKey = $"official-exams/shifts/{shift.Id:D}/check-in/07_SE180018_{ticket.Id:N}_original.jpg";
        var originalSha = new string('e', 64);
        var originalCapturedAt = new DateTime(2026, 12, 7, 10, 5, 0, DateTimeKind.Utc);
        ticket.CheckInPhotoObjectKey = originalKey;
        ticket.CheckInPhotoSha256 = originalSha;
        ticket.CheckInPhotoCapturedAt = originalCapturedAt;
        ticket.ExamStartedAt = new DateTime(2026, 12, 7, 10, 6, 0, DateTimeKind.Utc);
        await context.SaveChangesAsync();

        // MockBehavior.Strict với 0 setup -> chứng minh handler KHÔNG gọi UploadFileAsync hay DeleteObjectAsync trên R2
        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var handler = new UploadTicketCheckInPhotoCommandHandler(context, storage.Object);
        using var replacementStream = new MemoryStream(ValidWebpBytes);

        var result = await handler.Handle(
            new UploadTicketCheckInPhotoCommand(student.Id, ticket.Id, replacementStream, ValidWebpBytes.Length, deviceId, sessionToken, "1.0.0"),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT: TICKET_CHECK_IN_PHOTO_LOCKED");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UploadTicketCheckInPhotoCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(result);
        var controller = BuildKioskController(senderMock.Object, student.Id);
        var formFile = new FormFile(new MemoryStream(ValidWebpBytes), 0, ValidWebpBytes.Length, "photo", "override.webp");
        var http409 = await controller.UploadCheckInPhoto(
            ticket.Id,
            new UploadTicketCheckInPhotoFormRequest { Photo = formFile },
            CancellationToken.None);
        var obj409 = http409.Should().BeOfType<ObjectResult>().Subject;
        obj409.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        obj409.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"].Should().Be("TICKET_CHECK_IN_PHOTO_LOCKED");

        var preserved = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        preserved.CheckInPhotoObjectKey.Should().Be(originalKey);
        preserved.CheckInPhotoSha256.Should().Be(originalSha);
        preserved.CheckInPhotoCapturedAt.Should().Be(originalCapturedAt);
        storage.VerifyNoOtherCalls();
    }

    [Fact(DisplayName = "PHOTO-19: Giám thị phân biệt sinh viên ở phòng chờ với sinh viên đã bắt đầu làm bài")]
    public async Task GetShiftAttendance_ShouldSeparateWaitingToStartFromStartedExam()
    {
        await using var context = CreateDbContext();
        var (_, proctor, _, _, shift, ticket) = await SeedOfficialScenarioAsync(
            context,
            ticketStatus: ExamTicketStatus.InProgress);
        ticket.CheckedInAt = DateTime.UtcNow.AddMinutes(-1);
        ticket.ExamStartedAt = null;
        await context.SaveChangesAsync();

        var handler = new GetShiftAttendanceQueryHandler(context);
        var waiting = await handler.Handle(new GetShiftAttendanceQuery(shift.Id, proctor.Id), CancellationToken.None);

        waiting.IsSuccess.Should().BeTrue(waiting.Error);
        waiting.Value.CheckedInCount.Should().Be(1);
        waiting.Value.WaitingToStartCount.Should().Be(1);
        waiting.Value.InProgressCount.Should().Be(0);
        var waitingSeat = waiting.Value.Seats.Should().ContainSingle(s => s.TicketId == ticket.Id).Subject;
        waitingSeat.ExamStartedAt.Should().BeNull();

        var startedAt = DateTime.UtcNow;
        ticket.ExamStartedAt = startedAt;
        await context.SaveChangesAsync();

        var started = await handler.Handle(new GetShiftAttendanceQuery(shift.Id, proctor.Id), CancellationToken.None);

        started.IsSuccess.Should().BeTrue(started.Error);
        started.Value.WaitingToStartCount.Should().Be(0);
        started.Value.InProgressCount.Should().Be(1);
        started.Value.Seats.Should().ContainSingle(s => s.TicketId == ticket.Id)
            .Which.ExamStartedAt.Should().Be(startedAt);
    }

    private static OfficialExamKioskController BuildKioskController(ISender sender, Guid studentId) => new(sender)
    {
        ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                [
                    new Claim("sub", studentId.ToString()),
                    new Claim(ClaimTypes.Role, UserRole.Student)
                ], "TestAuth"))
            }
        }
    };

    private sealed class FixedClock(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }
}
