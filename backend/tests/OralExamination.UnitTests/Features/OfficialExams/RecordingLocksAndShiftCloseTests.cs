using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Lecturer.Queries.GetLecturerDashboard;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;
using OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class RecordingLocksAndShiftCloseTests
{
    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private sealed class RecordingStubStorageService : IStorageService
    {
        public List<string> DeletedKeys { get; } = [];
        public Func<string, bool>? ShouldThrowOnDelete { get; set; }

        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) =>
            Task.FromResult(objectKey);

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(
            string objectKey, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedUploadResult(
                objectKey,
                "https://storage.local/upload",
                DateTime.UtcNow.Add(expiresIn),
                new Dictionary<string, string>()));

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(
            string objectKey, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedDownloadResult(
                objectKey,
                "https://storage.local/download",
                DateTime.UtcNow.Add(expiresIn)));

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(
            string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult<StorageObjectMetadata?>(new StorageObjectMetadata(objectKey, 1024, "audio/webm", "etag", DateTime.UtcNow));

        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);

        public Task<bool> VerifySha256Async(
            string objectKey, string expectedSha256Hex, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);

        public Task<bool> DeleteObjectAsync(string objectKey, CancellationToken cancellationToken = default)
        {
            if (ShouldThrowOnDelete?.Invoke(objectKey) == true)
            {
                throw new IOException($"Simulated R2 delete failure for {objectKey}");
            }

            DeletedKeys.Add(objectKey);
            return Task.FromResult(true);
        }
    }

    private static OralExamDbContext CreateDbContext(bool withLockInterceptor = true, string? dbName = null)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"RecLocksDist_{Guid.NewGuid():N}");

        if (withLockInterceptor)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private static async Task<(User Officer, User DeptHead, User Proctor, User Examiner, User Student, Semester Semester, Course Course, OfficialExamSession Session, RealExamSessionShift Shift, StudentExamTicket Ticket, ExamQuestion Question)>
        SeedOfficialTicketAsync(
            OralExamDbContext db,
            DateTime startUtc,
            DateTime endUtc,
            string shiftStatus = ExamShiftWindow.Completed,
            string ticketStatus = ExamTicketStatus.AiGraded,
            bool isLocked = false,
            string distributionMode = ExamDistributionModes.UniquePerStudent,
            string courseCode = "SWD392",
            bool isExamPublished = true)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = $"dh.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = $"pr.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = $"ex.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Sinh viên 1", StudentCode = "SE180001", Role = UserRole.Student, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(startUtc.AddDays(-30)),
            EndDate = DateOnly.FromDateTime(endUtc.AddDays(60)),
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = courseCode,
            Name = $"Course {courseCode}",
            Credits = 3,
            SemesterId = semester.Id,
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Title = "Câu hỏi vấn đáp",
            Content = "Trình bày nguyên lý thiết kế.",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = $"Kỳ thi FE {courseCode}",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            ExamDate = DateOnly.FromDateTime(startUtc),
            Status = "in_progress",
            ExamDistributionMode = distributionMode,
            CreatedBy = officer.Id
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 301",
            MaxSeats = 24,
            OriginalStartTime = startUtc,
            OriginalEndTime = endUtc,
            StartTime = startUtc,
            EndTime = endUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = shiftStatus,
            IsExamPublished = isExamPublished
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ticketStatus,
            IsLocked = isLocked,
            SubmittedAt = ticketStatus == ExamTicketStatus.Scheduled ? null : startUtc.AddMinutes(10)
        };

        db.Users.AddRange(officer, deptHead, proctor, examiner, student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, LecturerUserId = examiner.Id, AssignedByUserId = deptHead.Id });
        db.ExamQuestions.Add(question);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        return (officer, deptHead, proctor, examiner, student, semester, course, session, shift, ticket, question);
    }

    [Fact]
    public async Task OverrideExamScore_BlocksWholeTicketWhileWordReviewPending_ThenSubmissionReviewUnblocksLocking()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var seed = await SeedOfficialTicketAsync(db, now.AddHours(-2), now.AddHours(-1));

        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            AiScore = 6.5m,
            FinalScore = 6.5m,
            GradingStatus = "ai_graded",
            RequiresPronunciationReview = true,
            SubmittedAt = now.AddHours(-1)
        };
        db.ExamQuestionSubmissions.Add(sub);
        await db.SaveChangesAsync();

        var overrideHandler = new OverrideExamScoreCommandHandler(db);
        // Bước 1: Còn từ chưa duyệt -> ghi đè toàn vé bị chặn theo quy tắc PR #101
        var blockedWhole = await overrideHandler.Handle(
            new OverrideExamScoreCommand(
                seed.Examiner.Id,
                seed.Ticket.Id,
                8.0m,
                "Giám khảo thử ghi đè toàn vé khi chưa xác nhận phát âm từng từ."),
            CancellationToken.None);
        blockedWhole.IsSuccess.Should().BeFalse();
        blockedWhole.Error.Should().Contain("UNPROCESSABLE");

        // Bước 2: Duyệt theo SubmissionId -> gỡ cờ RequiresPronunciationReview và cho phép khóa vé
        var reviewedItem = await overrideHandler.Handle(
            new OverrideExamScoreCommand(
                seed.Examiner.Id,
                seed.Ticket.Id,
                8.0m,
                "Giám khảo đã nghe và xác nhận phát âm từ đạt yêu cầu.",
                SubmissionId: sub.Id),
            CancellationToken.None);
        reviewedItem.IsSuccess.Should().BeTrue(reviewedItem.Error);

        var updatedSub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == sub.Id);
        updatedSub.RequiresPronunciationReview.Should().BeFalse();
        updatedSub.FinalScore.Should().Be(8.0m);

        var lockHandler = new LockExamTicketCommandHandler(db);
        var lockResult = await lockHandler.Handle(new LockExamTicketCommand(seed.Examiner.Id, seed.Ticket.Id), CancellationToken.None);
        lockResult.IsSuccess.Should().BeTrue(lockResult.Error);
    }

    [Fact]
    public async Task OneWayLockInterceptor_BlocksRecordingTakeMutations_AndNewPendingDeletionForLockedTicket_AllowsCleanupRemoval()
    {
        var dbName = $"LockTake_{Guid.NewGuid():N}";
        Guid ticketId;
        Guid submissionId;
        Guid shiftId;
        string keepKey;
        string extraKey;
        Guid existingDeletionId;

        await using (var setupDb = CreateDbContext(withLockInterceptor: false, dbName: dbName))
        {
            var now = DateTime.UtcNow;
            var seed = await SeedOfficialTicketAsync(
                setupDb, now.AddHours(-2), now.AddHours(-1),
                ticketStatus: ExamTicketStatus.Locked, isLocked: true);
            ticketId = seed.Ticket.Id;
            shiftId = seed.Shift.Id;
            keepKey = $"official-exams/{shiftId:D}/{ticketId:D}/01_SE180001_Q01_F0.webm";
            extraKey = $"official-exams/{shiftId:D}/{ticketId:D}/01_SE180001_Q01_F0_R2_abc.webm";

            var sub = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticketId,
                ExamQuestionId = seed.Question.Id,
                AudioObjectKey = keepKey,
                AudioHashSha256 = new string('a', 64),
                AudioVerifiedAt = now.AddMinutes(-30),
                SelectedTakeNumber = 1,
                RecordingCount = 1,
                GradingStatus = "audited",
                FinalScore = 8.0m,
                SubmittedAt = now.AddMinutes(-30)
            };
            submissionId = sub.Id;
            setupDb.ExamQuestionSubmissions.Add(sub);
            setupDb.Set<RecordingTake>().Add(RecordingTake.Capture(sub));
            var existingDeletion = new PendingRecordingDeletion
            {
                Id = Guid.NewGuid(),
                ObjectKey = extraKey,
                DeleteAfterUtc = now.AddMinutes(-1)
            };
            existingDeletionId = existingDeletion.Id;
            setupDb.PendingRecordingDeletions.Add(existingDeletion);
            await setupDb.SaveChangesAsync();
        }

        // 1. Thêm RecordingTake mới vào submission của vé đã khóa phải bị chặn
        await using (var dbAddTake = CreateDbContext(withLockInterceptor: true, dbName: dbName))
        {
            dbAddTake.Set<RecordingTake>().Add(new RecordingTake
            {
                SubmissionId = submissionId,
                TakeNumber = 2,
                ObjectKey = $"official-exams/{shiftId:D}/{ticketId:D}/tamper.webm",
                Hash = new string('b', 64),
                VerifiedAt = DateTime.UtcNow
            });
            var act = () => dbAddTake.SaveChangesAsync();
            await act.Should().ThrowAsync<OneWayLockException>();
        }

        // 2. Xóa RecordingTake của vé đã khóa phải bị chặn
        await using (var dbDeleteTake = CreateDbContext(withLockInterceptor: true, dbName: dbName))
        {
            var take = await dbDeleteTake.Set<RecordingTake>().SingleAsync(t => t.SubmissionId == submissionId && t.TakeNumber == 1);
            dbDeleteTake.Set<RecordingTake>().Remove(take);
            var act = () => dbDeleteTake.SaveChangesAsync();
            await act.Should().ThrowAsync<OneWayLockException>();
        }

        // 3. Xếp mới PendingRecordingDeletion cho key thuộc vé đã khóa phải bị chặn
        await using (var dbAddDeletion = CreateDbContext(withLockInterceptor: true, dbName: dbName))
        {
            dbAddDeletion.PendingRecordingDeletions.Add(new PendingRecordingDeletion
            {
                ObjectKey = keepKey,
                DeleteAfterUtc = DateTime.UtcNow
            });
            var act = () => dbAddDeletion.SaveChangesAsync();
            await act.Should().ThrowAsync<OneWayLockException>();
        }

        // 3b. Sửa PendingRecordingDeletion.ObjectKey sang key của vé đã khóa phải bị chặn
        await using (var dbModifyDeletionKey = CreateDbContext(withLockInterceptor: true, dbName: dbName))
        {
            var queued = await dbModifyDeletionKey.PendingRecordingDeletions.SingleAsync(p => p.Id == existingDeletionId);
            queued.ObjectKey = keepKey;
            var act = () => dbModifyDeletionKey.SaveChangesAsync();
            await act.Should().ThrowAsync<OneWayLockException>();
        }

        // 4. Luồng hợp lệ: RecordingCleanupWorker xóa dòng PendingRecordingDeletion đã xếp từ trước khi khóa vẫn phải đi qua
        await using (var dbCleanup = CreateDbContext(withLockInterceptor: true, dbName: dbName))
        {
            var storage = new RecordingStubStorageService();
            var worker = new RecordingCleanupWorker(
                new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
                NullLogger<RecordingCleanupWorker>.Instance);
            await worker.CollectAsync(dbCleanup, storage, DateTime.UtcNow, CancellationToken.None);

            storage.DeletedKeys.Should().ContainSingle().Which.Should().Be(extraKey);
            (await dbCleanup.PendingRecordingDeletions.AnyAsync(p => p.Id == existingDeletionId)).Should().BeFalse();
        }
    }

    [Fact]
    public async Task LockExamTicket_And_SuspendExamTicket_SealPendingRecordingTakes_WithInterceptor()
    {
        await using var db = CreateDbContext(withLockInterceptor: true);
        var now = DateTime.UtcNow;
        var seed = await SeedOfficialTicketAsync(db, now.AddHours(-2), now.AddHours(-1));

        var keepKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/keep.webm";
        var discardKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/discard.webm";
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            AudioObjectKey = keepKey,
            AudioHashSha256 = new string('c', 64),
            AudioVerifiedAt = now.AddHours(-1),
            RecordingCount = 2,
            SelectedTakeNumber = 1,
            RecordingFinalized = false,
            AiScore = 7.5m,
            FinalScore = 7.5m,
            GradingStatus = "ai_graded",
            SubmittedAt = now.AddHours(-1)
        };
        sub.RecordingTakes.Add(new RecordingTake
        {
            SubmissionId = sub.Id,
            TakeNumber = 1,
            ObjectKey = keepKey,
            Hash = new string('c', 64),
            VerifiedAt = now.AddHours(-1)
        });
        sub.RecordingTakes.Add(new RecordingTake
        {
            SubmissionId = sub.Id,
            TakeNumber = 2,
            ObjectKey = discardKey,
            Hash = new string('d', 64),
            VerifiedAt = now.AddHours(-1)
        });
        db.ExamQuestionSubmissions.Add(sub);
        await db.SaveChangesAsync();

        var lockHandler = new LockExamTicketCommandHandler(db);
        var result = await lockHandler.Handle(new LockExamTicketCommand(seed.Examiner.Id, seed.Ticket.Id), CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);

        var sealedSub = await db.ExamQuestionSubmissions.Include(s => s.RecordingTakes).SingleAsync(s => s.Id == sub.Id);
        sealedSub.RecordingFinalized.Should().BeTrue();
        sealedSub.RecordingTakes.Should().BeEmpty();
        (await db.PendingRecordingDeletions.Select(p => p.ObjectKey).ToListAsync()).Should().Contain(discardKey);
        (await db.PendingRecordingDeletions.Select(p => p.ObjectKey).ToListAsync()).Should().NotContain(keepKey);

        // Kiểm chứng cả SuspendExamTicket niêm phong recording takes
        var student2 = new User { Id = Guid.NewGuid(), Email = $"sv2.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE180002", Role = UserRole.Student, IsActive = true };
        var ticket2 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = seed.Shift.Id,
            StudentId = student2.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Locked,
            IsLocked = false,
            SubmittedAt = now.AddMinutes(-5)
        };
        var keep2 = $"official-exams/{seed.Shift.Id:D}/{ticket2.Id:D}/keep2.webm";
        var discard2 = $"official-exams/{seed.Shift.Id:D}/{ticket2.Id:D}/discard2.webm";
        var sub2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket2.Id,
            ExamQuestionId = seed.Question.Id,
            AudioObjectKey = keep2,
            AudioHashSha256 = new string('e', 64),
            AudioVerifiedAt = now.AddMinutes(-5),
            RecordingCount = 2,
            SelectedTakeNumber = 1,
            RecordingFinalized = false,
            RequiresPronunciationReview = true,
            GradingStatus = "pending",
            SubmittedAt = now.AddMinutes(-5)
        };
        sub2.RecordingTakes.Add(new RecordingTake
        {
            SubmissionId = sub2.Id,
            TakeNumber = 1,
            ObjectKey = keep2,
            Hash = new string('e', 64),
            VerifiedAt = now.AddMinutes(-5)
        });
        sub2.RecordingTakes.Add(new RecordingTake
        {
            SubmissionId = sub2.Id,
            TakeNumber = 2,
            ObjectKey = discard2,
            Hash = new string('f', 64),
            VerifiedAt = now.AddMinutes(-5)
        });
        db.Users.Add(student2);
        db.StudentExamTickets.Add(ticket2);
        db.ExamQuestionSubmissions.Add(sub2);
        await db.SaveChangesAsync();

        var suspendResult = await new SuspendExamTicketCommandHandler(db).Handle(
            new SuspendExamTicketCommand(seed.Officer.Id, ticket2.Id, "Đình chỉ do chuyển cửa sổ quá quy định."),
            CancellationToken.None);
        suspendResult.IsSuccess.Should().BeTrue(suspendResult.Error);

        var sealedSub2 = await db.ExamQuestionSubmissions.Include(s => s.RecordingTakes).SingleAsync(s => s.Id == sub2.Id);
        sealedSub2.RecordingFinalized.Should().BeTrue();
        sealedSub2.RequiresPronunciationReview.Should().BeFalse();
        sealedSub2.RecordingTakes.Should().BeEmpty();
        (await db.PendingRecordingDeletions.Select(p => p.ObjectKey).ToListAsync()).Should().Contain(discard2);
    }

    [Fact]
    public async Task ShiftClose_ViolationLockedTicket_ClosesOpenSectionsSlots_AndSealsPendingRecordings()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var seed = await SeedOfficialTicketAsync(
            db,
            startUtc: now.AddHours(-2),
            endUtc: now.AddMinutes(-10),
            shiftStatus: ExamShiftWindow.InProgress,
            ticketStatus: ExamTicketStatus.Locked,
            isLocked: false);

        var sectionState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 600,
            StartedAt = now.AddHours(-2),
            DeadlineUtc = now.AddMinutes(-10)
        };
        var slotState = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            SectionStateId = sectionState.Id,
            SlotId = Guid.NewGuid(),
            SlotOrderInSection = 1,
            Status = TicketSlotStatus.InProgress,
            AllocatedSeconds = 300,
            StartedAt = now.AddHours(-2),
            DeadlineUtc = now.AddMinutes(-10)
        };
        var keepKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/keep.webm";
        var extraKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/extra.webm";
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            AudioObjectKey = keepKey,
            AudioHashSha256 = new string('1', 64),
            AudioVerifiedAt = now.AddMinutes(-20),
            RecordingCount = 2,
            SelectedTakeNumber = 1,
            RecordingFinalized = false,
            GradingStatus = "pending",
            SubmittedAt = now.AddMinutes(-20)
        };
        sub.RecordingTakes.Add(new RecordingTake
        {
            SubmissionId = sub.Id,
            TakeNumber = 1,
            ObjectKey = keepKey,
            Hash = new string('1', 64),
            VerifiedAt = now.AddMinutes(-20)
        });
        sub.RecordingTakes.Add(new RecordingTake
        {
            SubmissionId = sub.Id,
            TakeNumber = 2,
            ObjectKey = extraKey,
            Hash = new string('2', 64),
            VerifiedAt = now.AddMinutes(-20)
        });
        var deferredJob = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = sub.Id,
            WaitForSectionStateId = sectionState.Id,
            Status = "pending",
            NextAttemptAt = now.AddMinutes(-20),
            CreatedAt = now.AddMinutes(-20),
            UpdatedAt = now.AddMinutes(-20)
        };
        db.TicketSectionStates.Add(sectionState);
        db.TicketSlotStates.Add(slotState);
        db.ExamQuestionSubmissions.Add(sub);
        db.GradingJobs.Add(deferredJob);
        await db.SaveChangesAsync();

        var closeHandler = new CloseDueOfficialShiftsCommandHandler(db, new FixedTimeProvider(now));
        var closedCount = await closeHandler.Handle(new CloseDueOfficialShiftsCommand(), CancellationToken.None);
        closedCount.Should().Be(1);

        var reloadedSection = await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.Id == sectionState.Id);
        reloadedSection.Status.Should().Be(TicketSectionStatus.Completed);
        reloadedSection.CompletionReason.Should().Be(SectionCompletionReason.TicketLocked);

        var reloadedSlot = await db.TicketSlotStates.AsNoTracking().SingleAsync(s => s.Id == slotState.Id);
        reloadedSlot.Status.Should().Be(TicketSlotStatus.Completed);
        reloadedSlot.CompletionReason.Should().Be(SlotCompletionReason.TicketLocked);

        var reloadedSub = await db.ExamQuestionSubmissions.Include(s => s.RecordingTakes).SingleAsync(s => s.Id == sub.Id);
        reloadedSub.RecordingFinalized.Should().BeTrue();
        reloadedSub.RecordingTakes.Should().BeEmpty();
        (await db.PendingRecordingDeletions.Select(p => p.ObjectKey).ToListAsync()).Should().Contain(extraKey);
    }

    [Fact]
    public async Task RecordingCleanupWorker_SkipsReferencedKeys_AndAppliesExponentialBackoffWithCapOnFailure()
    {
        await using var db = CreateDbContext();
        var now = new DateTime(2026, 12, 19, 10, 0, 0, DateTimeKind.Utc);
        var seed = await SeedOfficialTicketAsync(db, now.AddHours(-2), now.AddHours(-1));

        var activeSubKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/active-sub.webm";
        var activeTakeKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/active-take.webm";
        var orphanKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/orphan.webm";
        var failingKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/failing.webm";

        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            AudioObjectKey = activeSubKey,
            AudioHashSha256 = new string('a', 64),
            AudioVerifiedAt = now.AddMinutes(-30),
            SubmittedAt = now.AddMinutes(-30)
        };
        sub.RecordingTakes.Add(new RecordingTake
        {
            SubmissionId = sub.Id,
            TakeNumber = 2,
            ObjectKey = activeTakeKey,
            Hash = new string('b', 64),
            VerifiedAt = now.AddMinutes(-25)
        });
        db.ExamQuestionSubmissions.Add(sub);

        var failingItem = new PendingRecordingDeletion { Id = Guid.NewGuid(), ObjectKey = failingKey, DeleteAfterUtc = now.AddSeconds(-5) };
        db.PendingRecordingDeletions.AddRange(
            new PendingRecordingDeletion { ObjectKey = activeSubKey, DeleteAfterUtc = now.AddSeconds(-5) },
            new PendingRecordingDeletion { ObjectKey = activeTakeKey, DeleteAfterUtc = now.AddSeconds(-5) },
            new PendingRecordingDeletion { ObjectKey = orphanKey, DeleteAfterUtc = now.AddSeconds(-5) },
            failingItem);
        await db.SaveChangesAsync();

        var storage = new RecordingStubStorageService
        {
            ShouldThrowOnDelete = key => key == failingKey
        };
        var worker = new RecordingCleanupWorker(
            new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
            NullLogger<RecordingCleanupWorker>.Instance);

        await worker.CollectAsync(db, storage, now, CancellationToken.None);

        storage.DeletedKeys.Should().Equal(orphanKey);
        var remaining = await db.PendingRecordingDeletions.ToListAsync();
        remaining.Should().ContainSingle(x => x.Id == failingItem.Id);
        // Lần lỗi 1 -> trễ 1 phút
        remaining[0].DeleteAfterUtc.Should().Be(now.AddMinutes(1));

        // Gọi lặp đúng theo nhịp PeriodicTimer (now = DeleteAfterUtc + 5s): backoff phải tăng 2m, 4m, 8m... trần 6h và dừng sau MaxRetryAttempts
        var expectedDelays = new[]
        {
            TimeSpan.FromMinutes(2),
            TimeSpan.FromMinutes(4),
            TimeSpan.FromMinutes(8),
            TimeSpan.FromMinutes(16),
            TimeSpan.FromMinutes(32),
            TimeSpan.FromMinutes(64),
            TimeSpan.FromMinutes(128),
            TimeSpan.FromMinutes(256),
            RecordingCleanupWorker.MaximumRetryDelay
        };

        var currentDue = remaining[0].DeleteAfterUtc;
        for (var i = 0; i < expectedDelays.Length; i++)
        {
            var tickNow = currentDue.AddSeconds(5);
            await worker.CollectAsync(db, storage, tickNow, CancellationToken.None);
            var reloaded = await db.PendingRecordingDeletions.AsNoTracking().SingleOrDefaultAsync(x => x.Id == failingItem.Id);
            if (i < expectedDelays.Length - 1)
            {
                reloaded.Should().NotBeNull($"lần lỗi thứ {i + 2} vẫn dưới trần {RecordingCleanupWorker.MaxRetryAttempts}");
                reloaded!.DeleteAfterUtc.Should().Be(tickNow.Add(expectedDelays[i]));
                currentDue = reloaded.DeleteAfterUtc;
            }
            else
            {
                // Lần lỗi thứ MaxRetryAttempts (10): giữ lại dòng DB để bảo toàn dấu vết orphan nhưng đỗ sang chu kỳ 24h
                reloaded.Should().NotBeNull("vượt trần phải giữ dòng DB để không mất dấu vết file orphan");
                reloaded!.DeleteAfterUtc.Should().Be(tickNow.Add(RecordingCleanupWorker.ExhaustedRetryCooldown));
            }
        }

        // Kiểm chứng hàm tính backoff chạm trần 6 giờ
        RecordingCleanupWorker.ComputeRetryDelay(1).Should().Be(TimeSpan.FromMinutes(1));
        RecordingCleanupWorker.ComputeRetryDelay(10).Should().Be(RecordingCleanupWorker.MaximumRetryDelay);
    }

    [Fact]
    public async Task GetLecturerDashboard_IsPublished_IsFalseWhenOnlyLocked_TrueOnlyWhenActuallyPublished()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var seed = await SeedOfficialTicketAsync(
            db, now.AddHours(-3), now.AddHours(-2),
            ticketStatus: ExamTicketStatus.Locked, isLocked: true);

        var dashboardHandler = new GetLecturerDashboardQueryHandler(db);
        var beforePublish = await dashboardHandler.Handle(new GetLecturerDashboardQuery(seed.Examiner.Id), CancellationToken.None);
        beforePublish.IsSuccess.Should().BeTrue(beforePublish.Error);
        beforePublish.Value.ShiftsPendingAudit.Should().ContainSingle(s => s.ShiftId == seed.Shift.Id)
            .Which.IsPublished.Should().BeFalse("vé mới khóa điểm hậu kiểm (LOCKED + IsLocked) chưa được Khảo thí công bố");

        // Sau khi công bố thật (PUBLISHED + GradesPublishedAt)
        var ticketToPublish = await db.StudentExamTickets.SingleAsync(t => t.Id == seed.Ticket.Id);
        ticketToPublish.Status = ExamTicketStatus.Published;
        ticketToPublish.GradesPublishedAt = now;
        ticketToPublish.StudentAcknowledgementStatus = "PENDING";
        await db.SaveChangesAsync();

        var afterPublish = await dashboardHandler.Handle(new GetLecturerDashboardQuery(seed.Examiner.Id), CancellationToken.None);
        afterPublish.IsSuccess.Should().BeTrue(afterPublish.Error);
        afterPublish.Value.ShiftsPendingAudit.Should().ContainSingle(s => s.ShiftId == seed.Shift.Id)
            .Which.IsPublished.Should().BeTrue();
    }

    [Fact]
    public async Task UpdateExamShift_UniquePerStudent_CountsOfficialCandidatesWhenValidatingSetDemand()
    {
        await using var db = CreateDbContext();
        var start1 = DateTime.UtcNow.AddHours(2);
        var end1 = start1.AddHours(1);
        var seed = await SeedOfficialTicketAsync(
            db, start1, end1,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent,
            isExamPublished: false);

        // Xóa vé tự seed để mô phỏng trạng thái chưa phân bổ vé (assigned = 0), chỉ có danh sách ứng viên dự thi
        db.StudentExamTickets.Remove(seed.Ticket);

        // Hai phòng đang chạy CÙNG khung giờ [start1..end1], mỗi phòng 24 ghế, kỳ thi có 30 ứng viên:
        // - Cùng khung giờ: 2 phòng song song chia đều 15 + 15 -> chỉ cần 15 bộ đề.
        // - Khi dời Phòng 2 sang khung giờ riêng [start2..end2]: ca 1 nhận 24 SV + ca 2 nhận 6 SV -> cần 24 + 6 = 30 bộ đề.
        // Nếu RequiredSetCount = 24, dời khung giờ phải bị chặn 422 UNPROCESSABLE dựa trên candidateCount = 30 (không dùng 0).
        seed.Session.RequiredSetCount = 24;
        var shift2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = seed.Session.Id,
            ShiftName = "Ca 1 - Phòng 2",
            RoomLab = "Lab 302",
            MaxSeats = 24,
            OriginalStartTime = start1,
            OriginalEndTime = end1,
            StartTime = start1,
            EndTime = end1,
            ProctorUserId = seed.Proctor.Id,
            ExaminerUserId = seed.Examiner.Id,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = false
        };
        db.RealExamSessionShifts.Add(shift2);
        for (var i = 0; i < 30; i++)
        {
            db.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = seed.Session.Id,
                StudentId = Guid.NewGuid(),
                ImportedBy = seed.Officer.Id
            });
        }
        await db.SaveChangesAsync();

        var updateHandler = new UpdateExamShiftCommandHandler(db);
        var start2 = end1.AddHours(1);
        var result = await updateHandler.Handle(
            new UpdateExamShiftCommand(
                seed.Officer.Id,
                UserRole.ExaminationOfficer,
                shift2.Id,
                shift2.ShiftName,
                shift2.RoomLab,
                start2,
                start2.AddHours(1),
                seed.Proctor.Id,
                seed.Examiner.Id),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("UNPROCESSABLE:");
        result.Error.Should().Contain("30");
    }

    [Fact]
    public async Task OpenExamShift_UniquePerStudent_RejectsNewSlotWhenRequiredSetCountInsufficient()
    {
        await using var db = CreateDbContext();
        var start1 = DateTime.UtcNow.AddHours(2);
        var end1 = start1.AddHours(1);
        var seed = await SeedOfficialTicketAsync(
            db, start1, end1,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent);

        // Kỳ thi có 26 thí sinh (24 ghế ở ca 1 + 2 thí sinh ở ca 2 -> cần 26 bộ đề cho 2 ca riêng biệt) nhưng chỉ yêu cầu 24 bộ đề
        seed.Session.RequiredSetCount = 24;
        for (var i = 0; i < 26; i++)
        {
            db.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = seed.Session.Id,
                StudentId = Guid.NewGuid(),
                ImportedBy = seed.Officer.Id
            });
        }
        await db.SaveChangesAsync();

        var openHandler = new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator());
        var start2 = end1.AddHours(1);
        var result = await openHandler.Handle(
            new OpenExamShiftCommand(
                seed.Officer.Id,
                seed.Session.Id,
                "Ca 2",
                "Lab 302",
                start2,
                start2.AddHours(1),
                seed.Proctor.Id,
                seed.Examiner.Id,
                MaxSeats: 24),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("UNIQUE_PER_STUDENT");
    }

    [Fact]
    public async Task UpdateRequest_AllowsIncreasingSetCount_AfterAllHandedOverSetsAreRevoked()
    {
        await using var db = CreateDbContext();
        var start1 = DateTime.UtcNow.AddDays(5);
        var end1 = start1.AddHours(1);
        var seed = await SeedOfficialTicketAsync(
            db, start1, end1,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent,
            isExamPublished: false);

        seed.Shift.MaxSeats = 25;
        seed.Session.Status = "scheduled";
        seed.Session.RequiredSetCount = 24;
        seed.Session.PreparationRequestedAt = DateTime.UtcNow.AddDays(-1);
        seed.Session.PreparationDeadline = DateTime.UtcNow.AddDays(3);
        seed.Session.HandedOverAt = null;

        var activeSet1 = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = seed.Session.Id,
            SemesterId = seed.Session.SemesterId,
            CourseId = seed.Session.CourseId,
            ExamSetId = Guid.NewGuid(),
            StructureId = Guid.NewGuid(),
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = seed.Examiner.Id,
            HandedOverAt = DateTime.UtcNow.AddHours(-2),
            RevokedAt = null
        };
        var activeSet2 = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = seed.Session.Id,
            SemesterId = seed.Session.SemesterId,
            CourseId = seed.Session.CourseId,
            ExamSetId = Guid.NewGuid(),
            StructureId = Guid.NewGuid(),
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = seed.Examiner.Id,
            HandedOverAt = DateTime.UtcNow.AddHours(-2),
            RevokedAt = null
        };
        db.OfficialExamSessionSets.AddRange(activeSet1, activeSet2);
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        var updateCmd = new ExamPreparationCommand(
            seed.Session.Id,
            seed.Officer.Id,
            UserRole.ExaminationOfficer,
            PreparationAction.UpdateRequest,
            Request: new(25, seed.Session.PreparationDeadline.Value));

        // Partial revoke (1 revoked, 1 still active) must still block count update
        activeSet1.RevokedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        var blocked = await workflow.Handle(updateCmd, CancellationToken.None);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().StartWith("CONFLICT:");

        // Once all handed-over sets are revoked and HandedOverAt is cleared, EO can adjust RequiredSetCount to 25
        activeSet2.RevokedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        var allowed = await workflow.Handle(updateCmd, CancellationToken.None);
        allowed.IsSuccess.Should().BeTrue(allowed.Error);
        seed.Session.RequiredSetCount.Should().Be(25);
    }

    [Fact]
    public async Task RequestPreparation_UniquePerStudent_RejectsCountBelowCandidateDemand()
    {
        await using var db = CreateDbContext();
        var start1 = DateTime.UtcNow.AddDays(5);
        var end1 = start1.AddHours(1);
        var seed = await SeedOfficialTicketAsync(
            db, start1, end1,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent,
            isExamPublished: false);

        db.StudentExamTickets.Remove(seed.Ticket);
        seed.Session.Status = "scheduled";
        seed.Shift.MaxSeats = 25;
        seed.Session.RequiredSetCount = null;
        seed.Session.PreparationRequestedAt = null;
        for (var i = 0; i < 25; i++)
        {
            db.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = seed.Session.Id,
                StudentId = Guid.NewGuid(),
                ImportedBy = seed.Officer.Id
            });
        }
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        var deadline = DateTime.UtcNow.AddDays(3);

        var tooLow = await workflow.Handle(
            new ExamPreparationCommand(
                seed.Session.Id,
                seed.Officer.Id,
                UserRole.ExaminationOfficer,
                PreparationAction.Request,
                Request: new(24, deadline)),
            CancellationToken.None);
        tooLow.IsSuccess.Should().BeFalse();
        tooLow.Error.Should().StartWith("VALIDATION:");
        tooLow.Error.Should().Contain("25");

        var sufficient = await workflow.Handle(
            new ExamPreparationCommand(
                seed.Session.Id,
                seed.Officer.Id,
                UserRole.ExaminationOfficer,
                PreparationAction.Request,
                Request: new(25, deadline)),
            CancellationToken.None);
        sufficient.IsSuccess.Should().BeTrue(sufficient.Error);
    }

    [Fact]
    public async Task BatchOpenExamShifts_UniquePerStudent_RejectsNewSlotWhenRequiredSetCountInsufficient()
    {
        await using var db = CreateDbContext();
        var start1 = DateTime.UtcNow.AddHours(2);
        var end1 = start1.AddHours(1);
        var seed = await SeedOfficialTicketAsync(
            db, start1, end1,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent,
            isExamPublished: false);

        seed.Session.RequiredSetCount = 24;
        for (var i = 0; i < 26; i++)
        {
            db.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = seed.Session.Id,
                StudentId = Guid.NewGuid(),
                ImportedBy = seed.Officer.Id
            });
        }
        await db.SaveChangesAsync();

        var batchHandler = new BatchOpenExamShiftsCommandHandler(db);
        var start2 = end1.AddHours(1);
        var result = await batchHandler.Handle(
            new BatchOpenExamShiftsCommand(
                seed.Officer.Id,
                seed.Session.Id,
                "Ca 2",
                start2,
                start2.AddHours(1),
                [
                    new BatchOpenExamShiftRoomDto
                    {
                        RoomLab = "Lab 303",
                        MaxSeats = 24,
                        ProctorUserId = seed.Proctor.Id,
                        ExaminerUserId = seed.Examiner.Id
                    }
                ]),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:");
        result.Error.Should().Contain("UNIQUE_PER_STUDENT");
    }

    [Fact]
    public async Task UpdateExamShift_UniquePerStudent_RejectsCapacityIncreaseExceedingRequiredSetCount()
    {
        await using var db = CreateDbContext();
        var start1 = DateTime.UtcNow.AddHours(2);
        var end1 = start1.AddHours(1);
        var seed = await SeedOfficialTicketAsync(
            db, start1, end1,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent,
            isExamPublished: false);

        db.StudentExamTickets.Remove(seed.Ticket);
        seed.Shift.MaxSeats = 24;
        seed.Session.RequiredSetCount = 24;
        for (var i = 0; i < 25; i++)
        {
            db.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = seed.Session.Id,
                StudentId = Guid.NewGuid(),
                ImportedBy = seed.Officer.Id
            });
        }
        await db.SaveChangesAsync();

        var updateHandler = new UpdateExamShiftCommandHandler(db);
        var result = await updateHandler.Handle(
            new UpdateExamShiftCommand(
                seed.Officer.Id,
                UserRole.ExaminationOfficer,
                seed.Shift.Id,
                seed.Shift.ShiftName,
                seed.Shift.RoomLab,
                start1,
                end1,
                seed.Proctor.Id,
                seed.Examiner.Id,
                MaxSeats: 25),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("UNPROCESSABLE:");
        result.Error.Should().Contain("25");
    }

    [Fact]
    public async Task UpdateExamShift_UniquePerStudent_RejectsCapacityDecreaseWhenOverflowingRequiredSetCount_AndPreservesOriginalSlot()
    {
        await using var db = CreateDbContext();
        var originalStart = DateTime.UtcNow.AddHours(2);
        var originalEnd = originalStart.AddHours(1);
        var extendedEnd = originalEnd.AddMinutes(15);
        var seed = await SeedOfficialTicketAsync(
            db, originalStart, extendedEnd,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent,
            isExamPublished: false);

        db.StudentExamTickets.Remove(seed.Ticket);
        seed.Shift.MaxSeats = 24;
        seed.Shift.OriginalStartTime = originalStart;
        seed.Shift.OriginalEndTime = originalEnd;
        seed.Session.RequiredSetCount = 12;

        // 2 rooms in the same original slot [24, 24] with 24 candidates -> balanced 12 + 12 (Suggested = 12).
        var proctor2 = new User { Id = Guid.NewGuid(), Email = "proctor2@test.local", FullName = "Giám thị 2", Role = UserRole.Proctor, IsActive = true };
        var examiner2 = new User { Id = Guid.NewGuid(), Email = "examiner2@test.local", FullName = "Giám khảo 2", Role = UserRole.Lecturer, IsActive = true };
        db.Users.AddRange(proctor2, examiner2);
        var room2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = seed.Session.Id,
            ShiftName = "Ca 1 - Phòng 2",
            RoomLab = "Lab 304",
            MaxSeats = 24,
            OriginalStartTime = originalStart,
            OriginalEndTime = originalEnd,
            StartTime = originalStart,
            EndTime = extendedEnd,
            ProctorUserId = proctor2.Id,
            ExaminerUserId = examiner2.Id,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = false
        };
        db.RealExamSessionShifts.Add(room2);
        for (var i = 0; i < 24; i++)
        {
            db.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = seed.Session.Id,
                StudentId = Guid.NewGuid(),
                ImportedBy = seed.Officer.Id
            });
        }
        await db.SaveChangesAsync();

        var updateHandler = new UpdateExamShiftCommandHandler(db);

        // Shrinking room2 from 24 -> 4 pushes 20 students into room1 -> needs 20 > 12 sets -> rejected 422
        var shrunkTooMuch = await updateHandler.Handle(
            new UpdateExamShiftCommand(
                seed.Officer.Id,
                UserRole.ExaminationOfficer,
                room2.Id,
                room2.ShiftName,
                room2.RoomLab,
                originalStart,
                extendedEnd,
                proctor2.Id,
                examiner2.Id,
                MaxSeats: 4),
            CancellationToken.None);

        shrunkTooMuch.IsSuccess.Should().BeFalse();
        shrunkTooMuch.Error.Should().StartWith("UNPROCESSABLE:");
        shrunkTooMuch.Error.Should().Contain("20");

        // Shrinking room2 from 24 -> 12 still balances 12 + 12 <= 12 sets -> allowed, and preserves OriginalEndTime
        var validShrink = await updateHandler.Handle(
            new UpdateExamShiftCommand(
                seed.Officer.Id,
                UserRole.ExaminationOfficer,
                room2.Id,
                room2.ShiftName,
                room2.RoomLab,
                originalStart,
                extendedEnd,
                proctor2.Id,
                examiner2.Id,
                MaxSeats: 12),
            CancellationToken.None);

        validShrink.IsSuccess.Should().BeTrue(validShrink.Error);
        room2.MaxSeats.Should().Be(12);
        room2.OriginalStartTime.Should().Be(originalStart);
        room2.OriginalEndTime.Should().Be(originalEnd);
    }

    [Fact]
    public async Task RequestAndUpdatePreparation_EnforcesUpperBound_SharedPerShiftLockedToShiftCount_AndUniquePerStudentCappedBySlotPeakCapacity()
    {
        await using var db = CreateDbContext();
        var start1 = DateTime.UtcNow.AddDays(5);
        var end1 = start1.AddHours(1);
        var entSeed = await SeedOfficialTicketAsync(
            db, start1, end1,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.SharedPerShift,
            isExamPublished: false);

        entSeed.Session.Status = "scheduled";
        entSeed.Session.RequiredSetCount = null;
        entSeed.Session.PreparationRequestedAt = null;
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        var deadline = DateTime.UtcNow.AddDays(3);

        // ENT104 (SHARED_PER_SHIFT, 1 shift): requesting 25 sets must be rejected, only 1 allowed
        var entOver = await workflow.Handle(
            new ExamPreparationCommand(entSeed.Session.Id, entSeed.Officer.Id, UserRole.ExaminationOfficer,
                PreparationAction.Request, Request: new(25, deadline)),
            CancellationToken.None);
        entOver.IsSuccess.Should().BeFalse();
        entOver.Error.Should().StartWith("VALIDATION:");
        entOver.Error.Should().Contain("SHARED_PER_SHIFT");

        var entExact = await workflow.Handle(
            new ExamPreparationCommand(entSeed.Session.Id, entSeed.Officer.Id, UserRole.ExaminationOfficer,
                PreparationAction.Request, Request: new(1, deadline)),
            CancellationToken.None);
        entExact.IsSuccess.Should().BeTrue(entExact.Error);

        var entUpdateOver = await workflow.Handle(
            new ExamPreparationCommand(entSeed.Session.Id, entSeed.Officer.Id, UserRole.ExaminationOfficer,
                PreparationAction.UpdateRequest, Request: new(25, deadline)),
            CancellationToken.None);
        entUpdateOver.IsSuccess.Should().BeFalse();
        entUpdateOver.Error.Should().StartWith("VALIDATION:");

        // SE (UNIQUE_PER_STUDENT): 1 shift with 2 rooms x 24 seats, 30 candidates -> min = 15, max = 24
        var seSeed = await SeedOfficialTicketAsync(
            db, start1.AddDays(1), end1.AddDays(1),
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent,
            isExamPublished: false);
        db.StudentExamTickets.Remove(seSeed.Ticket);
        seSeed.Session.Status = "scheduled";
        seSeed.Session.RequiredSetCount = null;
        seSeed.Session.PreparationRequestedAt = null;
        seSeed.Shift.MaxSeats = 24;
        db.RealExamSessionShifts.Add(new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = seSeed.Session.Id,
            ShiftName = "Ca 1 - Phòng 2",
            RoomLab = "Lab 305",
            MaxSeats = 24,
            OriginalStartTime = start1.AddDays(1),
            OriginalEndTime = end1.AddDays(1),
            StartTime = start1.AddDays(1),
            EndTime = end1.AddDays(1),
            ProctorUserId = seSeed.Proctor.Id,
            ExaminerUserId = seSeed.Examiner.Id,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = false
        });
        for (var i = 0; i < 30; i++)
        {
            db.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = seSeed.Session.Id,
                StudentId = Guid.NewGuid(),
                ImportedBy = seSeed.Officer.Id
            });
        }
        await db.SaveChangesAsync();

        var seOver = await workflow.Handle(
            new ExamPreparationCommand(seSeed.Session.Id, seSeed.Officer.Id, UserRole.ExaminationOfficer,
                PreparationAction.Request, Request: new(25, deadline)),
            CancellationToken.None);
        seOver.IsSuccess.Should().BeFalse();
        seOver.Error.Should().StartWith("VALIDATION:");
        seOver.Error.Should().Contain("24");

        var seValid = await workflow.Handle(
            new ExamPreparationCommand(seSeed.Session.Id, seSeed.Officer.Id, UserRole.ExaminationOfficer,
                PreparationAction.Request, Request: new(24, deadline)),
            CancellationToken.None);
        seValid.IsSuccess.Should().BeTrue(seValid.Error);
    }

    [Fact]
    public async Task UpdateExamShift_AllowsMetadataOnlyEdit_OnExact45MinuteShiftWithNonZeroSeconds()
    {
        await using var db = CreateDbContext();
        var baseUtc = DateTime.UtcNow.AddHours(3);
        var startWithSeconds = new DateTime(baseUtc.Year, baseUtc.Month, baseUtc.Day, baseUtc.Hour, 0, 30, DateTimeKind.Utc);
        var endWithSeconds = startWithSeconds.AddMinutes(45);
        var seed = await SeedOfficialTicketAsync(
            db, startWithSeconds, endWithSeconds,
            shiftStatus: ExamShiftWindow.Scheduled,
            ticketStatus: ExamTicketStatus.Scheduled,
            distributionMode: ExamDistributionModes.UniquePerStudent,
            isExamPublished: false);

        var roundedStart = new DateTime(startWithSeconds.Year, startWithSeconds.Month, startWithSeconds.Day, startWithSeconds.Hour, startWithSeconds.Minute, 0, DateTimeKind.Utc);
        var roundedEnd = new DateTime(endWithSeconds.Year, endWithSeconds.Month, endWithSeconds.Day, endWithSeconds.Hour, endWithSeconds.Minute, 0, DateTimeKind.Utc);

        var handler = new UpdateExamShiftCommandHandler(db);
        var result = await handler.Handle(
            new UpdateExamShiftCommand(
                seed.Officer.Id,
                UserRole.ExaminationOfficer,
                seed.Shift.Id,
                "Ca 1 (Đã cập nhật phòng)",
                "Lab 399",
                roundedStart,
                roundedEnd,
                seed.Proctor.Id,
                seed.Examiner.Id,
                MaxSeats: 24),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        seed.Shift.RoomLab.Should().Be("Lab 399");
        seed.Shift.StartTime.Should().Be(startWithSeconds);
        seed.Shift.EndTime.Should().Be(endWithSeconds);
    }

    [Fact]
    public async Task RecoveryGate_BlocksClose_IgnoresNonInProgressPendingCount_AndBlocksForwardedOrApproved()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var seed = await SeedOfficialTicketAsync(
            db, now.AddHours(-2), now.AddHours(-1),
            shiftStatus: ExamShiftWindow.InProgress,
            ticketStatus: ExamTicketStatus.Submitted,
            isLocked: false);

        seed.Ticket.PendingAnswerCount = 3; // Vé đã Submitted nhưng còn PendingAnswerCount sót -> KHÔNG được chặn đóng ca
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(db, seed.Shift.Id, CancellationToken.None)).Should().BeFalse();

        // Sự cố SESSION_INTERRUPTED ở trạng thái FORWARDED hoặc APPROVED phải chặn đóng ca
        var forwarded = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            Kind = "SESSION_INTERRUPTED",
            Status = "FORWARDED",
            DetectedAt = now.AddMinutes(-10),
            ReportedAt = now.AddMinutes(-10)
        };
        db.ExamRecoveryIncidents.Add(forwarded);
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(db, seed.Shift.Id, CancellationToken.None)).Should().BeTrue();

        forwarded.Status = "APPROVED";
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(db, seed.Shift.Id, CancellationToken.None)).Should().BeTrue();

        forwarded.Status = "RESUMED";
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(db, seed.Shift.Id, CancellationToken.None)).Should().BeFalse();
    }

    [Fact]
    public async Task Recovery_GrantRecording_AllowsActiveResumeState_UsesCompensatedEndFor_AndGuardsNullSessionSet()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var startUtc = now.AddMinutes(-30);
        var shiftEndUtc = now.AddMinutes(-2); // Đã qua Shift.EndTime!
        var seed = await SeedOfficialTicketAsync(
            db, startUtc, shiftEndUtc,
            shiftStatus: ExamShiftWindow.InProgress,
            ticketStatus: ExamTicketStatus.InProgress,
            isLocked: false);

        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = seed.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = seed.Officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = seed.Course.Id, CreatedBy = seed.Officer.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, Difficulty = "medium", MaxPoints = 10m };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = seed.Course.Id, StructureId = structure.Id, SetCode = "SET-REC", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = seed.Session.Id, SemesterId = seed.Semester.Id, CourseId = seed.Course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = seed.Officer.Id, HandedOverAt = now.AddDays(-1) };
        var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = seed.Question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };

        const string deviceId = "BYOD-GRANT-ACTIVE-0001";
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        seed.Ticket.SessionSetId = sessionSet.Id;
        seed.Ticket.ResumeState = "ACTIVE";
        seed.Ticket.CompensatedSeconds = 300;
        seed.Ticket.ExamStartedAt = startUtc;
        seed.Ticket.ExamDeadlineUtc = shiftEndUtc.AddSeconds(300); // Còn 3 phút bù giờ hợp lệ
        seed.Ticket.DeviceId = deviceId;
        seed.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);
        seed.Ticket.LastSyncAt = now.AddSeconds(-5);

        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamSets.Add(examSet);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.ExamSetQuestions.Add(esq);
        db.TicketSectionStates.Add(new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1800,
            StartedAt = startUtc,
            DeadlineUtc = seed.Ticket.ExamDeadlineUtc
        });
        await db.SaveChangesAsync();

        var handler = new RecoveryHandler(db, new FixedTimeProvider(new DateTimeOffset(now, TimeSpan.Zero)));
        var incId = Guid.NewGuid();
        var reportRes = await handler.Handle(
            new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
                new SyncReport(0, new IncidentReport(incId, "RECORDING_INTERRUPTED", new DateTimeOffset(now, TimeSpan.Zero), seed.Question.Id, null, "cap-active-1")),
                DeviceId: deviceId, SessionToken: token),
            CancellationToken.None);
        reportRes.IsSuccess.Should().BeTrue(reportRes.Error);

        // Proctor cấp lượt thành công dù ResumeState == "ACTIVE" và now > Shift.EndTime (vì nằm trong ExamShiftWindow.EndFor(ticket))
        var grantRes = await handler.Handle(
            new RecoveryRequest(seed.Proctor.Id, incId, Decision: new("GRANT_RECORDING", "Mic bị ngắt giữa chừng")),
            CancellationToken.None);
        grantRes.IsSuccess.Should().BeTrue(grantRes.Error);

        // Vượt giới hạn proctor (>1 lần cùng câu) phải trả mã RECORDING_GRANT_LIMIT_EXCEEDED
        var inc2Id = Guid.NewGuid();
        (await handler.Handle(
            new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
                new SyncReport(0, new IncidentReport(inc2Id, "RECORDING_REFUND", new DateTimeOffset(now, TimeSpan.Zero), seed.Question.Id, null, "cap-active-2")),
                DeviceId: deviceId, SessionToken: token),
            CancellationToken.None)).IsSuccess.Should().BeTrue();
        var overQuotaRes = await handler.Handle(
            new RecoveryRequest(seed.Proctor.Id, inc2Id, Decision: new("GRANT_RECORDING", "Thử cấp lần 2")),
            CancellationToken.None);
        overQuotaRes.IsSuccess.Should().BeFalse();
        overQuotaRes.Error.Should().StartWith("RECORDING_GRANT_LIMIT_EXCEEDED:");

        // ResumeState == HOLD phải chặn report và grant recording
        seed.Ticket.ResumeState = "HOLD";
        await db.SaveChangesAsync();
        var blockedReport = await handler.Handle(
            new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
                new SyncReport(0, new IncidentReport(Guid.NewGuid(), "RECORDING_INTERRUPTED", new DateTimeOffset(now, TimeSpan.Zero), seed.Question.Id, null, "cap-hold")),
                DeviceId: deviceId, SessionToken: token),
            CancellationToken.None);
        blockedReport.Error.Should().Be("SESSION_WORKFLOW_REQUIRED");

        var blockedGrant = await handler.Handle(
            new RecoveryRequest(seed.Proctor.Id, inc2Id, Decision: new("GRANT_RECORDING", "Hold")),
            CancellationToken.None);
        blockedGrant.Error.Should().Be("FORBIDDEN");
    }

    [Fact]
    public async Task Recovery_Monitor_And_SyncTimeout_HandleMissingShift_UnsafeAuditJson_AndNullStructureSlot()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var seed = await SeedOfficialTicketAsync(
            db, now.AddMinutes(-30), now.AddMinutes(-5),
            shiftStatus: ExamShiftWindow.InProgress,
            ticketStatus: ExamTicketStatus.InProgress);

        var handler = new RecoveryHandler(db, new FixedTimeProvider(new DateTimeOffset(now, TimeSpan.Zero)));

        // Monitor: shift không tồn tại -> NOT_FOUND (404), khác proctor -> FORBIDDEN (403)
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, Guid.NewGuid()), CancellationToken.None))
            .Error.Should().Be("NOT_FOUND");
        var otherProctor = new User { Id = Guid.NewGuid(), Email = "otherpr@fpt.edu.vn", FullName = "Other", Role = UserRole.Proctor, IsActive = true };
        db.Users.Add(otherProctor);
        await db.SaveChangesAsync();
        (await handler.Handle(new RecoveryRequest(otherProctor.Id, seed.Shift.Id), CancellationToken.None))
            .Error.Should().Be("FORBIDDEN");

        // Monitor: AuditLog có NewValues rỗng/lỗi JSON không được làm văng JsonException
        var incId = Guid.NewGuid();
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = incId,
            TicketId = seed.Ticket.Id,
            Kind = "SYNC_TIMEOUT",
            Status = "OPEN",
            DetectedAt = now.AddMinutes(-1),
            ReportedAt = now.AddMinutes(-1)
        });
        db.AuditLogs.AddRange(
            new AuditLog { Id = Guid.NewGuid(), EntityName = "exam_recovery_incidents", EntityId = incId, UserId = seed.Officer.Id, Action = "LEGACY_NULL", NewValues = null, CreatedAt = now.AddSeconds(-3) },
            new AuditLog { Id = Guid.NewGuid(), EntityName = "exam_recovery_incidents", EntityId = incId, UserId = seed.Officer.Id, Action = "LEGACY_BAD", NewValues = "{bad json", CreatedAt = now.AddSeconds(-2) },
            new AuditLog { Id = Guid.NewGuid(), EntityName = "exam_recovery_incidents", EntityId = incId, UserId = seed.Officer.Id, Action = "LEGACY_EMPTY", NewValues = "   ", CreatedAt = now.AddSeconds(-1) });

        // SYNC_TIMEOUT với ExamSetQuestion chưa gắn StructureSlot (bộ đề cũ) không được ném InvalidOperationException / NRE
        var legacySet = new ExamSet { Id = Guid.NewGuid(), CourseId = seed.Course.Id, StructureId = Guid.NewGuid(), SetCode = "LEGACY-SET", Status = ExamSetStatus.Official, IsActive = true };
        var legacySessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = seed.Session.Id, SemesterId = seed.Semester.Id, CourseId = seed.Course.Id, ExamSetId = legacySet.Id, StructureId = legacySet.StructureId, SourceType = SessionSetSourceType.FromBank, HandedOverBy = seed.Officer.Id, HandedOverAt = now.AddDays(-1) };
        db.ExamSets.Add(legacySet);
        db.OfficialExamSessionSets.Add(legacySessionSet);
        db.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = legacySet.Id, ExamQuestionId = seed.Question.Id, StructureSlotId = null, OrderIndex = 1 });

        const string deviceId = "BYOD-SYNC-LEGACY-0001";
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        seed.Ticket.SessionSetId = legacySessionSet.Id;
        seed.Ticket.DeviceId = deviceId;
        seed.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);
        seed.Ticket.ExamStartedAt = now.AddMinutes(-30);
        seed.Ticket.ExamDeadlineUtc = now.AddMinutes(-5);
        db.TicketSectionStates.Add(new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.TimedOut,
            AllocatedSeconds = 1500,
            StartedAt = now.AddMinutes(-30),
            DeadlineUtc = now.AddMinutes(-5)
        });
        await db.SaveChangesAsync();

        var monitorRes = await handler.Handle(new RecoveryRequest(seed.Proctor.Id, seed.Shift.Id), CancellationToken.None);
        monitorRes.IsSuccess.Should().BeTrue(monitorRes.Error);

        var syncTimeoutRes = await handler.Handle(
            new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
                new SyncReport(1, new IncidentReport(Guid.NewGuid(), "SYNC_TIMEOUT", new DateTimeOffset(now, TimeSpan.Zero), seed.Question.Id, null, RecoveryGate.WritingHash("saved"))),
                DeviceId: deviceId, SessionToken: token),
            CancellationToken.None);
        syncTimeoutRes.IsSuccess.Should().BeTrue(syncTimeoutRes.Error);
    }

    [Theory]
    [InlineData("FORBIDDEN", 403)]
    [InlineData("NOT_FOUND", 404)]
    [InlineData("INVALID_REQUEST", 400)]
    [InlineData("INVALID_COUNT", 400)]
    [InlineData("INVALID_INCIDENT", 400)]
    [InlineData("INVALID_HASH", 400)]
    [InlineData("INVALID_QUESTION", 400)]
    [InlineData("INVALID_ITEM", 400)]
    [InlineData("INVALID_DECISION", 400)]
    [InlineData("REASON_REQUIRED", 400)]
    [InlineData("RECORDING_GRANT_LIMIT_EXCEEDED: Vượt giới hạn", 422)]
    [InlineData("UNPROCESSABLE: Không hợp lệ", 422)]
    [InlineData("INCIDENT_NOT_OPEN", 409)]
    [InlineData("EXAM_ENDED", 409)]
    [InlineData("SECTION_CLOSED", 409)]
    [InlineData("RESUME_NOT_APPROVED", 409)]
    public async Task ExamRecoveryController_MapsErrorCodesToExpectedProblemDetailsStatusCodes(string error, int expectedStatus)
    {
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<RecoveryRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Failure(error));

        var controller = new ExamRecoveryController(sender.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
                        new Claim(ClaimTypes.Role, "proctor")
                    ], "Test"))
                }
            }
        };

        var actionResult = await controller.Monitor(Guid.NewGuid(), CancellationToken.None);
        var obj = actionResult.Should().BeOfType<ObjectResult>().Subject;
        obj.StatusCode.Should().Be(expectedStatus);
        var problem = obj.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Status.Should().Be(expectedStatus);
        problem.Detail.Should().Be(error);
    }

    [Fact]
    public async Task GenerateOfficialExamFollowUp_WorkerPoll_RespectsCompensatedSectionlessDeadline()
    {
        var dbName = $"FollowUpPollComp_{Guid.NewGuid():N}";
        var now = DateTime.UtcNow;
        Guid studentId;
        Guid ticketId;
        Guid submissionId;
        string deviceId = "BYOD-POLL-COMP-00001";
        var token = OfficialExamDeviceGuard.GenerateSessionToken();

        await using (var setupDb = CreateDbContext(withLockInterceptor: false, dbName: dbName))
        {
            // Shift.EndTime đã qua 30s, nhưng vé có CompensatedSeconds = 180 -> ExamDeadlineUtc còn 3 phút -> phải trả Generated thay vì TimeExpired
            var seed = await SeedOfficialTicketAsync(
                setupDb,
                startUtc: now.AddMinutes(-30),
                endUtc: now.AddSeconds(-30),
                shiftStatus: ExamShiftWindow.InProgress,
                ticketStatus: ExamTicketStatus.InProgress);
            studentId = seed.Student.Id;
            ticketId = seed.Ticket.Id;

            var rubric = new Rubric
            {
                Id = Guid.NewGuid(),
                CourseId = seed.Course.Id,
                Name = "Rubric",
                TotalMaxScore = 10m,
                IsActive = true,
                Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Kiến thức", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
            };
            seed.Question.RubricId = rubric.Id;
            seed.Question.Rubric = rubric;

            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = seed.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = seed.Officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = seed.Course.Id, CreatedBy = seed.Officer.Id, Name = "Sectionless", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, Difficulty = "medium", MaxPoints = 10m, HasFollowUp = true, MaxFollowUpQuestions = 2 };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = seed.Course.Id, StructureId = structure.Id, SetCode = "SET-POLL", Status = ExamSetStatus.Official, IsActive = true };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = seed.Session.Id, SemesterId = seed.Semester.Id, CourseId = seed.Course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = seed.Officer.Id, HandedOverAt = now.AddDays(-1) };
            var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = seed.Question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };

            seed.Ticket.SessionSetId = sessionSet.Id;
            seed.Ticket.CompensatedSeconds = 180;
            seed.Ticket.ExamStartedAt = now.AddMinutes(-30);
            seed.Ticket.ExamDeadlineUtc = now.AddMinutes(3);
            seed.Ticket.DeviceId = deviceId;
            seed.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);

            var sub = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticketId,
                ExamQuestionId = seed.Question.Id,
                TranscriptWhisper = "Tôi trình bày về Clean Architecture.",
                GradingStatus = "pending",
                SubmittedAt = now.AddSeconds(-10)
            };
            submissionId = sub.Id;

            var job = new GradingJob
            {
                Id = Guid.NewGuid(),
                SubmissionId = submissionId,
                Status = "processing",
                LockedUntil = now.AddSeconds(30),
                CreatedAt = now.AddSeconds(-10),
                UpdatedAt = now.AddSeconds(-10)
            };

            setupDb.Rubrics.Add(rubric);
            setupDb.CourseQuestionTypes.Add(qType);
            setupDb.ExamStructures.Add(structure);
            setupDb.ExamStructureSections.Add(section);
            setupDb.ExamStructureSlots.Add(slot);
            setupDb.ExamSets.Add(examSet);
            setupDb.OfficialExamSessionSets.Add(sessionSet);
            setupDb.ExamSetQuestions.Add(esq);
            setupDb.ExamQuestionSubmissions.Add(sub);
            setupDb.GradingJobs.Add(job);
            await setupDb.SaveChangesAsync();
        }

        // Tác vụ nền mô phỏng worker vừa ghi GeneratedFollowUpPrompt trong lúc handler đang poll
        var workerUpdateTask = Task.Run(async () =>
        {
            await Task.Delay(300);
            await using var workerDb = CreateDbContext(withLockInterceptor: false, dbName: dbName);
            var trackedSub = await workerDb.ExamQuestionSubmissions.SingleAsync(s => s.Id == submissionId);
            trackedSub.GeneratedFollowUpPrompt = "Hãy nêu ưu điểm tách tầng Domain khỏi Infrastructure?";
            await workerDb.SaveChangesAsync();
        });

        await using var handlerDb = CreateDbContext(withLockInterceptor: false, dbName: dbName);
        var handler = new GenerateOfficialExamFollowUpCommandHandler(handlerDb);
        var result = await handler.Handle(
            new GenerateOfficialExamFollowUpCommand(studentId, ticketId, submissionId, deviceId, token),
            CancellationToken.None);
        await workerUpdateTask;

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Outcome.Should().Be(OfficialExamFollowUpOutcome.Generated);
        result.Value.HasMoreFollowUp.Should().BeTrue();
        result.Value.FollowUpPrompt.Should().Be("Hãy nêu ưu điểm tách tầng Domain khỏi Infrastructure?");
    }

    [Fact]
    public async Task Phase2_RecordingPolicy_UnconsumedGrantAllowsExtraUploadAndSubmit_AndLateAllowedAnchorsDeletionAfterRequestTime()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var startUtc = now.AddMinutes(-30);
        var endUtc = now.AddMinutes(-5); // Đã qua Shift.EndTime!
        var seed = await SeedOfficialTicketAsync(
            db, startUtc, endUtc,
            shiftStatus: ExamShiftWindow.InProgress,
            ticketStatus: ExamTicketStatus.InProgress);

        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = seed.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = seed.Officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = seed.Course.Id, CreatedBy = seed.Officer.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, Difficulty = "medium", MaxPoints = 10m, MaxReRecordings = 1, InputMode = ExamInputMode.VoiceOnly };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = seed.Course.Id, StructureId = structure.Id, SetCode = "SET-GRANT", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = seed.Session.Id, SemesterId = seed.Semester.Id, CourseId = seed.Course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = seed.Officer.Id, HandedOverAt = now.AddDays(-1) };
        var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = seed.Question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };

        const string deviceId = "BYOD-GRANT-UPLOAD-0001";
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        seed.Ticket.SessionSetId = sessionSet.Id;
        seed.Ticket.DeviceId = deviceId;
        seed.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);
        seed.Ticket.ExamStartedAt = startUtc;
        seed.Ticket.ExamDeadlineUtc = endUtc;

        var secState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1800,
            StartedAt = startUtc,
            DeadlineUtc = endUtc
        };
        // Đã dùng hết MaxReRecordings (RecordingCount == 2 == 1 + 1)
        var oldKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/01_SE180001_Q01_F0_R2.webm";
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            AudioObjectKey = oldKey,
            AudioHashSha256 = new string('1', 64),
            AudioVerifiedAt = now.AddMinutes(-10),
            RecordingCount = 2,
            GradingStatus = "pending",
            SubmittedAt = now.AddMinutes(-10),
            GradingJob = new GradingJob { Id = Guid.NewGuid(), Status = "pending", WaitForSectionStateId = secState.Id, CreatedAt = now, UpdatedAt = now }
        };
        var sha256Bytes = new byte[32];
        Array.Fill(sha256Bytes, (byte)0x22);
        var hashBase64 = Convert.ToBase64String(sha256Bytes);
        var hashHex = Convert.ToHexString(sha256Bytes).ToLowerInvariant();

        // Có cả RECORDING_GRANTED chưa dùng và LATE_ALLOWED cho hash mới
        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamSets.Add(examSet);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.ExamSetQuestions.Add(esq);
        db.TicketSectionStates.Add(secState);
        db.ExamQuestionSubmissions.Add(sub);
        db.ExamRecoveryIncidents.AddRange(
            new ExamRecoveryIncident { Id = Guid.NewGuid(), TicketId = seed.Ticket.Id, Kind = "RECORDING_INTERRUPTED", QuestionId = seed.Question.Id, Status = "RECORDING_GRANTED", DetectedAt = now.AddMinutes(-8), ReportedAt = now.AddMinutes(-8) },
            new ExamRecoveryIncident { Id = Guid.NewGuid(), TicketId = seed.Ticket.Id, Kind = "SYNC_TIMEOUT", QuestionId = seed.Question.Id, CaptureId = hashHex, Status = "LATE_ALLOWED", DetectedAt = now.AddMinutes(-1), ReportedAt = now.AddMinutes(-1) });
        await db.SaveChangesAsync();

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.CreatePresignedUploadUrlAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, string _, TimeSpan exp, string? _, CancellationToken _) => new StoragePresignedUploadResult("https://storage.local/up", key, now.Add(exp), new Dictionary<string, string>()));
        storageMock.Setup(s => s.GetObjectMetadataAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, CancellationToken _) => new StorageObjectMetadata(key, 2048, "audio/webm", "etag", now));
        storageMock.Setup(s => s.VerifySha256Async(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        OfficialExamRecordingLease? capturedLease = null;
        var leaseProtectorMock = new Mock<IOfficialExamRecordingLeaseProtector>();
        leaseProtectorMock.Setup(p => p.Protect(It.IsAny<OfficialExamRecordingLease>()))
            .Returns((OfficialExamRecordingLease lease) =>
            {
                capturedLease = lease;
                return "lease-grant-1";
            });
        leaseProtectorMock.Setup(p => p.TryUnprotect("lease-grant-1", out It.Ref<OfficialExamRecordingLease?>.IsAny))
            .Returns((string? _, out OfficialExamRecordingLease? lease) =>
            {
                lease = capturedLease;
                return lease is not null;
            });

        var clock = new FixedTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
        var authHandler = new CreateQuestionAudioUploadAuthorizationCommandHandler(db, storageMock.Object, recordingLeaseProtector: leaseProtectorMock.Object, clock: clock);
        var authRes = await authHandler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(seed.Student.Id, seed.Ticket.Id, seed.Question.Id, 0, hashBase64, deviceId, token, now, ExpectedRecordingCount: 2),
            CancellationToken.None);
        authRes.IsSuccess.Should().BeTrue(authRes.Error);

        // P2-A08: PendingRecordingDeletion.DeleteAfterUtc phải neo sau now + expiresIn + 120s (không ở quá khứ theo endUtc)
        var pendingDeletion = await db.PendingRecordingDeletions.SingleAsync(p => p.ObjectKey == authRes.Value.ObjectKey);
        pendingDeletion.DeleteAfterUtc.Should().BeOnOrAfter(
            now.AddMinutes(OfficialExamRules.AudioUploadUrlLifetimeMinutes).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds).AddSeconds(-1));

        var submitHandler = new SubmitOfficialQuestionAnswerCommandHandler(db, storageMock.Object, clock, leaseProtectorMock.Object);
        var submitRes = await submitHandler.Handle(
            new SubmitOfficialQuestionAnswerCommand(seed.Student.Id, seed.Ticket.Id, seed.Question.Id, 0, null, authRes.Value.ObjectKey, hashHex, "init", "init", null, 25, false, deviceId, token, RecordingLeaseToken: authRes.Value.RecordingLeaseToken),
            CancellationToken.None);
        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);
        submitRes.Value.RecordingCount.Should().Be(3);

        // Sau khi đã tiêu thụ grant -> thử xin lại thêm lượt (ExpectedRecordingCount = 3) phải bị chặn
        var blockedNext = await authHandler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(seed.Student.Id, seed.Ticket.Id, seed.Question.Id, 0, hashBase64, deviceId, token, now, ExpectedRecordingCount: 3),
            CancellationToken.None);
        blockedNext.IsSuccess.Should().BeFalse();
    }

    [Fact]
    public async Task Phase2_CompensatedDeadline_ProtectsShiftClose_Finalize_MarkAbsent_Lock_Unlock_Submit_AndPublish()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var startUtc = now.AddMinutes(-30);
        var endUtc = now.AddMinutes(-5); // Shift.EndTime đã qua 5 phút (> 2m grace!)
        var seed = await SeedOfficialTicketAsync(
            db, startUtc, endUtc,
            shiftStatus: ExamShiftWindow.InProgress,
            ticketStatus: ExamTicketStatus.InProgress,
            isLocked: false);

        const string deviceId = "BYOD-COMP-GUARD-0001";
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        seed.Ticket.SubmittedAt = null;
        seed.Ticket.CompensatedSeconds = 600;
        seed.Ticket.ExamStartedAt = startUtc;
        seed.Ticket.ExamDeadlineUtc = endUtc.AddSeconds(600); // Còn 5 phút bù giờ hợp lệ!
        seed.Ticket.DeviceId = deviceId;
        seed.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);

        // Vé 2: Đã Scored & Audited sẵn để kiểm chứng LockExamTicket
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv2.comp@fpt.edu.vn", FullName = "SV2", StudentCode = "SE180009", Role = UserRole.Student, IsActive = true };
        var ticket2 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = seed.Shift.Id,
            StudentId = student2.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Audited,
            CompensatedSeconds = 600,
            ExamDeadlineUtc = endUtc.AddSeconds(600),
            SubmittedAt = now.AddMinutes(-1)
        };
        var sub2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket2.Id,
            ExamQuestionId = seed.Question.Id,
            AiScore = 8.0m,
            FinalScore = 8.0m,
            GradingStatus = "audited",
            SubmittedAt = now.AddMinutes(-1)
        };
        db.Users.Add(student2);
        db.StudentExamTickets.Add(ticket2);
        db.ExamQuestionSubmissions.Add(sub2);
        await db.SaveChangesAsync();

        var clock = new FixedTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));

        // 1. CloseDueOfficialShifts không được đóng ca khi còn vé đang bù giờ
        (await new CloseDueOfficialShiftsCommandHandler(db, clock).Handle(new CloseDueOfficialShiftsCommand(), CancellationToken.None)).Should().Be(0);

        // 2. FinalizeShiftGrading, MarkAbsentTickets, LockExamTicket, PublishGrades đều phải chặn chưa kết thúc ca
        (await new FinalizeShiftGradingCommandHandler(db, clock).Handle(new FinalizeShiftGradingCommand(seed.Examiner.Id, seed.Shift.Id), CancellationToken.None))
            .Error.Should().Contain("chưa kết thúc");
        (await new MarkAbsentTicketsCommandHandler(db, clock).Handle(new MarkAbsentTicketsCommand(seed.Examiner.Id, seed.Shift.Id), CancellationToken.None))
            .Error.Should().Contain("sau khi ca thi đã kết thúc");
        (await new LockExamTicketCommandHandler(db).Handle(new LockExamTicketCommand(seed.Examiner.Id, ticket2.Id), CancellationToken.None))
            .Error.Should().Contain("Ca thi chưa kết thúc");
        (await new PublishGradesCommandHandler(db, null, clock).Handle(new PublishGradesCommand(seed.Shift.Id, seed.Officer.Id), CancellationToken.None))
            .Error.Should().Be(PublishGradesErrors.ShiftNotEnded);

        // 3. UnlockExamTicketDevice & SubmitOfficialExam phải thành công trong thời gian bù giờ của vé
        var unlockRes = await new UnlockExamTicketDeviceCommandHandler(db, clock).Handle(
            new UnlockExamTicketDeviceCommand(seed.Officer.Id, seed.Ticket.Id, "Laptop bị tắt nguồn đột ngột trong thời gian bù giờ."),
            CancellationToken.None);
        unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);

        // Rebind device để nộp bài
        seed.Ticket.DeviceId = deviceId;
        seed.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = seed.Course.Id, StructureId = Guid.NewGuid(), SetCode = "SET-C", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = seed.Session.Id, SemesterId = seed.Semester.Id, CourseId = seed.Course.Id, ExamSetId = examSet.Id, StructureId = examSet.StructureId, SourceType = SessionSetSourceType.FromBank, HandedOverBy = seed.Officer.Id, HandedOverAt = now.AddDays(-1) };
        db.ExamSets.Add(examSet);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = seed.Question.Id, OrderIndex = 1 });
        seed.Ticket.SessionSetId = sessionSet.Id;
        await db.SaveChangesAsync();

        var submitExamRes = await new SubmitOfficialExamCommandHandler(db).Handle(
            new SubmitOfficialExamCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", null, deviceId, token, FinalizePerTurn: true),
            CancellationToken.None);
        submitExamRes.IsSuccess.Should().BeTrue(submitExamRes.Error);

        // 4. Sau khi đã qua MaxEndForShift + 2m grace, FinalizeShiftGrading vẫn bị chặn nếu còn RecoveryGate.BlocksClose (OPEN incident)
        var afterCompClock = new FixedTimeProvider(new DateTimeOffset(endUtc.AddSeconds(600).AddMinutes(3), TimeSpan.Zero));
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            Kind = "SYNC_TIMEOUT",
            Status = "OPEN",
            DetectedAt = now,
            ReportedAt = now
        });
        await db.SaveChangesAsync();
        (await new FinalizeShiftGradingCommandHandler(db, afterCompClock).Handle(new FinalizeShiftGradingCommand(seed.Examiner.Id, seed.Shift.Id), CancellationToken.None))
            .Error.Should().Contain("sự cố khôi phục");
    }

    [Fact]
    public async Task Phase2_OneWayLockInterceptor_BlocksRecoveryIncidentMutations_And_ResetIncludesRecoveryIncidents_And_HeartbeatUsesSyncedState()
    {
        var dbName = $"P2LockResetHb_{Guid.NewGuid():N}";
        Guid ticketId;
        Guid incidentId;
        Guid studentId;
        string deviceId = "BYOD-HB-SYNCED-00001";
        var token = OfficialExamDeviceGuard.GenerateSessionToken();

        await using (var setupDb = CreateDbContext(withLockInterceptor: false, dbName: dbName))
        {
            var now = DateTime.UtcNow;
            var seed = await SeedOfficialTicketAsync(setupDb, now.AddMinutes(-30), now.AddMinutes(30),
                shiftStatus: ExamShiftWindow.InProgress, ticketStatus: ExamTicketStatus.Locked, isLocked: true);
            ticketId = seed.Ticket.Id;
            studentId = seed.Student.Id;
            var inc = new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(),
                TicketId = ticketId,
                Kind = "RECORDING_INTERRUPTED",
                Status = "OPEN",
                DetectedAt = now.AddMinutes(-5),
                ReportedAt = now.AddMinutes(-5)
            };
            incidentId = inc.Id;
            setupDb.ExamRecoveryIncidents.Add(inc);
            await setupDb.SaveChangesAsync();
        }

        // 1. OneWayLockInterceptor chặn Added / Modified / Deleted trên ExamRecoveryIncident của vé đã khóa
        await using (var dbAdd = CreateDbContext(withLockInterceptor: true, dbName: dbName))
        {
            dbAdd.ExamRecoveryIncidents.Add(new ExamRecoveryIncident { Id = Guid.NewGuid(), TicketId = ticketId, Kind = "SYNC_TIMEOUT", DetectedAt = DateTime.UtcNow, ReportedAt = DateTime.UtcNow });
            var act = () => dbAdd.SaveChangesAsync();
            await act.Should().ThrowAsync<OneWayLockException>();
        }
        await using (var dbMod = CreateDbContext(withLockInterceptor: true, dbName: dbName))
        {
            var inc = await dbMod.ExamRecoveryIncidents.SingleAsync(i => i.Id == incidentId);
            inc.Status = "RESOLVED";
            var act = () => dbMod.SaveChangesAsync();
            await act.Should().ThrowAsync<OneWayLockException>();
        }
        await using (var dbDel = CreateDbContext(withLockInterceptor: true, dbName: dbName))
        {
            var inc = await dbDel.ExamRecoveryIncidents.SingleAsync(i => i.Id == incidentId);
            dbDel.ExamRecoveryIncidents.Remove(inc);
            var act = () => dbDel.SaveChangesAsync();
            await act.Should().ThrowAsync<OneWayLockException>();
        }

        // 2. OfficialExamDataResetService chứa "exam_recovery_incidents" trong LeafTablesToTruncate
        var leafField = typeof(OfficialExamDataResetService).GetField("LeafTablesToTruncate",
            System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);
        var leafTables = (string[])leafField!.GetValue(null)!;
        leafTables.Should().Contain("exam_recovery_incidents");

        // 3. KioskHeartbeat đọc đúng ExamDeadlineUtc mới nhất sau khi ExecuteTicketDecisionAsync khởi tạo Section/Deadline
        await using var hbDb = CreateDbContext(withLockInterceptor: false);
        var hbNow = DateTime.UtcNow;
        var hbSeed = await SeedOfficialTicketAsync(hbDb, hbNow.AddMinutes(-10), hbNow.AddMinutes(30),
            shiftStatus: ExamShiftWindow.InProgress, ticketStatus: ExamTicketStatus.InProgress, isLocked: false);
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = hbSeed.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = hbSeed.Officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = hbSeed.Course.Id, CreatedBy = hbSeed.Officer.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 15 };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = hbSeed.Course.Id, StructureId = structure.Id, SetCode = "SET-HB", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = hbSeed.Session.Id, SemesterId = hbSeed.Semester.Id, CourseId = hbSeed.Course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = hbSeed.Officer.Id, HandedOverAt = hbNow.AddDays(-1) };
        hbSeed.Ticket.SessionSetId = sessionSet.Id;
        hbSeed.Ticket.DeviceId = deviceId;
        hbSeed.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);
        hbSeed.Ticket.ExamStartedAt = hbNow;
        hbSeed.Ticket.ExamDeadlineUtc = null; // Chưa có -> KioskHeartbeat sẽ kích hoạt InitializeOrFastForwardSectionsAsync!
        hbDb.CourseQuestionTypes.Add(qType);
        hbDb.ExamStructures.Add(structure);
        hbDb.ExamStructureSections.Add(section);
        hbDb.ExamSets.Add(examSet);
        hbDb.OfficialExamSessionSets.Add(sessionSet);
        await hbDb.SaveChangesAsync();

        var hbRes = await new KioskHeartbeatCommandHandler(hbDb, new FixedTimeProvider(new DateTimeOffset(hbNow, TimeSpan.Zero)))
            .Handle(new KioskHeartbeatCommand(hbSeed.Student.Id, hbSeed.Ticket.Id, deviceId, token, "4.1.0", "127.0.0.1"), CancellationToken.None);
        hbRes.IsSuccess.Should().BeTrue(hbRes.Error);
        hbRes.Value.ExamDeadlineUtc.Should().NotBeNull();
        hbRes.Value.RemainingExamSeconds.Should().BeGreaterThan(0);
    }
}
