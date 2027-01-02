using System;
using System.Collections.Generic;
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
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.CourseQuestionTypes;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.ExamSetBank;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Mf04V3BlueprintBankAndKioskRuntimeTests
{
    private sealed class MutableTimeProvider(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now = _now.Add(delta);
    }

    private static OralExamDbContext CreateDb(bool withOneWayLock = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"mf04-v3-{Guid.NewGuid():N}");
        if (withOneWayLock)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }
        return new OralExamDbContext(builder.Options);
    }

    private static async Task<(
        OralExamDbContext Db,
        User Head,
        User Officer,
        User Lecturer,
        User Student,
        Semester Sem1,
        Semester Sem2,
        Course Course,
        CourseClo Clo1,
        CourseQuestionType TypeTheory,
        CourseQuestionType TypeCode,
        Rubric Rubric)> SeedBaseAsync(bool withOneWayLock = false)
    {
        var db = CreateDb(withOneWayLock);
        var head = new User { Id = Guid.NewGuid(), Email = "head@v3.test", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@v3.test", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@v3.test", FullName = "Giảng viên", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@v3.test", FullName = "Sinh viên", StudentCode = "SE180999", Role = UserRole.Student, IsActive = true };
        var sem1 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var sem2 = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "Spring 2027", StartDate = new(2027, 1, 1), EndDate = new(2027, 4, 30), IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Cross-Platform", SemesterId = sem1.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo1 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "API Design", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var typeTheory = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "THEORY", Name = "Lý thuyết", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var typeCode = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "CODE", Name = "Thực hành Code", DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric 10đ",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Ý chính", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Ví dụ", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 }
            ]
        };

        db.Users.AddRange(head, officer, lecturer, student);
        db.Semesters.AddRange(sem1, sem2);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseClos.Add(clo1);
        db.CourseQuestionTypes.AddRange(typeTheory, typeCode);
        db.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem1.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = head.Id,
            IsActive = true
        });
        db.Rubrics.Add(rubric);
        await db.SaveChangesAsync();

        return (db, head, officer, lecturer, student, sem1, sem2, course, clo1, typeTheory, typeCode, rubric);
    }

    [Fact(DisplayName = "V3-01: CourseQuestionTypes CRUD chặn trùng tên không phân biệt hoa thường (409) và chặn xóa khi đang được tham chiếu (409)")]
    public async Task CourseQuestionTypes_Crud_DuplicateNameAndInUseProtection()
    {
        var (db, head, _, lecturer, _, _, _, course, clo1, typeTheory, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var createHandler = new CreateCourseQuestionTypeCommandHandler(db);
        var deleteHandler = new DeleteCourseQuestionTypeCommandHandler(db);

        // Trùng tên không phân biệt hoa thường + trim -> CONFLICT QUESTION_TYPE_NAME_EXISTS
        var dup = await createHandler.Handle(
            new CreateCourseQuestionTypeCommand(course.Id, "THEORY2", "  LÝ THUYẾT ", null, 3, head.Id, head.Role), default);
        dup.IsSuccess.Should().BeFalse();
        dup.Error.Should().Contain("QUESTION_TYPE_NAME_EXISTS");

        // Tạo mới hợp lệ
        var created = await createHandler.Handle(
            new CreateCourseQuestionTypeCommand(course.Id, "CASE", "Tình huống thực tế", "Mô tả", 3, head.Id, head.Role), default);
        created.IsSuccess.Should().BeTrue(created.Error);
        created.Value.Name.Should().Be("Tình huống thực tế");

        // Gắn 1 ExamQuestion vào typeTheory -> xóa phải bị chặn QUESTION_TYPE_IN_USE
        db.ExamQuestions.Add(new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeTheory.Id,
            RubricId = rubric.Id,
            Title = "Q1",
            Content = "Nội dung câu hỏi",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });
        await db.SaveChangesAsync();

        var blockedDelete = await deleteHandler.Handle(
            new DeleteCourseQuestionTypeCommand(course.Id, typeTheory.Id, head.Id, head.Role), default);
        blockedDelete.IsSuccess.Should().BeFalse();
        blockedDelete.Error.Should().Contain("QUESTION_TYPE_IN_USE");

        // Xóa loại câu chưa tham chiếu -> thành công
        var okDelete = await deleteHandler.Handle(
            new DeleteCourseQuestionTypeCommand(course.Id, created.Value.Id, head.Id, head.Role), default);
        okDelete.IsSuccess.Should().BeTrue(okDelete.Error);
    }

    [Fact(DisplayName = "V3-02: OfficialBlueprints kiểm tra sum(maxPoints) == 10.00 (422), cập nhật in-place khi chưa có đề và sinh v2 tuyến tính khi đã có ExamSet")]
    public async Task OfficialBlueprints_PointsSumValidation_InPlaceAndLinearVersioning()
    {
        var (db, head, _, _, _, _, _, course, clo1, typeTheory, typeCode, _) = await SeedBaseAsync();
        await using var _ = db;

        var saveHandler = new SaveOfficialBlueprintCommandHandler(db);

        // Tổng điểm != 10.00 -> 422 BLUEPRINT_POINTS_SUM_INVALID
        var invalidPoints = await saveHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "Khung đề sai tổng điểm",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 15,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Easy, MaxPoints = 4.00m, TranscriptBufferSeconds = 60 }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2, Title = "Phần 2", DurationMinutes = 15,
                        Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeCode.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Hard, MaxPoints = 5.00m, TranscriptBufferSeconds = 60 }]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        invalidPoints.IsSuccess.Should().BeFalse();
        invalidPoints.Error.Should().Contain("BLUEPRINT_POINTS_SUM_INVALID");

        // Lưu hợp lệ lần đầu -> v1 (3 phần, 3 câu, tổng 10.00đ)
        SaveOfficialBlueprintRequest BuildValidRequest(string name) => new()
        {
            Name = name,
            RequiredSetCount = 3,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1: Lý thuyết",
                    DurationMinutes = 10,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Easy, MaxPoints = 3.00m, InputMode = ExamInputMode.VoiceOnly, HasFollowUp = false, MaxFollowUpQuestions = 0 }
                    ]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 2,
                    Title = "Phần 2: Ứng dụng",
                    DurationMinutes = 20,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeCode.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 4.00m, InputMode = ExamInputMode.VoiceWithTranscriptEdit, TranscriptBufferSeconds = 60, HasFollowUp = true, MaxFollowUpQuestions = 2 }
                    ]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 3, Title = "Phần 3: Mở rộng", DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeCode.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Hard, MaxPoints = 3.00m, InputMode = ExamInputMode.VoiceWithTranscriptEdit, TranscriptBufferSeconds = 60, HasFollowUp = true, MaxFollowUpQuestions = 1 }]
                }
            ]
        };

        var v1Res = await saveHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, BuildValidRequest("Khung v1"), head.Id, head.Role), default);
        v1Res.IsSuccess.Should().BeTrue(v1Res.Error);
        v1Res.Value.Blueprint.Version.Should().Be(1);
        v1Res.Value.Blueprint.DurationMinutes.Should().Be(40);
        v1Res.Value.Blueprint.TotalQuestions.Should().Be(3);
        var v1Id = v1Res.Value.Blueprint.Id;

        // Chưa có đề gắn v1 -> lưu lại phải cập nhật IN-PLACE giữ nguyên Id & Version = 1
        var v1Edit = await saveHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, BuildValidRequest("Khung v1 cập nhật"), head.Id, head.Role), default);
        v1Edit.IsSuccess.Should().BeTrue(v1Edit.Error);
        v1Edit.Value.CreatedNewVersion.Should().BeFalse();
        v1Edit.Value.Blueprint.Id.Should().Be(v1Id);
        v1Edit.Value.Blueprint.Version.Should().Be(1);

        // Đã có 1 ExamSet tham chiếu v1 -> lưu mới phải tự sinh v2 kế thừa ParentStructureId = v1Id và tắt v1
        db.ExamSets.Add(new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = v1Id,
            SetCode = "PRN231-V1-01",
            Status = ExamSetStatus.Official,
            IsActive = true,
            CreatedBy = head.Id
        });
        await db.SaveChangesAsync();

        var v2Res = await saveHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, BuildValidRequest("Khung v2"), head.Id, head.Role), default);
        v2Res.IsSuccess.Should().BeTrue(v2Res.Error);
        v2Res.Value.CreatedNewVersion.Should().BeTrue();
        v2Res.Value.PreviousStructureId.Should().Be(v1Id);
        v2Res.Value.Blueprint.Version.Should().Be(2);
        v2Res.Value.Blueprint.ParentStructureId.Should().Be(v1Id);

        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v1Id)).IsActive.Should().BeFalse();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v2Res.Value.Blueprint.Id)).IsActive.Should().BeTrue();

        // Tạo khung đề độc lập mới (CreateIndependent = true) phải tự tắt v2 để bảo toàn luật 1 môn tối đa 1 Khung đề OFFICIAL đang hoạt động
        var other = BuildValidRequest("Khung thi lại");
        other.CreateIndependent = true;
        var independent = await saveHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, other, head.Id, head.Role), default);
        independent.IsSuccess.Should().BeTrue(independent.Error);
        independent.Value.Blueprint.Version.Should().Be(1);
        independent.Value.Blueprint.ParentStructureId.Should().BeNull();
        independent.Value.Blueprint.IsActive.Should().BeTrue();
        var otherId = independent.Value.Blueprint.Id;
        var activeIds = await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Official && s.IsActive)
            .Select(s => s.Id)
            .ToListAsync();
        activeIds.Should().Equal(otherId);
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v2Res.Value.Blueprint.Id)).IsActive.Should().BeFalse();

        // Chỉnh sửa trực tiếp không truyền StructureId tự chọn đúng khung đề đang hoạt động duy nhất (otherId)
        var inPlaceUpdateOther = await saveHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, BuildValidRequest("Khung thi lại cập nhật"), head.Id, head.Role), default);
        inPlaceUpdateOther.IsSuccess.Should().BeTrue(inPlaceUpdateOther.Error);
        inPlaceUpdateOther.Value.Blueprint.Id.Should().Be(otherId);

        // Kích hoạt lại v1 phải tắt otherId (khác BlueprintGroupId) để chỉ còn đúng 1 khung OFFICIAL đang hoạt động
        var switcher = new ActivateOfficialBlueprintVersionCommandHandler(db);
        var switched = await switcher.Handle(new(course.Id, v1Id, head.Id, head.Role), default);
        switched.IsSuccess.Should().BeTrue(switched.Error);
        (await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Official && s.IsActive)
            .Select(s => s.Id)
            .ToListAsync())
            .Should().Equal(v1Id);
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == otherId)).IsActive.Should().BeFalse();

        // Tắt v1 khi không có kỳ thi/phân công mở phải thành công và trả đủ AcademicProgramCode
        var disabled = await switcher.Handle(new(course.Id, v1Id, head.Id, head.Role, Disable: true), default);
        disabled.IsSuccess.Should().BeTrue(disabled.Error);
        disabled.Value.IsActive.Should().BeFalse();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v1Id)).IsActive.Should().BeFalse();
    }

    [Fact(DisplayName = "V3-02B: Luật 1 Khung đề OFFICIAL active/môn — chặn Disable khi đang dùng, SwitchBlueprint lịch sử 1 bước & tự nhảy v2 khi có IsSampleSet lưu trữ")]
    public async Task SingleActiveOfficialBlueprint_DisableGuards_OneStepHistoricalSwitch_AndSampleSetIgnore()
    {
        var (db, head, officer, lecturer, _, sem1, _, course, clo1, typeTheory, typeCode, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id };
        db.AcademicPrograms.Add(program);
        course.AcademicProgramId = program.Id;
        await db.SaveChangesAsync();

        SaveOfficialBlueprintRequest BuildReq(string name) => new()
        {
            Name = name,
            RequiredSetCount = 2,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1",
                    DurationMinutes = 20,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput
                        {
                            SlotOrderInSection = 1,
                            QuestionTypeId = typeTheory.Id,
                            CloId = clo1.Id,
                            Difficulty = QuestionDifficulty.Medium,
                            MaxPoints = 5.00m,
                            InputMode = ExamInputMode.VoiceOnly,
                            HasFollowUp = false,
                            MaxFollowUpQuestions = 0
                        },
                        new SaveOfficialBlueprintSlotInput
                        {
                            SlotOrderInSection = 2,
                            QuestionTypeId = typeCode.Id,
                            CloId = clo1.Id,
                            Difficulty = QuestionDifficulty.Hard,
                            MaxPoints = 5.00m,
                            InputMode = ExamInputMode.VoiceOnly,
                            HasFollowUp = false,
                            MaxFollowUpQuestions = 0
                        }
                    ]
                }
            ]
        };

        var saveHandler = new SaveOfficialBlueprintCommandHandler(db);
        var switcher = new ActivateOfficialBlueprintVersionCommandHandler(db);
        var workflow = new ExamPreparationCommandHandler(db);

        // 1. Tạo v1 + gắn 1 Đề mẫu đã lưu trữ (IsSampleSet = true, IsActive = false) cùng ExamSetQuestion trỏ slot v1
        var v1Res = await saveHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, BuildReq("Khung v1"), head.Id, head.Role), default);
        v1Res.IsSuccess.Should().BeTrue(v1Res.Error);
        var v1Id = v1Res.Value.Blueprint.Id;
        var v1Slot1Id = v1Res.Value.Blueprint.Sections[0].Slots[0].Id;

        var sampleQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeTheory.Id,
            RubricId = rubric.Id,
            Title = "Câu mẫu cũ",
            Content = "Nội dung câu đề mẫu đã lưu trữ.",
            SampleAnswer = new string('S', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            SubmittedBy = head.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = false,
            IsPaperCopy = true
        };
        var archivedSampleSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = v1Id,
            SetCode = "SAMPLE-OLD-01",
            Status = ExamSetStatus.Official,
            IsSampleSet = true,
            IsActive = false,
            CreatedBy = head.Id
        };
        db.ExamQuestions.Add(sampleQuestion);
        db.ExamSets.Add(archivedSampleSet);
        db.ExamSetQuestions.Add(new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = archivedSampleSet.Id,
            ExamQuestionId = sampleQuestion.Id,
            StructureSlotId = v1Slot1Id,
            OrderIndex = 1
        });
        await db.SaveChangesAsync();

        // P0-4: IsReferencedAsync KHÔNG được bỏ qua archived IsSampleSet -> lưu v1 phải tự nhảy v2 để tránh lỗi PG16 FK 23503
        var versionedFromArchivedSample = await saveHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, BuildReq("Khung v2 sau sample"), head.Id, head.Role), default);
        versionedFromArchivedSample.IsSuccess.Should().BeTrue(versionedFromArchivedSample.Error);
        versionedFromArchivedSample.Value.CreatedNewVersion.Should().BeTrue();
        var v2Id = versionedFromArchivedSample.Value.Blueprint.Id;
        v2Id.Should().NotBe(v1Id);
        versionedFromArchivedSample.Value.Blueprint.Version.Should().Be(2);
        versionedFromArchivedSample.Value.Blueprint.IsReferenced.Should().BeFalse();

        // 2. Tạo khung độc lập B (CreateIndependent = true) -> tự tắt v2 (v1 đã tắt sẵn)
        var reqB = BuildReq("Khung B");
        reqB.CreateIndependent = true;
        var bRes = await saveHandler.Handle(new SaveOfficialBlueprintCommand(course.Id, reqB, head.Id, head.Role), default);
        bRes.IsSuccess.Should().BeTrue(bRes.Error);
        var bId = bRes.Value.Blueprint.Id;
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v1Id)).IsActive.Should().BeFalse();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v2Id)).IsActive.Should().BeFalse();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == bId)).IsActive.Should().BeTrue();

        // 3. Chặn Disable khi đang gắn cho OfficialExamSession chưa hoàn tất
        var activeSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem1.Id,
            ExamStructureId = bId,
            Title = "FE PRN231",
            ExamDate = new DateOnly(2026, 12, 20),
            Status = "scheduled",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            CreatedBy = officer.Id,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow,
            RequiredSetCount = 2,
            PreparationDeadline = DateTime.UtcNow.AddDays(7)
        };
        db.OfficialExamSessions.Add(activeSession);
        await db.SaveChangesAsync();

        var blockedBySession = await switcher.Handle(new(course.Id, bId, head.Id, head.Role, Disable: true), default);
        blockedBySession.IsSuccess.Should().BeFalse();
        blockedBySession.Error.Should().Contain("CONFLICT:");
        blockedBySession.Error.Should().Contain("BLUEPRINT_IN_USE_BY_ACTIVE_SESSION");

        // 4. SwitchBlueprint 1 bước về lịch sử v1:
        //    - Khi loại câu hỏi của v1 bị tắt -> chặn CONFLICT: BLUEPRINT_INACTIVE_QUESTION_TYPE
        typeCode.IsActive = false;
        await db.SaveChangesAsync();
        var blockedInactiveType = await workflow.Handle(
            new ExamPreparationCommand(activeSession.Id, head.Id, head.Role, PreparationAction.SwitchBlueprint, TargetStructureId: v1Id),
            default);
        blockedInactiveType.IsSuccess.Should().BeFalse();
        blockedInactiveType.Error.Should().Contain("BLUEPRINT_INACTIVE_QUESTION_TYPE");

        //    - Bật lại loại câu hỏi -> SwitchBlueprint về v1 trong 1 bước, tự kích hoạt v1 và tắt B
        typeCode.IsActive = true;
        await db.SaveChangesAsync();
        var switchedToHistory = await workflow.Handle(
            new ExamPreparationCommand(activeSession.Id, head.Id, head.Role, PreparationAction.SwitchBlueprint, TargetStructureId: v1Id),
            default);
        switchedToHistory.IsSuccess.Should().BeTrue(switchedToHistory.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == activeSession.Id)).ExamStructureId.Should().Be(v1Id);
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == v1Id)).IsActive.Should().BeTrue();
        (await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == bId)).IsActive.Should().BeFalse();

        // 5. Chặn Disable khi có ExamAuthoringAssignment mở (SessionId = null) chưa đủ số đề OFFICIAL
        var openBankAssignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SessionId = null,
            StructureId = v1Id,
            LecturerId = lecturer.Id,
            AssignedBy = head.Id,
            SetCount = 2,
            Deadline = DateTime.UtcNow.AddDays(5)
        };
        activeSession.Status = "completed";
        db.ExamAuthoringAssignments.Add(openBankAssignment);
        await db.SaveChangesAsync();

        var blockedByAssignment = await switcher.Handle(new(course.Id, v1Id, head.Id, head.Role, Disable: true), default);
        blockedByAssignment.IsSuccess.Should().BeFalse();
        blockedByAssignment.Error.Should().Contain("CONFLICT:");
        blockedByAssignment.Error.Should().Contain("BLUEPRINT_IN_USE_BY_ACTIVE_ASSIGNMENT");

        // Khi phân công đủ 2 bộ đề OFFICIAL (không còn bản nháp dở) -> Disable thành công và trả đúng AcademicProgramCode = "SE"
        db.ExamSets.AddRange(
            new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = v1Id, AssignmentId = openBankAssignment.Id, SetCode = "DONE-01", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id },
            new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = v1Id, AssignmentId = openBankAssignment.Id, SetCode = "DONE-02", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id });
        await db.SaveChangesAsync();

        var disableOk = await switcher.Handle(new(course.Id, v1Id, head.Id, head.Role, Disable: true), default);
        disableOk.IsSuccess.Should().BeTrue(disableOk.Error);
        disableOk.Value.IsActive.Should().BeFalse();
        disableOk.Value.AcademicProgramCode.Should().Be("SE");
    }

    [Fact(DisplayName = "V3-03: ExamSetBank tái sử dụng đa học kỳ, chặn trùng kỳ FE/RE, Strict Gate Q7 (422) và Revoke hoàn tác khi chưa phát vé")]
    public async Task ExamSetBank_MultiSemesterReuse_SameSemesterConflict_StrictGateQ7_AndRevoke()
    {
        var (db, head, officer, lecturer, student, sem1, sem2, course, clo1, typeTheory, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Official v1",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true,
            CreatedBy = head.Id
        };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id, Title = "Q", Content = "Content", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, SubmittedBy = lecturer.Id, ApprovalStatus = ApprovalStatus.Approved, IsActive = true, IsPaperCopy = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "BANK-SET-01", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id };

        var sessionFeSem1 = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = structure.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, Title = "FA26 FE", ExamDate = new(2026, 12, 20), Status = "scheduled" };
        var sessionReSem1 = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = structure.Id, ExamAttemptType = OfficialExamAttemptType.RetakeExam, Title = "FA26 RE", ExamDate = new(2026, 12, 28), Status = "scheduled" };
        var sessionFeSem2 = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem2.Id, ExamStructureId = structure.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, Title = "SP27 FE", ExamDate = new(2027, 4, 20), Status = "scheduled" };

        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamQuestions.Add(question);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.Add(new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 });
        db.OfficialExamSessions.AddRange(sessionFeSem1, sessionReSem1, sessionFeSem2);
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);

        // Cho phép đặt đề sớm trước khi tạo ca thi (0 ca thi -> Request thành công, không còn chặn 422 SHIFTS_REQUIRED_BEFORE_PREPARATION)
        var invalidCountRequest = await workflow.Handle(new(sessionFeSem1.Id, officer.Id, officer.Role, PreparationAction.Request,
            Request: new(0, DateTime.UtcNow.AddDays(10))), default);
        invalidCountRequest.IsSuccess.Should().BeFalse();
        invalidCountRequest.Error.Should().StartWith("VALIDATION:");

        var earlyRequest = await workflow.Handle(new(sessionFeSem1.Id, officer.Id, officer.Role, PreparationAction.Request,
            Request: new(1, DateTime.UtcNow.AddDays(10))), default);
        earlyRequest.IsSuccess.Should().BeTrue(earlyRequest.Error);
        var persistedFe1 = await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == sessionFeSem1.Id);
        persistedFe1.PreparationRequestedAt.Should().NotBeNull();
        persistedFe1.RequiredSetCount.Should().Be(1);

        // Gửi lặp lại cho cùng đợt thi vẫn bị chặn CONFLICT
        var duplicateRequest = await workflow.Handle(new(sessionFeSem1.Id, officer.Id, officer.Role, PreparationAction.Request,
            Request: new(1, DateTime.UtcNow.AddDays(10))), default);
        duplicateRequest.IsSuccess.Should().BeFalse();
        duplicateRequest.Error.Should().StartWith("CONFLICT:");

        // Tạo ca thi cho 3 đợt thi
        var shiftFe1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionFeSem1.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddDays(15), EndTime = DateTime.UtcNow.AddDays(15).AddHours(1), MaxSeats = 24, Status = "scheduled" };
        var shiftRe1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionReSem1.Id, ShiftName = "Ca 1", RoomLab = "L2", StartTime = DateTime.UtcNow.AddDays(20), EndTime = DateTime.UtcNow.AddDays(20).AddHours(1), MaxSeats = 24, Status = "scheduled" };
        var shiftFe2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionFeSem2.Id, ShiftName = "Ca 1", RoomLab = "L3", StartTime = DateTime.UtcNow.AddDays(90), EndTime = DateTime.UtcNow.AddDays(90).AddHours(1), MaxSeats = 24, Status = "scheduled" };
        db.RealExamSessionShifts.AddRange(shiftFe1, shiftRe1, shiftFe2);
        await db.SaveChangesAsync();

        // Request thành công cho 2 đợt còn lại sau khi đã tạo ca
        foreach (var sid in new[] { sessionReSem1.Id, sessionFeSem2.Id })
        {
            (await workflow.Handle(new(sid, officer.Id, officer.Role, PreparationAction.Request,
                Request: new(1, DateTime.UtcNow.AddDays(10))), default)).IsSuccess.Should().BeTrue();
        }

        // Bàn giao BANK-SET-01 vào FA26 FE -> thành công, ExamSet.Status giữ nguyên OFFICIAL
        var handoverFe1 = await workflow.Handle(new(sessionFeSem1.Id, head.Id, head.Role, PreparationAction.HandOver,
            Delivery: new([examSet.Id])), default);
        handoverFe1.IsSuccess.Should().BeTrue(handoverFe1.Error);
        (await db.ExamSets.AsNoTracking().SingleAsync(s => s.Id == examSet.Id)).Status.Should().Be(ExamSetStatus.Official);

        // Bàn giao lại cùng BANK-SET-01 vào FA26 RE (CÙNG học kỳ FA26) -> CONFLICT!
        var conflictRe1 = await workflow.Handle(new(sessionReSem1.Id, head.Id, head.Role, PreparationAction.HandOver,
            Delivery: new([examSet.Id])), default);
        conflictRe1.IsSuccess.Should().BeFalse();
        conflictRe1.Error.Should().StartWith("CONFLICT:");

        // Bàn giao cùng BANK-SET-01 sang học kỳ mới SP27 FE -> THÀNH CÔNG (tái sử dụng đa học kỳ!)
        var reuseSem2 = await workflow.Handle(new(sessionFeSem2.Id, head.Id, head.Role, PreparationAction.HandOver,
            Delivery: new([examSet.Id])), default);
        reuseSem2.IsSuccess.Should().BeTrue(reuseSem2.Error);

        // Revoke từ FA26 FE khi có vé thi gắn vào -> CONFLICT
        var sessionSetFe1 = await db.OfficialExamSessionSets.SingleAsync(ss => ss.SessionId == sessionFeSem1.Id && ss.ExamSetId == examSet.Id);
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionFeSem1.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftFe1.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = sessionSetFe1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.OfficialExamCandidates.Add(cand);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var revokeHandler = new RevokeHandedOverSessionSetCommandHandler(db);
        var blockedRevoke = await revokeHandler.Handle(new RevokeHandedOverSessionSetCommand(
            sessionFeSem1.Id, examSet.Id, "Thu hồi nhầm đề", head.Id, head.Role), default);
        blockedRevoke.IsSuccess.Should().BeFalse();
        blockedRevoke.Error.Should().Contain("EXAM_SET_IN_USE_BY_TICKET");

        // Xóa vé chưa thi -> Revoke thành công với lý do, sau đó bàn giao vào FA26 RE thành công!
        db.StudentExamTickets.Remove(ticket);
        await db.SaveChangesAsync();

        var okRevoke = await revokeHandler.Handle(new RevokeHandedOverSessionSetCommand(
            sessionFeSem1.Id, examSet.Id, "Đổi sang bộ đề khác cho FE", head.Id, head.Role), default);
        okRevoke.IsSuccess.Should().BeTrue(okRevoke.Error);

        var re1AfterRevoke = await workflow.Handle(new(sessionReSem1.Id, head.Id, head.Role, PreparationAction.HandOver,
            Delivery: new([examSet.Id])), default);
        re1AfterRevoke.IsSuccess.Should().BeTrue(re1AfterRevoke.Error);
    }

    [Fact(DisplayName = "V3-04: Weighted Scoring tổng điểm theo trọng số maxPoints (sum = 10.00, câu bỏ trống = 0đ) và PublishExamShift chặn ca ngắn hơn tổng thời lượng Blueprint (422)")]
    public async Task WeightedScoring_AndPublishShiftDurationMismatchGuard()
    {
        var (db, head, officer, lecturer, student, sem1, _, course, clo1, typeTheory, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Weighted 3-slot Blueprint",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 3,
            DurationMinutes = 45,
            IsActive = true,
            CreatedBy = head.Id
        };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "P1", DurationMinutes = 45 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, MaxPoints = 3.00m };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, MaxPoints = 4.00m };
        var slot3 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec.Id, SlotOrderInSection = 3, GlobalOrderIndex = 3, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, MaxPoints = 3.00m };

        var q1 = Guid.NewGuid();
        var q2 = Guid.NewGuid();
        var q3 = Guid.NewGuid();
        var setQuestions = new List<ExamSetQuestion>
        {
            new() { ExamQuestionId = q1, StructureSlotId = slot1.Id, StructureSlot = slot1, OrderIndex = 1 },
            new() { ExamQuestionId = q2, StructureSlotId = slot2.Id, StructureSlot = slot2, OrderIndex = 2 },
            new() { ExamQuestionId = q3, StructureSlotId = slot3.Id, StructureSlot = slot3, OrderIndex = 3 }
        };

        // Q1: AI 8.0 * 3.0 / 10 = 2.40; Q2: AI 7.5 * 4.0 / 10 = 3.00; Q3: bỏ trống = 0.00 -> Tổng = 5.40
        var submissions = new List<ExamQuestionSubmission>
        {
            new() { Id = Guid.NewGuid(), ExamQuestionId = q1, IsFollowUp = false, FollowUpIndex = 0, AiScore = 8.0m, FinalScore = 8.0m },
            new() { Id = Guid.NewGuid(), ExamQuestionId = q2, IsFollowUp = false, FollowUpIndex = 0, AiScore = 7.5m, FinalScore = 7.5m }
        };

        OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(submissions, setQuestions).Should().Be(5.40m);
        OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(submissions, setQuestions).Should().Be(5.40m);

        // PublishExamShift: Blueprint = 45 phút nhưng Shift chỉ 30 phút -> 422 SHIFT_DURATION_SHORTER_THAN_BLUEPRINT
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = structure.Id, Title = "Short Shift Test", ExamDate = new(2026, 12, 20), Status = "scheduled" };
        var shortShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca ngắn",
            RoomLab = "Lab 1",
            StartTime = DateTime.UtcNow.AddDays(1),
            EndTime = DateTime.UtcNow.AddDays(1).AddMinutes(30),
            ProctorUserId = officer.Id,
            ExaminerUserId = lecturer.Id,
            MaxSeats = 24,
            Status = "scheduled"
        };
        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SHORT-01", Status = ExamSetStatus.Official, IsActive = true };
        var ss = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem1.Id, CourseId = course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = head.Id };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shortShift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = ss.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(sec);
        db.ExamStructureSlots.AddRange(slot1, slot2, slot3);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shortShift);
        db.ExamSets.Add(set);
        db.OfficialExamSessionSets.Add(ss);
        db.OfficialExamCandidates.Add(cand);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var publishRes = await new PublishExamShiftCommandHandler(db).Handle(
            new PublishExamShiftCommand(shortShift.Id, officer.Id, officer.Role), default);
        publishRes.IsSuccess.Should().BeFalse();
        publishRes.Error.Should().Contain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");
    }

    [Fact(DisplayName = "V3-05: Kiosk Multi-Section Runtime: CheckIn init, CompleteSection strict 0s carry-over & idempotency, 5s grace/409 SECTION_LOCKED, <15s follow-up cutoff, BYOD blur-lock unlock fast-forward, SubmitOfficialExam & OneWayLockInterceptor")]
    public async Task KioskMultiSectionRuntime_EndToEndLifecycle_AndOneWayLock()
    {
        var (db, head, officer, lecturer, student, sem1, _, course, clo1, typeTheory, _, rubric) = await SeedBaseAsync(withOneWayLock: true);
        await using var _ = db;

        var startUtc = DateTime.UtcNow.AddMinutes(-2);
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "3-Section Runtime Blueprint",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 3,
            DurationMinutes = 30, // 10 + 10 + 10
            IsActive = true,
            CreatedBy = head.Id
        };
        var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 10 };
        var sec2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "Phần 2", DurationMinutes = 10 };
        var sec3 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 3, Title = "Phần 3", DurationMinutes = 10 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec1.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, MaxPoints = 3.00m, InputMode = ExamInputMode.VoiceWithTranscriptEdit, HasFollowUp = true, MaxFollowUpQuestions = 2 };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec2.Id, SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, MaxPoints = 4.00m, InputMode = ExamInputMode.VoiceWithTranscriptEdit, HasFollowUp = true, MaxFollowUpQuestions = 2 };
        var slot3 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec3.Id, SlotOrderInSection = 1, GlobalOrderIndex = 3, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, MaxPoints = 3.00m, InputMode = ExamInputMode.VoiceOnly, HasFollowUp = false, MaxFollowUpQuestions = 0 };

        ExamQuestion MakeQ(string title) => new()
        {
            Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id,
            Title = title, Content = title + " content", SampleAnswer = new string('S', 60),
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        };
        var q1 = MakeQ("Q1");
        var q2 = MakeQ("Q2");
        var q3 = MakeQ("Q3");

        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "RT-01", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = structure.Id, Title = "Runtime Session", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress" };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Runtime",
            RoomLab = "Lab 301",
            StartTime = startUtc,
            EndTime = startUtc.AddMinutes(60),
            ProctorUserId = officer.Id,
            ExaminerUserId = lecturer.Id,
            MaxSeats = 24,
            Status = "in_progress",
            IsExamPublished = true
        };
        var ss = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem1.Id, CourseId = course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = head.Id };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SessionSetId = ss.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress };

        db.ExamStructures.Add(structure);
        db.ExamStructureSections.AddRange(sec1, sec2, sec3);
        db.ExamStructureSlots.AddRange(slot1, slot2, slot3);
        db.ExamQuestions.AddRange(q1, q2, q3);
        db.ExamSets.Add(set);
        db.ExamSetQuestions.AddRange(
            new ExamSetQuestion { ExamSetId = set.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = set.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
            new ExamSetQuestion { ExamSetId = set.Id, ExamQuestionId = q3.Id, StructureSlotId = slot3.Id, OrderIndex = 3 });
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.OfficialExamSessionSets.Add(ss);
        db.OfficialExamCandidates.Add(cand);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        // 1. Check-in binds the kiosk session; explicit StartExam initializes Section 1.
        var deviceId = "BYOD-LAPTOP-00001";
        var checkInHandler = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());
        var checkIn = await checkInHandler.Handle(new CheckInExamTicketCommand(
            student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, deviceId, "1.0.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var sessionToken = checkIn.Value.ActiveSessionToken!;
        var start = await new StartExamTicketCommandHandler(db).Handle(
            new StartExamTicketCommand(student.Id, ticket.Id, DateTime.UtcNow, deviceId, sessionToken), default);
        start.IsSuccess.Should().BeTrue(start.Error);
        start.Value.ActiveSectionId.Should().Be(sec1.Id);
        var initializedStates = await db.TicketSectionStates.AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync();
        initializedStates.Should().HaveCount(3);
        initializedStates.Single(s => s.SectionId == sec1.Id).Status.Should().Be(TicketSectionStatus.InProgress);
        initializedStates.Single(s => s.SectionId == sec2.Id).Status.Should().Be(TicketSectionStatus.NotStarted);

        // 2. Grace 5s + 409 SECTION_LOCKED check trên Phần 1
        var sec1State = await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.TicketId == ticket.Id && s.SectionId == sec1.Id);
        TicketSectionClockHelper.ValidateSectionAcceptsAnswer(sec1State, sec1State.DeadlineUtc!.Value.AddSeconds(5)).Should().BeNull();
        TicketSectionClockHelper.ValidateSectionAcceptsAnswer(sec1State, sec1State.DeadlineUtc.Value.AddSeconds(6)).Should().Be(OfficialExamErrors.SectionLocked);

        // 3. CompleteSection (MANUAL_NEXT) khi còn ~200s -> MF-04 v4.1 KHÔNG cộng dồn carry-over giữa các Section (cứng 0s) + idempotent replay
        var clock = new MutableTimeProvider(new DateTimeOffset(sec1State.DeadlineUtc.Value.AddSeconds(-200), TimeSpan.Zero));
        var completeHandler = new CompleteTicketSectionCommandHandler(db, clock);
        var complete1 = await completeHandler.Handle(new CompleteTicketSectionCommand(
            student.Id, ticket.Id, sec1.Id, SectionCompletionReason.ManualNext, true, deviceId, sessionToken), default);
        complete1.IsSuccess.Should().BeTrue(complete1.Error);
        complete1.Value.CompletedSection.Status.Should().Be(TicketSectionStatus.Completed);
        complete1.Value.UnusedSecondsCarriedOver.Should().Be(0);
        complete1.Value.ActiveSectionId.Should().Be(sec2.Id);
        complete1.Value.NextSection!.CarryOverSeconds.Should().Be(0);

        // Idempotent replay trên sec1 trả nguyên trạng 200 OK
        var complete1Replay = await completeHandler.Handle(new CompleteTicketSectionCommand(
            student.Id, ticket.Id, sec1.Id, SectionCompletionReason.ManualNext, true, deviceId, sessionToken), default);
        complete1Replay.IsSuccess.Should().BeTrue(complete1Replay.Error);
        complete1Replay.Value.UnusedSecondsCarriedOver.Should().Be(0);

        // 4. < 15s cutoff trên Phần 2 -> GenerateOfficialExamFollowUp KHÔNG gọi AI/STT và trả HasMoreFollowUp = false
        var sec2Tracked = await db.TicketSectionStates.SingleAsync(s => s.TicketId == ticket.Id && s.SectionId == sec2.Id);
        sec2Tracked.DeadlineUtc = DateTime.UtcNow.AddSeconds(10); // chỉ còn 10s < 15s
        var subQ2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = q2.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            TranscriptWhisper = "Câu trả lời đầy đủ cho câu 2 về Clean Architecture và dependency inversion.",
            GradingStatus = "pending",
            SubmittedAt = DateTime.UtcNow
        };
        var deferredJob = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = subQ2.Id,
            Status = "pending",
            NextAttemptAt = DateTime.UtcNow.AddMinutes(5)
        };
        db.ExamQuestionSubmissions.Add(subQ2);
        db.GradingJobs.Add(deferredJob);
        await db.SaveChangesAsync();

        var aiMock = new Mock<IAiGradingService>(MockBehavior.Strict);
        var followUpRes = await new GenerateOfficialExamFollowUpCommandHandler(db, aiMock.Object).Handle(
            new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, subQ2.Id, deviceId, sessionToken), default);
        followUpRes.IsSuccess.Should().BeTrue(followUpRes.Error);
        followUpRes.Value.HasMoreFollowUp.Should().BeFalse();
        aiMock.VerifyNoOtherCalls();
        (await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == deferredJob.Id)).NextAttemptAt.Should().BeOnOrBefore(DateTime.UtcNow.AddSeconds(2));

        // 5. BYOD blur > 3 khóa tạm vé LOCKED nhưng GIỮ NGUYÊN TicketSectionStates; Unlock + CheckIn fast-forwards từ sec2 quá hạn sang sec3!
        var antiCheatHandler = new LogAntiCheatEventCommandHandler(db);
        for (var i = 1; i <= OfficialExamRules.WindowBlurLockThreshold; i++)
        {
            var blurRes = await antiCheatHandler.Handle(new LogAntiCheatEventCommand(
                student.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.Critical, $"Blur {i}", $"evt-{i}", deviceId, sessionToken), default);
            blurRes.IsSuccess.Should().BeTrue(blurRes.Error);
        }
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id)).Status.Should().Be(ExamTicketStatus.Locked);
        (await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.TicketId == ticket.Id && s.SectionId == sec2.Id)).Status.Should().Be(TicketSectionStatus.InProgress);

        // Giả lập sec2 đã hết giờ trong lúc khóa tạm, Khảo thí mở khóa thiết bị, SV check-in lại trên máy mới -> fast-forward sang sec3!
        var sec2BeforeRebind = await db.TicketSectionStates.SingleAsync(s => s.TicketId == ticket.Id && s.SectionId == sec2.Id);
        sec2BeforeRebind.DeadlineUtc = DateTime.UtcNow.AddSeconds(-30);
        await db.SaveChangesAsync();

        var unlockRes = await new UnlockExamTicketDeviceCommandHandler(db).Handle(
            new UnlockExamTicketDeviceCommand(
                officer.Id,
                ticket.Id,
                "Thí sinh đổi máy BYOD dự phòng sau sự cố",
                ReconciliationConfirmed: true,
                RequireDeviceChange: true),
            default);
        unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);

        var rebindDevice = "BYOD-LAPTOP-00002";
        var initialRebindRes = await checkInHandler.Handle(new CheckInExamTicketCommand(
            student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, rebindDevice, "1.0.0"), default);
        initialRebindRes.IsSuccess.Should().BeTrue(initialRebindRes.Error);
        var reboundSessionToken = initialRebindRes.Value.ActiveSessionToken;

        var resumeRes = await new OralExamination.Application.Features.OfficialExams.Common.RecoveryHandler(db).Handle(
            new OralExamination.Application.Features.OfficialExams.Common.RecoveryRequest(
                student.Id,
                ticket.Id,
                new OralExamination.Application.Features.OfficialExams.Common.SyncReport(0),
                DeviceId: rebindDevice,
                SessionToken: reboundSessionToken,
                ResumeId: unlockRes.Value.RecoveryIncidentId),
            default);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);

        var rebindRes = await new OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat.KioskHeartbeatCommandHandler(db).Handle(
            new OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat.KioskHeartbeatCommand(
                student.Id,
                ticket.Id,
                rebindDevice,
                reboundSessionToken,
                "1.0.0",
                "127.0.0.1",
                65,
                true,
                1),
            default);
        rebindRes.IsSuccess.Should().BeTrue(rebindRes.Error);
        rebindRes.Value.ShouldTerminateExam.Should().BeFalse();
        rebindRes.Value.ActiveSectionId.Should().Be(sec3.Id);
        rebindRes.Value.SectionStates!.Single(s => s.SectionId == sec2.Id).Status.Should().Be(TicketSectionStatus.TimedOut);
        rebindRes.Value.SectionStates!.Single(s => s.SectionId == sec3.Id).Status.Should().Be(TicketSectionStatus.InProgress);

        // 6. SubmitOfficialExam đóng phần đang mở sang COMPLETED / EXAM_SUBMITTED / UnusedSecondsCarriedOut = 0
        var submitRes = await new SubmitOfficialExamCommandHandler(db).Handle(
            new SubmitOfficialExamCommand(student.Id, ticket.Id, "127.0.0.1", null, rebindDevice, reboundSessionToken, FinalizePerTurn: true), default);
        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);
        var sec3AfterSubmit = await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.TicketId == ticket.Id && s.SectionId == sec3.Id);
        sec3AfterSubmit.Status.Should().Be(TicketSectionStatus.Completed);
        sec3AfterSubmit.CompletionReason.Should().Be(SectionCompletionReason.ExamSubmitted);
        sec3AfterSubmit.UnusedSecondsCarriedOut.Should().Be(0);

        // 7. OneWayLockInterceptor chặn sửa TicketSectionState trên vé đã niêm phong is_locked = true
        var trackedTicket = await db.StudentExamTickets.SingleAsync(t => t.Id == ticket.Id);
        trackedTicket.IsLocked = true;
        trackedTicket.Status = ExamTicketStatus.Published;
        await db.SaveChangesAsync();

        var trackedSec3 = await db.TicketSectionStates.SingleAsync(s => s.TicketId == ticket.Id && s.SectionId == sec3.Id);
        trackedSec3.UnusedSecondsCarriedOut = 99;
        await db.Invoking(x => x.SaveChangesAsync()).Should().ThrowAsync<OneWayLockException>();
    }

    [Fact(DisplayName = "V3-06: Red-Team Regression Guards: DisplayOrder>=1, Null Section/Slot, Rejected/SampleSet Slot Versioning, Slot BloomLevel, Inline Overflow, DeleteSession Assignment Guard, Revoke Published/HandedOver Reset, ConfirmUnanswered & Last-Section MANUAL_NEXT No Premature Auto-Submit")]
    public async Task RedTeamRegressionGuards_BoundariesLocksAndKioskNoPrematureAutoSubmit()
    {
        var (db, head, officer, lecturer, student, sem1, _, course, clo1, typeTheory, _, rubric) = await SeedBaseAsync(withOneWayLock: true);
        await using var _ = db;

        // 1. CourseQuestionTypes rejects DisplayOrder = 0 & blocks deleting a QuestionType referenced by a soft-deleted PaperCopy (no PG16 23503)
        var createQtHandler = new CreateCourseQuestionTypeCommandHandler(db);
        var badOrder = await createQtHandler.Handle(
            new CreateCourseQuestionTypeCommand(course.Id, "BAD", "Thứ tự 0", null, 0, head.Id, head.Role), default);
        badOrder.IsSuccess.Should().BeFalse();
        badOrder.Error.Should().StartWith("VALIDATION:");

        var softRefType = await createQtHandler.Handle(
            new CreateCourseQuestionTypeCommand(course.Id, "SOFTREF", "Loại có PaperCopy đã xóa mềm", null, 5, head.Id, head.Role), default);
        softRefType.IsSuccess.Should().BeTrue(softRefType.Error);
        db.ExamQuestions.Add(new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = softRefType.Value.Id, RubricId = rubric.Id,
            Title = "Retired Copy", Content = "Retired copy content", SampleAnswer = new string('R', 60),
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Draft, IsPaperCopy = true, IsActive = false, IsDeleted = true
        });
        await db.SaveChangesAsync();
        var delSoftRef = await new DeleteCourseQuestionTypeCommandHandler(db).Handle(
            new DeleteCourseQuestionTypeCommand(course.Id, softRefType.Value.Id, head.Id, head.Role), default);
        delSoftRef.IsSuccess.Should().BeFalse();
        delSoftRef.Error.Should().Contain("QUESTION_TYPE_IN_USE");

        // 2. OfficialBlueprints rejects null section, null slot, Description > 1000
        var saveBp = new SaveOfficialBlueprintCommandHandler(db);
        var nullSec = await saveBp.Handle(new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
        {
            Name = "Null Sec",
            RequiredSetCount = 1,
            Sections = [null!]
        }, head.Id, head.Role), default);
        nullSec.IsSuccess.Should().BeFalse();
        nullSec.Error.Should().StartWith("UNPROCESSABLE:");

        var longDesc = await saveBp.Handle(new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
        {
            Name = "Long Desc",
            RequiredSetCount = 1,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1",
                    Description = new string('x', 1001),
                    DurationMinutes = 15,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m, TranscriptBufferSeconds = 60 }]
                }
            ]
        }, head.Id, head.Role), default);
        longDesc.IsSuccess.Should().BeFalse();
        longDesc.Error.Should().StartWith("UNPROCESSABLE:");

        // 3. Blueprint v1 with Rejected ExamSet -> SaveOfficialBlueprint auto-versions to v2 (ZERO 403 OneWayLockException deadlock!)
        var v1 = await saveBp.Handle(new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
        {
            Name = "BP v1",
            RequiredSetCount = 1,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1",
                    DurationMinutes = 15,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Analyze, MaxPoints = 5.00m, TranscriptBufferSeconds = 60 }
                    ]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 2,
                    Title = "Phần 2",
                    DurationMinutes = 15,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 5.00m, TranscriptBufferSeconds = 60 }]
                }
            ]
        }, head.Id, head.Role), default);
        v1.IsSuccess.Should().BeTrue(v1.Error);
        var v1Id = v1.Value.Blueprint.Id;

        db.ExamSets.Add(new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = v1Id,
            SetCode = "REJ-V1",
            Status = ExamSetStatus.Rejected,
            IsActive = true,
            CreatedBy = lecturer.Id
        });
        await db.SaveChangesAsync();

        var v2 = await saveBp.Handle(new SaveOfficialBlueprintCommand(course.Id, new SaveOfficialBlueprintRequest
        {
            Name = "BP v2",
            RequiredSetCount = 1,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1",
                    DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Analyze, MaxPoints = 5.00m, TranscriptBufferSeconds = 60 }]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 2,
                    Title = "Phần 2",
                    DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeTheory.Id, CloId = clo1.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 5.00m, TranscriptBufferSeconds = 60 }]
                }
            ]
        }, head.Id, head.Role), default);
        v2.IsSuccess.Should().BeTrue(v2.Error);
        v2.Value.CreatedNewVersion.Should().BeTrue();
        v2.Value.Blueprint.Version.Should().Be(2);
        var v2Id = v2.Value.Blueprint.Id;
        var v2Sec1Id = v2.Value.Blueprint.Sections[0].Id;
        var v2Sec2Id = v2.Value.Blueprint.Sections[1].Id;
        var v2Slot1Id = v2.Value.Blueprint.Sections[0].Slots[0].Id;
        var v2Slot2Id = v2.Value.Blueprint.Sections[1].Slots[0].Id;

        // 4. ExamPaperRules.Validate enforces Slot BloomLevel AND CreateExamSet rejects inline overflow
        var qWrongBloom = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id,
            Title = "Q Wrong Bloom", Content = "Content wrong bloom", SampleAnswer = new string('B', 60),
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Remember, SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        };
        var qApply = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id,
            Title = "Q Apply", Content = "Content apply", SampleAnswer = new string('C', 60),
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        };
        db.ExamQuestions.AddRange(qWrongBloom, qApply);
        await db.SaveChangesAsync();

        var overflowRes = await new CreateExamSetCommandHandler(db).Handle(new CreateExamSetCommand(
            v2Id, course.Id, null, "OVERFLOW-01", [], lecturer.Id, lecturer.Role, null, false,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto { Title = "In1", Content = "C1", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Analyze, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id },
                new CreateInlineExamQuestionDto { Title = "In2", Content = "C2", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, CloId = clo1.Id, QuestionTypeId = typeTheory.Id, RubricId = rubric.Id }
            ],
            SlotAssignments: [new ExamSetSlotAssignmentInput(v2Slot1Id, qApply.Id)]), default);
        overflowRes.IsSuccess.Should().BeFalse();
        overflowRes.Error.Should().StartWith("UNPROCESSABLE:");

        var createdSet = await new CreateExamSetCommandHandler(db).Handle(new CreateExamSetCommand(
            v2Id, course.Id, null, "BLOOM-CHK-01", [], lecturer.Id, lecturer.Role, null, false, null,
            SlotAssignments:
            [
                new ExamSetSlotAssignmentInput(v2Slot1Id, qWrongBloom.Id),
                new ExamSetSlotAssignmentInput(v2Slot2Id, qApply.Id)
            ]), default);
        createdSet.IsSuccess.Should().BeTrue(createdSet.Error);
        var loadedSet = await db.ExamSets
            .Include(s => s.ExamSetQuestions).ThenInclude(esq => esq.ExamQuestion).ThenInclude(q => q.Rubric).ThenInclude(r => r.Criteria)
            .SingleAsync(s => s.Id == createdSet.Value.Id);
        var bloomValidateErr = await ExamPaperRules.Validate(db, loadedSet, default);
        bloomValidateErr.Should().NotBeNull();
        bloomValidateErr.Should().Contain("Bloom");

        // 5. DeleteOfficialExamSession blocks when ExamAuthoringAssignment exists
        var delSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = v2Id, Title = "Has Assignment", ExamDate = new(2026, 12, 22), Status = "scheduled" };
        var assign = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = delSession.Id, StructureId = v2Id, LecturerId = lecturer.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        db.OfficialExamSessions.Add(delSession);
        db.ExamAuthoringAssignments.Add(assign);
        await db.SaveChangesAsync();

        var delBlocked = await new DeleteOfficialExamSessionCommandHandler(db).Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, officer.Role, delSession.Id), default);
        delBlocked.IsSuccess.Should().BeFalse();
        delBlocked.Error.Should().StartWith("CONFLICT:");

        // 6. RevokeHandedOverSessionSet blocks published shift and resets HandedOverAt when last active set is revoked
        var revSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = v2Id, Title = "Revoke Test", ExamDate = new(2026, 12, 25), Status = "scheduled", HandedOverAt = DateTime.UtcNow, HandedOverBy = head.Id };
        var revShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = revSession.Id, ShiftName = "Ca Rev", RoomLab = "L1", StartTime = DateTime.UtcNow.AddDays(3), EndTime = DateTime.UtcNow.AddDays(3).AddHours(1), MaxSeats = 24, Status = "scheduled", IsExamPublished = true };
        var officialSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = v2Id, SetCode = "REV-OFF-01", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id };
        var revSs = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = revSession.Id, SemesterId = sem1.Id, CourseId = course.Id, ExamSetId = officialSet.Id, StructureId = v2Id, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };
        db.OfficialExamSessions.Add(revSession);
        db.RealExamSessionShifts.Add(revShift);
        db.ExamSets.Add(officialSet);
        db.OfficialExamSessionSets.Add(revSs);
        await db.SaveChangesAsync();

        var revokeHandler = new RevokeHandedOverSessionSetCommandHandler(db);
        var revPublished = await revokeHandler.Handle(new RevokeHandedOverSessionSetCommand(revSession.Id, officialSet.Id, "Đổi đề", head.Id, head.Role), default);
        revPublished.IsSuccess.Should().BeFalse();
        revPublished.Error.Should().StartWith("CONFLICT:");

        revShift.IsExamPublished = false;
        await db.SaveChangesAsync();
        var revOk = await revokeHandler.Handle(new RevokeHandedOverSessionSetCommand(revSession.Id, officialSet.Id, "Thu hồi hợp lệ", head.Id, head.Role), default);
        revOk.IsSuccess.Should().BeTrue(revOk.Error);
        var revSessionAfter = await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == revSession.Id);
        revSessionAfter.HandedOverAt.Should().BeNull();
        revSessionAfter.HandedOverBy.Should().BeNull();

        // 7. CompleteTicketSection ConfirmUnanswered guard + Last-Section MANUAL_NEXT reconnect does NOT prematurely auto-submit
        var startUtc = DateTime.UtcNow.AddMinutes(-1);
        var kSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, ExamStructureId = v2Id, Title = "Kiosk Guard Session", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress" };
        var kShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = kSession.Id, ShiftName = "Ca K", RoomLab = "L9", StartTime = startUtc, EndTime = startUtc.AddMinutes(60), MaxSeats = 24, Status = "in_progress", IsExamPublished = true };
        var kSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = v2Id, SetCode = "K-GUARD-01", Status = ExamSetStatus.Official, IsActive = true };
        var kSs = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = kSession.Id, SemesterId = sem1.Id, CourseId = course.Id, ExamSetId = kSet.Id, StructureId = v2Id, HandedOverBy = head.Id };
        var kCand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = kSession.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var kTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = kShift.Id, StudentId = student.Id, CandidateId = kCand.Id, SessionSetId = kSs.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress };
        db.OfficialExamSessions.Add(kSession);
        db.RealExamSessionShifts.Add(kShift);
        db.ExamSets.Add(kSet);
        db.ExamSetQuestions.AddRange(
            new ExamSetQuestion { ExamSetId = kSet.Id, ExamQuestionId = qWrongBloom.Id, StructureSlotId = v2Slot1Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = kSet.Id, ExamQuestionId = qApply.Id, StructureSlotId = v2Slot2Id, OrderIndex = 2 });
        db.OfficialExamSessionSets.Add(kSs);
        db.OfficialExamCandidates.Add(kCand);
        db.StudentExamTickets.Add(kTicket);
        await db.SaveChangesAsync();

        var kDevice = "BYOD-GUARD-00001";
        var checkInHandler = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());
        var kCheckIn = await checkInHandler.Handle(new CheckInExamTicketCommand(student.Id, kTicket.Id, "127.0.0.1", DateTime.UtcNow, kDevice, "1.0.0"), default);
        kCheckIn.IsSuccess.Should().BeTrue(kCheckIn.Error);
        var kToken = kCheckIn.Value.ActiveSessionToken!;
        var kStart = await new StartExamTicketCommandHandler(db).Handle(
            new StartExamTicketCommand(student.Id, kTicket.Id, DateTime.UtcNow, kDevice, kToken), default);
        kStart.IsSuccess.Should().BeTrue(kStart.Error);

        var completeHandler = new CompleteTicketSectionCommandHandler(db);
        // confirmUnanswered = false while Q1 is unanswered -> CONFLICT UNANSWERED_QUESTIONS_IN_SECTION
        var blockedNext = await completeHandler.Handle(new CompleteTicketSectionCommand(
            student.Id, kTicket.Id, v2Sec1Id, SectionCompletionReason.ManualNext, ConfirmUnanswered: false, kDevice, kToken), default);
        blockedNext.IsSuccess.Should().BeFalse();
        blockedNext.Error.Should().Contain("UNANSWERED_QUESTIONS_IN_SECTION");

        // ConfirmUnanswered = true completes Sec 1, then completes last Sec 2 via MANUAL_NEXT before deadline
        (await completeHandler.Handle(new CompleteTicketSectionCommand(
            student.Id, kTicket.Id, v2Sec1Id, SectionCompletionReason.ManualNext, ConfirmUnanswered: true, kDevice, kToken), default)).IsSuccess.Should().BeTrue();
        var doneSec2 = await completeHandler.Handle(new CompleteTicketSectionCommand(
            student.Id, kTicket.Id, v2Sec2Id, SectionCompletionReason.ManualNext, ConfirmUnanswered: true, kDevice, kToken), default);
        doneSec2.IsSuccess.Should().BeTrue(doneSec2.Error);
        doneSec2.Value.AllSectionsFinished.Should().BeTrue();

        // Reconnect/CheckIn BEFORE effectiveExamDeadline MUST NOT auto-submit blank 0-point answers!
        var reconnect = await checkInHandler.Handle(new CheckInExamTicketCommand(student.Id, kTicket.Id, "127.0.0.1", DateTime.UtcNow, kDevice, "1.0.0"), default);
        reconnect.IsSuccess.Should().BeTrue(reconnect.Error);
        reconnect.Value.AutoSubmittedOnTimeout.Should().BeFalse();
        reconnect.Value.Status.Should().Be(ExamTicketStatus.InProgress);
        (await db.ExamQuestionSubmissions.CountAsync(s => s.TicketId == kTicket.Id)).Should().Be(0);
    }

    [Fact(DisplayName = "V3-07: Ma trận RBAC/BOLA 403 trên 4 Controllers mới (CourseQuestionTypes, OfficialBlueprints, ExamSetBank, OfficialExamKiosk) & Revoke query-only body null")]
    public async Task NewControllers_RbacBola403_AndRevokeEmptyBodySupport()
    {
        var senderMock = new Mock<ISender>();
        var actorId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var examSetId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var sectionId = Guid.NewGuid();

        static ControllerContext BuildContext(Guid userId, string role) => new()
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                [
                    new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                    new Claim(ClaimTypes.Role, role)
                ], "test"))
            }
        };

        senderMock.Setup(s => s.Send(It.IsAny<CreateCourseQuestionTypeCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CourseQuestionTypeDto>.Failure(OfficialExamErrors.Forbidden));
        var qtController = new CourseQuestionTypesController(senderMock.Object) { ControllerContext = BuildContext(actorId, UserRole.DepartmentHead) };
        var qtRes = await qtController.Create(courseId, new CreateCourseQuestionTypeRequest { Name = "T" });
        qtRes.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status403Forbidden);

        senderMock.Setup(s => s.Send(It.IsAny<SaveOfficialBlueprintCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SaveOfficialBlueprintResponse>.Failure(OfficialExamErrors.Forbidden));
        var bpController = new OfficialBlueprintsController(senderMock.Object) { ControllerContext = BuildContext(actorId, UserRole.DepartmentHead) };
        var bpRes = await bpController.Save(courseId, new SaveOfficialBlueprintRequest());
        bpRes.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status403Forbidden);

        senderMock.Setup(s => s.Send(It.IsAny<RevokeHandedOverSessionSetCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Success(new { Revoked = true }));
        var bankController = new ExamSetBankController(senderMock.Object) { ControllerContext = BuildContext(actorId, UserRole.DepartmentHead) };
        var revokeQueryOnly = await bankController.RevokeHandedOverSet(sessionId, examSetId, body: null, reason: "Thu hồi qua query");
        revokeQueryOnly.Should().BeOfType<OkObjectResult>();

        senderMock.Setup(s => s.Send(It.IsAny<CompleteTicketSectionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CompleteTicketSectionResponse>.Failure("CONFLICT: UNANSWERED_QUESTIONS_IN_SECTION: Còn câu chưa trả lời."));
        var kioskController = new OfficialExamKioskController(senderMock.Object) { ControllerContext = BuildContext(actorId, UserRole.Student) };
        var completeRes = await kioskController.CompleteSection(ticketId, sectionId, new CompleteTicketSectionRequest { Reason = SectionCompletionReason.ManualNext, ConfirmUnanswered = false });
        var problem = completeRes.Should().BeOfType<ObjectResult>().Which;
        problem.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        problem.Value.Should().BeOfType<ProblemDetails>().Which.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/unanswered-questions-in-section");
    }
}
