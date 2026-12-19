using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.Lecturer.Queries.GetLecturerDashboard;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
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
}
