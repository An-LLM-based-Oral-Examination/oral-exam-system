using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals;
using OralExamination.Application.Features.Appeals.Commands.AssignAppealLecturer;
using OralExamination.Application.Features.Appeals.Commands.BatchAssignAppeals;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal;
using OralExamination.Application.Features.Appeals.Queries.GetAppeals;
using OralExamination.Application.Features.Courses.Commands.DeleteCourseClo;
using OralExamination.Application.Features.Courses.Commands.UpdateCourseClo;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.ReturnExamSetForRevision;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.CourseQuestionTypes;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.MutateQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.ReviewQuestionDecision;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.Student.Commands.AcknowledgeOfficialGrade;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class BackendHardeningWs2Mf03AppealsTests
{
    private const string ValidSampleAnswer =
        "Đây là đáp án mẫu chuẩn học thuật có đầy đủ luận điểm và ví dụ vượt quá 50 ký tự theo quy chuẩn MF-03.";

    private static OralExamDbContext CreateDb(string? dbName = null, bool withLockInterceptor = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"ws2-hardening-{Guid.NewGuid():N}");
        if (withLockInterceptor)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private static User MakeUser(string role, string tag, string? studentCode = null, bool isActive = true) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{tag}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {tag}",
        StudentCode = studentCode,
        Role = role,
        IsActive = isActive
    };

    private static Rubric BuildRubric(Guid courseId, string name = "Rubric Chuẩn 10đ") => new()
    {
        Id = Guid.NewGuid(),
        CourseId = courseId,
        Name = name,
        TotalMaxScore = 10.00m,
        IsActive = true,
        Criteria =
        [
            new RubricCriterion
            {
                Id = Guid.NewGuid(),
                CriterionName = "Kiến thức cốt lõi",
                MaxScore = 4.00m,
                Weight = 0.40m,
                BloomLevel = BloomLevel.Understand,
                OrderIndex = 1
            },
            new RubricCriterion
            {
                Id = Guid.NewGuid(),
                CriterionName = "Phân tích và vận dụng",
                MaxScore = 6.00m,
                Weight = 0.60m,
                BloomLevel = BloomLevel.Analyze,
                OrderIndex = 2
            }
        ]
    };

    private static RubricDraftDto BuildRubricDraft(string name = "Rubric Draft 10đ") => new(
        name,
        "Rubric chuẩn",
        10.00m,
        [
            new RubricCriterionDraftDto("Kiến thức cốt lõi", 4.00m, 0.40m, BloomLevel.Understand, "Lý thuyết", 1),
            new RubricCriterionDraftDto("Phân tích vận dụng", 6.00m, 0.60m, BloomLevel.Analyze, "Thực hành", 2)
        ]);

    // =========================================================================
    // 1. ExamPreparationWorkflow: Configure post-handover / published / ticketed,
    //    IsStructureReferencedAsync with live assignments, HandOver mixed blueprint,
    //    Assign/AssignBatch post-handover, UpdateAssignment lower bound & inactive bank blueprint
    // =========================================================================

    [Fact(DisplayName = "WS2-01: PreparationAction.Configure chặn sau bàn giao/mở ca/phát vé và tạo phiên bản mới khi đã có bộ đề thật")]
    public async Task ExamPreparation_Configure_BlocksPostHandoverPublishedTicketed_AndVersionsWhenRealPaperExists()
    {
        await using var db = CreateDb();
        var head = MakeUser(UserRole.DepartmentHead, "head-cfg");
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-cfg");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-cfg");
        var student = MakeUser(UserRole.Student, "sv-cfg", "SE190101");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Design", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "FE SWD392",
            ExamDate = new DateOnly(2026, 12, 20),
            Status = "scheduled",
            RequiredSetCount = 2,
            PreparationDeadline = DateTime.UtcNow.AddDays(10),
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "BP v1",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            MediumCount = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        session.ExamStructureId = structure.Id;
        var existingRealPaper = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "REAL-V1-01",
            Status = ExamSetStatus.Draft,
            IsSampleSet = false,
            IsActive = true,
            CreatedBy = lecturer.Id
        };

        db.Users.AddRange(head, officer, lecturer, student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.OfficialExamSessions.Add(session);
        db.ExamSets.Add(existingRealPaper);
        await db.SaveChangesAsync();

        var handler = new ExamPreparationCommandHandler(db);

        // 1. Đã có bộ đề thật trỏ tới structure -> UpdateInPlace=true PHẢI tạo phiên bản mới (UpdatedInPlace=false)
        var versioned = await handler.Handle(new ExamPreparationCommand(
            session.Id,
            head.Id,
            UserRole.DepartmentHead,
            PreparationAction.Configure,
            Blueprint: new ConfigureExamBlueprint("BP v2", 2, 40, 1, 1, 0, [clo.Id], 30, UpdateInPlace: true)),
            CancellationToken.None);
        versioned.IsSuccess.Should().BeTrue(versioned.Error);
        JsonSerializer.Serialize(versioned.Value).Should().Contain("\"UpdatedInPlace\":false");
        session.ExamStructureId.Should().NotBe(structure.Id);

        // 2. Có bộ đề bàn giao active (RevokedAt == null) -> Configure bị chặn CONFLICT
        var handedSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = session.ExamStructureId!.Value,
            SetCode = "HO-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamSetId = handedSet.Id,
            StructureId = handedSet.StructureId,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = DateTime.UtcNow
        };
        db.ExamSets.Add(handedSet);
        db.OfficialExamSessionSets.Add(sessionSet);
        await db.SaveChangesAsync();

        var afterHandover = await handler.Handle(new ExamPreparationCommand(
            session.Id,
            head.Id,
            UserRole.DepartmentHead,
            PreparationAction.Configure,
            Blueprint: new ConfigureExamBlueprint("BP blocked", 1, 30, 0, 1, 0, [clo.Id], 30)),
            CancellationToken.None);
        afterHandover.IsSuccess.Should().BeFalse();
        afterHandover.Error.Should().Contain("SESSION_HAS_HANDED_OVER_SETS");

        // 3. Rút bàn giao nhưng đã mở ca thi (IsExamPublished == true) -> vẫn chặn CONFLICT
        sessionSet.RevokedAt = DateTime.UtcNow;
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 1",
            StartTime = DateTime.UtcNow.AddDays(1),
            EndTime = DateTime.UtcNow.AddDays(1).AddHours(1),
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = true
        };
        db.RealExamSessionShifts.Add(shift);
        await db.SaveChangesAsync();

        var afterPublishedShift = await handler.Handle(new ExamPreparationCommand(
            session.Id,
            head.Id,
            UserRole.DepartmentHead,
            PreparationAction.Configure,
            Blueprint: new ConfigureExamBlueprint("BP blocked pub", 1, 30, 0, 1, 0, [clo.Id], 30)),
            CancellationToken.None);
        afterPublishedShift.IsSuccess.Should().BeFalse();
        afterPublishedShift.Error.Should().Contain("SESSION_ALREADY_PUBLISHED_OR_TICKETED");

        // 4. Ca chưa publish nhưng đã phát vé -> vẫn chặn CONFLICT
        shift.IsExamPublished = false;
        db.StudentExamTickets.Add(new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled
        });
        await db.SaveChangesAsync();

        var afterTicket = await handler.Handle(new ExamPreparationCommand(
            session.Id,
            head.Id,
            UserRole.DepartmentHead,
            PreparationAction.Configure,
            Blueprint: new ConfigureExamBlueprint("BP blocked ticket", 1, 30, 0, 1, 0, [clo.Id], 30)),
            CancellationToken.None);
        afterTicket.IsSuccess.Should().BeFalse();
        afterTicket.Error.Should().Contain("SESSION_ALREADY_PUBLISHED_OR_TICKETED");
    }

    [Fact(DisplayName = "WS2-02: HandOver chặn trộn nhiều Blueprint (cùng lượt & khác lượt); Assign chặn sau bàn giao; UpdateAssignment chặn hạ SetCount dưới số đề đã nộp & chặn khung đề kho không hoạt động")]
    public async Task ExamPreparation_HandOverMixedBlueprint_AssignPostHandover_AndUpdateAssignmentGuards()
    {
        var dbName = $"ws2-ho-{Guid.NewGuid():N}";
        var head = MakeUser(UserRole.DepartmentHead, "head-ho");
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ho");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-ho");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "API", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);

        var bp1 = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP1", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 20, IsActive = false };
        var bp2 = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP2", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = bp1.Id, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 20, IsActive = true };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = bp2.Id,
            Title = "FE PRN231",
            ExamDate = new DateOnly(2026, 12, 22),
            Status = "scheduled",
            RequiredSetCount = 1,
            PreparationDeadline = DateTime.UtcNow.AddDays(10),
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow
        };

        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "Content 1", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true, ApprovalStatus = ApprovalStatus.Approved };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q2", Content = "Content 2", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true, ApprovalStatus = ApprovalStatus.Approved };

        var setBp1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = bp1.Id, SetCode = "SET-BP1", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id };
        var setBp2 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = bp2.Id, SetCode = "SET-BP2", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id };
        setBp1.ExamSetQuestions.Add(new ExamSetQuestion { ExamSetId = setBp1.Id, ExamQuestionId = q1.Id, OrderIndex = 1 });
        setBp2.ExamSetQuestions.Add(new ExamSetQuestion { ExamSetId = setBp2.Id, ExamQuestionId = q2.Id, OrderIndex = 1 });

        var sessionAssignment = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = session.Id, StructureId = bp2.Id, LecturerId = lecturer.Id, AssignedBy = head.Id, SetCount = 3, Deadline = DateTime.UtcNow.AddDays(5) };
        var inactiveBankAssignment = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = null, StructureId = bp1.Id, LecturerId = lecturer.Id, AssignedBy = head.Id, SetCount = 2, Deadline = DateTime.UtcNow.AddDays(5) };

        var submitted1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = bp2.Id, AssignmentId = sessionAssignment.Id, SetCode = "SUB-1", Status = ExamSetStatus.SubmittedForReview, IsActive = true, CreatedBy = lecturer.Id };
        var approved2 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = bp2.Id, AssignmentId = sessionAssignment.Id, SetCode = "APP-2", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id };

        await using (var seed = CreateDb(dbName, withLockInterceptor: false))
        {
            seed.Users.AddRange(head, officer, lecturer);
            seed.Semesters.Add(semester);
            seed.Courses.Add(course);
            seed.CourseClos.Add(clo);
            seed.CourseQuestionTypes.Add(qType);
            seed.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
            seed.Rubrics.Add(rubric);
            seed.ExamStructures.AddRange(bp1, bp2);
            seed.OfficialExamSessions.Add(session);
            seed.ExamQuestions.AddRange(q1, q2);
            seed.ExamSets.AddRange(setBp1, setBp2, submitted1, approved2);
            seed.ExamAuthoringAssignments.AddRange(sessionAssignment, inactiveBankAssignment);
            await seed.SaveChangesAsync();
        }

        await using var db = CreateDb(dbName);
        var handler = new ExamPreparationCommandHandler(db);

        // 1. HandOver trộn 2 bộ đề khác StructureId trong cùng 1 lượt -> UNPROCESSABLE: MIXED_BLUEPRINT_SETS
        var mixed = await handler.Handle(new ExamPreparationCommand(
            session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver,
            Delivery: new HandOverExamPreparation([setBp1.Id, setBp2.Id])), CancellationToken.None);
        mixed.IsSuccess.Should().BeFalse();
        mixed.Error.Should().Contain("MIXED_BLUEPRINT_SETS");

        // 2. UpdateAssignment hạ SetCount xuống 1 khi đã có 2 bộ đề SUBMITTED_FOR_REVIEW/OFFICIAL -> CONFLICT
        var shrinkBlocked = await handler.Handle(new ExamPreparationCommand(
            sessionAssignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new UpdateExamAuthorAssignment(1, DateTime.UtcNow.AddDays(6))), CancellationToken.None);
        shrinkBlocked.IsSuccess.Should().BeFalse();
        shrinkBlocked.Error.Should().StartWith("CONFLICT:");

        // 3. UpdateAssignment cho bank assignment (SessionId == null) trên khung đề đã ngừng hoạt động (bp1.IsActive == false) -> CONFLICT
        var inactiveBankBlocked = await handler.Handle(new ExamPreparationCommand(
            inactiveBankAssignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new UpdateExamAuthorAssignment(2, DateTime.UtcNow.AddDays(6))), CancellationToken.None);
        inactiveBankBlocked.IsSuccess.Should().BeFalse();
        inactiveBankBlocked.Error.Should().StartWith("CONFLICT:");

        // 4. Sau khi bàn giao bộ đề bp2 hợp lệ -> bàn giao thêm bp1 bị chặn MIXED_BLUEPRINT_SETS, và Assign/AssignBatch đều bị chặn CONFLICT
        var handOverOk = await handler.Handle(new ExamPreparationCommand(
            session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver,
            Delivery: new HandOverExamPreparation([setBp2.Id])), CancellationToken.None);
        handOverOk.IsSuccess.Should().BeTrue(handOverOk.Error);

        var mixedSecondBatch = await handler.Handle(new ExamPreparationCommand(
            session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver,
            Delivery: new HandOverExamPreparation([setBp1.Id])), CancellationToken.None);
        mixedSecondBatch.IsSuccess.Should().BeFalse();
        mixedSecondBatch.Error.Should().Contain("MIXED_BLUEPRINT_SETS");

        var assignAfterHandover = await handler.Handle(new ExamPreparationCommand(
            session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Assign,
            Assignment: new AssignExamAuthor(bp2.Id, lecturer.Id, 1, DateTime.UtcNow.AddDays(4))), CancellationToken.None);
        assignAfterHandover.IsSuccess.Should().BeFalse();
        assignAfterHandover.Error.Should().StartWith("CONFLICT:");

        var assignBatchAfterHandover = await handler.Handle(new ExamPreparationCommand(
            session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.AssignBatch,
            Assignments: new AssignExamAuthors(bp2.Id, [new ExamAuthorAllocation(lecturer.Id, 1)], DateTime.UtcNow.AddDays(4))), CancellationToken.None);
        assignBatchAfterHandover.IsSuccess.Should().BeFalse();
        assignBatchAfterHandover.Error.Should().StartWith("CONFLICT:");
    }

    // =========================================================================
    // 2. CourseClo & CourseQuestionType Deactivation Guards
    // =========================================================================

    [Fact(DisplayName = "WS2-03: Chặn tắt IsActive trên CourseClo và CourseQuestionType đang thuộc Slot của Khung đề thi thật (OFFICIAL) đang hoạt động")]
    public async Task CourseClo_And_CourseQuestionType_Deactivation_BlockedWhenReferencedByActiveOfficialBlueprint()
    {
        await using var db = CreateDb();
        var head = MakeUser(UserRole.DepartmentHead, "head-deact");
        var inactiveHead = MakeUser(UserRole.DepartmentHead, "head-off", isActive: false);
        var course = new Course { Id = Guid.NewGuid(), Code = "SWT301", Name = "Testing", DepartmentHeadUserId = head.Id, IsActive = true };
        var inactiveCourse = new Course { Id = Guid.NewGuid(), Code = "OLD101", Name = "Inactive", DepartmentHeadUserId = head.Id, IsActive = false };
        var cloActive = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Test", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var cloInactiveCourse = new CourseClo { Id = Guid.NewGuid(), CourseId = inactiveCourse.Id, CloCode = "CLO1", Description = "Old", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qTypeActive = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp chính", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };

        var officialBp = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Official Active", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = officialBp.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 15 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = officialBp.Id, SectionId = sec.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qTypeActive.Id, CloId = cloActive.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m };

        db.Users.AddRange(head, inactiveHead);
        db.Courses.AddRange(course, inactiveCourse);
        db.CourseClos.AddRange(cloActive, cloInactiveCourse);
        db.CourseQuestionTypes.Add(qTypeActive);
        db.ExamStructures.Add(officialBp);
        db.ExamStructureSections.Add(sec);
        db.ExamStructureSlots.Add(slot);
        await db.SaveChangesAsync();

        var cloUpdateHandler = new UpdateCourseCloCommandHandler(db);
        var cloDeleteHandler = new DeleteCourseCloCommandHandler(db);
        var qtUpdateHandler = new UpdateCourseQuestionTypeCommandHandler(db);

        // 1. Tắt IsActive = false cho CLO trong active Official Blueprint -> CONFLICT: CLO_IN_USE
        var cloDeactivate = await cloUpdateHandler.Handle(new UpdateCourseCloCommand(
            course.Id, cloActive.Id, "CLO1", "Test", BloomLevel.Apply, 1, IsActive: false, $"{UserRole.DepartmentHead}:{head.Id}"), CancellationToken.None);
        cloDeactivate.IsSuccess.Should().BeFalse();
        cloDeactivate.Error.Should().Contain("CLO_IN_USE");

        // 2. Tài khoản TBM đã bị vô hiệu hóa -> FORBIDDEN trên UpdateCourseClo & DeleteCourseClo
        var inactiveActorRes = await cloUpdateHandler.Handle(new UpdateCourseCloCommand(
            course.Id, cloActive.Id, "CLO1", "Test", BloomLevel.Apply, 1, IsActive: true, $"{UserRole.DepartmentHead}:{inactiveHead.Id}"), CancellationToken.None);
        inactiveActorRes.IsSuccess.Should().BeFalse();
        inactiveActorRes.Error.Should().StartWith("FORBIDDEN:");

        var inactiveCourseDel = await cloDeleteHandler.Handle(new DeleteCourseCloCommand(
            inactiveCourse.Id, cloInactiveCourse.Id, $"{UserRole.DepartmentHead}:{head.Id}"), CancellationToken.None);
        inactiveCourseDel.IsSuccess.Should().BeFalse();
        inactiveCourseDel.Error.Should().StartWith("NOT_FOUND:");

        // 3. Tắt IsActive = false cho CourseQuestionType trong active Official Blueprint -> CONFLICT: QUESTION_TYPE_IN_ACTIVE_BLUEPRINT
        var qtDeactivate = await qtUpdateHandler.Handle(new UpdateCourseQuestionTypeCommand(
            course.Id, qTypeActive.Id, "ORAL", "Vấn đáp chính", null, 1, IsActive: false, head.Id, UserRole.DepartmentHead), CancellationToken.None);
        qtDeactivate.IsSuccess.Should().BeFalse();
        qtDeactivate.Error.Should().Contain("QUESTION_TYPE_IN_ACTIVE_BLUEPRINT");

        // 4. Khi Blueprint ngừng hoạt động (được thay bằng v2 không còn tham chiếu CLO/QuestionType cũ) -> cho phép tắt CLO và QuestionType
        var cloOther = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO2", Description = "Other", BloomLevel = BloomLevel.Apply, OrderIndex = 2, IsActive = true };
        var qTypeOther = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL2", Name = "Vấn đáp phụ", DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
        var officialBpV2 = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Official Active v2", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = officialBp.Id, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };
        var secV2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = officialBpV2.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 15 };
        var slotV2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = officialBpV2.Id, SectionId = secV2.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qTypeOther.Id, CloId = cloOther.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m };
        officialBp.IsActive = false;
        db.CourseClos.Add(cloOther);
        db.CourseQuestionTypes.Add(qTypeOther);
        db.ExamStructures.Add(officialBpV2);
        db.ExamStructureSections.Add(secV2);
        db.ExamStructureSlots.Add(slotV2);
        await db.SaveChangesAsync();

        (await cloUpdateHandler.Handle(new UpdateCourseCloCommand(
            course.Id, cloActive.Id, "CLO1", "Test", BloomLevel.Apply, 1, IsActive: false, $"{UserRole.DepartmentHead}:{head.Id}"), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
        (await qtUpdateHandler.Handle(new UpdateCourseQuestionTypeCommand(
            course.Id, qTypeActive.Id, "ORAL", "Vấn đáp chính", null, 1, IsActive: false, head.Id, UserRole.DepartmentHead), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
    }

    // =========================================================================
    // 3. AUDIO_PROMPT_ORAL audio enforcement in ExamPaperRules.Validate
    // =========================================================================

    [Fact(DisplayName = "WS2-04: ExamPaperRules.Validate eager-load Slot.QuestionType và bắt buộc AudioObjectKey với AUDIO_PROMPT_ORAL ngay cả khi MaxAudioPlays == null")]
    public async Task ExamPaperRules_Validate_RequiresAudioObjectKey_ForAudioPromptOralSlot_EvenWithoutMaxAudioPlays()
    {
        await using var db = CreateDb();
        var head = MakeUser(UserRole.DepartmentHead, "head-aud");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-aud");
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT303", Name = "Listening Oral", DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Listen", BloomLevel = BloomLevel.Understand, OrderIndex = 1, IsActive = true };
        var audioType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "LISTEN", Name = "Nghe trả lời", ArchetypeCode = QuestionArchetype.AudioPromptOral, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP Audio", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 20, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 20 };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = audioType.Id,
            CloId = clo.Id,
            Difficulty = QuestionDifficulty.Medium,
            MaxPoints = 10m,
            MinSubItems = 1,
            MaxSubItems = 3,
            MaxAudioPlays = null
        };
        var paperQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = audioType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Audio Q1",
            Content = "Nghe đoạn hội thoại và tóm tắt ý chính.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            IsPaperCopy = true,
            IsActive = true,
            AudioObjectKey = null,
            Items =
            [
                new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    OrderIndex = 1,
                    PromptText = "Tóm tắt ý chính của đoạn hội thoại.",
                    ExpectedAnswer = "Thí sinh nêu được hai ý chính từ bản ghi âm.",
                    InternalWeight = 1.0m
                }
            ]
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "AUD-01",
            Status = ExamSetStatus.Draft,
            CreatedBy = lecturer.Id,
            IsActive = true,
            ExamSetQuestions =
            [
                new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = paperQuestion.Id, ExamQuestion = paperQuestion, OrderIndex = 1 }
            ]
        };

        db.Users.AddRange(head, lecturer);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(audioType);
        db.Rubrics.Add(rubric);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamQuestions.Add(paperQuestion);
        db.ExamSets.Add(examSet);
        await db.SaveChangesAsync();

        var errWithoutAudio = await ExamPaperRules.Validate(db, examSet, CancellationToken.None);
        errWithoutAudio.Should().NotBeNull();
        errWithoutAudio.Should().Contain("QUESTION_ITEM_AUDIO_REQUIRED");

        var validPaperQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = audioType.Id,
            RubricId = rubric.Id,
            Title = "Audio Q1 With Item Audio",
            Content = "Nghe đoạn hội thoại và tóm tắt ý chính.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            IsPaperCopy = true,
            IsActive = true,
            AudioObjectKey = null,
            Items =
            [
                new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    OrderIndex = 1,
                    PromptText = "Tóm tắt ý chính của đoạn hội thoại.",
                    ExpectedAnswer = "Thí sinh nêu được hai ý chính từ bản ghi âm.",
                    InternalWeight = 1.0m,
                    PromptTtsAudioKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3"
                }
            ]
        };
        var validExamSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "AUD-02",
            Status = ExamSetStatus.Draft,
            CreatedBy = lecturer.Id,
            IsActive = true,
            ExamSetQuestions =
            [
                new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = validPaperQuestion.Id, ExamQuestion = validPaperQuestion, OrderIndex = 1 }
            ]
        };
        db.ExamQuestions.Add(validPaperQuestion);
        db.ExamSets.Add(validExamSet);
        await db.SaveChangesAsync();
        var errWithAudio = await ExamPaperRules.Validate(db, validExamSet, CancellationToken.None);
        errWithAudio.Should().BeNull();
    }

    // =========================================================================
    // 4. QuestionBank: Official StructureKind guard & TBM practice self-approval
    // =========================================================================

    [Fact(DisplayName = "WS2-05: Chặn gắn Mock ExamStructure vào ExamQuestion; cho phép TBM tự duyệt câu PracticeQuestion nhưng vẫn cấm tự duyệt ExamQuestion")]
    public async Task QuestionBank_EnforcesOfficialStructureOnExamQuestion_AndFixesDepartmentHeadPracticeSelfApproval()
    {
        await using var db = CreateDb();
        var head = MakeUser(UserRole.DepartmentHead, "head-qb");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-qb");
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN222", Name = "PRN", DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Core", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var mockStructure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Mock Struct", StructureKind = ExamStructureKind.Mock, IsActive = true };
        var officialStructure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Official Struct", StructureKind = ExamStructureKind.Official, IsActive = true };

        db.Users.AddRange(head, lecturer);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(qType);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        db.ExamStructures.AddRange(mockStructure, officialStructure);
        await db.SaveChangesAsync();

        var createHandler = new CreateDraftQuestionCommandHandler(db);
        var mutateHandler = new MutateQuestionCommandHandler(db);
        var reviewHandler = new ReviewQuestionDecisionCommandHandler(db);

        // 1. CreateDraftQuestion với StructureKind == Mock cho exam -> VALIDATION failure
        var createWithMock = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Exam Q", "Explain CQRS", ValidSampleAnswer, ["CQRS"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, UsageScope.Exam,
            false, null, BuildRubricDraft(), CloId: clo.Id, StructureId: mockStructure.Id, QuestionTypeId: qType.Id), CancellationToken.None);
        createWithMock.IsSuccess.Should().BeFalse();
        createWithMock.Error.Should().Contain("OFFICIAL");

        // 2. Tạo với Official structure thành công, sau đó MutateQuestion đổi sang Mock structure -> bị chặn
        var createWithOfficial = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Exam Q Official", "Explain CQRS", ValidSampleAnswer, ["CQRS"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, UsageScope.Exam,
            false, null, BuildRubricDraft(), CloId: clo.Id, StructureId: officialStructure.Id, QuestionTypeId: qType.Id), CancellationToken.None);
        createWithOfficial.IsSuccess.Should().BeTrue(createWithOfficial.Error);

        var mutateToMock = await mutateHandler.Handle(new MutateQuestionCommand(
            createWithOfficial.Value, lecturer.Id, UserRole.Lecturer, QuestionMutationKind.Update,
            new UpdateQuestionDraftDto("Exam Q Official", "Explain CQRS updated", ValidSampleAnswer, ["CQRS"],
                QuestionDifficulty.Medium, BloomLevel.Apply, BuildRubricDraft(), clo.Id, StructureId: mockStructure.Id, QuestionTypeId: qType.Id)), CancellationToken.None);
        mutateToMock.IsSuccess.Should().BeFalse();
        mutateToMock.Error.Should().Contain("OFFICIAL");

        // 3. TBM tạo câu Practice -> vẫn Draft, khi chuyển SubmittedForReview thì TBM được phép tự phê duyệt PracticeQuestion
        var tbmPractice = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id, head.Id, "TBM Practice Q", "Explain DI", ValidSampleAnswer, ["DI"],
            QuestionDifficulty.Easy, BloomLevel.Understand, QuestionSource.Manual, UsageScope.Practice,
            false, null, BuildRubricDraft(), CloId: clo.Id), CancellationToken.None);
        tbmPractice.IsSuccess.Should().BeTrue(tbmPractice.Error);

        var pq = await db.PracticeQuestions.SingleAsync(q => q.Id == tbmPractice.Value);
        pq.ApprovalStatus.Should().Be(ApprovalStatus.Draft);
        pq.ApprovalStatus = ApprovalStatus.SubmittedForReview;
        await db.SaveChangesAsync();

        var selfApprovePractice = await reviewHandler.Handle(new ReviewQuestionDecisionCommand(
            pq.Id, head.Id, ApprovalStatus.Approved, "TBM duyệt câu luyện tập tự biên soạn.", null), CancellationToken.None);
        selfApprovePractice.IsSuccess.Should().BeTrue(selfApprovePractice.Error);
        selfApprovePractice.Value.ApprovalStatus.Should().Be(ApprovalStatus.Approved);
    }

    // =========================================================================
    // 5. ReturnExamSetForRevision (NEEDS_REVISION), DeleteExamSet, Submit guards
    // =========================================================================

    [Fact(DisplayName = "WS2-06: ReturnExamSetForRevision đặt trạng thái NEEDS_REVISION, DeleteExamSet cho xóa NEEDS_REVISION và Submit chặn SampleSet / quá hạn nộp kể cả khi ChangeAssignment == false")]
    public async Task ExamSetLifecycle_ReturnNeedsRevision_DeleteNeedsRevision_AndSubmitSampleOrExpiredGuards()
    {
        await using var db = CreateDb();
        var head = MakeUser(UserRole.DepartmentHead, "head-es");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-es");
        var course = new Course { Id = Guid.NewGuid(), Code = "SWP391", Name = "Project", DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Design", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 20, IsActive = true };
        var rubric = BuildRubric(course.Id);
        var paperQ = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Rubric = rubric, Title = "Q1", Content = "Content", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true, SubmittedBy = lecturer.Id };

        var submittedSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "REV-01", Status = ExamSetStatus.SubmittedForReview, CreatedBy = lecturer.Id, IsActive = true };
        var sampleSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SAMPLE-01", Status = ExamSetStatus.Draft, CreatedBy = head.Id, IsSampleSet = true, IsActive = true };
        var expiredAssignment = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, LecturerId = lecturer.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddHours(-1) };
        var assignedDraftSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, AssignmentId = expiredAssignment.Id, SetCode = "EXP-01", Status = ExamSetStatus.Draft, CreatedBy = lecturer.Id, IsActive = true };
        assignedDraftSet.ExamSetQuestions.Add(new ExamSetQuestion { ExamSetId = assignedDraftSet.Id, ExamQuestionId = paperQ.Id, OrderIndex = 1 });

        db.Users.AddRange(head, lecturer);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(qType);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        db.ExamStructures.Add(structure);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(paperQ);
        db.ExamAuthoringAssignments.Add(expiredAssignment);
        db.ExamSets.AddRange(submittedSet, sampleSet, assignedDraftSet);
        await db.SaveChangesAsync();

        // 1. ReturnExamSetForRevision -> đặt Status = NEEDS_REVISION
        var returned = await new ReturnExamSetForRevisionCommandHandler(db).Handle(
            new ReturnExamSetForRevisionCommand(submittedSet.Id, "Cần chỉnh sửa lại câu hỏi số 1.", head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        returned.IsSuccess.Should().BeTrue(returned.Error);
        returned.Value.Status.Should().Be(ExamSetStatus.NeedsRevision);
        (await db.ExamSets.AsNoTracking().SingleAsync(s => s.Id == submittedSet.Id)).Status.Should().Be(ExamSetStatus.NeedsRevision);

        // 2. DeleteExamSet cho phép xóa bộ đề đang ở trạng thái NEEDS_REVISION
        var deleted = await new DeleteExamSetCommandHandler(db).Handle(
            new DeleteExamSetCommand(submittedSet.Id, lecturer.Id, UserRole.Lecturer), CancellationToken.None);
        deleted.IsSuccess.Should().BeTrue(deleted.Error);
        (await db.ExamSets.AsNoTracking().SingleAsync(s => s.Id == submittedSet.Id)).IsActive.Should().BeFalse();

        // 3. SubmitExamSetForReview chặn SampleSet ngay cả khi ChangeAssignment == false
        var submitSample = await new SubmitExamSetForReviewCommandHandler(db).Handle(
            new SubmitExamSetForReviewCommand(sampleSet.Id, head.Id, UserRole.DepartmentHead, ChangeAssignment: false),
            CancellationToken.None);
        submitSample.IsSuccess.Should().BeFalse();
        submitSample.Error.Should().StartWith("UNPROCESSABLE:");

        // 4. SubmitExamSetForReview & SubmitExamAssignment chặn phân công đã quá hạn nộp ngay cả khi ChangeAssignment == false
        var submitExpiredSingle = await new SubmitExamSetForReviewCommandHandler(db).Handle(
            new SubmitExamSetForReviewCommand(assignedDraftSet.Id, lecturer.Id, UserRole.Lecturer, ChangeAssignment: false),
            CancellationToken.None);
        submitExpiredSingle.IsSuccess.Should().BeFalse();
        submitExpiredSingle.Error.Should().StartWith("VALIDATION:");

        var submitExpiredBatch = await new SubmitExamAssignmentCommandHandler(db).Handle(
            new SubmitExamAssignmentCommand(expiredAssignment.Id, [assignedDraftSet.Id], lecturer.Id, UserRole.Lecturer, ChangeAssignment: false),
            CancellationToken.None);
        submitExpiredBatch.IsSuccess.Should().BeFalse();
        submitExpiredBatch.Error.Should().StartWith("VALIDATION:");
    }

    // =========================================================================
    // 6. OverrideExamScore & LockExamTicket: Shift status/timing & Criterion sum
    // =========================================================================

    [Fact(DisplayName = "WS2-07: OverrideExamScore & LockExamTicket chặn ca cancelled/scheduled/in_progress chưa hết giờ, và OverrideExamScore chặn lệch tổng tiêu chí > 0.05")]
    public async Task OverrideExamScore_And_LockExamTicket_EnforceShiftEndedAndCriterionSum()
    {
        await using var db = CreateDb();
        var examiner = MakeUser(UserRole.Lecturer, "ex-guard");
        var student = MakeUser(UserRole.Student, "sv-guard", "SE190202");
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", IsActive = true };
        var rubric = BuildRubric(course.Id);
        var criteria = rubric.Criteria.OrderBy(c => c.OrderIndex).ToList();
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "Content", SampleAnswer = ValidSampleAnswer, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = Guid.NewGuid(), Title = "FE", ExamDate = new DateOnly(2026, 12, 10) };

        var cancelledShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Cancelled", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Cancelled };
        var scheduledShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Scheduled", RoomLab = "L2", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2), ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled };
        var runningShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Running", RoomLab = "L3", StartTime = DateTime.UtcNow.AddMinutes(-20), EndTime = DateTime.UtcNow.AddMinutes(30), ExaminerUserId = examiner.Id, Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var endedShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ended", RoomLab = "L4", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-10), ExaminerUserId = examiner.Id, Status = ExamShiftWindow.InProgress, IsExamPublished = true };

        StudentExamTicket MakeTicket(Guid shiftId, int seat) => new()
        {
            Id = Guid.NewGuid(),
            ShiftId = shiftId,
            StudentId = student.Id,
            SeatNumber = seat,
            Status = ExamTicketStatus.AiGraded,
            IsLocked = false
        };

        var tCancelled = MakeTicket(cancelledShift.Id, 1);
        var tScheduled = MakeTicket(scheduledShift.Id, 2);
        var tRunning = MakeTicket(runningShift.Id, 3);
        var tEnded = MakeTicket(endedShift.Id, 4);

        ExamQuestionSubmission MakeSub(Guid ticketId) => new()
        {
            Id = Guid.NewGuid(),
            TicketId = ticketId,
            ExamQuestionId = question.Id,
            AiScore = 7.00m,
            GradingStatus = "ai_graded",
            SubmittedAt = DateTime.UtcNow.AddMinutes(-30)
        };

        var subCancelled = MakeSub(tCancelled.Id);
        var subScheduled = MakeSub(tScheduled.Id);
        var subRunning = MakeSub(tRunning.Id);
        var subEnded = MakeSub(tEnded.Id);

        db.Users.AddRange(examiner, student);
        db.Courses.Add(course);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(question);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.AddRange(cancelledShift, scheduledShift, runningShift, endedShift);
        db.StudentExamTickets.AddRange(tCancelled, tScheduled, tRunning, tEnded);
        db.ExamQuestionSubmissions.AddRange(subCancelled, subScheduled, subRunning, subEnded);
        await db.SaveChangesAsync();

        var overrideHandler = new OverrideExamScoreCommandHandler(db);
        var lockHandler = new LockExamTicketCommandHandler(db);

        foreach (var blockedTicket in new[] { tCancelled, tScheduled, tRunning })
        {
            var ov = await overrideHandler.Handle(new OverrideExamScoreCommand(
                examiner.Id, blockedTicket.Id, 8.0m, "Lý do hợp lệ tối thiểu mười ký tự."), CancellationToken.None);
            ov.IsSuccess.Should().BeFalse();
            ov.Error.Should().StartWith("CONFLICT:");

            var lk = await lockHandler.Handle(new LockExamTicketCommand(examiner.Id, blockedTicket.Id), CancellationToken.None);
            lk.IsSuccess.Should().BeFalse();
            lk.Error.Should().StartWith("CONFLICT:");
        }

        // Tổng tiêu chí (3.0 + 3.0 = 6.0) lệch điểm hậu kiểm (8.5) -> VALIDATION
        var sumMismatch = await overrideHandler.Handle(new OverrideExamScoreCommand(
            examiner.Id, tEnded.Id, 8.50m, "Lý do hợp lệ tối thiểu mười ký tự.",
            CriterionDetails:
            [
                new OverrideCriterionScoreDto(criteria[0].Id, 3.00m, SubmissionId: subEnded.Id),
                new OverrideCriterionScoreDto(criteria[1].Id, 3.00m, SubmissionId: subEnded.Id)
            ],
            SubmissionId: subEnded.Id), CancellationToken.None);
        sumMismatch.IsSuccess.Should().BeFalse();
        sumMismatch.Error.Should().StartWith("VALIDATION:");

        // Tổng tiêu chí (3.50 + 5.00 = 8.50) khớp điểm hậu kiểm (8.50) trên ca đã quá EndTime + grace -> thành công
        var sumMatch = await overrideHandler.Handle(new OverrideExamScoreCommand(
            examiner.Id, tEnded.Id, 8.50m, "Đã rà soát đầy đủ hai tiêu chí rubric sau khi kết thúc ca thi.",
            CriterionDetails:
            [
                new OverrideCriterionScoreDto(criteria[0].Id, 3.50m, SubmissionId: subEnded.Id),
                new OverrideCriterionScoreDto(criteria[1].Id, 5.00m, SubmissionId: subEnded.Id)
            ],
            SubmissionId: subEnded.Id), CancellationToken.None);
        sumMatch.IsSuccess.Should().BeTrue(sumMatch.Error);

        // LockExamTicket sau khi hết giờ + grace -> thành công
        var lockEnded = await lockHandler.Handle(new LockExamTicketCommand(examiner.Id, tEnded.Id), CancellationToken.None);
        lockEnded.IsSuccess.Should().BeTrue(lockEnded.Error);
    }

    // =========================================================================
    // 7. Appeals: [ABSENT]/[SUSPENDED] block, pre-publish leak guard,
    //    GetOfficialExamGrade CanAppeal after resolved whole-ticket appeal,
    //    AcknowledgeOfficialGrade wording, Regrade COI / Notes >= 10 / same-score wording,
    //    Audit reason history preservation, 422 inactive/wrong-role & legacy Course.SemesterId fallback
    // =========================================================================

    [Fact(DisplayName = "WS2-08: Chặn phúc khảo trên vé [SUSPENDED], giới hạn [ABSENT] chỉ phúc khảo toàn bài, chặn pre-publish leak, cập nhật CanAppeal sau đơn toàn vé và sửa thông báo Phòng Khảo thí")]
    public async Task Appeals_AbsentSuspendedBlocked_PrePublishNoLeak_WholeTicketResolvedCanAppealFalse_AndAcknowledgeWording()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ap");
        var examiner = MakeUser(UserRole.Lecturer, "ex-ap");
        var student = MakeUser(UserRole.Student, "sv-ap", "SE190303");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 12, 10) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Completed };

        var absentTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow.AddHours(-1), IsLocked = true };
        var suspendedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow.AddHours(-1), IsLocked = true };
        var lockedUnpublishedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 3, Status = ExamTicketStatus.Locked, GradesPublishedAt = null, IsLocked = true };
        var resolvedWholeTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 4, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow.AddHours(-1), IsLocked = true };

        db.Users.AddRange(officer, examiner, student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.AddRange(absentTicket, suspendedTicket, lockedUnpublishedTicket, resolvedWholeTicket);
        db.LecturerAudits.AddRange(
            new LecturerAudit { Id = Guid.NewGuid(), TicketId = absentTicket.Id, LecturerId = officer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[ABSENT] Vắng thi", IsLocked = true },
            new LecturerAudit { Id = Guid.NewGuid(), TicketId = suspendedTicket.Id, LecturerId = officer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[SUSPENDED - Blur=4] Gian lận", IsLocked = true },
            new LecturerAudit { Id = Guid.NewGuid(), TicketId = resolvedWholeTicket.Id, LecturerId = examiner.Id, OriginalAiScore = 6.5m, AuditedScore = 7.0m, OverrideReason = "Điểm gốc", IsLocked = true });
        db.AppealRequests.Add(new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = resolvedWholeTicket.Id,
            StudentId = student.Id,
            SessionId = session.Id,
            SubmissionId = null,
            Reason = "Phúc khảo toàn bài đã xử lý.",
            Status = AppealStatus.Rejected
        });
        await db.SaveChangesAsync();

        var createHandler = new CreateAppealCommandHandler(db);
        var gradeHandler = new GetOfficialExamGradeQueryHandler(db);

        // 1a. [ABSENT]: chỉ được phúc khảo toàn bài (WholeTicketOnly = true), chặn phúc khảo đích danh theo câu
        var absentGrade = await gradeHandler.Handle(new GetOfficialExamGradeQuery(absentTicket.Id, student.Id), CancellationToken.None);
        absentGrade.IsSuccess.Should().BeTrue(absentGrade.Error);
        absentGrade.Value.InternalAppeal.CanAppeal.Should().BeTrue();
        absentGrade.Value.InternalAppeal.WholeTicketOnly.Should().BeTrue();

        var absentScopedAppeal = await createHandler.Handle(new CreateAppealCommand(student.Id, absentTicket.Id, Guid.NewGuid(), "Xin phúc khảo câu cụ thể khi vắng thi."), CancellationToken.None);
        absentScopedAppeal.IsSuccess.Should().BeFalse();
        absentScopedAppeal.Error.Should().StartWith("UNPROCESSABLE:");
        absentScopedAppeal.Error.Should().Contain("toàn bài");

        var absentWholeAppeal = await createHandler.Handle(new CreateAppealCommand(student.Id, absentTicket.Id, null, "Đề nghị kiểm tra lại điểm danh vắng thi."), CancellationToken.None);
        absentWholeAppeal.IsSuccess.Should().BeTrue(absentWholeAppeal.Error);

        // 1b. [SUSPENDED]: CreateAppeal trả CONFLICT & GetOfficialExamGrade trả CanAppeal = false
        var suspendedAppeal = await createHandler.Handle(new CreateAppealCommand(student.Id, suspendedTicket.Id, null, "Xin phúc khảo dù bị đình chỉ."), CancellationToken.None);
        suspendedAppeal.IsSuccess.Should().BeFalse();
        suspendedAppeal.Error.Should().StartWith("CONFLICT:");

        var suspendedGrade = await gradeHandler.Handle(new GetOfficialExamGradeQuery(suspendedTicket.Id, student.Id), CancellationToken.None);
        suspendedGrade.IsSuccess.Should().BeTrue(suspendedGrade.Error);
        suspendedGrade.Value.InternalAppeal.CanAppeal.Should().BeFalse();
        suspendedGrade.Value.InternalAppeal.Instruction.Should().NotBeNullOrWhiteSpace();

        // 2. GetOfficialExamGrade trả CanAppeal = false khi đơn toàn vé đã REJECTED/APPROVED
        var resolvedGrade = await gradeHandler.Handle(new GetOfficialExamGradeQuery(resolvedWholeTicket.Id, student.Id), CancellationToken.None);
        resolvedGrade.IsSuccess.Should().BeTrue(resolvedGrade.Error);
        resolvedGrade.Value.InternalAppeal.CanAppeal.Should().BeFalse();

        // 3. CreateAppeal kiểm tra IsPublished TRƯỚC SubmissionId (không trả NOT_FOUND làm lộ sự tồn tại SubmissionId trên vé chưa công bố)
        var prePublishProbe = await createHandler.Handle(new CreateAppealCommand(student.Id, lockedUnpublishedTicket.Id, Guid.NewGuid(), "Dò submission trước khi công bố."), CancellationToken.None);
        prePublishProbe.IsSuccess.Should().BeFalse();
        prePublishProbe.Error.Should().StartWith("CONFLICT:");
        prePublishProbe.Error.Should().NotContain("PUBLISHED hoặc LOCKED");

        // 4. AcknowledgeOfficialGrade trên vé chưa công bố nhắc đúng "Phòng Khảo thí"
        var ackUnpub = await new AcknowledgeOfficialGradeCommandHandler(db).Handle(new AcknowledgeOfficialGradeCommand(lockedUnpublishedTicket.Id, student.Id), CancellationToken.None);
        ackUnpub.IsSuccess.Should().BeFalse();
        ackUnpub.Error.Should().Contain("Phòng Khảo thí");
        ackUnpub.Error.Should().NotContain("giảng viên");
    }

    [Fact(DisplayName = "WS2-09: RegradeAppeal bắt buộc Notes >= 10 ký tự, chặn COI chiều sâu, gửi thông báo 'Giữ nguyên điểm' khi không đổi điểm và bảo toàn lịch sử LecturerAudit.OverrideReason")]
    public async Task RegradeAppeal_EnforcesNotesLength_DefenseInDepthCoi_SameScoreWording_AndPreservesAuditHistory()
    {
        var dbName = $"ws2-regrade-{Guid.NewGuid():N}";
        var questionIdForReview = Guid.NewGuid();
        Guid appealSameScoreId, appealCoiExaminerId, appealCoiAuditorId;
        Guid regraderId, initialExaminerId, initialAuditorId, studentId, auditSameId;

        await using (var seed = CreateDb(dbName, withLockInterceptor: false))
        {
            var officer = MakeUser(UserRole.ExaminationOfficer, "eo-rg");
            var initialExaminer = MakeUser(UserRole.Lecturer, "ex-init");
            var initialAuditor = MakeUser(UserRole.Lecturer, "aud-init");
            var regrader = MakeUser(UserRole.Lecturer, "regrader-ind");
            var student = MakeUser(UserRole.Student, "sv-rg", "SE190404");
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", SemesterId = semester.Id, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE PRN231", ExamDate = new DateOnly(2026, 12, 12) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", ExaminerUserId = initialExaminer.Id, Status = ExamShiftWindow.Completed };

            var ticketSame = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow.AddHours(-2), IsLocked = true };
            var ticketCoiEx = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow.AddHours(-2), IsLocked = true };
            var ticketCoiAud = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 3, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow.AddHours(-2), IsLocked = true };

            var auditSame = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticketSame.Id, LecturerId = initialAuditor.Id, OriginalAiScore = 7.00m, AuditedScore = 7.50m, OverrideReason = "Nhận xét gốc của giám khảo ban đầu.", IsLocked = true };
            var auditCoiAud = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticketCoiAud.Id, LecturerId = initialAuditor.Id, OriginalAiScore = 6.00m, AuditedScore = 6.50m, OverrideReason = "Hậu kiểm ban đầu.", IsLocked = true };

            var appealSame = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticketSame.Id, StudentId = student.Id, SessionId = session.Id, SubmissionId = null, OriginalScore = 7.50m, Reason = "Xin chấm lại toàn bài.", Status = AppealStatus.AssignedToLecturer, AssignedTo = regrader.Id };
            var appealCoiEx = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticketCoiEx.Id, StudentId = student.Id, SessionId = session.Id, OriginalScore = 6.00m, Reason = "COI examiner test.", Status = AppealStatus.AssignedToLecturer, AssignedTo = initialExaminer.Id };
            var appealCoiAud = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticketCoiAud.Id, StudentId = student.Id, SessionId = session.Id, OriginalScore = 6.50m, Reason = "COI auditor test.", Status = AppealStatus.AssignedToLecturer, AssignedTo = initialAuditor.Id };

            seed.Users.AddRange(officer, initialExaminer, initialAuditor, regrader, student);
            seed.Semesters.Add(semester);
            seed.Courses.Add(course);
            seed.OfficialExamSessions.Add(session);
            seed.RealExamSessionShifts.Add(shift);
            AppealPaper.Assign(seed, ticketSame, questionIdForReview);
            seed.StudentExamTickets.AddRange(ticketSame, ticketCoiEx, ticketCoiAud);
            seed.LecturerAudits.AddRange(auditSame, auditCoiAud);
            seed.AppealRequests.AddRange(appealSame, appealCoiEx, appealCoiAud);
            await seed.SaveChangesAsync();

            appealSameScoreId = appealSame.Id;
            appealCoiExaminerId = appealCoiEx.Id;
            appealCoiAuditorId = appealCoiAud.Id;
            regraderId = regrader.Id;
            initialExaminerId = initialExaminer.Id;
            initialAuditorId = initialAuditor.Id;
            studentId = student.Id;
            auditSameId = auditSame.Id;
        }

        // 1. Validator & Handler đều chặn ReviewNotes < 10 ký tự
        var validator = new RegradeAppealCommandValidator();
        (await validator.ValidateAsync(new RegradeAppealCommand(appealSameScoreId, regraderId, 7.50m, "Quá ngắn"))).IsValid.Should().BeFalse();

        await using var db = CreateDb(dbName, withLockInterceptor: true);
        var handler = new RegradeAppealCommandHandler(db);

        var shortNotesRes = await handler.Handle(new RegradeAppealCommand(appealSameScoreId, regraderId, 7.50m, "  ngắn  "), CancellationToken.None);
        shortNotesRes.IsSuccess.Should().BeFalse();
        shortNotesRes.Error.Should().StartWith("UNPROCESSABLE:");

        // 2. COI defense-in-depth chặn cả Giám khảo ca thi lẫn Giảng viên hậu kiểm ban đầu
        var coiExRes = await handler.Handle(new RegradeAppealCommand(appealCoiExaminerId, initialExaminerId, 8.0m, "Nhận xét đầy đủ trên mười ký tự."), CancellationToken.None);
        coiExRes.IsSuccess.Should().BeFalse();
        coiExRes.Error.Should().StartWith("FORBIDDEN:");

        var coiAudRes = await handler.Handle(new RegradeAppealCommand(appealCoiAuditorId, initialAuditorId, 8.0m, "Nhận xét đầy đủ trên mười ký tự."), CancellationToken.None);
        coiAudRes.IsSuccess.Should().BeFalse();
        coiAudRes.Error.Should().StartWith("FORBIDDEN:");

        // 3. Chấm lại giữ nguyên điểm (7.50 == 7.50) dưới OneWayLockInterceptor -> thông báo "Giữ nguyên điểm" & bảo toàn OverrideReason + LecturerId gốc
        var sameScoreRes = await handler.Handle(new RegradeAppealCommand(
            appealSameScoreId, regraderId, 0m, "Đã nghe lại toàn bộ bài nói, chấm đúng barem nên giữ nguyên 7.50.", [new(questionIdForReview, null, 7.5m)]), CancellationToken.None);
        sameScoreRes.IsSuccess.Should().BeTrue(sameScoreRes.Error);

        var studentNotif = await db.Notifications.AsNoTracking().SingleAsync(n => n.UserId == studentId && n.RelatedEntityId == appealSameScoreId);
        studentNotif.Message.Should().Contain("Giữ nguyên điểm");
        studentNotif.Message.Should().NotContain("cập nhật điểm phúc khảo");

        var preservedAudit = await db.LecturerAudits.AsNoTracking().SingleAsync(a => a.Id == auditSameId);
        preservedAudit.LecturerId.Should().Be(initialAuditorId);
        preservedAudit.OverrideReason.Should().Contain("Nhận xét gốc của giám khảo ban đầu.");
        preservedAudit.OverrideReason.Should().Contain("GV chấm lại:");
        preservedAudit.OverrideReason.Should().Contain("giữ nguyên 7.50");
    }

    [Fact(DisplayName = "WS2-10: Assign/BatchAssign trả UNPROCESSABLE (422) cho user inactive/sai role, fallback Course.SemesterId và AppealsController gỡ prefix nội bộ")]
    public async Task Appeals_AssignUnprocessableVsNotFound_LegacySemesterFallback_AndControllerStripsPrefixes()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-fb");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-fb");
        var inactiveLecturer = MakeUser(UserRole.Lecturer, "lec-inact", isActive: false);
        var student = MakeUser(UserRole.Student, "sv-fb", "SE190505");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 12, 15) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", ExaminerUserId = Guid.NewGuid(), Status = ExamShiftWindow.Completed };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow.AddHours(-1), IsLocked = true };
        var appeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id, Reason = "Xin chấm lại bài thi.", Status = AppealStatus.SubmittedToExamOffice };

        db.Users.AddRange(officer, lecturer, inactiveLecturer, student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, LecturerUserId = lecturer.Id, AssignedByUserId = officer.Id, IsActive = true });
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        db.AppealRequests.Add(appeal);
        await db.SaveChangesAsync();

        // 1. Legacy Course.SemesterId fallback trong GetAppeals & GetAppealAllocationProposal
        var listRes = await new GetAppealsQueryHandler(db).Handle(
            new GetAppealsQuery(RequesterId: officer.Id, RequesterRole: UserRole.ExaminationOfficer, SemesterId: semester.Id), CancellationToken.None);
        listRes.IsSuccess.Should().BeTrue(listRes.Error);
        listRes.Value.Should().ContainSingle(a => a.Id == appeal.Id && a.SemesterId == semester.Id && a.SemesterCode == "FA26");

        var proposalRes = await new GetAppealAllocationProposalQueryHandler(db).Handle(
            new GetAppealAllocationProposalQuery(ActorUserId: officer.Id, ActorRole: UserRole.ExaminationOfficer, SemesterId: semester.Id), CancellationToken.None);
        proposalRes.IsSuccess.Should().BeTrue(proposalRes.Error);
        proposalRes.Value.Items.Should().ContainSingle(i => i.AppealId == appeal.Id && i.ProposedLecturerId == lecturer.Id);

        // 2. User tồn tại nhưng inactive / sai role -> UNPROCESSABLE (không phải NOT_FOUND); User không tồn tại -> NOT_FOUND
        var assignHandler = new AssignAppealLecturerCommandHandler(db);
        var assignInactive = await assignHandler.Handle(new AssignAppealLecturerCommand(appeal.Id, officer.Id, inactiveLecturer.Id), CancellationToken.None);
        assignInactive.IsSuccess.Should().BeFalse();
        assignInactive.Error.Should().StartWith("UNPROCESSABLE:");

        var assignWrongRole = await assignHandler.Handle(new AssignAppealLecturerCommand(appeal.Id, officer.Id, student.Id), CancellationToken.None);
        assignWrongRole.IsSuccess.Should().BeFalse();
        assignWrongRole.Error.Should().StartWith("UNPROCESSABLE:");

        var assignMissing = await assignHandler.Handle(new AssignAppealLecturerCommand(appeal.Id, officer.Id, Guid.NewGuid()), CancellationToken.None);
        assignMissing.IsSuccess.Should().BeFalse();
        assignMissing.Error.Should().StartWith("NOT_FOUND:");

        var batchHandler = new BatchAssignAppealsCommandHandler(db, new BatchAssignAppealsCommandValidator());
        var batchInactive = await batchHandler.Handle(new BatchAssignAppealsCommand(officer.Id, [new AppealAssignmentItemDto { AppealId = appeal.Id, LecturerId = inactiveLecturer.Id }]), CancellationToken.None);
        batchInactive.IsSuccess.Should().BeFalse();
        batchInactive.Error.Should().StartWith("UNPROCESSABLE:");

        // 3. Assign thành công trên legacy session và populate đúng SemesterId fallback
        var assignOk = await assignHandler.Handle(new AssignAppealLecturerCommand(appeal.Id, officer.Id, lecturer.Id), CancellationToken.None);
        assignOk.IsSuccess.Should().BeTrue(assignOk.Error);
        assignOk.Value.SemesterId.Should().Be(semester.Id);

        // 4. AppealsController gỡ sạch tiền tố nội bộ (CONFLICT:/UNPROCESSABLE:/FORBIDDEN:/NOT_FOUND:) khỏi ProblemDetails.Detail
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<AssignAppealLecturerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AppealResponseDto>.Failure("UNPROCESSABLE: Người dùng không có vai trò giảng viên."));
        var controller = new AppealsController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, officer.Id.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.ExaminationOfficer)
                    ], "TestAuth"))
                }
            }
        };

        var actionRes = await controller.AssignLecturer(appeal.Id, new AssignAppealLecturerRequestDto { LecturerId = student.Id }, CancellationToken.None);
        var problem = actionRes.Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Status.Should().Be(StatusCodes.Status422UnprocessableEntity);
        problem.Detail.Should().Be("Người dùng không có vai trò giảng viên.");
        problem.Detail.Should().NotStartWith("UNPROCESSABLE:");
    }

    [Fact(DisplayName = "WS2-RT: Chặn bypass NEEDS_REVISION khi ChangeAssignment=true, OverrideExamScore chặn CriterionId không tồn tại & tính đúng điểm trọng số đa Slot, và ReturnExamSetForRevision bảo vệ câu đang duyệt độc lập")]
    public async Task RedTeamPanelB_NeedsRevisionChangeAssignmentGuard_WeightedOverrideScore_AndStandalonePendingSourceProtection()
    {
        await using var db = CreateDb();
        var head = MakeUser(UserRole.DepartmentHead, "head-rt2");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-rt2");
        var student = MakeUser(UserRole.Student, "sv-rt2", "SE199202");
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Arch", DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Design", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP-RT2", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, MediumCount = 2, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 6.0m, MinSubItems = 1, MaxSubItems = 1 };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, MaxPoints = 4.0m, MinSubItems = 1, MaxSubItems = 1 };
        var rubric1 = BuildRubric(course.Id);
        var rubric2 = BuildRubric(course.Id);
        var c1 = rubric1.Criteria.OrderBy(c => c.OrderIndex).ToList();
        var c2 = rubric2.Criteria.OrderBy(c => c.OrderIndex).ToList();

        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric1.Id, Rubric = rubric1, Title = "Q1", Content = "Content 1", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true, SubmittedBy = lecturer.Id };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric2.Id, Rubric = rubric2, Title = "Q2", Content = "Content 2", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true, SubmittedBy = lecturer.Id };

        var activeAssignment = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, LecturerId = lecturer.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(3) };
        var needsRevisionSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, AssignmentId = activeAssignment.Id, SetCode = "NR-BYPASS-01", Status = ExamSetStatus.NeedsRevision, CreatedBy = lecturer.Id, IsActive = true };

        // ReturnExamSetForRevision standalone review guard
        var privateSource = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric1.Id, Title = "SrcQ", Content = "Src", SampleAnswer = ValidSampleAnswer, IsPaperCopy = false, IsActive = false, BankCurationStatus = BankCurationStatus.PendingCuration, ApprovalStatus = ApprovalStatus.SubmittedForReview, SubmittedBy = lecturer.Id };
        var copyOfSource = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric1.Id, Title = "CopyQ", Content = "Src", SampleAnswer = ValidSampleAnswer, IsPaperCopy = true, OriginQuestionId = privateSource.Id, ApprovalStatus = ApprovalStatus.SubmittedForReview, SubmittedBy = lecturer.Id, IsActive = true };
        var submittedProactiveSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "PRO-RET-01", Status = ExamSetStatus.SubmittedForReview, CreatedBy = lecturer.Id, IsActive = true };
        submittedProactiveSet.ExamSetQuestions.Add(new ExamSetQuestion { ExamSetId = submittedProactiveSet.Id, ExamQuestionId = copyOfSource.Id, SourceQuestionId = privateSource.Id, IsBankQuestion = false, OrderIndex = 1 });
        var reviewBatch = new QuestionReviewRequest { Id = Guid.NewGuid(), CourseId = course.Id, SubmittedBy = lecturer.Id };
        var reviewItem = new QuestionReviewRequestItem { Id = Guid.NewGuid(), RequestId = reviewBatch.Id, QuestionId = privateSource.Id, UsageScope = "exam", Decision = "PENDING" };

        // Multi-slot weighted override & empty-ticket nonexistent criterion test
        var officialSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "OFF-RT2", Status = ExamSetStatus.HandedOver, CreatedBy = lecturer.Id, IsActive = true };
        officialSet.ExamSetQuestions.Add(new ExamSetQuestion { ExamSetId = officialSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 });
        officialSet.ExamSetQuestions.Add(new ExamSetQuestion { ExamSetId = officialSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 });
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = Guid.NewGuid(), Title = "FE RT2", ExamDate = new DateOnly(2026, 12, 10) };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = session.SemesterId, CourseId = course.Id, ExamSetId = officialSet.Id, StructureId = structure.Id, HandedOverBy = head.Id };
        var endedShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ended RT2", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-10), ExaminerUserId = lecturer.Id, Status = ExamShiftWindow.Completed };
        var weightedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = endedShift.Id, StudentId = student.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = weightedTicket.Id, ExamQuestionId = q1.Id, AiScore = 7.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-20) };
        var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = weightedTicket.Id, ExamQuestionId = q2.Id, AiScore = 6.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-20) };
        var emptyTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = endedShift.Id, StudentId = student.Id, SeatNumber = 2, Status = ExamTicketStatus.Submitted };

        db.AddRange(head, lecturer, student, course, clo, qType, structure, section, slot1, slot2, rubric1, rubric2,
            q1, q2, activeAssignment, needsRevisionSet, privateSource, copyOfSource, submittedProactiveSet, reviewBatch, reviewItem,
            officialSet, session, sessionSet, endedShift, weightedTicket, sub1, sub2, emptyTicket);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        // 1. SubmitExamSetForReview & SubmitExamAssignment CHẶN NEEDS_REVISION kể cả khi ChangeAssignment == true
        var singleBypass = await new SubmitExamSetForReviewCommandHandler(db).Handle(
            new SubmitExamSetForReviewCommand(needsRevisionSet.Id, lecturer.Id, UserRole.Lecturer, AssignmentId: activeAssignment.Id, ChangeAssignment: true),
            CancellationToken.None);
        singleBypass.IsSuccess.Should().BeFalse();
        singleBypass.Error.Should().Contain("EXAM_SET_NEEDS_REVISION");

        var batchBypass = await new SubmitExamAssignmentCommandHandler(db).Handle(
            new SubmitExamAssignmentCommand(activeAssignment.Id, [needsRevisionSet.Id], lecturer.Id, UserRole.Lecturer, ChangeAssignment: true),
            CancellationToken.None);
        batchBypass.IsSuccess.Should().BeFalse();
        batchBypass.Error.Should().Contain("EXAM_SET_NEEDS_REVISION");

        // 2. ReturnExamSetForRevision không hạ privateSource đang có phiếu duyệt ngân hàng độc lập PENDING
        var returnRes = await new ReturnExamSetForRevisionCommandHandler(db).Handle(
            new ReturnExamSetForRevisionCommand(submittedProactiveSet.Id, "Cần chỉnh sửa lại bộ đề chủ động.", head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        returnRes.IsSuccess.Should().BeTrue(returnRes.Error);
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == privateSource.Id)).ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);

        // 3. OverrideExamScore chặn CriterionId không tồn tại trên vé trống bằng VALIDATION (không rơi FK 23503)
        var overrideHandler = new OverrideExamScoreCommandHandler(db);
        var unknownCriterionRes = await overrideHandler.Handle(new OverrideExamScoreCommand(
            lecturer.Id, emptyTicket.Id, 5.0m, "Lý do hợp lệ trên mười ký tự.",
            CriterionDetails: [new OverrideCriterionScoreDto(Guid.NewGuid(), 5.0m)]), CancellationToken.None);
        unknownCriterionRes.IsSuccess.Should().BeFalse();
        unknownCriterionRes.Error.Should().StartWith("VALIDATION:");

        // 4. OverrideExamScore với 2 Slot lệch trọng số (6.0 * 8.0 + 4.0 * 5.0) / 10.0 = 6.80 -> CHẤP NHẬN 6.80, CHẶN trung bình giả 6.50
        var details = new List<OverrideCriterionScoreDto>
        {
            new(c1[0].Id, 3.0m, SubmissionId: sub1.Id),
            new(c1[1].Id, 5.0m, SubmissionId: sub1.Id), // sub1 sum = 8.0, weight = 6.0
            new(c2[0].Id, 2.0m, SubmissionId: sub2.Id),
            new(c2[1].Id, 3.0m, SubmissionId: sub2.Id)  // sub2 sum = 5.0, weight = 4.0
        };
        var unweightedRejected = await overrideHandler.Handle(new OverrideExamScoreCommand(
            lecturer.Id, weightedTicket.Id, 6.50m, "Thử nhập trung bình cộng không trọng số.", CriterionDetails: details), CancellationToken.None);
        unweightedRejected.IsSuccess.Should().BeFalse();
        unweightedRejected.Error.Should().StartWith("VALIDATION:");

        var weightedAccepted = await overrideHandler.Handle(new OverrideExamScoreCommand(
            lecturer.Id, weightedTicket.Id, 6.80m, "Chấm đúng điểm tổng trọng số theo hai Slot.", CriterionDetails: details), CancellationToken.None);
        weightedAccepted.IsSuccess.Should().BeTrue(weightedAccepted.Error);
    }
}
