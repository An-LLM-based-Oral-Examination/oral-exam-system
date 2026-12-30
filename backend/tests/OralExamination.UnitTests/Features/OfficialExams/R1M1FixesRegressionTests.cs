using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class R1M1FixesRegressionTests
{
    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"r1-m1-{Guid.NewGuid():N}")
            .Options);

    private sealed class MutableTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
        public void Set(DateTimeOffset value) => now = value;
    }

    private static async Task<(User Officer, User Examiner, User Student, OfficialExamSession Session, RealExamSessionShift Shift, StudentExamTicket Ticket, ExamQuestion Question)>
        SeedOfficialShiftAsync(
            OralExamDbContext db,
            DateTime shiftStartUtc,
            DateTime shiftEndUtc,
            string shiftStatus = ExamShiftWindow.InProgress,
            string ticketStatus = ExamTicketStatus.Submitted,
            bool isLocked = false,
            DateTime? examDeadlineUtc = null,
            int compensatedSeconds = 0)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = $"ex.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Sinh viên", StudentCode = $"SE{Random.Shared.Next(100000, 999999)}", Role = UserRole.Student, IsActive = true };
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = $"FA{Random.Shared.Next(10, 99)}",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(shiftStartUtc.AddDays(-10)),
            EndDate = DateOnly.FromDateTime(shiftEndUtc.AddDays(30)),
            IsActive = true
        };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, Difficulty = "medium", MaxPoints = 10m };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Q1",
            Content = "Explain clean architecture",
            SampleAnswer = new string('A', 60),
            Difficulty = "medium",
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            IsActive = true
        };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = $"SET-{Guid.NewGuid():N}"[..12], Status = ExamSetStatus.Official, IsActive = true };
        var setQuestion = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "Kỳ thi", ExamDate = DateOnly.FromDateTime(shiftStartUtc), Status = "in_progress", ExamStructureId = structure.Id, CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = shiftStartUtc.AddDays(-1) };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 301",
            MaxSeats = 24,
            StartTime = shiftStartUtc,
            EndTime = shiftEndUtc,
            OriginalStartTime = shiftStartUtc,
            OriginalEndTime = shiftEndUtc,
            ProctorUserId = officer.Id,
            ExaminerUserId = examiner.Id,
            Status = shiftStatus,
            IsExamPublished = true
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ticketStatus,
            IsLocked = isLocked,
            ExamStartedAt = shiftStartUtc,
            ExamDeadlineUtc = examDeadlineUtc,
            CompensatedSeconds = compensatedSeconds
        };

        db.Users.AddRange(officer, examiner, student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(question);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.Add(setQuestion);
        db.OfficialExamSessions.Add(session);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        return (officer, examiner, student, session, shift, ticket, question);
    }

    [Fact(DisplayName = "R1 #9 / M1.1: OverrideExamScore kẹp hạn ca theo Shift.EndTime (không vượt quá Shift.EndTime dù có CompensatedSeconds)")]
    public async Task OverrideExamScore_RespectsRecoveryExtendedDeadline_BeforeAndAfterGraceWindow()
    {
        await using var db = CreateDb();
        // Gói 2: ExamShiftWindow.EndFor luôn kẹp cứng tại shift.EndTime (kể cả khi vé có CompensatedSeconds = 600).
        // Khi shift.EndTime mới qua 1 phút (trong 2 phút ân hạn) -> chặn; qua +2 phút ân hạn -> cho phép.
        var now = DateTime.UtcNow;
        var shiftStart = now.AddMinutes(-31);
        var shiftEnd = now.AddMinutes(-1);
        var extendedDeadline = now.AddMinutes(5);

        var (_, examiner, _, _, shift, ticket, _) = await SeedOfficialShiftAsync(
            db,
            shiftStart,
            shiftEnd,
            shiftStatus: ExamShiftWindow.InProgress,
            ticketStatus: ExamTicketStatus.Submitted,
            examDeadlineUtc: extendedDeadline,
            compensatedSeconds: 600);

        var handler = new OverrideExamScoreCommandHandler(db);
        var blocked = await handler.Handle(
            new OverrideExamScoreCommand(examiner.Id, ticket.Id, 8.0m, "Hậu kiểm khi ca vẫn đang trong 2 phút ân hạn."),
            CancellationToken.None);

        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().Contain("Ca thi chưa kết thúc");

        // Khi shift.EndTime + 2m grace đã qua (dù shift.Status vẫn InProgress và CompensatedSeconds = 600) -> cho phép hậu kiểm
        var trackedShift = await db.RealExamSessionShifts.SingleAsync(s => s.Id == shift.Id);
        trackedShift.EndTime = now.AddMinutes(-3);
        await db.SaveChangesAsync();

        var allowed = await handler.Handle(
            new OverrideExamScoreCommand(examiner.Id, ticket.Id, 8.0m, "Hậu kiểm sau khi hết Shift.EndTime và 2 phút ân hạn."),
            CancellationToken.None);

        allowed.IsSuccess.Should().BeTrue(allowed.Error);
        allowed.Value.AuditedScore.Should().Be(8.00m);
        allowed.Value.TicketStatus.Should().Be(ExamTicketStatus.Audited);
    }

    [Fact(DisplayName = "R1 #9 / M1.2: FinalizeShiftGrading tự chốt 0đ [KIOSK_LOCKED] cho vé Kiosk LOCKED 0 bài nộp (kể cả chỉ có draft) & giữ nguyên UT-DEF-001")]
    public async Task FinalizeShiftGrading_AutoAuditsZeroSubmissionKioskLocked_AndPreservesLockExamTicketGuard()
    {
        await using var db = CreateDb();
        var shiftStart = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = shiftStart.AddMinutes(30);
        var clock = new MutableTimeProvider(new DateTimeOffset(shiftEnd.AddMinutes(5), TimeSpan.Zero));

        var (_, examiner, _, _, shift, kioskZeroTicket, question) = await SeedOfficialShiftAsync(
            db,
            shiftStart,
            shiftEnd,
            shiftStatus: ExamShiftWindow.Completed,
            ticketStatus: ExamTicketStatus.Locked,
            isLocked: false);

        // Thêm 1 vé Kiosk LOCKED chỉ có bản draft chưa nộp chính thức -> vẫn thuộc diện 0 bài nộp non-draft
        var draftOnlyStudent = new User { Id = Guid.NewGuid(), Email = "sv-draft@fpt.edu.vn", FullName = "SV Draft", StudentCode = "SE180902", Role = UserRole.Student, IsActive = true };
        var draftOnlyTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = draftOnlyStudent.Id,
            SessionSetId = kioskZeroTicket.SessionSetId,
            SeatNumber = 2,
            Status = ExamTicketStatus.Locked,
            IsLocked = false
        };
        db.Users.Add(draftOnlyStudent);
        db.StudentExamTickets.Add(draftOnlyTicket);
        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = draftOnlyTicket.Id,
            ExamQuestionId = question.Id,
            GradingStatus = "draft",
            WrittenAnswerText = "Bản nháp chưa nộp",
            SubmittedAt = shiftStart.AddMinutes(10)
        });
        await db.SaveChangesAsync();

        // UT-DEF-001: LockExamTicketCommandHandler vẫn phải chặn rửa vé Kiosk LOCKED trực tiếp qua /lock
        var directLockRes = await new LockExamTicketCommandHandler(db).Handle(
            new LockExamTicketCommand(examiner.Id, kioskZeroTicket.Id),
            CancellationToken.None);
        directLockRes.IsSuccess.Should().BeFalse();
        directLockRes.Error.Should().Contain("vi phạm quy chế Kiosk");

        // FinalizeShiftGrading tự chốt 0đ [KIOSK_LOCKED] cho cả 2 vé không có bài nộp non-draft
        var finalizeRes = await new FinalizeShiftGradingCommandHandler(db, clock).Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift.Id),
            CancellationToken.None);

        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        finalizeRes.Value.FinalizedCount.Should().Be(2);

        var reloadedTickets = await db.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.LecturerAudit)
            .Where(t => t.ShiftId == shift.Id)
            .ToListAsync();
        reloadedTickets.Should().HaveCount(2);
        foreach (var t in reloadedTickets)
        {
            t.IsLocked.Should().BeTrue();
            t.Status.Should().Be(ExamTicketStatus.Locked);
            t.LecturerAudit.Should().NotBeNull();
            t.LecturerAudit!.AuditedScore.Should().Be(0m);
            t.LecturerAudit.OriginalAiScore.Should().Be(0m);
            t.LecturerAudit.OverrideReason.Should().StartWith("[KIOSK_LOCKED]");
            t.LecturerAudit.IsLocked.Should().BeTrue();
        }
    }

    [Theory(DisplayName = "R1 #9 / M1.2: FinalizeShiftGrading giữ CONFLICT nếu vé Kiosk LOCKED đã có bài nộp non-draft hoặc master audio")]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task FinalizeShiftGrading_BlocksKioskLockedTicket_WhenHasNonDraftSubmissionOrMasterAudio(
        bool hasNonDraftSubmission,
        bool hasMasterAudio)
    {
        await using var db = CreateDb();
        var shiftStart = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = shiftStart.AddMinutes(30);
        var clock = new MutableTimeProvider(new DateTimeOffset(shiftEnd.AddMinutes(5), TimeSpan.Zero));

        var (_, examiner, _, _, shift, ticket, question) = await SeedOfficialShiftAsync(
            db,
            shiftStart,
            shiftEnd,
            shiftStatus: ExamShiftWindow.Completed,
            ticketStatus: ExamTicketStatus.Locked,
            isLocked: false);

        if (hasNonDraftSubmission)
        {
            db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = question.Id,
                GradingStatus = "ai_graded",
                AiScore = 7.5m,
                TranscriptWhisper = "Câu trả lời đã nộp trước khi khóa",
                SubmittedAt = shiftStart.AddMinutes(10)
            });
        }

        if (hasMasterAudio)
        {
            ticket.AudioObjectKey = $"official-exams/{shift.Id:D}/{ticket.Id:D}/master.webm";
            ticket.AudioVerifiedAt = shiftStart.AddMinutes(12);
        }

        await db.SaveChangesAsync();

        var finalizeRes = await new FinalizeShiftGradingCommandHandler(db, clock).Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift.Id),
            CancellationToken.None);

        finalizeRes.IsSuccess.Should().BeFalse();
        finalizeRes.Error.Should().StartWith("CONFLICT:");
        var storedTicket = await db.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.LecturerAudit)
            .SingleAsync(t => t.Id == ticket.Id);
        storedTicket.IsLocked.Should().BeFalse();
        storedTicket.LecturerAudit.Should().BeNull();
    }

    [Theory]
    [InlineData("ENT303")]
    [InlineData("PEN401")]
    public async Task BatchApproveQuestions_AcceptsNullCloForEnglishCourses_AndRejectsInvalidNonEmptyClo(
        string courseCode)
    {
        await using var db = CreateDb();
        var head = new User
        {
            Id = Guid.NewGuid(),
            Email = $"head.{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Trưởng BM",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var englishCourse = new Course
        {
            Id = Guid.NewGuid(),
            Code = courseCode,
            Name = $"English {courseCode}",
            Credits = 3,
            SemesterId = semester.Id,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var foreignCourse = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWP391",
            Name = "Capstone",
            Credits = 3,
            SemesterId = semester.Id,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var foreignClo = new CourseClo
        {
            Id = Guid.NewGuid(),
            CourseId = foreignCourse.Id,
            CloCode = "CLO1",
            Description = "Foreign CLO",
            BloomLevel = BloomLevel.Apply,
            IsActive = true
        };
        var englishQuestionType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = englishCourse.Id,
            Code = "P1",
            Name = "Part 1 Interview",
            ArchetypeCode = QuestionArchetype.OralStandard,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = head.Id
        };
        db.Users.Add(head);
        db.Semesters.Add(semester);
        db.Courses.AddRange(englishCourse, foreignCourse);
        db.CourseClos.Add(foreignClo);
        db.CourseQuestionTypes.Add(englishQuestionType);
        await db.SaveChangesAsync();

        var rubric = new RubricDraftDto(
            "English Rubric",
            "Chuẩn 10đ",
            10.00m,
            [
                new RubricCriterionDraftDto("Content", 5.00m, 0.50m, BloomLevel.Understand, "D1", 1),
                new RubricCriterionDraftDto("Fluency", 5.00m, 0.50m, BloomLevel.Apply, "D2", 2)
            ]);
        var validSample = new string('B', 60);
        var handler = new BatchApproveQuestionsCommandHandler(db);

        var okResult = await handler.Handle(
            new BatchApproveQuestionsCommand(
                englishCourse.Id,
                head.Id,
                [
                    new ApprovedQuestionItemDto(
                        "Describe hometown",
                        "Talk about your hometown and daily life.",
                        QuestionDifficulty.Medium,
                        BloomLevel.Understand,
                        "practice",
                        QuestionSource.Manual,
                        validSample,
                        ["Key point"],
                        false,
                        null,
                        rubric,
                        CloId: null,
                        QuestionTypeId: englishQuestionType.Id)
                ]),
            CancellationToken.None);

        okResult.IsSuccess.Should().BeTrue();
        var saved = await db.PracticeQuestions.AsNoTracking()
            .SingleAsync(q => q.CourseId == englishCourse.Id);
        saved.CloId.Should().BeNull();

        var invalidCloResult = await handler.Handle(
            new BatchApproveQuestionsCommand(
                englishCourse.Id,
                head.Id,
                [
                    new ApprovedQuestionItemDto(
                        "Invalid foreign CLO",
                        "Talk about technology trends.",
                        QuestionDifficulty.Medium,
                        BloomLevel.Understand,
                        "practice",
                        QuestionSource.Manual,
                        validSample,
                        ["Key point"],
                        false,
                        null,
                        rubric,
                        CloId: foreignClo.Id,
                        QuestionTypeId: englishQuestionType.Id)
                ]),
            CancellationToken.None);

        invalidCloResult.IsSuccess.Should().BeFalse();
        invalidCloResult.Error.Should().StartWith("INVARIANT:");
    }

    [Fact]
    public async Task BatchApproveQuestions_RejectsNullCloForNonEnglishCourses()
    {
        await using var db = CreateDb();
        var head = new User
        {
            Id = Guid.NewGuid(),
            Email = $"head.{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Trưởng BM SE",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var seCourse = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PRN231",
            Name = "Building Cross-Platform Back-End Application With .NET",
            Credits = 3,
            SemesterId = semester.Id,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        db.Users.Add(head);
        db.Semesters.Add(semester);
        db.Courses.Add(seCourse);
        await db.SaveChangesAsync();

        var rubric = new RubricDraftDto(
            "SE Rubric",
            "Chuẩn 10đ",
            10.00m,
            [
                new RubricCriterionDraftDto("Theory", 5.00m, 0.50m, BloomLevel.Understand, "D1", 1),
                new RubricCriterionDraftDto("Practice", 5.00m, 0.50m, BloomLevel.Apply, "D2", 2)
            ]);

        var result = await new BatchApproveQuestionsCommandHandler(db).Handle(
            new BatchApproveQuestionsCommand(
                seCourse.Id,
                head.Id,
                [
                    new ApprovedQuestionItemDto(
                        "Missing CLO in SE",
                        "Trình bày nguyên lý Clean Architecture.",
                        QuestionDifficulty.Medium,
                        BloomLevel.Apply,
                        "practice",
                        QuestionSource.Manual,
                        new string('C', 60),
                        ["Domain layer"],
                        false,
                        null,
                        rubric,
                        CloId: null)
                ]),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("INVARIANT:");
    }
}
