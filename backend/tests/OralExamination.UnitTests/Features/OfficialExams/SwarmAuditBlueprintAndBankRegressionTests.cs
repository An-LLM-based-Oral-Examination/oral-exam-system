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
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CurateExamQuestionBank;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.ExamSetBank;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries;
using OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSets;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestionById;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestions;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class SwarmAuditBlueprintAndBankRegressionTests
{
    private static OralExamDbContext CreateDb(bool withOneWayLock = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"swarm-bp-bank-{Guid.NewGuid():N}");
        if (withOneWayLock)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private static async Task<(
        OralExamDbContext Db,
        User Head,
        User OtherHead,
        User Officer,
        User Lecturer,
        User OtherLecturer,
        Semester Sem1,
        Semester Sem2,
        Course Course,
        CourseClo Clo1,
        CourseQuestionType TypeTheory,
        CourseQuestionType TypeCode,
        Rubric Rubric)> SeedBaseAsync(bool withOneWayLock = false)
    {
        var db = CreateDb(withOneWayLock);
        var head = new User { Id = Guid.NewGuid(), Email = "head@swarm.test", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var otherHead = new User { Id = Guid.NewGuid(), Email = "otherhead@swarm.test", FullName = "Trưởng BM Khác", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@swarm.test", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec1@swarm.test", FullName = "Giảng viên 1", Role = UserRole.Lecturer, IsActive = true };
        var otherLecturer = new User { Id = Guid.NewGuid(), Email = "lec2@swarm.test", FullName = "Giảng viên 2", Role = UserRole.Lecturer, IsActive = true };

        var sem1 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var sem2 = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "Spring 2027", StartDate = new(2027, 1, 1), EndDate = new(2027, 4, 30), IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", SemesterId = sem1.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo1 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Architecture", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var typeTheory = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "THEORY", Name = "Lý thuyết", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var typeCode = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "CODE", Name = "Thực hành", DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric chuẩn 10đ",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Phân tích", MaxScore = 6.00m, Weight = 0.6m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Ví dụ", MaxScore = 4.00m, Weight = 0.4m, OrderIndex = 2 }
            ]
        };

        db.Users.AddRange(head, otherHead, officer, lecturer, otherLecturer);
        db.Semesters.AddRange(sem1, sem2);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseClos.Add(clo1);
        db.CourseQuestionTypes.AddRange(typeTheory, typeCode);
        db.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, LecturerUserId = otherLecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        db.Rubrics.Add(rubric);
        await db.SaveChangesAsync();

        return (db, head, otherHead, officer, lecturer, otherLecturer, sem1, sem2, course, clo1, typeTheory, typeCode, rubric);
    }

    private static async Task<(ExamStructure Structure, ExamStructureSection Section, ExamStructureSlot Slot1, ExamStructureSlot Slot2)> SeedTwoSlotBlueprintAsync(
        OralExamDbContext db,
        Guid courseId,
        Guid headId,
        Guid cloId,
        Guid type1Id,
        Guid type2Id,
        int durationMinutes = 30,
        string? slot1Bloom = null,
        string? slot2Bloom = null)
    {
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            CreatedBy = headId,
            Name = "Blueprint 2 Slots",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 2,
            MediumCount = 2,
            DurationMinutes = durationMinutes,
            RequiredSetCount = 2,
            IsActive = true
        };
        var section = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Phần 1",
            DurationMinutes = durationMinutes
        };
        var slot1 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = type1Id,
            CloId = cloId,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = slot1Bloom,
            MaxPoints = 5.00m
        };
        var slot2 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            SlotOrderInSection = 2,
            GlobalOrderIndex = 2,
            QuestionTypeId = type2Id,
            CloId = cloId,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = slot2Bloom,
            MaxPoints = 5.00m
        };

        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.AddRange(slot1, slot2);
        await db.SaveChangesAsync();
        return (structure, section, slot1, slot2);
    }

    [Fact(DisplayName = "SWARM-BP-01: InlineManualQuestions với RubricId sẵn có không gây lỗi trùng PK Rubric, chặn Rubric thuộc PaperCopy và UpdateExamSet bảo toàn đúng Slot hiện hữu")]
    public async Task InlineManualQuestions_ExistingRubricId_PaperCopyRubricGuard_AndUpdatePreservesSlots()
    {
        var (db, head, _, _, lecturer, _, _, _, course, clo1, typeTheory, typeCode, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var (structure, _, slot1, slot2) = await SeedTwoSlotBlueprintAsync(
            db, course.Id, head.Id, clo1.Id, typeTheory.Id, typeCode.Id);

        // 1. CreateExamSet với 1 InlineManualQuestion dùng RubricId sẵn có (gán vào Slot 2, bỏ trống Slot 1)
        var createHandler = new CreateExamSetCommandHandler(db);
        var createRes = await createHandler.Handle(new CreateExamSetCommand(
            structure.Id,
            course.Id,
            null,
            "INLINE-RUBRIC-01",
            [],
            lecturer.Id,
            lecturer.Role,
            AssignmentId: null,
            IsSampleSet: false,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline Q Slot 1",
                    Content = "Giải thích Dependency Inversion Principle trong Clean Architecture.",
                    SampleAnswer = new string('A', 60),
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id,
                    QuestionTypeId = typeTheory.Id,
                    RubricId = rubric.Id
                }
            ]), default);

        createRes.IsSuccess.Should().BeTrue(createRes.Error);
        createRes.Value.Questions.Should().ContainSingle();
        createRes.Value.Questions[0].QuestionTypeName.Should().Be("Lý thuyết");

        // Rubric gốc giữ nguyên đúng 1 bản ghi, chỉ thêm 1 bản sao Rubric của PaperCopy
        (await db.Rubrics.AsNoTracking().CountAsync(r => r.Id == rubric.Id)).Should().Be(1);
        var createdInlineSource = await db.ExamQuestions.AsNoTracking()
            .SingleAsync(q => !q.IsPaperCopy && q.Title == "Inline Q Slot 1");
        createdInlineSource.RubricId.Should().Be(rubric.Id);

        // 2. Chặn dùng RubricId thuộc PaperCopy
        var paperCopyRubricId = await db.ExamQuestions.AsNoTracking()
            .Where(q => q.IsPaperCopy)
            .Select(q => q.RubricId)
            .FirstAsync();
        var blockedPaperCopyRubric = await createHandler.Handle(new CreateExamSetCommand(
            structure.Id,
            course.Id,
            null,
            "INLINE-PAPERCOPY-RUBRIC",
            [],
            lecturer.Id,
            lecturer.Role,
            AssignmentId: null,
            IsSampleSet: false,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline Bad Rubric",
                    Content = "Nội dung câu hỏi thử dùng rubric của paper copy.",
                    SampleAnswer = new string('B', 60),
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id,
                    QuestionTypeId = typeTheory.Id,
                    RubricId = paperCopyRubricId
                }
            ]), default);
        blockedPaperCopyRubric.IsSuccess.Should().BeFalse();
        blockedPaperCopyRubric.Error.Should().StartWith("UNPROCESSABLE:");

        // 3. Tạo bản nháp chỉ có 1 câu ở Slot 2 -> UpdateExamSet chỉ thêm 1 InlineManualQuestion (dùng RubricId sẵn có)
        //    PHẢI giữ câu cũ đúng Slot 2 và đặt câu inline mới vào Slot 1!
        var bankQ2 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeCode.Id,
            RubricId = rubric.Id,
            Title = "Bank Q Slot 2",
            Content = "Triển khai CQRS handler với MediatR.",
            SampleAnswer = new string('C', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = lecturer.Id,
            IsActive = true
        };
        db.ExamQuestions.Add(bankQ2);
        await db.SaveChangesAsync();

        var draftSlot2Only = await createHandler.Handle(new CreateExamSetCommand(
            structure.Id,
            course.Id,
            null,
            "SLOT2-PRESERVE-01",
            [],
            lecturer.Id,
            lecturer.Role,
            AssignmentId: null,
            IsSampleSet: false,
            InlineManualQuestions: null,
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot2.Id, bankQ2.Id)]), default);
        draftSlot2Only.IsSuccess.Should().BeTrue(draftSlot2Only.Error);
        var originalSlot2QuestionId = draftSlot2Only.Value.Questions.Single().QuestionId;

        var updateRes = await new UpdateExamSetCommandHandler(db).Handle(new UpdateExamSetCommand(
            draftSlot2Only.Value.Id,
            SetCode: null,
            QuestionIds: null,
            ActorUserId: lecturer.Id,
            ActorRole: lecturer.Role,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline Added To Slot 1",
                    Content = "Trình bày vai trò của Domain Layer trong Clean Architecture.",
                    SampleAnswer = new string('D', 60),
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id,
                    QuestionTypeId = typeTheory.Id,
                    RubricId = rubric.Id
                }
            ],
            SlotAssignments: null), default);

        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);
        updateRes.Value.Questions.Should().HaveCount(2);
        updateRes.Value.Questions.Single(q => q.StructureSlotId == slot2.Id).QuestionId.Should().Be(originalSlot2QuestionId);
        updateRes.Value.Questions.Single(q => q.StructureSlotId == slot1.Id).Title.Should().Be("Inline Added To Slot 1");
        updateRes.Value.Questions.Single(q => q.StructureSlotId == slot1.Id).QuestionTypeName.Should().Be("Lý thuyết");
    }

    [Fact(DisplayName = "SWARM-BP-02: Phân công kho đầu kỳ (SessionId=null) chống trùng câu chéo/OFFICIAL, mở GET authoring-assignments RBAC 403/404 và SubmitExamAssignment đồng bộ NeedsRevision + Notification")]
    public async Task BankAuthoringAssignment_AntiDuplicate_GetEndpointRbac_AndBatchSubmitSync()
    {
        var (db, head, otherHead, officer, lecturer, otherLecturer, sem1, _, course, clo1, typeTheory, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Single-Slot Blueprint",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            MediumCount = 1,
            DurationMinutes = 20,
            RequiredSetCount = 2,
            IsActive = true
        };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 20 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };

        ExamQuestion MakeBankQ(string title, string approval = ApprovalStatus.Approved, bool active = true, Guid? owner = null) => new()
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeTheory.Id,
            RubricId = rubric.Id,
            Title = title,
            Content = $"Nội dung câu hỏi {title}",
            SampleAnswer = new string('S', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = approval,
            BankCurationStatus = approval == ApprovalStatus.Approved ? BankCurationStatus.BankReady : BankCurationStatus.PendingCuration,
            SubmittedBy = owner ?? lecturer.Id,
            IsActive = active
        };

        var q1 = MakeBankQ("Bank Q1");
        var qOfficialUsed = MakeBankQ("Bank Q Official Used");
        var qPriv1 = MakeBankQ("Private Q1", ApprovalStatus.NeedsRevision, active: false, owner: lecturer.Id);
        var qPriv2 = MakeBankQ("Private Q2", ApprovalStatus.Draft, active: false, owner: lecturer.Id);

        var existingOfficial = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "EXISTING-OFF-01",
            Status = ExamSetStatus.Official,
            IsActive = true,
            CreatedBy = otherLecturer.Id
        };
        var officialCopy = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeTheory.Id,
            RubricId = rubric.Id,
            OriginQuestionId = qOfficialUsed.Id,
            Title = qOfficialUsed.Title,
            Content = qOfficialUsed.Content,
            SampleAnswer = qOfficialUsed.SampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = otherLecturer.Id,
            IsPaperCopy = true,
            IsActive = true
        };
        var sessionWithoutStruct = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem1.Id,
            ExamStructureId = null,
            Title = "Kỳ thi gắn structure tự động",
            ExamDate = new(2026, 12, 20),
            Status = "scheduled"
        };

        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamQuestions.AddRange(q1, qOfficialUsed, qPriv1, qPriv2, officialCopy);
        db.ExamSets.Add(existingOfficial);
        db.ExamSetQuestions.Add(new ExamSetQuestion
        {
            ExamSetId = existingOfficial.Id,
            ExamQuestionId = officialCopy.Id,
            SourceQuestionId = qOfficialUsed.Id,
            StructureSlotId = slot.Id,
            OrderIndex = 1
        });
        db.OfficialExamSessions.Add(sessionWithoutStruct);
        await db.SaveChangesAsync();

        var createAssignHandler = new CreateCourseAuthoringAssignmentsCommandHandler(db);

        // 1. CreateCourseAuthoringAssignments với sessionId != null tự đồng bộ session.ExamStructureId ??= structure.Id
        var sessionAssignRes = await createAssignHandler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            course.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = structure.Id,
                SessionId = sessionWithoutStruct.Id,
                Lecturers = [new ExamAuthorAllocation(otherLecturer.Id, 1)],
                Deadline = DateTime.UtcNow.AddDays(5)
            },
            head.Id,
            head.Role), default);
        sessionAssignRes.IsSuccess.Should().BeTrue(sessionAssignRes.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == sessionWithoutStruct.Id))
            .ExamStructureId.Should().Be(structure.Id);

        // 2. Tạo phân công bổ sung kho đầu kỳ (SessionId = null, SetCount = 2)
        var bankAssignRes = await createAssignHandler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            course.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = structure.Id,
                SessionId = null,
                Lecturers = [new ExamAuthorAllocation(lecturer.Id, 2)],
                Deadline = DateTime.UtcNow.AddDays(7),
                Notes = "Bổ sung kho đầu kỳ"
            },
            head.Id,
            head.Role), default);
        bankAssignRes.IsSuccess.Should().BeTrue(bankAssignRes.Error);

        var bankAssignmentId = await db.ExamAuthoringAssignments.AsNoTracking()
            .Where(a => a.CourseId == course.Id && a.SessionId == null && a.LecturerId == lecturer.Id)
            .Select(a => a.Id)
            .SingleAsync();

        // 3. Kiểm tra GET /api/v1/courses/{courseId}/authoring-assignments (RBAC 403, 404, filter bankOnly & lecturer scoping)
        var getAssignHandler = new GetCourseAuthoringAssignmentsQueryHandler(db);
        (await getAssignHandler.Handle(new GetCourseAuthoringAssignmentsQuery(course.Id, null, null, null, officer.Id, officer.Role), default))
            .Error.Should().Be(OfficialExamErrors.Forbidden);
        (await getAssignHandler.Handle(new GetCourseAuthoringAssignmentsQuery(course.Id, null, null, null, otherHead.Id, otherHead.Role), default))
            .Error.Should().Be(OfficialExamErrors.Forbidden);
        (await getAssignHandler.Handle(new GetCourseAuthoringAssignmentsQuery(Guid.NewGuid(), null, null, null, head.Id, head.Role), default))
            .Error.Should().StartWith("NOT_FOUND:");

        var headBankOnly = await getAssignHandler.Handle(new GetCourseAuthoringAssignmentsQuery(course.Id, null, null, BankOnly: true, head.Id, head.Role), default);
        headBankOnly.IsSuccess.Should().BeTrue(headBankOnly.Error);
        headBankOnly.Value.Should().ContainSingle(a => a.Id == bankAssignmentId && a.IsBankAssignment && a.SessionId == null);

        var lecOwnOnly = await getAssignHandler.Handle(new GetCourseAuthoringAssignmentsQuery(course.Id, null, null, BankOnly: null, lecturer.Id, lecturer.Role), default);
        lecOwnOnly.IsSuccess.Should().BeTrue(lecOwnOnly.Error);
        lecOwnOnly.Value.Should().ContainSingle().Which.Id.Should().Be(bankAssignmentId);

        // Kiểm tra route controller map 403/404 chuẩn
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<GetCourseAuthoringAssignmentsQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<List<CourseAuthoringAssignmentDto>>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học."));
        var bankController = new ExamSetBankController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, head.Id.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.DepartmentHead)
                    ], "test"))
                }
            }
        };
        var ctrlRes = await bankController.GetAuthoringAssignments(course.Id, bankOnly: true);
        ctrlRes.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status404NotFound);

        // 4. Phân công kho đầu kỳ chặn trùng câu của chính GV & câu thuộc OFFICIAL cùng cấu trúc
        var createSetHandler = new CreateExamSetCommandHandler(db);
        var set1 = await createSetHandler.Handle(new CreateExamSetCommand(
            structure.Id, course.Id, null, "BANK-ASS-01", [q1.Id], lecturer.Id, lecturer.Role, bankAssignmentId), default);
        set1.IsSuccess.Should().BeTrue(set1.Error);

        var dupOwn = await createSetHandler.Handle(new CreateExamSetCommand(
            structure.Id, course.Id, null, "BANK-ASS-DUP-OWN", [q1.Id], lecturer.Id, lecturer.Role, bankAssignmentId), default);
        dupOwn.IsSuccess.Should().BeFalse();
        dupOwn.Error.Should().StartWith("UNPROCESSABLE:");

        var dupOfficial = await createSetHandler.Handle(new CreateExamSetCommand(
            structure.Id, course.Id, null, "BANK-ASS-DUP-OFF", [qOfficialUsed.Id], lecturer.Id, lecturer.Role, bankAssignmentId), default);
        dupOfficial.IsSuccess.Should().BeFalse();
        dupOfficial.Error.Should().StartWith("UNPROCESSABLE:");

        // 5. Batch SubmitExamAssignment chặn trùng câu chéo giữa 2 bộ đề trong cùng batch khi SessionId == null
        var duplicateCopyA = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id, OriginQuestionId = q1.Id, Title = "Dup A", Content = "Content A", SampleAnswer = new string('X', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Draft, SubmittedBy = lecturer.Id, IsPaperCopy = true, IsActive = true };
        var bypassDupSet = new ExamSet { Id = Guid.NewGuid(), AssignmentId = bankAssignmentId, CourseId = course.Id, StructureId = structure.Id, CreatedBy = lecturer.Id, SetCode = "BANK-BYPASS-02", Status = ExamSetStatus.Draft, IsActive = true };
        db.ExamQuestions.Add(duplicateCopyA);
        db.ExamSets.Add(bypassDupSet);
        db.ExamSetQuestions.Add(new ExamSetQuestion { ExamSetId = bypassDupSet.Id, ExamQuestionId = duplicateCopyA.Id, SourceQuestionId = q1.Id, StructureSlotId = slot.Id, OrderIndex = 1 });
        await db.SaveChangesAsync();

        var batchSubmitHandler = new SubmitExamAssignmentCommandHandler(db);
        var crossDupRes = await batchSubmitHandler.Handle(
            new SubmitExamAssignmentCommand(bankAssignmentId, [set1.Value.Id, bypassDupSet.Id], lecturer.Id, lecturer.Role), default);
        crossDupRes.IsSuccess.Should().BeFalse();
        crossDupRes.Error.Should().StartWith("UNPROCESSABLE:");

        // Soft-archive bypassDupSet & set1 qua luồng chuẩn ArchiveDraft (tôn trọng ExamPaperProtection §5 cấm hard-delete ExamSet)
        var prepWorkflow = new ExamPreparationCommandHandler(db);
        (await prepWorkflow.Handle(new(bypassDupSet.Id, lecturer.Id, lecturer.Role, PreparationAction.ArchiveDraft), default))
            .IsSuccess.Should().BeTrue();
        (await prepWorkflow.Handle(new(set1.Value.Id, lecturer.Id, lecturer.Role, PreparationAction.ArchiveDraft), default))
            .IsSuccess.Should().BeTrue();

        var privSet1 = await createSetHandler.Handle(new CreateExamSetCommand(
            structure.Id, course.Id, null, "BANK-PRIV-01", [qPriv1.Id], lecturer.Id, lecturer.Role, bankAssignmentId), default);
        privSet1.IsSuccess.Should().BeTrue(privSet1.Error);
        var privSet2 = await createSetHandler.Handle(new CreateExamSetCommand(
            structure.Id, course.Id, null, "BANK-PRIV-02", [qPriv2.Id], lecturer.Id, lecturer.Role, bankAssignmentId), default);
        privSet2.IsSuccess.Should().BeTrue(privSet2.Error);

        // Mô phỏng PaperCopy của privSet1 đang ở trạng thái NeedsRevision & IsActive = false
        var privSet1Copy = await db.ExamQuestions.SingleAsync(q => q.Id == privSet1.Value.Questions.Single().QuestionId);
        privSet1Copy.ApprovalStatus = ApprovalStatus.NeedsRevision;
        privSet1Copy.IsActive = false;
        await db.SaveChangesAsync();

        var notifBefore = await db.Notifications.CountAsync(n => n.UserId == head.Id && n.Type == WorkflowNotificationTypes.ExamSetSubmitted);
        var batchOk = await batchSubmitHandler.Handle(
            new SubmitExamAssignmentCommand(bankAssignmentId, [privSet1.Value.Id, privSet2.Value.Id], lecturer.Id, lecturer.Role), default);
        batchOk.IsSuccess.Should().BeTrue(batchOk.Error);

        var reloadedCopy1 = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == privSet1Copy.Id);
        reloadedCopy1.ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);
        reloadedCopy1.IsActive.Should().BeTrue();
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qPriv1.Id)).ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qPriv2.Id)).ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);
        (await db.Notifications.CountAsync(n => n.UserId == head.Id && n.Type == WorkflowNotificationTypes.ExamSetSubmitted))
            .Should().Be(notifBefore + 2);
    }

    [Fact(DisplayName = "SWARM-BP-03: Bộ đề OFFICIAL có kỳ gốc bị cancelled vẫn bàn giao FROM_BANK thành công và CanRevoke đồng nhất khi ca thi đã publish")]
    public async Task HandOver_OfficialSetFromCancelledOriginSession_AndConsistentCanRevoke()
    {
        var (db, head, _, officer, lecturer, _, sem1, sem2, course, clo1, typeTheory, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Struct Cancelled Origin",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            MediumCount = 1,
            DurationMinutes = 20,
            RequiredSetCount = 1,
            IsActive = true
        };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 20 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };

        var cancelledSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem1.Id,
            ExamStructureId = structure.Id,
            Title = "FA26 Cancelled",
            ExamDate = new(2026, 12, 10),
            Status = "cancelled"
        };
        var cancelledAssignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SessionId = cancelledSession.Id,
            StructureId = structure.Id,
            LecturerId = lecturer.Id,
            AssignedBy = head.Id,
            SetCount = 1,
            Deadline = DateTime.UtcNow.AddDays(5)
        };
        var copyQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeTheory.Id,
            RubricId = rubric.Id,
            Title = "Official Q",
            Content = "Nội dung câu hỏi hợp lệ",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = lecturer.Id,
            IsPaperCopy = true,
            IsActive = true
        };
        var officialSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            AssignmentId = cancelledAssignment.Id,
            CourseId = course.Id,
            StructureId = structure.Id,
            CreatedBy = lecturer.Id,
            SetCode = "CANCELLED-ORIGIN-OFF-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var draftOnCancelled = new ExamSet
        {
            Id = Guid.NewGuid(),
            AssignmentId = cancelledAssignment.Id,
            CourseId = course.Id,
            StructureId = structure.Id,
            CreatedBy = lecturer.Id,
            SetCode = "CANCELLED-ORIGIN-DRAFT-01",
            Status = ExamSetStatus.Draft,
            IsActive = true
        };

        var newSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem2.Id,
            ExamStructureId = structure.Id,
            Title = "SP27 FE",
            ExamDate = new(2027, 4, 20),
            Status = "scheduled"
        };
        var publishedShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = newSession.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 1",
            StartTime = DateTime.UtcNow.AddDays(10),
            EndTime = DateTime.UtcNow.AddDays(10).AddMinutes(45),
            MaxSeats = 24,
            Status = "scheduled",
            IsExamPublished = true
        };

        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.OfficialExamSessions.AddRange(cancelledSession, newSession);
        db.ExamAuthoringAssignments.Add(cancelledAssignment);
        db.ExamQuestions.Add(copyQ);
        db.ExamSets.AddRange(officialSet, draftOnCancelled);
        db.ExamSetQuestions.AddRange(
            new ExamSetQuestion { ExamSetId = officialSet.Id, ExamQuestionId = copyQ.Id, StructureSlotId = slot.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = draftOnCancelled.Id, ExamQuestionId = copyQ.Id, StructureSlotId = slot.Id, OrderIndex = 1 });
        db.RealExamSessionShifts.Add(publishedShift);
        await db.SaveChangesAsync();

        // Draft thuộc kỳ gốc bị cancelled vẫn bị Validate chặn
        var draftLoaded = await db.ExamSets
            .Include(x => x.ExamSetQuestions).ThenInclude(q => q.ExamQuestion).ThenInclude(q => q.Rubric).ThenInclude(r => r.Criteria)
            .SingleAsync(x => x.Id == draftOnCancelled.Id);
        (await ExamPaperRules.Validate(db, draftLoaded, default)).Should().NotBeNull();

        // HandOver bộ đề OFFICIAL từ kỳ gốc bị cancelled sang newSession -> THÀNH CÔNG
        var workflow = new ExamPreparationCommandHandler(db);
        (await workflow.Handle(new(newSession.Id, officer.Id, officer.Role, PreparationAction.Request,
            Request: new(1, DateTime.UtcNow.AddDays(5))), default)).IsSuccess.Should().BeTrue();

        var handoverRes = await workflow.Handle(new(newSession.Id, head.Id, head.Role, PreparationAction.HandOver,
            Delivery: new([officialSet.Id])), default);
        handoverRes.IsSuccess.Should().BeTrue(handoverRes.Error);

        // Vì publishedShift.IsExamPublished == true -> CanRevoke PHẢI là false trên cả HandOver lẫn GetExamPreparation!
        var handoverJson = JsonSerializer.Serialize(handoverRes.Value);
        handoverJson.Should().Contain("\"CanRevoke\":false");

        var prepRes = await new GetExamPreparationQueryHandler(db).Handle(
            new GetExamPreparationQuery(newSession.Id, head.Id, head.Role), default);
        prepRes.IsSuccess.Should().BeTrue(prepRes.Error);
        var prepJson = JsonSerializer.Serialize(prepRes.Value);
        prepJson.Should().Contain("\"CanRevoke\":false");
    }

    [Fact(DisplayName = "SWARM-BP-04: GetExamPreparation tính đúng suggestedRequiredSetCount theo nhóm khung giờ, trừ set trùng học kỳ ở RE và bắt lệch thời lượng theo bộ đề v2")]
    public async Task GetExamPreparation_SuggestedSetsByShiftGroups_SameSemesterExclusion_AndHandedOverDurationMismatch()
    {
        var (db, head, _, officer, lecturer, _, sem1, _, course, clo1, typeTheory, _, _) = await SeedBaseAsync();
        await using var _ = db;

        var bpV1 = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP v1", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 30, IsActive = false };
        var bpV2 = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP v2", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = bpV1.Id, TotalQuestions = 1, DurationMinutes = 60, IsActive = true };

        var sessionFe = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = bpV1.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, Title = "FA26 FE", ExamDate = new(2026, 12, 15), Status = "scheduled" };
        var sessionRe = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = bpV1.Id, ExamAttemptType = OfficialExamAttemptType.RetakeExam, Title = "FA26 RE", ExamDate = new(2026, 12, 22), Status = "scheduled" };

        var t0 = DateTime.UtcNow.AddDays(10);
        // FE: 30 SV, 2 ca KHÁC khung giờ (mỗi ca 24 ghế) -> Ca 1 đầy 24 SV -> gợi ý PHẢI = 24
        var feShift1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionFe.Id, ShiftName = "FE Ca 1", RoomLab = "L1", StartTime = t0, EndTime = t0.AddMinutes(45), MaxSeats = 24, Status = "scheduled" };
        var feShift2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionFe.Id, ShiftName = "FE Ca 2", RoomLab = "L1", StartTime = t0.AddHours(2), EndTime = t0.AddHours(2).AddMinutes(45), MaxSeats = 24, Status = "scheduled" };

        // RE: 30 SV, 2 phòng CÙNG khung giờ (mỗi phòng 24 ghế) -> chia đều [15, 15] -> gợi ý PHẢI = 15
        var reShift1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionRe.Id, ShiftName = "RE Ca 1 P1", RoomLab = "L2", StartTime = t0.AddDays(5), EndTime = t0.AddDays(5).AddMinutes(45), MaxSeats = 24, Status = "scheduled" };
        var reShift2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionRe.Id, ShiftName = "RE Ca 1 P2", RoomLab = "L3", StartTime = t0.AddDays(5), EndTime = t0.AddDays(5).AddMinutes(45), MaxSeats = 24, Status = "scheduled" };

        var officialSetV2 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = bpV2.Id, CreatedBy = lecturer.Id, SetCode = "SET-V2-01", Status = ExamSetStatus.Official, IsActive = true };

        db.ExamStructures.AddRange(bpV1, bpV2);
        db.OfficialExamSessions.AddRange(sessionFe, sessionRe);
        db.RealExamSessionShifts.AddRange(feShift1, feShift2, reShift1, reShift2);
        db.ExamSets.Add(officialSetV2);

        for (var i = 0; i < 30; i++)
        {
            var studentId = Guid.NewGuid();
            db.Users.Add(new User { Id = studentId, Email = $"sv{i}@swarm.test", FullName = $"SV {i}", StudentCode = $"SE18{i:0000}", Role = UserRole.Student, IsActive = true });
            db.OfficialExamCandidates.Add(new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionFe.Id, StudentId = studentId, ImportedBy = officer.Id });
            db.OfficialExamCandidates.Add(new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionRe.Id, StudentId = studentId, ImportedBy = officer.Id });
        }

        // Bàn giao SET-V2-01 (60 phút) vào FE (đang ghim bpV1 30 phút, ca thi 45 phút)
        db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = sessionFe.Id,
            SemesterId = sem1.Id,
            CourseId = course.Id,
            ExamSetId = officialSetV2.Id,
            StructureId = bpV2.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        var reqFe = await workflow.Handle(new(sessionFe.Id, officer.Id, officer.Role, PreparationAction.Request, Request: new(1, DateTime.UtcNow.AddDays(3))), default);
        reqFe.IsSuccess.Should().BeTrue(reqFe.Error);
        JsonSerializer.Serialize(reqFe.Value).Should().Contain("\"SuggestedRequiredSetCount\":24");

        var reqRe = await workflow.Handle(new(sessionRe.Id, officer.Id, officer.Role, PreparationAction.Request, Request: new(1, DateTime.UtcNow.AddDays(3))), default);
        reqRe.IsSuccess.Should().BeTrue(reqRe.Error);
        JsonSerializer.Serialize(reqRe.Value).Should().Contain("\"SuggestedRequiredSetCount\":15");

        var prepFe = await new GetExamPreparationQueryHandler(db).Handle(new GetExamPreparationQuery(sessionFe.Id, head.Id, head.Role), default);
        prepFe.IsSuccess.Should().BeTrue(prepFe.Error);
        var prepFeJson = JsonSerializer.Serialize(prepFe.Value);
        prepFeJson.Should().Contain("\"SuggestedRequiredSetCount\":24");
        prepFeJson.Should().Contain("\"HasShiftDurationMismatch\":true");

        // Đợt RE cùng học kỳ không được tính bộ SET-V2-01 đã bàn giao cho FE -> ApprovedSetCount = 0 và Status != READY_FOR_HANDOVER
        var prepRe = await new GetExamPreparationQueryHandler(db).Handle(new GetExamPreparationQuery(sessionRe.Id, head.Id, head.Role), default);
        prepRe.IsSuccess.Should().BeTrue(prepRe.Error);
        var prepReJson = JsonSerializer.Serialize(prepRe.Value);
        prepReJson.Should().Contain("\"SuggestedRequiredSetCount\":15");
        prepReJson.Should().Contain("\"ApprovedSetCount\":0");
        prepReJson.Should().NotContain("\"Status\":\"READY_FOR_HANDOVER\"");
    }

    [Fact(DisplayName = "SWARM-BP-05: Lọc slot.BloomLevel, Search không phân biệt hoa thường, EnsureDefaultQuestionType tái kích hoạt inactive, TBM xem draft chính mình & TicketSectionStates khóa in-place")]
    public async Task SlotBloomFilter_CaseInsensitiveSearch_ReactivateDefaultType_DeptHeadOwnDraft_AndTicketSectionStateGuard()
    {
        var (db, head, _, officer, lecturer, _, sem1, _, course, clo1, typeTheory, typeCode, rubric) = await SeedBaseAsync();
        await using var _ = db;

        // 1. Slot BloomLevel filter trên GetAvailableExamSetQuestionsQueryHandler
        var (structure, section, slot1, _) = await SeedTwoSlotBlueprintAsync(
            db, course.Id, head.Id, clo1.Id, typeTheory.Id, typeCode.Id, slot1Bloom: BloomLevel.Analyze);

        var qAnalyze = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id, Title = "Clean Architecture Analyze", Content = "Phân tích trade-off Clean Architecture", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Analyze, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, SubmittedBy = lecturer.Id, IsActive = true };
        var qApply = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id, Title = "Clean Architecture Apply", Content = "Áp dụng Clean Architecture", SampleAnswer = new string('B', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, SubmittedBy = lecturer.Id, IsActive = true };
        db.ExamQuestions.AddRange(qAnalyze, qApply);
        await db.SaveChangesAsync();

        var availRes = await new GetAvailableExamSetQuestionsQueryHandler(db).Handle(
            new GetAvailableExamSetQuestionsQuery(structure.Id, lecturer.Id, lecturer.Role, SlotId: slot1.Id), default);
        availRes.IsSuccess.Should().BeTrue(availRes.Error);
        availRes.Value.Items.Should().ContainSingle().Which.QuestionId.Should().Be(qAnalyze.Id);

        // 2. GetQuestions Search case-insensitive + trim Difficulty/BloomLevel/ApprovalStatus & GetQuestionById
        var searchRes = await new GetQuestionsQueryHandler(db).Handle(new GetQuestionsQuery(
            CourseId: course.Id,
            ApprovalStatus: " approved ",
            Difficulty: " MEDIUM ",
            BloomLevel: " analyze ",
            Search: "  cLeAn ArChItEcTuRe ",
            UsageScope: "exam",
            ActorId: head.Id,
            ActorRole: head.Role), default);
        searchRes.IsSuccess.Should().BeTrue(searchRes.Error);
        searchRes.Value.Items.Should().ContainSingle().Which.Id.Should().Be(qAnalyze.Id);

        var byIdRes = await new GetQuestionByIdQueryHandler(db).Handle(
            new GetQuestionByIdQuery(qAnalyze.Id, head.Id, head.Role), default);
        byIdRes.IsSuccess.Should().BeTrue(byIdRes.Error);
        byIdRes.Value.Id.Should().Be(qAnalyze.Id);

        // 3. TBM xem được DRAFT của chính mình (nhưng vẫn ẩn DRAFT của GV khác) & SampleSet không bị gán nhầm SessionId
        var headOwnDraft = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "HEAD-DRAFT-01", Status = ExamSetStatus.Draft, IsActive = true };
        var lecDraft = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = lecturer.Id, SetCode = "LEC-DRAFT-01", Status = ExamSetStatus.Draft, IsActive = true };
        var sampleSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "SAMPLE-01", Status = ExamSetStatus.Official, IsSampleSet = true, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = structure.Id, Title = "Session Check", ExamDate = new(2026, 12, 20), Status = "scheduled" };
        db.ExamSets.AddRange(headOwnDraft, lecDraft, sampleSet);
        db.OfficialExamSessions.Add(session);
        await db.SaveChangesAsync();

        var bankSets = await new GetExamSetBankQueryHandler(db).Handle(
            new GetExamSetBankQuery(course.Id, null, null, null, null, 1, 20, head.Id, head.Role), default);
        bankSets.IsSuccess.Should().BeTrue(bankSets.Error);
        bankSets.Value.Items.Select(x => x.Id).Should().Contain(headOwnDraft.Id).And.NotContain(lecDraft.Id);

        var listSets = await new GetExamSetsQueryHandler(db).Handle(
            new GetExamSetsQuery(course.Id, SessionId: session.Id, Status: null, ActorUserId: head.Id, ActorRole: head.Role), default);
        listSets.IsSuccess.Should().BeTrue(listSets.Error);
        listSets.Value.Single(x => x.Id == sampleSet.Id).SessionId.Should().BeNull();

        var listAllHead = await new GetExamSetsQueryHandler(db).Handle(
            new GetExamSetsQuery(course.Id, SessionId: null, Status: null, ActorUserId: head.Id, ActorRole: head.Role), default);
        listAllHead.IsSuccess.Should().BeTrue(listAllHead.Error);
        listAllHead.Value.Select(x => x.Id).Should().Contain(headOwnDraft.Id).And.NotContain(lecDraft.Id);

        (await new GetExamSetByIdQueryHandler(db).Handle(new GetExamSetByIdQuery(headOwnDraft.Id, head.Id, head.Role), default))
            .IsSuccess.Should().BeTrue();
        (await new GetExamSetByIdQueryHandler(db).Handle(new GetExamSetByIdQuery(lecDraft.Id, head.Id, head.Role), default))
            .Error.Should().Be(OfficialExamErrors.Forbidden);

        // 4. TicketSectionState chặn cập nhật in-place trên cả OfficialBlueprintsFeature và ExamPreparationWorkflow
        var pureBp = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Pure BP", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = structure.Id, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 20, RequiredSetCount = 1, IsActive = true };
        var pureSec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = pureBp.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 20 };
        var pureSlot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = pureBp.Id, SectionId = pureSec.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
        structure.IsActive = false;
        db.ExamStructures.Add(pureBp);
        db.ExamStructureSections.Add(pureSec);
        db.ExamStructureSlots.Add(pureSlot);
        db.TicketSectionStates.Add(new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = Guid.NewGuid(),
            SectionId = pureSec.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1200
        });
        await db.SaveChangesAsync();

        var versions = await new GetOfficialBlueprintVersionsQueryHandler(db).Handle(
            new GetOfficialBlueprintVersionsQuery(course.Id, head.Id, head.Role), default);
        versions.IsSuccess.Should().BeTrue(versions.Error);
        versions.Value.Single(v => v.Id == pureBp.Id).IsReferenced.Should().BeTrue();

        var saveNewBp = await new SaveOfficialBlueprintCommandHandler(db).Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "Upgraded BP v3",
                RequiredSetCount = 1,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 20,
                        Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m, TranscriptBufferSeconds = 60 }]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        saveNewBp.IsSuccess.Should().BeTrue(saveNewBp.Error);
        saveNewBp.Value.CreatedNewVersion.Should().BeTrue();
        saveNewBp.Value.Blueprint.Version.Should().Be(3);

        // Kiểm chứng cả ExamPreparationWorkflow.IsStructureReferencedAsync chặn UpdateInPlace khi chỉ có TicketSectionState trên v3
        var v3Id = saveNewBp.Value.Blueprint.Id;
        var v3SectionId = saveNewBp.Value.Blueprint.Sections.Single().Id;
        db.TicketSectionStates.Add(new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = Guid.NewGuid(),
            SectionId = v3SectionId,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1200
        });
        db.RealExamSessionShifts.Add(new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Config",
            RoomLab = "L9",
            StartTime = DateTime.UtcNow.AddDays(12),
            EndTime = DateTime.UtcNow.AddDays(12).AddHours(1),
            MaxSeats = 24,
            Status = "scheduled"
        });
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        (await workflow.Handle(new(session.Id, officer.Id, officer.Role, PreparationAction.Request,
            Request: new(1, DateTime.UtcNow.AddDays(5))), default)).IsSuccess.Should().BeTrue();

        var blockedInPlaceBySectionState = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc v4 không ghi đè v3", 1, 20, 0, 1, 0, [clo1.Id], ReusePercent: 30, UpdateInPlace: true)), default);
        blockedInPlaceBySectionState.IsSuccess.Should().BeTrue(blockedInPlaceBySectionState.Error);
        JsonSerializer.Serialize(blockedInPlaceBySectionState.Value).Should().Contain("\"UpdatedInPlace\":false");
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v3Id)).IsActive.Should().BeFalse();

        // 5. EnsureDefaultQuestionTypeAsync tái kích hoạt "Vấn đáp chuẩn" đang IsActive = false (không INSERT trùng tên)
        typeTheory.IsActive = false;
        typeCode.IsActive = false;
        var inactiveDefaultType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ORAL_STD",
            Name = "Vấn đáp chuẩn",
            DisplayOrder = 3,
            IsActive = false,
            CreatedBy = head.Id
        };
        db.CourseQuestionTypes.Add(inactiveDefaultType);
        await db.SaveChangesAsync();

        var configRes = await workflow.Handle(new(session.Id, head.Id, head.Role, PreparationAction.Configure,
            Blueprint: new("Cấu trúc tái kích hoạt", 1, 20, 0, 1, 0, [clo1.Id], ReusePercent: 30, UpdateInPlace: false)), default);
        configRes.IsSuccess.Should().BeTrue(configRes.Error);

        var defaultTypesInDb = await db.CourseQuestionTypes.AsNoTracking()
            .Where(qt => qt.CourseId == course.Id && qt.Name == "Vấn đáp chuẩn")
            .ToListAsync();
        defaultTypesInDb.Should().ContainSingle();
        defaultTypesInDb[0].Id.Should().Be(inactiveDefaultType.Id);
        defaultTypesInDb[0].IsActive.Should().BeTrue();

        // 6. CurateExamQuestionBankCommandHandler thành công dưới ExecuteCourseBlueprintLockAsync
        var pendingCurateQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = inactiveDefaultType.Id,
            RubricId = rubric.Id,
            Title = "Pending Curate Q",
            Content = "Câu hỏi tạo tay chờ nạp kho",
            SampleAnswer = new string('E', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lecturer.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        db.ExamQuestions.Add(pendingCurateQ);
        await db.SaveChangesAsync();

        var curateRes = await new CurateExamQuestionBankCommandHandler(db).Handle(
            new CurateExamQuestionBankCommand(course.Id, [pendingCurateQ.Id], BankCurationStatus.CuratedIntoBank, "Đạt chuẩn kho", head.Id, head.Role), default);
        curateRes.IsSuccess.Should().BeTrue(curateRes.Error);
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == pendingCurateQ.Id)).BankCurationStatus
            .Should().Be(BankCurationStatus.CuratedIntoBank);
    }
}
