using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Courses.Commands.UpdateCourseConfiguration;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.Common;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamStructure;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamStructure;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamStructures;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class ExamPreparationUpgradesAndMockSeparationTests
{
    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"ws1-prep-mock-{Guid.NewGuid():N}")
            .Options);

    private static async Task<(
        OralExamDbContext Db,
        User Head,
        User OtherHead,
        User Lecturer,
        User Officer,
        Semester Semester,
        Course Course,
        CourseClo Clo1,
        CourseClo Clo2,
        CourseQuestionType QuestionType,
        OfficialExamSession Session,
        Guid StructureId,
        Guid AssignmentId,
        ExamQuestion BankQuestion)> SeedPreparedSessionAsync(int requiredSets = 2)
    {
        var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head@ws1.test", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var otherHead = new User { Id = Guid.NewGuid(), Email = "otherhead@ws1.test", FullName = "Trưởng BM khác", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@ws1.test", FullName = "Giảng viên A", Role = UserRole.Lecturer, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "officer@ws1.test", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", SemesterId = semester.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo1 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Design", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var clo2 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO2", Description = "Evaluate", BloomLevel = BloomLevel.Evaluate, OrderIndex = 2, IsActive = true };
        var questionType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "THEORY", Name = "Lý thuyết", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "Final FE SWD392", ExamDate = new DateOnly(2026, 12, 20), Status = "scheduled" };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 101",
            StartTime = DateTime.UtcNow.AddDays(15),
            EndTime = DateTime.UtcNow.AddDays(15).AddHours(1),
            MaxSeats = 24,
            Status = "scheduled"
        };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric 10đ",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Lý thuyết", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Thực hành", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var bankQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = questionType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Clean Architecture",
            Content = "Trình bày nguyên lý phụ thuộc trong Clean Architecture.",
            SampleAnswer = new string('A', 65),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            Source = QuestionSource.Manual,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = lecturer.Id,
            IsActive = true
        };

        db.Users.AddRange(head, otherHead, lecturer, officer);
        db.Semesters.Add(semester);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseClos.AddRange(clo1, clo2);
        db.CourseQuestionTypes.Add(questionType);
        db.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = head.Id,
            IsActive = true
        });
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(bankQ);
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        (await workflow.Handle(new(session.Id, officer.Id, officer.Role, PreparationAction.Request,
            Request: new(requiredSets, DateTime.UtcNow.AddDays(10))), default)).IsSuccess.Should().BeTrue();
        (await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc v1", 1, 30, 0, 1, 0, [clo1.Id], 30)), default)).IsSuccess.Should().BeTrue();
        var structureId = session.ExamStructureId!.Value;
        (await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Assign,
            Assignment: new(structureId, lecturer.Id, 2, DateTime.UtcNow.AddDays(5), "Initial notes")), default)).IsSuccess.Should().BeTrue();

        var assignmentId = await db.ExamAuthoringAssignments.Select(a => a.Id).SingleAsync();
        return (db, head, otherHead, lecturer, officer, semester, course, clo1, clo2, questionType, session, structureId, assignmentId, bankQ);
    }

    [Fact(DisplayName = "WS1-2a-01: Configure UpdateInPlace giữ nguyên StructureId, Assignments & SampleSet khi chưa có đề thi thật, và tạo phiên bản mới khi đã có đề")]
    public async Task ConfigureBlueprint_UpdateInPlace_PreservesStructureWhenNoRealPapers_AndVersionsWhenPapersExist()
    {
        var (db, head, _, lecturer, _, _, course, clo1, clo2, qType, session, originalStructureId, assignmentId, bankQ) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        // Seed SampleSet gắn vào cấu trúc hiện tại — không được chặn UpdateInPlace
        var sampleQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = qType.Id,
            RubricId = bankQ.RubricId,
            Title = "Sample",
            Content = "Sample question content",
            SampleAnswer = new string('S', 65),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = head.Id,
            IsActive = true
        };
        db.ExamQuestions.Add(sampleQ);
        var sampleSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            StructureId = originalStructureId,
            CourseId = course.Id,
            SetCode = "SAMPLE-WS1",
            Status = ExamSetStatus.Draft,
            IsSampleSet = true,
            IsActive = true,
            CreatedBy = head.Id
        };
        db.ExamSets.Add(sampleSet);
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);

        // 1. UpdateInPlace = true với 0 đề thi thật -> giữ nguyên StructureId, cập nhật thông số + CLO trên Slots + ReusePercent
        var inPlace = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc v1 chỉnh sửa", 3, 45, 1, 1, 1, [clo1.Id, clo2.Id], ReusePercent: 40, UpdateInPlace: true)), default);
        inPlace.IsSuccess.Should().BeTrue(inPlace.Error);
        var inPlaceJson = JsonSerializer.Serialize(inPlace.Value);
        inPlaceJson.Should().Contain(originalStructureId.ToString());
        inPlaceJson.Should().Contain("\"UpdatedInPlace\":true");

        session.ExamStructureId.Should().Be(originalStructureId);
        var reloadedStruct = await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == originalStructureId);
        reloadedStruct.Name.Should().Be("Cấu trúc v1 chỉnh sửa");
        reloadedStruct.TotalQuestions.Should().Be(3);
        reloadedStruct.DurationMinutes.Should().Be(45);
        reloadedStruct.EasyCount.Should().Be(1);
        reloadedStruct.MediumCount.Should().Be(1);
        reloadedStruct.HardCount.Should().Be(1);

        var updatedClos = await db.ExamStructureSlots.AsNoTracking()
            .Where(x => x.StructureId == originalStructureId && x.CloId != null)
            .Select(x => x.CloId!.Value)
            .Distinct()
            .ToListAsync();
        updatedClos.Should().BeEquivalentTo([clo1.Id, clo2.Id]);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).ReusePercent.Should().Be(40);
        (await db.ExamAuthoringAssignments.AsNoTracking().SingleAsync(a => a.Id == assignmentId)).StructureId.Should().Be(originalStructureId);
        (await db.ExamSets.AsNoTracking().SingleAsync(s => s.Id == sampleSet.Id)).StructureId.Should().Be(originalStructureId);

        // Thay thế hoàn toàn CLO (bỏ clo1, chỉ giữ clo2) cũng phải thành công
        var swapClos = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc chỉ CLO2", 1, 30, 0, 1, 0, [clo2.Id], ReusePercent: 30, UpdateInPlace: true)), default);
        swapClos.IsSuccess.Should().BeTrue(swapClos.Error);
        (await db.ExamStructureSlots.AsNoTracking()
            .Where(x => x.StructureId == originalStructureId && x.CloId != null)
            .Select(x => x.CloId!.Value)
            .Distinct()
            .ToListAsync())
            .Should().BeEquivalentTo([clo2.Id]);

        // Đưa lại clo1 để tạo đề thi thật hợp lệ
        (await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc CLO1", 1, 30, 0, 1, 0, [clo1.Id], ReusePercent: 30, UpdateInPlace: true)), default)).IsSuccess.Should().BeTrue();

        // 2. Tạo 1 bộ đề thi thật cho cấu trúc này -> UpdateInPlace = true phải tự chuyển sang tạo phiên bản mới
        var paper = await new CreateExamSetCommandHandler(db).Handle(
            new(originalStructureId, course.Id, session.Id, "DE-REAL-01", [bankQ.Id], lecturer.Id, lecturer.Role, assignmentId), default);
        paper.IsSuccess.Should().BeTrue(paper.Error);

        var versioned = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc v2", 2, 40, 1, 1, 0, [clo1.Id, clo2.Id], ReusePercent: 30, UpdateInPlace: true)), default);
        versioned.IsSuccess.Should().BeTrue(versioned.Error);
        var versionedJson = JsonSerializer.Serialize(versioned.Value);
        versionedJson.Should().Contain("\"UpdatedInPlace\":false");
        session.ExamStructureId.Should().NotBe(originalStructureId);

        // Cấu trúc gốc đã có đề thi thật -> sửa trực tiếp trên DbContext phải bị OneWayLockException chặn cứng
        var trackedOriginal = await db.ExamStructures.SingleAsync(s => s.Id == originalStructureId);
        trackedOriginal.Name = "Illegal Mutation";
        await db.Invoking(x => x.SaveChangesAsync()).Should().ThrowAsync<OneWayLockException>();
    }

    [Fact(DisplayName = "WS1-2b-01: UpdateAssignment cập nhật SetCount/Deadline/Notes, ghi AuditLog + Notification và chặn mọi ca biên")]
    public async Task UpdateAssignment_HappyPath_AndEdgeCases()
    {
        var (db, head, otherHead, lecturer, officer, _, course, _, _, _, session, structureId, assignmentId, bankQ) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        var workflow = new ExamPreparationCommandHandler(db);
        var validDeadline = DateTime.UtcNow.AddDays(7);

        // 1. Non-DH -> FORBIDDEN
        var nonDh = await workflow.Handle(new(assignmentId, officer.Id, officer.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, validDeadline, "Note")), default);
        nonDh.IsSuccess.Should().BeFalse();
        nonDh.Error.Should().Be(OfficialExamErrors.Forbidden);

        // 2. Unowned DH -> FORBIDDEN
        var unowned = await workflow.Handle(new(assignmentId, otherHead.Id, otherHead.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, validDeadline, "Note")), default);
        unowned.IsSuccess.Should().BeFalse();
        unowned.Error.Should().Be(OfficialExamErrors.Forbidden);

        // 3. Unknown assignment -> NOT_FOUND
        var missing = await workflow.Handle(new(Guid.NewGuid(), head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, validDeadline, "Note")), default);
        missing.IsSuccess.Should().BeFalse();
        missing.Error.Should().StartWith("NOT_FOUND:");

        // 4. Validation boundaries: deadline > session.PreparationDeadline, setCount < 1, unspecified kind, notes > 2000
        (await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, session.PreparationDeadline!.Value.AddHours(1), null)), default)).Error.Should().StartWith("VALIDATION:");
        (await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(0, validDeadline, null)), default)).Error.Should().StartWith("VALIDATION:");
        (await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, DateTime.SpecifyKind(validDeadline, DateTimeKind.Unspecified), null)), default)).Error.Should().StartWith("VALIDATION:");
        (await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, validDeadline, new string('x', 2001))), default)).Error.Should().StartWith("VALIDATION:");

        // 5. Happy path: thay đổi SetCount & Deadline -> cập nhật DB, ghi AuditLog và gửi Notification
        var initialNotifCount = await db.Notifications.CountAsync(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.ExamAuthoringAssigned);
        var updated = await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, validDeadline, "  Ghi chú mới  ")), default);
        updated.IsSuccess.Should().BeTrue(updated.Error);

        var stored = await db.ExamAuthoringAssignments.AsNoTracking().SingleAsync(a => a.Id == assignmentId);
        stored.SetCount.Should().Be(3);
        stored.Deadline.Should().Be(validDeadline.ToUniversalTime());
        stored.Notes.Should().Be("Ghi chú mới");
        (await db.AuditLogs.AnyAsync(a => a.Action == "EXAM_AUTHORING_ASSIGNMENT_UPDATED" && a.EntityId == assignmentId && a.UserId == head.Id)).Should().BeTrue();
        (await db.Notifications.CountAsync(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.ExamAuthoringAssigned))
            .Should().Be(initialNotifCount + 1);

        // 6. Chỉ sửa Notes không đổi SetCount/Deadline -> không spam Notification
        var notesOnly = await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, validDeadline, "Chỉ đổi ghi chú")), default);
        notesOnly.IsSuccess.Should().BeTrue(notesOnly.Error);
        (await db.Notifications.CountAsync(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.ExamAuthoringAssigned))
            .Should().Be(initialNotifCount + 1);

        // 7. SetCount < số bộ đề active đã tạo -> vẫn cho phép TBM hạ chỉ tiêu tự do (1..30)
        var createSet = new CreateExamSetCommandHandler(db);
        (await createSet.Handle(new(structureId, course.Id, session.Id, "SET-UPD-1", [bankQ.Id], lecturer.Id, lecturer.Role, assignmentId), default)).IsSuccess.Should().BeTrue();
        (await createSet.Handle(new(structureId, course.Id, session.Id, "SET-UPD-2", [bankQ.Id], lecturer.Id, lecturer.Role, assignmentId), default)).IsSuccess.Should().BeTrue();

        var shrinkBelowActive = await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(1, validDeadline, "Hạ chỉ tiêu xuống 1 bộ đề")), default);
        shrinkBelowActive.IsSuccess.Should().BeTrue(shrinkBelowActive.Error);
        var shrunkStored = await db.ExamAuthoringAssignments.AsNoTracking().SingleAsync(a => a.Id == assignmentId);
        shrunkStored.SetCount.Should().Be(1);
        shrunkStored.Notes.Should().Be("Hạ chỉ tiêu xuống 1 bộ đề");

        // 8. Handed-over session -> CONFLICT
        session.HandedOverAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var afterHandover = await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(4, validDeadline, null)), default);
        afterHandover.IsSuccess.Should().BeFalse();
        afterHandover.Error.Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "WS1-2b-02: DeleteAssignment chặn khi có đề active hoặc đã bàn giao, cho phép gỡ khi 0 đề active (kể cả đã archive draft) và ghi AuditLog")]
    public async Task DeleteAssignment_HappyPath_AndEdgeCases()
    {
        var (db, head, otherHead, lecturer, officer, _, course, _, _, _, session, structureId, assignmentId, bankQ) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        var workflow = new ExamPreparationCommandHandler(db);

        // Non-DH & unowned DH -> FORBIDDEN
        (await workflow.Handle(new(assignmentId, officer.Id, officer.Role, PreparationAction.DeleteAssignment), default))
            .Error.Should().Be(OfficialExamErrors.Forbidden);
        (await workflow.Handle(new(assignmentId, otherHead.Id, otherHead.Role, PreparationAction.DeleteAssignment), default))
            .Error.Should().Be(OfficialExamErrors.Forbidden);

        // Unknown -> NOT_FOUND
        (await workflow.Handle(new(Guid.NewGuid(), head.Id, head.Role, PreparationAction.DeleteAssignment), default))
            .Error.Should().StartWith("NOT_FOUND:");

        // Handed-over -> CONFLICT
        session.HandedOverAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        (await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.DeleteAssignment), default))
            .Error.Should().StartWith("CONFLICT:");
        session.HandedOverAt = null;
        await db.SaveChangesAsync();

        // Active paper attached -> CONFLICT
        var createdSet = await new CreateExamSetCommandHandler(db).Handle(
            new(structureId, course.Id, session.Id, "SET-DEL-1", [bankQ.Id], lecturer.Id, lecturer.Role, assignmentId), default);
        createdSet.IsSuccess.Should().BeTrue(createdSet.Error);

        var blockedDelete = await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.DeleteAssignment), default);
        blockedDelete.IsSuccess.Should().BeFalse();
        blockedDelete.Error.Should().Be("CONFLICT: Giảng viên đã tạo bộ đề cho phân công này, không thể gỡ phân công.");

        // Lecturer archives the draft -> now 0 active papers -> DeleteAssignment succeeds & detaches archived AssignmentId cleanly
        var archived = await workflow.Handle(new(createdSet.Value.Id, lecturer.Id, lecturer.Role, PreparationAction.ArchiveDraft), default);
        archived.IsSuccess.Should().BeTrue(archived.Error);

        var deleted = await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.DeleteAssignment), default);
        deleted.IsSuccess.Should().BeTrue(deleted.Error);
        JsonSerializer.Serialize(deleted.Value).Should().Contain("\"Deleted\":true");
        (await db.ExamAuthoringAssignments.AnyAsync(a => a.Id == assignmentId)).Should().BeFalse();
        (await db.AuditLogs.AnyAsync(a => a.Action == "EXAM_AUTHORING_ASSIGNMENT_DELETED" && a.EntityId == assignmentId && a.UserId == head.Id)).Should().BeTrue();
        (await db.ExamSets.AsNoTracking().SingleAsync(s => s.Id == createdSet.Value.Id)).AssignmentId.Should().BeNull();
    }

    [Fact(DisplayName = "WS1-2b-03: ExamPreparationsController mở PUT/PATCH/DELETE preparation/assignments/{id} khóa department_head")]
    public async Task ExamPreparationsController_AssignmentRoutes_AndRoleGuards()
    {
        var updateMethod = typeof(ExamPreparationsController).GetMethod(nameof(ExamPreparationsController.UpdateAssignment))!;
        updateMethod.GetCustomAttribute<HttpPutAttribute>()!.Template.Should().Be("preparation/assignments/{id:guid}");
        updateMethod.GetCustomAttribute<HttpPatchAttribute>()!.Template.Should().Be("preparation/assignments/{id:guid}");
        updateMethod.GetCustomAttribute<AuthorizeAttribute>()!.Roles.Should().Be("department_head");

        var deleteMethod = typeof(ExamPreparationsController).GetMethod(nameof(ExamPreparationsController.DeleteAssignment))!;
        deleteMethod.GetCustomAttribute<HttpDeleteAttribute>()!.Template.Should().Be("preparation/assignments/{id:guid}");
        deleteMethod.GetCustomAttribute<AuthorizeAttribute>()!.Roles.Should().Be("department_head");

        var sender = new Mock<ISender>();
        sender.Setup(x => x.Send(It.Is<ExamPreparationCommand>(c => c.Action == PreparationAction.UpdateAssignment), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Success(new { Id = Guid.NewGuid(), SetCount = 3 }));
        sender.Setup(x => x.Send(It.Is<ExamPreparationCommand>(c => c.Action == PreparationAction.DeleteAssignment), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Failure("CONFLICT: Giảng viên đã tạo bộ đề cho phân công này, không thể gỡ phân công."));

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddControllers();
        await using var provider = services.BuildServiceProvider();
        var controller = new ExamPreparationsController(sender.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    RequestServices = provider,
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
                        new Claim(ClaimTypes.Role, UserRole.DepartmentHead)
                    ], "test"))
                }
            }
        };

        var putRes = await controller.UpdateAssignment(Guid.NewGuid(), new UpdateExamAuthorAssignment(3, DateTime.UtcNow.AddDays(2)), default);
        putRes.Should().BeOfType<OkObjectResult>();

        var delRes = await controller.DeleteAssignment(Guid.NewGuid(), default);
        delRes.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status409Conflict);
    }

    [Fact(DisplayName = "WS1-3-01: Tách cấu trúc Thi thử vs Đợt thi chính thức: StartMockExam & ClockHelper không bốc nhầm cấu trúc Official, Create/Update chỉ giữ 1 cấu trúc Thi thử active và GetExamStructures(mockOnly=true) lọc sạch")]
    public async Task MockVsOfficialStructures_AreStrictlySeparated_AndSingleActiveMockEnforced()
    {
        var (db, head, _, lecturer, officer, semester, course, clo1, _, _, session, officialStructureId, _, _) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        // Seed student enrolled in active class + 6 approved practice questions for Mock Exam
        var student = new User { Id = Guid.NewGuid(), Email = "sv@ws1.test", FullName = "Sinh viên", Role = UserRole.Student, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id, Code = "SE1801", Name = "SE1801", JoinCode = "JOIN01", IsActive = true };
        var enrollment = new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student.Id, Status = "enrolled" };
        var pRubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Practice Rubric",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        db.Users.Add(student);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(enrollment);
        db.Rubrics.Add(pRubric);
        for (var i = 1; i <= 6; i++)
        {
            db.PracticeQuestions.Add(new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                CloId = clo1.Id,
                RubricId = pRubric.Id,
                Title = $"PQ {i}",
                Content = $"Practice question content {i}",
                SampleAnswer = new string('P', 65),
                Difficulty = QuestionDifficulty.Medium,
                BloomLevel = BloomLevel.Apply,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true,
                IsDeleted = false
            });
        }
        await db.SaveChangesAsync();

        var startMock = new StartMockExamCommandHandler(db);

        // 1. Môn hiện CHỈ có cấu trúc Official -> StartMockExam PHẢI từ chối CONFLICT, không bốc nhầm!
        var noMockRes = await startMock.Handle(new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), default);
        noMockRes.IsSuccess.Should().BeFalse();
        noMockRes.Error.Should().StartWith("CONFLICT:");

        // MockExamClockHelper cũng không bốc thời lượng của cấu trúc Official
        var officialDurations = await MockExamClockHelper.ResolveActiveStructureDurationsByCourseAsync(db, [course.Id], default);
        officialDurations.Should().NotContainKey(course.Id);

        // GetExamStructures(mockOnly: true) trả rỗng (lọc sạch cấu trúc Official), trong khi mockOnly: null vẫn trả cấu trúc Official
        var getStructures = new GetExamStructuresQueryHandler(db);
        (await getStructures.Handle(new GetExamStructuresQuery(course.Id, IsActive: true, ActorUserId: head.Id, ActorRole: head.Role, MockOnly: true), default))
            .Value.Should().BeEmpty();
        (await getStructures.Handle(new GetExamStructuresQuery(course.Id, IsActive: true, ActorUserId: head.Id, ActorRole: head.Role, MockOnly: null), default))
            .Value.Should().ContainSingle(s => s.Id == officialStructureId);

        // 2. Tạo cấu trúc Thi thử #1 (20 phút, 2 câu) -> StartMockExam & ClockHelper dùng đúng cấu trúc #1 (không chạm Official)
        var createStruct = new CreateExamStructureCommandHandler(db);
        var mock1 = await createStruct.Handle(new CreateExamStructureCommand(
            head.Id, course.Id, "Cấu trúc Thi thử 1", 2, 20, "{\"Apply\":2}", true, 1, "[]"), default);
        mock1.IsSuccess.Should().BeTrue(mock1.Error);

        // Tạo thêm phiên bản Official mới hơn (v2, 60 phút, 5 câu) để kiểm chứng không bao giờ đè mock1!
        var workflow = new ExamPreparationCommandHandler(db);
        (await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc Official Mới Hơn", 5, 60, 2, 2, 1, [clo1.Id], 30, UpdateInPlace: false)), default)).IsSuccess.Should().BeTrue();
        var newerOfficialId = session.ExamStructureId!.Value;

        var mockStart1 = await startMock.Handle(new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), default);
        mockStart1.IsSuccess.Should().BeTrue(mockStart1.Error);
        mockStart1.Value.DurationMinutes.Should().Be(20);
        mockStart1.Value.Questions.Should().HaveCount(2);

        var durationsWithMock = await MockExamClockHelper.ResolveActiveStructureDurationsByCourseAsync(db, [course.Id], default);
        durationsWithMock[course.Id].Should().Be(20);

        // 3. Tạo cấu trúc Thi thử #2 (IsActive = true, 25 phút, 3 câu) -> tự tắt mock1, giữ nguyên Official v2 active
        var mock2 = await createStruct.Handle(new CreateExamStructureCommand(
            head.Id, course.Id, "Cấu trúc Thi thử 2", 3, 25, "{\"Apply\":3}", true, 1, "[]"), default);
        mock2.IsSuccess.Should().BeTrue(mock2.Error);

        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == mock1.Value.Id)).IsActive.Should().BeFalse();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == mock2.Value.Id)).IsActive.Should().BeTrue();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == newerOfficialId)).IsActive.Should().BeTrue();

        // 4. Bật lại mock1 qua UpdateExamStructure(IsActive = true) -> tự tắt mock2, vẫn giữ nguyên Official active
        var updateStruct = new UpdateExamStructureCommandHandler(db);
        var reactivateMock1 = await updateStruct.Handle(new UpdateExamStructureCommand(
            head.Id, mock1.Value.Id, "Cấu trúc Thi thử 1 (bật lại)", 2, 22, "{\"Apply\":2}", true, 1, "[]"), default);
        reactivateMock1.IsSuccess.Should().BeTrue(reactivateMock1.Error);

        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == mock1.Value.Id)).IsActive.Should().BeTrue();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == mock2.Value.Id)).IsActive.Should().BeFalse();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == newerOfficialId)).IsActive.Should().BeTrue();

        // 5. GetExamStructures(mockOnly: true, isActive: true) chỉ trả đúng 1 cấu trúc Thi thử active (mock1)
        var mockOnlyActive = await getStructures.Handle(
            new GetExamStructuresQuery(course.Id, IsActive: true, ActorUserId: head.Id, ActorRole: head.Role, MockOnly: true), default);
        mockOnlyActive.IsSuccess.Should().BeTrue(mockOnlyActive.Error);
        mockOnlyActive.Value.Should().ContainSingle().Which.Id.Should().Be(mock1.Value.Id);

        // StartMockExam sử dụng đúng mock1 vừa bật lại (22 phút, 2 câu)
        var mockStart2 = await startMock.Handle(new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), default);
        mockStart2.IsSuccess.Should().BeTrue(mockStart2.Error);
        mockStart2.Value.DurationMinutes.Should().Be(22);
        mockStart2.Value.Questions.Should().HaveCount(2);

        // 6. Session mới chưa Configure (trỏ tạm vào mock1) -> Configure(UpdateInPlace=true) KHÔNG ghi đè mock1!
        var sessionRe = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamAttemptType = OfficialExamAttemptType.RetakeExam,
            ExamStructureId = mock1.Value.Id,
            Title = "Retake RE SWD392",
            ExamDate = new DateOnly(2026, 12, 28),
            Status = "scheduled"
        };
        db.OfficialExamSessions.Add(sessionRe);
        db.RealExamSessionShifts.Add(new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = sessionRe.Id,
            ShiftName = "Ca RE 1",
            RoomLab = "Lab 102",
            StartTime = DateTime.UtcNow.AddDays(18),
            EndTime = DateTime.UtcNow.AddDays(18).AddHours(1),
            MaxSeats = 24,
            Status = "scheduled"
        });
        await db.SaveChangesAsync();

        (await workflow.Handle(new(sessionRe.Id, officer.Id, officer.Role, PreparationAction.Request,
            Request: new(1, DateTime.UtcNow.AddDays(12))), default)).IsSuccess.Should().BeTrue();
        var reConfig = await workflow.Handle(new(sessionRe.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc RE Official", 4, 50, 1, 2, 1, [clo1.Id], 30, UpdateInPlace: true)), default);
        reConfig.IsSuccess.Should().BeTrue(reConfig.Error);
        JsonSerializer.Serialize(reConfig.Value).Should().Contain("\"UpdatedInPlace\":false");
        sessionRe.ExamStructureId.Should().NotBe(mock1.Value.Id);
        (await db.ExamStructureSlots.AsNoTracking().AnyAsync(x => x.StructureId == mock1.Value.Id)).Should().BeFalse();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == mock1.Value.Id)).Name.Should().Be("Cấu trúc Thi thử 1 (bật lại)");
    }

    [Fact(DisplayName = "WS1-4-01: UpdateCourseConfiguration tự upsert đúng 1 mock ExamStructure active (không đụng cấu trúc Official) và StartMockExam lấy đúng thời lượng/số câu mới nhất")]
    public async Task UpdateCourseConfiguration_UpsertsSingleActiveMockStructure_WithoutTouchingOfficial_AndStartMockExamUsesIt()
    {
        var (db, head, _, lecturer, _, semester, course, clo1, _, _, _, officialStructureId, _, _) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        var student = new User { Id = Guid.NewGuid(), Email = "sv-cfg@ws1.test", FullName = "Sinh viên Config", Role = UserRole.Student, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id, Code = "SE1802", Name = "SE1802", JoinCode = "JOIN02", IsActive = true };
        var enrollment = new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student.Id, Status = "enrolled" };
        var pRubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Practice Rubric Cfg",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        db.Users.Add(student);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(enrollment);
        db.Rubrics.Add(pRubric);

        foreach (var (diff, idx) in new[]
                 {
                     (QuestionDifficulty.Easy, 1), (QuestionDifficulty.Easy, 2),
                     (QuestionDifficulty.Medium, 3), (QuestionDifficulty.Medium, 4),
                     (QuestionDifficulty.Hard, 5), (QuestionDifficulty.Hard, 6)
                 })
        {
            db.PracticeQuestions.Add(new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                CloId = clo1.Id,
                RubricId = pRubric.Id,
                Title = $"PQ {diff} {idx}",
                Content = $"Practice content {diff} {idx}",
                SampleAnswer = new string('M', 65),
                Difficulty = diff,
                BloomLevel = BloomLevel.Apply,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true,
                IsDeleted = false
            });
        }
        await db.SaveChangesAsync();

        var configHandler = new UpdateCourseConfigurationCommandHandler(db);
        var startMock = new StartMockExamCommandHandler(db);

        // Trước khi cấu hình thi thử: môn chỉ có cấu trúc Official -> StartMockExam bị chặn 409
        var beforeConfig = await startMock.Handle(new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), default);
        beforeConfig.IsSuccess.Should().BeFalse();
        beforeConfig.Error.Should().StartWith("CONFLICT:");

        // 1. Gọi UpdateCourseConfiguration lần 1 -> tạo mới đúng 1 mock ExamStructure active khớp TotalQuestions/Duration/Easy/Medium/Hard
        var firstSave = await configHandler.Handle(new UpdateCourseConfigurationCommand(
            course.Id, 60, 2, true, ExamInputMode.VoiceWithTranscriptEdit)
        {
            ActorRole = $"department_head:{head.Id}",
            MockExamDurationMinutes = 25,
            MockExamDifficultyDistribution = "{\"easy\":1,\"medium\":2,\"hard\":1}"
        }, default);
        firstSave.IsSuccess.Should().BeTrue(firstSave.Error);

        var mockStructuresAfterFirst = await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Mock)
            .ToListAsync();
        mockStructuresAfterFirst.Should().ContainSingle();
        var mockStruct = mockStructuresAfterFirst[0];
        mockStruct.IsActive.Should().BeTrue();
        mockStruct.Name.Should().Be($"Cấu trúc Thi thử {course.Code}");
        mockStruct.CreatedBy.Should().Be(head.Id);
        mockStruct.TotalQuestions.Should().Be(4);
        mockStruct.DurationMinutes.Should().Be(25);
        mockStruct.EasyCount.Should().Be(1);
        mockStruct.MediumCount.Should().Be(2);
        mockStruct.HardCount.Should().Be(1);
        mockStruct.BloomDistribution.Should().Be(course.MockExamBloomDistribution);

        // Cấu trúc Official không hề bị chạm tới
        var officialAfterFirst = await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == officialStructureId);
        officialAfterFirst.IsActive.Should().BeTrue();
        officialAfterFirst.DurationMinutes.Should().Be(30);
        officialAfterFirst.TotalQuestions.Should().Be(1);

        // StartMockExam sử dụng đúng 25 phút & 4 câu vừa cấu hình
        var mockAttempt1 = await startMock.Handle(new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), default);
        mockAttempt1.IsSuccess.Should().BeTrue(mockAttempt1.Error);
        mockAttempt1.Value.DurationMinutes.Should().Be(25);
        mockAttempt1.Value.Questions.Should().HaveCount(4);

        // 2. Gọi UpdateCourseConfiguration lần 2 -> cập nhật trực tiếp cùng bản ghi mockStruct (không tạo trùng), không đụng Official
        var secondSave = await configHandler.Handle(new UpdateCourseConfigurationCommand(
            course.Id, 90, 2, false, ExamInputMode.VoiceOnly)
        {
            ActorRole = $"department_head:{head.Id}",
            MockExamDurationMinutes = 18,
            MockExamDifficultyDistribution = "{\"easy\":2,\"medium\":1,\"hard\":0}"
        }, default);
        secondSave.IsSuccess.Should().BeTrue(secondSave.Error);

        var mockStructuresAfterSecond = await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Mock)
            .ToListAsync();
        mockStructuresAfterSecond.Should().ContainSingle();
        mockStructuresAfterSecond[0].Id.Should().Be(mockStruct.Id);
        mockStructuresAfterSecond[0].IsActive.Should().BeTrue();
        mockStructuresAfterSecond[0].TotalQuestions.Should().Be(3);
        mockStructuresAfterSecond[0].DurationMinutes.Should().Be(18);
        mockStructuresAfterSecond[0].EasyCount.Should().Be(2);
        mockStructuresAfterSecond[0].MediumCount.Should().Be(1);
        mockStructuresAfterSecond[0].HardCount.Should().Be(0);

        // StartMockExam ngay sau lần 2 lấy đúng 18 phút & 3 câu mới cập nhật
        var mockAttempt2 = await startMock.Handle(new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), default);
        mockAttempt2.IsSuccess.Should().BeTrue(mockAttempt2.Error);
        mockAttempt2.Value.DurationMinutes.Should().Be(18);
        mockAttempt2.Value.Questions.Should().HaveCount(3);
        (await MockExamClockHelper.ResolveActiveStructureDurationsByCourseAsync(db, [course.Id], default))[course.Id].Should().Be(18);

        // Official structure vẫn nguyên vẹn
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == officialStructureId)).IsActive.Should().BeTrue();
    }

    [Fact(DisplayName = "WS1-RT-01: Đổi MockExamTotalQuestions xóa phân bổ độ khó cũ lệch tổng, chặn gửi đồng thời lệch tổng (VALIDATION) và StartMockExam bốc đúng số câu mới")]
    public async Task UpdateCourseConfiguration_ResetsStaleDifficultyDistribution_RejectsMismatch_AndPreservesBloomOnCreate()
    {
        var (db, head, _, lecturer, _, semester, course, clo1, _, _, _, _, _, _) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        course.MockExamBloomDistribution = "{\"Remember\":2,\"Understand\":2,\"Apply\":2}";
        var student = new User { Id = Guid.NewGuid(), Email = "sv-rt1@ws1.test", FullName = "SV RT1", Role = UserRole.Student, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id, Code = "SE1803", Name = "SE1803", JoinCode = "JOIN03", IsActive = true };
        var enrollment = new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student.Id, Status = "enrolled" };
        var pRubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Practice Rubric RT1",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        db.Users.Add(student);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(enrollment);
        db.Rubrics.Add(pRubric);
        for (var i = 1; i <= 6; i++)
        {
            db.PracticeQuestions.Add(new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                CloId = clo1.Id,
                RubricId = pRubric.Id,
                Title = $"RT1 Q{i}",
                Content = $"RT1 content {i}",
                SampleAnswer = new string('R', 65),
                Difficulty = i <= 2 ? QuestionDifficulty.Easy : i <= 4 ? QuestionDifficulty.Medium : QuestionDifficulty.Hard,
                BloomLevel = i <= 2 ? BloomLevel.Remember : i <= 4 ? BloomLevel.Understand : BloomLevel.Apply,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true,
                IsDeleted = false
            });
        }
        await db.SaveChangesAsync();

        var configHandler = new UpdateCourseConfigurationCommandHandler(db);

        // 1. Gửi đồng thời MockExamTotalQuestions != tổng MockExamDifficultyDistribution -> VALIDATION
        var mismatch = await configHandler.Handle(new UpdateCourseConfigurationCommand(course.Id, 60, 2, true)
        {
            ActorRole = $"department_head:{head.Id}",
            MockExamDurationMinutes = 20,
            MockExamTotalQuestions = 6,
            MockExamDifficultyDistribution = "{\"easy\":1,\"medium\":2,\"hard\":1}"
        }, default);
        mismatch.IsSuccess.Should().BeFalse();
        mismatch.Error.Should().StartWith("VALIDATION:");

        // 2. Lưu hợp lệ lần 1 với 4 câu theo độ khó -> tạo mock structure bảo toàn BloomDistribution của course
        var save1 = await configHandler.Handle(new UpdateCourseConfigurationCommand(course.Id, 60, 2, true)
        {
            ActorRole = $"department_head:{head.Id}",
            MockExamDurationMinutes = 20,
            MockExamTotalQuestions = 4,
            MockExamDifficultyDistribution = "{\"easy\":1,\"medium\":2,\"hard\":1}"
        }, default);
        save1.IsSuccess.Should().BeTrue(save1.Error);

        var mockStruct = await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Mock)
            .SingleAsync();
        mockStruct.TotalQuestions.Should().Be(4);
        mockStruct.EasyCount.Should().Be(1);
        mockStruct.MediumCount.Should().Be(2);
        mockStruct.HardCount.Should().Be(1);
        mockStruct.BloomDistribution.Should().Be("{\"Remember\":2,\"Understand\":2,\"Apply\":2}");

        // 3. Đổi MockExamTotalQuestions = 6 mà KHÔNG gửi MockExamDifficultyDistribution -> xóa difficulty cũ & reset Easy/Medium/Hard = 0
        var save2 = await configHandler.Handle(new UpdateCourseConfigurationCommand(course.Id, 60, 2, true)
        {
            ActorRole = $"department_head:{head.Id}",
            MockExamDurationMinutes = 35,
            MockExamTotalQuestions = 6
        }, default);
        save2.IsSuccess.Should().BeTrue(save2.Error);
        save2.Value.MockExamDifficultyDistribution.Should().BeNull();
        save2.Value.MockExamTotalQuestions.Should().Be(6);

        var updatedMock = await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == mockStruct.Id);
        updatedMock.TotalQuestions.Should().Be(6);
        updatedMock.DurationMinutes.Should().Be(35);
        updatedMock.EasyCount.Should().Be(0);
        updatedMock.MediumCount.Should().Be(0);
        updatedMock.HardCount.Should().Be(0);

        // 4. StartMockExam bốc đúng 6 câu & 35 phút (không bị kẹt ở 4 câu cũ!)
        var started = await new StartMockExamCommandHandler(db).Handle(
            new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), default);
        started.IsSuccess.Should().BeTrue(started.Error);
        started.Value.Questions.Should().HaveCount(6);
        started.Value.DurationMinutes.Should().Be(35);
    }

    [Fact(DisplayName = "WS1-RT-02: GetExamStructures(mockOnly=false) chỉ trả Official; cấu trúc Official cô lập hoàn toàn khỏi UpdateCourseConfiguration và StartMockExam")]
    public async Task ExamStructureClassification_MockOnlyFalse_AndOfficialStructureIsolation()
    {
        var (db, head, _, lecturer, _, semester, course, _, _, _, _, officialStructureId, _, _) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        var student = new User { Id = Guid.NewGuid(), Email = "sv-rt2@ws1.test", FullName = "SV RT2", Role = UserRole.Student, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id, Code = "SE1804", Name = "SE1804", JoinCode = "JOIN04", IsActive = true };
        var enrollment = new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student.Id, Status = "enrolled" };
        db.Users.Add(student);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(enrollment);
        await db.SaveChangesAsync();

        // StartMockExam & ClockHelper KHÔNG bốc officialStructureId
        var startBlocked = await new StartMockExamCommandHandler(db).Handle(
            new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), default);
        startBlocked.IsSuccess.Should().BeFalse();
        startBlocked.Error.Should().StartWith("CONFLICT:");
        (await MockExamClockHelper.ResolveActiveStructureDurationsByCourseAsync(db, [course.Id], default))
            .Should().NotContainKey(course.Id);

        // UpdateCourseConfiguration tạo mock structure RIÊNG, tuyệt đối không sửa hay tắt officialStructureId
        var cfg = await new UpdateCourseConfigurationCommandHandler(db).Handle(
            new UpdateCourseConfigurationCommand(course.Id, 60, 2, true)
            {
                ActorRole = $"department_head:{head.Id}",
                MockExamDurationMinutes = 25,
                MockExamTotalQuestions = 3
            }, default);
        cfg.IsSuccess.Should().BeTrue(cfg.Error);

        var reloadedOfficial = await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == officialStructureId);
        reloadedOfficial.IsActive.Should().BeTrue();
        reloadedOfficial.DurationMinutes.Should().Be(30);
        reloadedOfficial.TotalQuestions.Should().Be(1);

        var getHandler = new GetExamStructuresQueryHandler(db);
        var mockOnly = await getHandler.Handle(
            new GetExamStructuresQuery(course.Id, IsActive: true, ActorUserId: head.Id, ActorRole: head.Role, MockOnly: true), default);
        mockOnly.Value.Should().ContainSingle();
        var createdMockId = mockOnly.Value[0].Id;
        createdMockId.Should().NotBe(officialStructureId);

        var officialOnly = await getHandler.Handle(
            new GetExamStructuresQuery(course.Id, IsActive: true, ActorUserId: head.Id, ActorRole: head.Role, MockOnly: false), default);
        officialOnly.IsSuccess.Should().BeTrue(officialOnly.Error);
        officialOnly.Value.Select(s => s.Id).Should().Contain(officialStructureId);
        officialOnly.Value.Select(s => s.Id).Should().NotContain(createdMockId);
    }

    [Fact(DisplayName = "WS1-RT-03: UpdateInPlace ghi AuditLog + Notification, và tự tạo phiên bản mới (không nổ OneWayLockException) khi có đề !IsActive đã bàn giao hoặc phiên thi khác trỏ chung")]
    public async Task ConfigureUpdateInPlace_AuditsNotifies_AndCreatesNewVersionOnInactiveHandedOverOrSharedSession()
    {
        var (db, head, _, lecturer, _, semester, course, clo1, clo2, _, session, originalStructureId, _, _) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        var workflow = new ExamPreparationCommandHandler(db);
        var beforeNotif = await db.Notifications.CountAsync(n => n.UserId == lecturer.Id);

        // 1. UpdateInPlace thành công -> ghi AuditLog & gửi Notification cho giảng viên đã được phân công
        var inPlaceOk = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc v1-edit", 2, 35, 1, 1, 0, [clo1.Id, clo2.Id], 30, UpdateInPlace: true)), default);
        inPlaceOk.IsSuccess.Should().BeTrue(inPlaceOk.Error);
        JsonSerializer.Serialize(inPlaceOk.Value).Should().Contain("\"UpdatedInPlace\":true");
        (await db.AuditLogs.AnyAsync(a => a.Action == "EXAM_BLUEPRINT_UPDATED_IN_PLACE" && a.EntityId == originalStructureId && a.UserId == head.Id)).Should().BeTrue();
        (await db.Notifications.CountAsync(n => n.UserId == lecturer.Id)).Should().Be(beforeNotif + 1);

        // 2. Có đề !IsActive đã gắn official_exam_session_sets -> UpdateInPlace PHẢI tự chuyển tạo phiên bản mới, KHÔNG nổ OneWayLockException!
        var inactiveHandedSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            StructureId = originalStructureId,
            CourseId = course.Id,
            SetCode = "INACTIVE-HANDED-01",
            Status = ExamSetStatus.Official,
            IsSampleSet = false,
            IsActive = false,
            CreatedBy = head.Id
        };
        db.ExamSets.Add(inactiveHandedSet);
        db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamSetId = inactiveHandedSet.Id,
            StructureId = originalStructureId,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = DateTime.UtcNow,
            RevokedAt = DateTime.UtcNow,
            RevokedBy = head.Id
        });
        await db.SaveChangesAsync();

        var afterInactiveHandedOver = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc v2-safe", 2, 40, 1, 1, 0, [clo1.Id], 30, UpdateInPlace: true)), default);
        afterInactiveHandedOver.IsSuccess.Should().BeTrue(afterInactiveHandedOver.Error);
        JsonSerializer.Serialize(afterInactiveHandedOver.Value).Should().Contain("\"UpdatedInPlace\":false");
        var v2StructureId = session.ExamStructureId!.Value;
        v2StructureId.Should().NotBe(originalStructureId);

        // 3. Phiên thi khác trỏ chung v2StructureId -> UpdateInPlace PHẢI tạo phiên bản mới v3, giữ nguyên v2 cho phiên kia!
        db.OfficialExamSessions.Add(new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamAttemptType = OfficialExamAttemptType.RetakeExam,
            ExamStructureId = v2StructureId,
            Title = "Shared Session RE",
            ExamDate = new DateOnly(2026, 12, 29),
            Status = "scheduled"
        });
        await db.SaveChangesAsync();

        var afterShared = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc v3-unshared", 3, 45, 1, 1, 1, [clo1.Id, clo2.Id], 30, UpdateInPlace: true)), default);
        afterShared.IsSuccess.Should().BeTrue(afterShared.Error);
        JsonSerializer.Serialize(afterShared.Value).Should().Contain("\"UpdatedInPlace\":false");
        session.ExamStructureId.Should().NotBe(v2StructureId);
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v2StructureId)).Name.Should().Be("Cấu trúc v2-safe");
    }

    [Fact(DisplayName = "WS1-RT-04: UpdateAssignment chặn cấu trúc cũ; DeleteAssignment gửi Notification, chặn đề REJECTED active và ExamPaperProtection chặn tách đề Official đã lưu trữ")]
    public async Task Assignments_StaleStructureGuard_DeleteNotification_AndRejectedActiveBlock()
    {
        var (db, head, _, lecturer, _, _, course, clo1, _, _, session, _, assignmentId, _) =
            await SeedPreparedSessionAsync();
        await using var _ = db;

        var workflow = new ExamPreparationCommandHandler(db);

        // 1. Tạo phiên bản cấu trúc mới -> assignment cũ không còn khớp session.ExamStructureId -> UpdateAssignment bị chặn CONFLICT
        (await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc mới v2", 1, 30, 0, 1, 0, [clo1.Id], 30, UpdateInPlace: false)), default)).IsSuccess.Should().BeTrue();
        var staleUpdate = await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(3, DateTime.UtcNow.AddDays(6), "Stale edit")), default);
        staleUpdate.IsSuccess.Should().BeFalse();
        staleUpdate.Error.Should().StartWith("CONFLICT:");

        // 2. Tạo phân công trên cấu trúc hiện tại, gắn đề active ở trạng thái REJECTED -> DeleteAssignment vẫn chặn CONFLICT
        var newStructureId = session.ExamStructureId!.Value;
        var assignNew = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Assign,
            Assignment: new(newStructureId, lecturer.Id, 2, DateTime.UtcNow.AddDays(5))), default);
        assignNew.IsSuccess.Should().BeTrue(assignNew.Error);
        var newAssignmentId = await db.ExamAuthoringAssignments
            .Where(a => a.StructureId == newStructureId && a.LecturerId == lecturer.Id)
            .Select(a => a.Id)
            .SingleAsync();

        var rejectedActiveSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            StructureId = newStructureId,
            CourseId = course.Id,
            AssignmentId = newAssignmentId,
            CreatedBy = lecturer.Id,
            SetCode = "REJ-ACTIVE-01",
            Status = ExamSetStatus.Rejected,
            IsActive = true
        };
        db.ExamSets.Add(rejectedActiveSet);
        await db.SaveChangesAsync();

        var blockedByRejected = await workflow.Handle(new(newAssignmentId, head.Id, head.Role, PreparationAction.DeleteAssignment), default);
        blockedByRejected.IsSuccess.Should().BeFalse();
        blockedByRejected.Error.Should().StartWith("CONFLICT:");

        // 3. DeleteAssignment trên assignment không có đề active -> thành công & gửi Notification báo giảng viên
        var notifBeforeDelete = await db.Notifications.CountAsync(n => n.UserId == lecturer.Id);
        var deleteOk = await workflow.Handle(new(assignmentId, head.Id, head.Role, PreparationAction.DeleteAssignment), default);
        deleteOk.IsSuccess.Should().BeTrue(deleteOk.Error);
        (await db.Notifications.CountAsync(n => n.UserId == lecturer.Id)).Should().Be(notifBeforeDelete + 1);
        (await db.Notifications.AnyAsync(n => n.UserId == lecturer.Id && n.Title.Contains("gỡ phân công"))).Should().BeTrue();

        // 4. Đề !IsActive ở trạng thái Official -> DeleteAssignment chặn CONFLICT và ExamPaperProtection chặn tách trực tiếp
        var assign3 = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Assign,
            Assignment: new(newStructureId, head.Id == lecturer.Id ? Guid.NewGuid() : lecturer.Id, 1, DateTime.UtcNow.AddDays(5))), default);
        assign3.IsSuccess.Should().BeFalse();

        var lecturer2 = new User { Id = Guid.NewGuid(), Email = "lec2-rt4@ws1.test", FullName = "GV 2", Role = UserRole.Lecturer, IsActive = true };
        db.Users.Add(lecturer2);
        db.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = session.SemesterId,
            LecturerUserId = lecturer2.Id,
            AssignedByUserId = head.Id,
            IsActive = true
        });
        await db.SaveChangesAsync();

        (await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Assign,
            Assignment: new(newStructureId, lecturer2.Id, 1, DateTime.UtcNow.AddDays(5))), default)).IsSuccess.Should().BeTrue();
        var lec2AssignmentId = await db.ExamAuthoringAssignments
            .Where(a => a.StructureId == newStructureId && a.LecturerId == lecturer2.Id)
            .Select(a => a.Id)
            .SingleAsync();
        var archivedOfficial = new ExamSet
        {
            Id = Guid.NewGuid(),
            StructureId = newStructureId,
            CourseId = course.Id,
            AssignmentId = lec2AssignmentId,
            CreatedBy = lecturer2.Id,
            SetCode = "ARCH-OFF-01",
            Status = ExamSetStatus.Official,
            IsActive = false
        };
        db.ExamSets.Add(archivedOfficial);
        await db.SaveChangesAsync();

        var deleteBlockedOfficial = await workflow.Handle(new(lec2AssignmentId, head.Id, head.Role, PreparationAction.DeleteAssignment), default);
        deleteBlockedOfficial.IsSuccess.Should().BeFalse();
        deleteBlockedOfficial.Error.Should().StartWith("CONFLICT:");

        // Direct DbContext detach of archived Official set + assignment delete MUST throw OneWayLockException
        archivedOfficial.AssignmentId = null;
        var trackedLec2Assign = await db.ExamAuthoringAssignments.SingleAsync(a => a.Id == lec2AssignmentId);
        db.ExamAuthoringAssignments.Remove(trackedLec2Assign);
        await db.Invoking(x => x.SaveChangesAsync()).Should().ThrowAsync<OneWayLockException>();
    }
}
