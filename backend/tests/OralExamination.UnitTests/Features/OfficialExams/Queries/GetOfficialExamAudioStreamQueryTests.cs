using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams.Queries;

public sealed class GetOfficialExamAudioStreamQueryTests
{
    private static readonly byte[] MinimalWavBytes =
    [
        (byte)'R', (byte)'I', (byte)'F', (byte)'F',
        0x24, 0x00, 0x00, 0x00,
        (byte)'W', (byte)'A', (byte)'V', (byte)'E',
        (byte)'f', (byte)'m', (byte)'t', (byte)' '
    ];

    private static readonly byte[] MinimalWebmBytes =
    [
        0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81
    ];

    private static readonly byte[] MinimalMp4Bytes =
    [
        0x00, 0x00, 0x00, 0x18, (byte)'f', (byte)'t', (byte)'y', (byte)'p',
        (byte)'M', (byte)'4', (byte)'A', (byte)' '
    ];

    private static OralExamDbContext CreateDb()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"AudioStreamTests_{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static async Task<(
        User Examiner,
        User AppealLecturer,
        User UnassignedLecturer,
        User CourseHead,
        User OtherHead,
        User Officer,
        User Proctor,
        User Admin,
        User InactiveExaminer,
        User Student,
        Guid TicketId,
        Guid OralSubId,
        Guid WritingSubId,
        Guid ExternalUrlSubId,
        string R2Key)> SeedFixtureAsync(OralExamDbContext db)
    {
        var examiner = new User { Id = Guid.NewGuid(), Username = "examiner", Email = "ex@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var appealLecturer = new User { Id = Guid.NewGuid(), Username = "appeal_lec", Email = "ap@fpt.edu.vn", FullName = "Appeal Lec", Role = UserRole.Lecturer, IsActive = true };
        var unassignedLecturer = new User { Id = Guid.NewGuid(), Username = "other_lec", Email = "ot@fpt.edu.vn", FullName = "Other Lec", Role = UserRole.Lecturer, IsActive = true };
        var courseHead = new User { Id = Guid.NewGuid(), Username = "head_se", Email = "hse@fpt.edu.vn", FullName = "Head SE", Role = UserRole.DepartmentHead, IsActive = true };
        var otherHead = new User { Id = Guid.NewGuid(), Username = "head_ent", Email = "hent@fpt.edu.vn", FullName = "Head ENT", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Username = "eo", Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Username = "proctor", Email = "pr@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var admin = new User { Id = Guid.NewGuid(), Username = "admin", Email = "ad@fpt.edu.vn", FullName = "Admin", Role = UserRole.Admin, IsActive = true };
        var inactiveExaminer = new User { Id = Guid.NewGuid(), Username = "inactive_ex", Email = "in@fpt.edu.vn", FullName = "Inactive", Role = UserRole.Lecturer, IsActive = false };
        var student = new User { Id = Guid.NewGuid(), Username = "st1", Email = "st1@fpt.edu.vn", FullName = "Student 1", StudentCode = "SE180001", Role = UserRole.Student, IsActive = true };

        var semesterId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var oralQId = Guid.NewGuid();
        var writingQId = Guid.NewGuid();
        var oralSubId = Guid.NewGuid();
        var writingSubId = Guid.NewGuid();
        var externalSubId = Guid.NewGuid();
        var r2Key = $"official-exams/{shiftId:N}/{ticketId:N}/01_SE180001.webm";

        db.Users.AddRange(examiner, appealLecturer, unassignedLecturer, courseHead, otherHead, officer, proctor, admin, inactiveExaminer, student);
        db.Semesters.Add(new Semester
        {
            Id = semesterId,
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(-1)),
            EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(2)),
            IsActive = true
        });
        db.Courses.Add(new Course
        {
            Id = courseId,
            Code = "SWD392",
            Name = "Software Architecture",
            DepartmentHeadUserId = courseHead.Id,
            IsActive = true
        });
        db.OfficialExamSessions.Add(new OfficialExamSession
        {
            Id = sessionId,
            SemesterId = semesterId,
            CourseId = courseId,
            Title = "SWD392 FE",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow),
            Status = "in_progress"
        });
        db.RealExamSessionShifts.Add(new RealExamSessionShift
        {
            Id = shiftId,
            SessionId = sessionId,
            ShiftName = "Ca 1",
            RoomLab = "P101",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddHours(-1),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = "completed",
            IsExamPublished = true
        });
        db.ExamQuestions.AddRange(
            new ExamQuestion { Id = oralQId, CourseId = courseId, Title = "Oral Q", Content = "Explain SOLID", SampleAnswer = "Single responsibility, open-closed, Liskov substitution, interface segregation, dependency inversion.", BloomLevel = "understand", Difficulty = "medium", IsActive = true },
            new ExamQuestion { Id = writingQId, CourseId = courseId, Title = "Writing Q", Content = "Write essay", SampleAnswer = "A structured software architecture essay explaining trade-offs clearly.", BloomLevel = "apply", Difficulty = "medium", IsActive = true });
        db.StudentExamTickets.Add(new StudentExamTicket
        {
            Id = ticketId,
            ShiftId = shiftId,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded
        });
        db.ExamQuestionSubmissions.AddRange(
            new ExamQuestionSubmission
            {
                Id = oralSubId,
                TicketId = ticketId,
                ExamQuestionId = oralQId,
                IsFollowUp = false,
                FollowUpIndex = 0,
                AudioObjectKey = r2Key,
                AudioHashSha256 = "deadbeef",
                GradingStatus = "ai_graded",
                SubmittedAt = DateTime.UtcNow.AddMinutes(-10)
            },
            new ExamQuestionSubmission
            {
                Id = writingSubId,
                TicketId = ticketId,
                ExamQuestionId = writingQId,
                IsFollowUp = false,
                FollowUpIndex = 0,
                WrittenAnswerText = "Written essay answer without R2 audio.",
                GradingStatus = "ai_graded",
                SubmittedAt = DateTime.UtcNow.AddMinutes(-9)
            },
            new ExamQuestionSubmission
            {
                Id = externalSubId,
                TicketId = ticketId,
                ExamQuestionId = oralQId,
                IsFollowUp = true,
                FollowUpIndex = 1,
                AudioR2Url = "https://169.254.169.254/latest/meta-data/",
                GradingStatus = "ai_graded",
                SubmittedAt = DateTime.UtcNow.AddMinutes(-8)
            });
        db.AppealRequests.Add(new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticketId,
            StudentId = student.Id,
            AssignedTo = appealLecturer.Id,
            Status = AppealStatus.AssignedToLecturer,
            Reason = "Please review audio."
        });

        await db.SaveChangesAsync();
        return (examiner, appealLecturer, unassignedLecturer, courseHead, otherHead, officer, proctor, admin, inactiveExaminer, student, ticketId, oralSubId, writingSubId, externalSubId, r2Key);
    }

    [Fact]
    public async Task Handle_AuthorizedActors_StreamsAudioAndSniffsMagicBytes()
    {
        await using var db = CreateDb();
        var fx = await SeedFixtureAsync(db);

        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.GetObjectMetadataAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(fx.R2Key, MinimalWavBytes.Length, "audio/webm", "\"etag\"", DateTime.UtcNow));
        storage.Setup(s => s.OpenReadStreamAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(MinimalWavBytes));

        var handler = new GetOfficialExamAudioStreamQueryHandler(db, storage.Object);

        foreach (var actorId in new[] { fx.Examiner.Id, fx.AppealLecturer.Id, fx.CourseHead.Id, fx.Officer.Id })
        {
            var res = await handler.Handle(new GetOfficialExamAudioStreamQuery(actorId, fx.TicketId, fx.OralSubId), CancellationToken.None);
            res.IsSuccess.Should().BeTrue();
            using var stream = res.Value!.Stream;
            stream.ToArray().Should().Equal(MinimalWavBytes);
            res.Value.ContentType.Should().Be("audio/wav");
            res.Value.AudioHashSha256.Should().Be("deadbeef");
        }
    }

    [Fact]
    public async Task Handle_UnauthorizedActors_ReturnsForbidden()
    {
        await using var db = CreateDb();
        var fx = await SeedFixtureAsync(db);
        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var handler = new GetOfficialExamAudioStreamQueryHandler(db, storage.Object);

        foreach (var forbiddenActorId in new[]
                 {
                     fx.Student.Id,
                     fx.UnassignedLecturer.Id,
                     fx.OtherHead.Id,
                     fx.Proctor.Id,
                     fx.Admin.Id,
                     fx.InactiveExaminer.Id
                 })
        {
            var res = await handler.Handle(new GetOfficialExamAudioStreamQuery(forbiddenActorId, fx.TicketId, fx.OralSubId), CancellationToken.None);
            res.IsSuccess.Should().BeFalse();
            res.Error.Should().StartWith("FORBIDDEN:");
        }
    }

    [Fact]
    public async Task Handle_SsrfExternalUrl_TextWriting_MissingObject_OversizedStream_AndMimeAllowlist_HandledSafely()
    {
        await using var db = CreateDb();
        var fx = await SeedFixtureAsync(db);

        var storage = new Mock<IStorageService>();
        var handler = new GetOfficialExamAudioStreamQueryHandler(db, storage.Object);

        // 1. SSRF external URL rejected
        var ssrfRes = await handler.Handle(new GetOfficialExamAudioStreamQuery(fx.Examiner.Id, fx.TicketId, fx.ExternalUrlSubId), CancellationToken.None);
        ssrfRes.IsSuccess.Should().BeFalse();
        ssrfRes.Error.Should().StartWith("UNPROCESSABLE:");

        // 2. TEXT_WRITING without audio returns NOT_FOUND
        var writingRes = await handler.Handle(new GetOfficialExamAudioStreamQuery(fx.Examiner.Id, fx.TicketId, fx.WritingSubId), CancellationToken.None);
        writingRes.IsSuccess.Should().BeFalse();
        writingRes.Error.Should().StartWith("NOT_FOUND:");

        // 3. Missing metadata returns NOT_FOUND
        storage.Setup(s => s.GetObjectMetadataAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync((StorageObjectMetadata?)null);
        var missingRes = await handler.Handle(new GetOfficialExamAudioStreamQuery(fx.Examiner.Id, fx.TicketId, fx.OralSubId), CancellationToken.None);
        missingRes.IsSuccess.Should().BeFalse();
        missingRes.Error.Should().StartWith("NOT_FOUND:");

        // 4. Oversized metadata returns UNPROCESSABLE
        storage.Setup(s => s.GetObjectMetadataAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(fx.R2Key, GetOfficialExamAudioStreamQueryHandler.MaxDirectStreamBytes + 1, "audio/webm", "\"etag\"", DateTime.UtcNow));
        var oversizedMetaRes = await handler.Handle(new GetOfficialExamAudioStreamQuery(fx.Examiner.Id, fx.TicketId, fx.OralSubId), CancellationToken.None);
        oversizedMetaRes.IsSuccess.Should().BeFalse();
        oversizedMetaRes.Error.Should().StartWith("UNPROCESSABLE:");

        // 5. Stream exceeding 50 MB even when metadata under-reports ContentLength is aborted cleanly
        storage.Setup(s => s.GetObjectMetadataAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(fx.R2Key, 1024, "audio/webm", "\"etag-lie\"", DateTime.UtcNow));
        storage.Setup(s => s.OpenReadStreamAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new RepeatingZeroStream(GetOfficialExamAudioStreamQueryHandler.MaxDirectStreamBytes + 81920));
        var oversizedStreamRes = await handler.Handle(new GetOfficialExamAudioStreamQuery(fx.Examiner.Id, fx.TicketId, fx.OralSubId), CancellationToken.None);
        oversizedStreamRes.IsSuccess.Should().BeFalse();
        oversizedStreamRes.Error.Should().StartWith("UNPROCESSABLE:");

        // 6. FileNotFoundException from OpenReadStreamAsync returns NOT_FOUND
        storage.Setup(s => s.OpenReadStreamAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new FileNotFoundException("missing"));
        var fnfRes = await handler.Handle(new GetOfficialExamAudioStreamQuery(fx.Examiner.Id, fx.TicketId, fx.OralSubId), CancellationToken.None);
        fnfRes.IsSuccess.Should().BeFalse();
        fnfRes.Error.Should().StartWith("NOT_FOUND:");

        // 7. Malicious metadata MIME falls back to safe allowlisted audio/webm; MP4 ftyp magic bytes sniffed as audio/mp4
        storage.Setup(s => s.GetObjectMetadataAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(fx.R2Key, MinimalWebmBytes.Length, "audio/bad\r\nX-Injected: 1", "\"etag2\"", DateTime.UtcNow));
        storage.Setup(s => s.OpenReadStreamAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(MinimalWebmBytes));
        var webmRes = await handler.Handle(new GetOfficialExamAudioStreamQuery(fx.Examiner.Id, fx.TicketId, fx.OralSubId), CancellationToken.None);
        webmRes.IsSuccess.Should().BeTrue();
        using (webmRes.Value!.Stream)
        {
            webmRes.Value.ContentType.Should().Be("audio/webm");
        }

        storage.Setup(s => s.GetObjectMetadataAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(fx.R2Key, MinimalMp4Bytes.Length, "application/octet-stream", "\"etag3\"", DateTime.UtcNow));
        storage.Setup(s => s.OpenReadStreamAsync(fx.R2Key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(MinimalMp4Bytes));
        var mp4Res = await handler.Handle(new GetOfficialExamAudioStreamQuery(fx.Examiner.Id, fx.TicketId, fx.OralSubId), CancellationToken.None);
        mp4Res.IsSuccess.Should().BeTrue();
        using (mp4Res.Value!.Stream)
        {
            mp4Res.Value.ContentType.Should().Be("audio/mp4");
        }
    }

    private sealed class RepeatingZeroStream(long totalBytes) : Stream
    {
        private readonly long _totalBytes = totalBytes;
        private long _remaining = totalBytes;
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => _totalBytes;
        public override long Position { get => _totalBytes - _remaining; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count)
        {
            if (_remaining <= 0) return 0;
            var toRead = (int)Math.Min(count, _remaining);
            Array.Clear(buffer, offset, toRead);
            _remaining -= toRead;
            return toRead;
        }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
