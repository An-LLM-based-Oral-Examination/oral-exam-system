using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.API.Controllers.v1;
using OralExamination.Application.Common.Auth;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Admin.Commands.CreateUser;
using OralExamination.Application.Features.Admin.Commands.UpdateSystemConfig;
using OralExamination.Application.Features.Admin.Commands.UpdateUserStatus;
using OralExamination.Application.Features.Auth;
using OralExamination.Application.Features.Auth.Commands.PasswordLogin;
using OralExamination.Application.Features.Auth.DTOs;
using OralExamination.Application.Features.Auth.Queries.GetCurrentUser;
using OralExamination.Application.Features.Lecturer.Queries.GetLecturerCourses;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.ReturnExamSetForRevision;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.CourseQuestionTypes;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.ExamSetBank;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSets;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamStructures;
using OralExamination.Application.Features.QuestionBank.Commands.BatchSubmitQuestionsForReview;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank.ReviewRequests;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Round2Mf03AndAuthHardeningTests
{
    private const string ValidSampleAnswer =
        "Đây là câu trả lời mẫu đầy đủ kiến thức chuyên ngành kỹ thuật phần mềm dài trên 50 ký tự.";

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Round2Mf03Auth_{Guid.NewGuid():N}")
            .Options);

    private static ControllerContext CreateControllerContext(Guid userId, string role) =>
        new()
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

    private static Rubric BuildRubric(Guid courseId, string name = "Rubric chuẩn") =>
        new()
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Name = name,
            Description = "Mô tả barem 10 điểm",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion
                {
                    Id = Guid.NewGuid(),
                    CriterionName = "Kiến thức nền tảng",
                    Description = "Đúng bản chất kỹ thuật",
                    MaxScore = 6.00m,
                    Weight = 0.60m,
                    BloomLevel = BloomLevel.Understand,
                    OrderIndex = 1
                },
                new RubricCriterion
                {
                    Id = Guid.NewGuid(),
                    CriterionName = "Phân tích và ví dụ",
                    Description = "Đưa ví dụ thực tiễn",
                    MaxScore = 4.00m,
                    Weight = 0.40m,
                    BloomLevel = BloomLevel.Apply,
                    OrderIndex = 2
                }
            ]
        };

    private static RubricDraftDto BuildRubricDraft(string name = "Rubric Inline Chuẩn") =>
        new(
            Name: name,
            Description: "Barem chấm điểm inline",
            TotalMaxScore: 10.00m,
            Criteria:
            [
                new RubricCriterionDraftDto("Khái niệm cốt lõi", 5.00m, 0.50m, BloomLevel.Understand, "Trình bày chính xác", 1),
                new RubricCriterionDraftDto("Ví dụ triển khai", 5.00m, 0.50m, BloomLevel.Apply, "Ví dụ rõ ràng", 2)
            ]);

    [Fact(DisplayName = "R2-01: AuthController.Me trả 404 ACCOUNT_NOT_FOUND khi AccountNotFound nhưng PasswordLogin vẫn giữ 401 INVALID_CREDENTIALS")]
    public async Task AuthController_Me_AccountNotFound_Returns404_WhilePasswordLoginPreserves401EnumerationDefense()
    {
        var userId = Guid.NewGuid();
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<GetCurrentUserQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CurrentUserDto>.Failure(AuthErrors.AccountNotFound));
        sender.Setup(s => s.Send(It.IsAny<PasswordLoginCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<PasswordLoginResponse>.Failure(AuthErrors.AccountNotFound));

        var controller = new AuthController(sender.Object)
        {
            ControllerContext = CreateControllerContext(userId, UserRole.Student)
        };

        var meResult = (await controller.Me(CancellationToken.None)).Should().BeOfType<ObjectResult>().Subject;
        meResult.StatusCode.Should().Be(StatusCodes.Status404NotFound);
        var meProblem = meResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        meProblem.Detail.Should().Be(AuthErrors.AccountNotFound);
        meProblem.Detail.Should().NotBe(AuthErrors.InvalidCredentials);
        meProblem.Extensions["errorCode"].Should().Be("ACCOUNT_NOT_FOUND");

        var loginResult = (await controller.PasswordLogin(new PasswordLoginRequest("ghost", "Pass123!"), CancellationToken.None))
            .Should().BeOfType<ObjectResult>().Subject;
        loginResult.StatusCode.Should().Be(StatusCodes.Status401Unauthorized);
        var loginProblem = loginResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        loginProblem.Detail.Should().Be(AuthErrors.InvalidCredentials);
        loginProblem.Extensions["errorCode"].Should().Be("INVALID_CREDENTIALS");
    }

    [Fact(DisplayName = "R2-02: GetCurrentUserQueryHandler trả đúng CreatedAt trên CurrentUserDto")]
    public async Task GetCurrentUser_ReturnsUserCreatedAt()
    {
        await using var db = CreateDb();
        var createdAt = new DateTime(2026, 9, 15, 10, 30, 0, DateTimeKind.Utc);
        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = "createdat@fpt.edu.vn",
            Username = "created.user",
            FullName = "Người Dùng CreatedAt",
            Role = UserRole.Lecturer,
            IsActive = true,
            MustChangePassword = false,
            CreatedAt = createdAt
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        var result = await new GetCurrentUserQueryHandler(db).Handle(new GetCurrentUserQuery(user.Id), CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.CreatedAt.Should().Be(createdAt);
    }

    [Fact(DisplayName = "R2-03: CreateUser chặn mật khẩu tạm vượt quá 128 ký tự ở cả Validator và Handler")]
    public async Task CreateUser_RejectsPasswordExceeding128Characters_AndAcceptsExact128()
    {
        await using var db = CreateDb();
        var validator = new CreateUserCommandValidator();
        var handler = new CreateUserCommandHandler(db, new Pbkdf2PasswordHasher());

        var tooLongPassword = new string('A', AuthTokenDefaults.PasswordMaximumLength + 1);
        var invalidCommand = new CreateUserCommand(
            Guid.NewGuid(),
            "toolong@fpt.edu.vn",
            "User Too Long",
            tooLongPassword,
            UserRole.Lecturer);

        var validation = validator.Validate(invalidCommand);
        validation.IsValid.Should().BeFalse();
        validation.Errors.Should().Contain(e => e.PropertyName == nameof(CreateUserCommand.Password));

        var handlerFail = await handler.Handle(invalidCommand, CancellationToken.None);
        handlerFail.IsSuccess.Should().BeFalse();
        handlerFail.Error.Should().StartWith("VALIDATION:");

        var exactMaxCommand = invalidCommand with
        {
            Email = "exact128@fpt.edu.vn",
            Password = new string('B', AuthTokenDefaults.PasswordMaximumLength)
        };
        validator.Validate(exactMaxCommand).IsValid.Should().BeTrue();
        var handlerOk = await handler.Handle(exactMaxCommand, CancellationToken.None);
        handlerOk.IsSuccess.Should().BeTrue(handlerOk.Error);
    }

    [Fact(DisplayName = "R2-04: UpdateUserStatusCommandHandler idempotent — không BumpAuthVersion khi gọi trùng trạng thái IsActive")]
    public async Task UpdateUserStatus_SameStatus_DoesNotBumpAuthVersion()
    {
        await using var db = CreateDb();
        var adminId = Guid.NewGuid();
        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = "idem@fpt.edu.vn",
            FullName = "User Idempotent",
            Role = UserRole.Lecturer,
            IsActive = true,
            AuthVersion = 3
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        var handler = new UpdateUserStatusCommandHandler(db);

        var sameResult = await handler.Handle(new UpdateUserStatusCommand(adminId, user.Id, IsActive: true, "Gọi trùng"), CancellationToken.None);
        sameResult.IsSuccess.Should().BeTrue(sameResult.Error);
        (await db.Users.AsNoTracking().SingleAsync(u => u.Id == user.Id)).AuthVersion.Should().Be(3);
        (await db.AuditLogs.CountAsync(a => a.Action == "USER_STATUS_CHANGED" && a.EntityId == user.Id)).Should().Be(0);

        var lockResult = await handler.Handle(new UpdateUserStatusCommand(adminId, user.Id, IsActive: false, "Khóa thật"), CancellationToken.None);
        lockResult.IsSuccess.Should().BeTrue(lockResult.Error);
        (await db.Users.AsNoTracking().SingleAsync(u => u.Id == user.Id)).AuthVersion.Should().Be(4);
        (await db.AuditLogs.CountAsync(a => a.Action == "USER_STATUS_CHANGED" && a.EntityId == user.Id)).Should().Be(1);
    }

    [Fact(DisplayName = "R2-05: UpdateSystemConfig cho phép xóa trắng Description khi truyền chuỗi rỗng nhưng giữ nguyên khi truyền null")]
    public async Task UpdateSystemConfig_AllowsClearingDescriptionWhenEmptyStringProvided_AndPreservesWhenNull()
    {
        await using var db = CreateDb();
        var adminId = Guid.NewGuid();
        var handler = new UpdateSystemConfigCommandHandler(db);

        var created = await handler.Handle(
            new UpdateSystemConfigCommand(adminId, "TranscriptBufferSeconds", "60", "Mô tả ban đầu"),
            CancellationToken.None);
        created.IsSuccess.Should().BeTrue(created.Error);
        created.Value.Description.Should().Be("Mô tả ban đầu");

        var preserved = await handler.Handle(
            new UpdateSystemConfigCommand(adminId, "TranscriptBufferSeconds", "90", null),
            CancellationToken.None);
        preserved.IsSuccess.Should().BeTrue(preserved.Error);
        preserved.Value.Description.Should().Be("Mô tả ban đầu");

        var cleared = await handler.Handle(
            new UpdateSystemConfigCommand(adminId, "TranscriptBufferSeconds", "120", ""),
            CancellationToken.None);
        cleared.IsSuccess.Should().BeTrue(cleared.Error);
        cleared.Value.Description.Should().BeNull();
        (await db.SystemConfigs.AsNoTracking().SingleAsync(c => c.Key == "TranscriptBufferSeconds")).Description.Should().BeNull();
    }

    [Fact(DisplayName = "R2-06: GetLecturerCoursesQuery sắp xếp theo Code sau Distinct (khử EF Warning 10114 và không trùng môn)")]
    public async Task GetLecturerCourses_ReturnsDistinctCoursesOrderedByCode()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head-lc@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec-lc@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var sem1 = new Semester { Id = Guid.NewGuid(), Code = "SU26", Name = "Summer 2026", StartDate = new(2026, 5, 1), EndDate = new(2026, 8, 31), IsActive = false };
        var sem2 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var swd = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", Credits = 3, SemesterId = sem2.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var prn = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Backend .NET", Credits = 3, SemesterId = sem2.Id, DepartmentHeadUserId = head.Id, IsActive = true };

        db.Users.AddRange(head, lecturer);
        db.Semesters.AddRange(sem1, sem2);
        db.Courses.AddRange(swd, prn);
        db.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = swd.Id, SemesterId = sem1.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = swd.Id, SemesterId = sem2.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = prn.Id, SemesterId = sem2.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        var result = await new GetLecturerCoursesQueryHandler(db).Handle(new GetLecturerCoursesQuery(lecturer.Id), CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Select(c => c.Code).Should().Equal("PRN231", "SWD392");
    }

    [Fact(DisplayName = "R2-07: QuestionReviewRequestService.Decide bắn Notification QUESTION_REVIEW_DECIDED cùng transaction và chống nhân bản khi retry")]
    public async Task QuestionReviewRequestService_Decide_CreatesNotificationWithStats_AndIsIdempotent()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head-qr@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec-qr@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Backend", AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var q1 = new PracticeQuestion
        {
            Id = Guid.NewGuid(), Course = course, CourseId = course.Id, Title = "Q1", Content = "Content 1",
            SampleAnswer = ValidSampleAnswer, SubmittedBy = lecturer.Id, ApprovalStatus = ApprovalStatus.Draft,
            Source = QuestionSource.Manual, Rubric = BuildRubric(course.Id, "R1")
        };
        var q2 = new PracticeQuestion
        {
            Id = Guid.NewGuid(), Course = course, CourseId = course.Id, Title = "Q2", Content = "Content 2",
            SampleAnswer = ValidSampleAnswer, SubmittedBy = lecturer.Id, ApprovalStatus = ApprovalStatus.Draft,
            Source = QuestionSource.Manual, Rubric = BuildRubric(course.Id, "R2")
        };

        db.Users.AddRange(head, lecturer);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        db.PracticeQuestions.AddRange(q1, q2);
        await db.SaveChangesAsync();

        var submitRes = await new BatchSubmitQuestionsForReviewCommandHandler(db).Handle(
            new BatchSubmitQuestionsForReviewCommand(course.Id, lecturer.Id, [q1.Id, q2.Id], "Gửi duyệt"),
            CancellationToken.None);
        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);

        var reviewRequest = await db.QuestionReviewRequests.Include(r => r.Items).SingleAsync();
        var item1 = reviewRequest.Items.Single(i => i.QuestionId == q1.Id);
        var item2 = reviewRequest.Items.Single(i => i.QuestionId == q2.Id);
        var service = new QuestionReviewRequestService(db);

        var decide1 = await service.Decide(head.Id, reviewRequest.Id, new ReviewRequestDecision([item1.Id], ApprovalStatus.Approved, null, 0), CancellationToken.None);
        decide1.IsSuccess.Should().BeTrue(decide1.Error);

        // Retry idempotent không được tạo thêm notification
        var decide1Retry = await service.Decide(head.Id, reviewRequest.Id, new ReviewRequestDecision([item1.Id], ApprovalStatus.Approved, null, 0), CancellationToken.None);
        decide1Retry.IsSuccess.Should().BeTrue(decide1Retry.Error);

        var notifsAfterFirst = await db.Notifications.AsNoTracking()
            .Where(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.QuestionReviewDecided)
            .ToListAsync();
        notifsAfterFirst.Should().ContainSingle();
        var n1 = notifsAfterFirst[0];
        n1.RelatedEntityName.Should().Be("question_review_requests");
        n1.RelatedEntityId.Should().Be(reviewRequest.Id);
        var meta1 = JsonSerializer.Deserialize<Dictionary<string, string?>>(n1.MetadataJson!)!;
        meta1["courseId"].Should().Be(course.Id.ToString());
        meta1["requestId"].Should().Be(reviewRequest.Id.ToString());
        meta1["approvedCount"].Should().Be("1");
        meta1["pendingCount"].Should().Be("1");

        var decide2 = await service.Decide(head.Id, reviewRequest.Id, new ReviewRequestDecision([item2.Id], ApprovalStatus.NeedsRevision, "Cần bổ sung phân tích sâu hơn.", 1), CancellationToken.None);
        decide2.IsSuccess.Should().BeTrue(decide2.Error);

        var notifsAfterSecond = await db.Notifications.AsNoTracking()
            .Where(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.QuestionReviewDecided)
            .OrderBy(n => n.CreatedAt)
            .ToListAsync();
        notifsAfterSecond.Should().HaveCount(2);
        var meta2 = JsonSerializer.Deserialize<Dictionary<string, string?>>(notifsAfterSecond[1].MetadataJson!)!;
        meta2["approvedCount"].Should().Be("1");
        meta2["needsRevisionCount"].Should().Be("1");
        meta2["rejectedCount"].Should().Be("0");
    }

    [Fact(DisplayName = "R2-08: CourseQuestionTypeDto đồng bộ CanDelete và TotalReferenceCount với quy tắc chặn xóa ON DELETE RESTRICT")]
    public async Task CourseQuestionTypes_CanDeleteAndTotalReferenceCount_MatchDeleteGuard()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head-qt@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWT301", Name = "Testing", DepartmentHeadUserId = head.Id, IsActive = true };
        var typeFree = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "FREE", Name = "Loại tự do", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var typeSoftDeletedRef = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "USED", Name = "Loại có câu xóa mềm", DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
        var rubric = BuildRubric(course.Id);
        var softDeletedQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = typeSoftDeletedRef.Id, RubricId = rubric.Id,
            Title = "Soft deleted", Content = "Content", SampleAnswer = ValidSampleAnswer,
            IsDeleted = true, IsPaperCopy = false, IsActive = false
        };

        db.Users.Add(head);
        db.Courses.Add(course);
        db.CourseQuestionTypes.AddRange(typeFree, typeSoftDeletedRef);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(softDeletedQuestion);
        await db.SaveChangesAsync();

        var list = await new GetCourseQuestionTypesQueryHandler(db).Handle(
            new GetCourseQuestionTypesQuery(course.Id, IncludeInactive: true, head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        list.IsSuccess.Should().BeTrue(list.Error);

        var freeDto = list.Value.Single(x => x.Id == typeFree.Id);
        freeDto.UsageCount.Should().Be(0);
        freeDto.TotalReferenceCount.Should().Be(0);
        freeDto.CanDelete.Should().BeTrue();

        var refDto = list.Value.Single(x => x.Id == typeSoftDeletedRef.Id);
        refDto.UsageCount.Should().Be(0);
        refDto.TotalReferenceCount.Should().Be(1);
        refDto.CanDelete.Should().BeFalse();

        var deleteRef = await new DeleteCourseQuestionTypeCommandHandler(db).Handle(
            new DeleteCourseQuestionTypeCommand(course.Id, typeSoftDeletedRef.Id, head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        deleteRef.IsSuccess.Should().BeFalse();
        deleteRef.Error.Should().Contain("QUESTION_TYPE_IN_USE");
    }

    [Fact(DisplayName = "R2-09: GetExamSetBank fallback sang học kỳ đang active để tính UsedInCurrentSemester và hỗ trợ lọc SemesterId")]
    public async Task GetExamSetBank_ResolvesActiveSemesterFallback_AndExplicitSemesterId()
    {
        await using var db = CreateDb();
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
        var head = new User { Id = Guid.NewGuid(), Email = "head-bank@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var pastSem = new Semester { Id = Guid.NewGuid(), Code = "SP25", Name = "Spring 2025", StartDate = today.AddDays(-240), EndDate = today.AddDays(-120), IsActive = false };
        var activeSem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = today.AddDays(-15), EndDate = today.AddDays(60), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = activeSem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP v1", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, IsActive = true };
        var pastSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = pastSem.Id, ExamStructureId = structure.Id, Title = "SWD392 SP25 FE", ExamDate = today.AddDays(-150), Status = "completed" };
        var activeSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = activeSem.Id, ExamStructureId = structure.Id, Title = "SWD392 FA26 FE", ExamDate = today.AddDays(5), Status = "scheduled" };
        var usedNowSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "SET-ACTIVE", Status = ExamSetStatus.Official, IsActive = true };
        var usedPastSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "SET-PAST", Status = ExamSetStatus.Official, IsActive = true };

        db.Users.Add(head);
        db.Semesters.AddRange(pastSem, activeSem);
        db.Courses.Add(course);
        db.ExamStructures.Add(structure);
        db.OfficialExamSessions.AddRange(pastSession, activeSession);
        db.ExamSets.AddRange(usedNowSet, usedPastSet);
        db.OfficialExamSessionSets.AddRange(
            new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = activeSession.Id, SemesterId = activeSem.Id, CourseId = course.Id, ExamSetId = usedNowSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow },
            new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = pastSession.Id, SemesterId = pastSem.Id, CourseId = course.Id, ExamSetId = usedPastSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow.AddDays(-150) });
        await db.SaveChangesAsync();

        var handler = new GetExamSetBankQueryHandler(db);

        // Không truyền SessionId và SemesterId -> tự fallback sang học kỳ activeSem
        var fallbackRes = await handler.Handle(
            new GetExamSetBankQuery(course.Id, null, null, null, null, 1, 20, head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        fallbackRes.IsSuccess.Should().BeTrue(fallbackRes.Error);
        var activeItem = fallbackRes.Value.Items.Single(x => x.Id == usedNowSet.Id);
        activeItem.UsedInCurrentSemester.Should().BeTrue();
        activeItem.CurrentSemesterSessionTitle.Should().Be("SWD392 FA26 FE");

        var pastItem = fallbackRes.Value.Items.Single(x => x.Id == usedPastSet.Id);
        pastItem.UsedInCurrentSemester.Should().BeFalse();
        pastItem.PastSemesterCodes.Should().ContainSingle().Which.Should().Be("SP25");

        // Truyền tường minh SemesterId = pastSem.Id -> đảo ngược ngữ cảnh học kỳ đang kiểm tra
        var explicitPastRes = await handler.Handle(
            new GetExamSetBankQuery(course.Id, null, null, null, null, 1, 20, head.Id, UserRole.DepartmentHead, SemesterId: pastSem.Id),
            CancellationToken.None);
        explicitPastRes.IsSuccess.Should().BeTrue(explicitPastRes.Error);
        explicitPastRes.Value.Items.Single(x => x.Id == usedPastSet.Id).UsedInCurrentSemester.Should().BeTrue();
        explicitPastRes.Value.Items.Single(x => x.Id == usedNowSet.Id).UsedInCurrentSemester.Should().BeFalse();
    }

    [Fact(DisplayName = "R2-10: Phân công kho chặn trùng (Course,Structure,Lecturer), chặn SetCount > 30 và GET /api/v1/exam-set-bank/assignments lọc chặt RBAC")]
    public async Task BankAssignments_DuplicateAndSetCountCap30_AndCrossCourseEndpointRbac()
    {
        await using var db = CreateDb();
        var admin = new User { Id = Guid.NewGuid(), Email = "admin-ba@fpt.edu.vn", FullName = "Admin", Role = UserRole.Admin, IsActive = true };
        var headA = new User { Id = Guid.NewGuid(), Email = "heada@fpt.edu.vn", FullName = "Head A", Role = UserRole.DepartmentHead, IsActive = true };
        var headB = new User { Id = Guid.NewGuid(), Email = "headb@fpt.edu.vn", FullName = "Head B", Role = UserRole.DepartmentHead, IsActive = true };
        var lec1 = new User { Id = Guid.NewGuid(), Email = "lec1-ba@fpt.edu.vn", FullName = "Lec 1", Role = UserRole.Lecturer, IsActive = true };
        var lec2 = new User { Id = Guid.NewGuid(), Email = "lec2-ba@fpt.edu.vn", FullName = "Lec 2", Role = UserRole.Lecturer, IsActive = true };

        var courseA = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Course A", DepartmentHeadUserId = headA.Id, IsActive = true };
        var courseB = new Course { Id = Guid.NewGuid(), Code = "SWR302", Name = "Course B", DepartmentHeadUserId = headB.Id, IsActive = true };
        var bpA = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseA.Id, CreatedBy = headA.Id, Name = "BP A", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, IsActive = true };
        var bpB = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseB.Id, CreatedBy = headB.Id, Name = "BP B", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, IsActive = true };

        db.Users.AddRange(admin, headA, headB, lec1, lec2);
        db.Courses.AddRange(courseA, courseB);
        db.ExamStructures.AddRange(bpA, bpB);
        db.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = courseA.Id, LecturerUserId = lec1.Id, AssignedByUserId = headA.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = courseB.Id, LecturerUserId = lec2.Id, AssignedByUserId = headB.Id, IsActive = true });
        await db.SaveChangesAsync();

        var createHandler = new CreateCourseAuthoringAssignmentsCommandHandler(db);

        // Chặn SetCount > 30
        var overCap = await createHandler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            courseA.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = bpA.Id,
                SessionId = null,
                Lecturers = [new ExamAuthorAllocation(lec1.Id, 31)],
                Deadline = DateTime.UtcNow.AddDays(5)
            },
            headA.Id,
            UserRole.DepartmentHead), CancellationToken.None);
        overCap.IsSuccess.Should().BeFalse();
        overCap.Error.Should().StartWith("VALIDATION:");

        // Tạo phân công kho hợp lệ
        var okA = await createHandler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            courseA.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = bpA.Id,
                SessionId = null,
                Lecturers = [new ExamAuthorAllocation(lec1.Id, 3)],
                Deadline = DateTime.UtcNow.AddDays(5)
            },
            headA.Id,
            UserRole.DepartmentHead), CancellationToken.None);
        okA.IsSuccess.Should().BeTrue(okA.Error);

        // Tạo trùng phân công kho cùng (Course, Structure, Lecturer) -> CONFLICT
        var dupA = await createHandler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            courseA.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = bpA.Id,
                SessionId = null,
                Lecturers = [new ExamAuthorAllocation(lec1.Id, 2)],
                Deadline = DateTime.UtcNow.AddDays(6)
            },
            headA.Id,
            UserRole.DepartmentHead), CancellationToken.None);
        dupA.IsSuccess.Should().BeFalse();
        dupA.Error.Should().StartWith("CONFLICT:");

        var okB = await createHandler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            courseB.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = bpB.Id,
                SessionId = null,
                Lecturers = [new ExamAuthorAllocation(lec2.Id, 2)],
                Deadline = DateTime.UtcNow.AddDays(5)
            },
            headB.Id,
            UserRole.DepartmentHead), CancellationToken.None);
        okB.IsSuccess.Should().BeTrue(okB.Error);

        // Kiểm tra RBAC của GET /api/v1/exam-set-bank/assignments
        var listHandler = new GetExamSetBankAssignmentsQueryHandler(db);

        var lec1List = await listHandler.Handle(new GetExamSetBankAssignmentsQuery(null, null, null, BankOnly: true, lec1.Id, UserRole.Lecturer), CancellationToken.None);
        lec1List.IsSuccess.Should().BeTrue(lec1List.Error);
        lec1List.Value.Should().ContainSingle(a => a.CourseId == courseA.Id && a.LecturerId == lec1.Id && a.CourseCode == "PRN231");

        var headAList = await listHandler.Handle(new GetExamSetBankAssignmentsQuery(null, null, null, BankOnly: true, headA.Id, UserRole.DepartmentHead), CancellationToken.None);
        headAList.IsSuccess.Should().BeTrue(headAList.Error);
        headAList.Value.Should().ContainSingle(a => a.CourseId == courseA.Id);

        var headAOtherCourse = await listHandler.Handle(new GetExamSetBankAssignmentsQuery(courseB.Id, null, null, null, headA.Id, UserRole.DepartmentHead), CancellationToken.None);
        headAOtherCourse.IsSuccess.Should().BeFalse();
        headAOtherCourse.Error.Should().Be(OfficialExamErrors.Forbidden);

        var adminList = await listHandler.Handle(new GetExamSetBankAssignmentsQuery(null, null, null, BankOnly: true, admin.Id, UserRole.Admin), CancellationToken.None);
        adminList.IsSuccess.Should().BeTrue(adminList.Error);
        adminList.Value.Should().HaveCount(2);

        // Kiểm tra route & attribute trên ExamSetBankController (class [Authorize] không chặn admin)
        var classAuth = typeof(ExamSetBankController).GetCustomAttributes<AuthorizeAttribute>(inherit: false).Single();
        classAuth.Roles.Should().BeNull();
        var method = typeof(ExamSetBankController).GetMethod(nameof(ExamSetBankController.GetBankAssignments))!;
        method.GetCustomAttribute<HttpGetAttribute>()!.Template.Should().Be("/api/v1/exam-set-bank/assignments");
        method.GetCustomAttribute<AuthorizeAttribute>()!.Roles.Should().Be("department_head,lecturer,admin");
    }

    [Fact(DisplayName = "R2-11: HandOver tính ReuseWarnings thực từ học kỳ trước & DeleteAssignment gửi EXAM_AUTHORING_ASSIGNMENT_REMOVED không kèm assignmentId")]
    public async Task HandOver_ComputesReuseWarningsFromPreviousSemester_AndDeleteAssignmentUsesRemovedNotificationType()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head-ho@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo-ho@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec-ho@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var pastSem = new Semester { Id = Guid.NewGuid(), Code = "SU26", Name = "Summer 2026", StartDate = new(2026, 5, 1), EndDate = new(2026, 8, 31), IsActive = false };
        var currentSem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", SemesterId = currentSem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "CLO1", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 30, RequiredSetCount = 1, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };

        var pastSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = pastSem.Id, ExamStructureId = structure.Id, Title = "PRN231 SU26 FE", ExamDate = new(2026, 8, 15), Status = "completed" };
        var currentSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = currentSem.Id, ExamStructureId = structure.Id,
            Title = "PRN231 FA26 FE", ExamDate = new(2026, 12, 15), Status = "scheduled",
            RequiredSetCount = 1, ReusePercent = 30, PreparationDeadline = DateTime.UtcNow.AddDays(10),
            PreparationRequestedBy = officer.Id, PreparationRequestedAt = DateTime.UtcNow
        };
        var rubric = BuildRubric(course.Id);
        var copyQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Rubric = rubric,
            Title = "Q Copy", Content = "Explain middleware pipeline in ASP.NET Core", SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true, ApprovalStatus = ApprovalStatus.Approved
        };
        var reusedSet = new ExamSet
        {
            Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = lecturer.Id,
            SetCode = "PRN-REUSE-01", Status = ExamSetStatus.Official, IsActive = true,
            ExamSetQuestions =
            [
                new ExamSetQuestion { Id = Guid.NewGuid(), StructureSlotId = slot.Id, ExamQuestionId = copyQuestion.Id, ExamQuestion = copyQuestion, IsBankQuestion = true, OrderIndex = 1 }
            ]
        };

        var removableAssignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SessionId = currentSession.Id, StructureId = structure.Id,
            LecturerId = lecturer.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(4)
        };

        db.Users.AddRange(head, officer, lecturer);
        db.Semesters.AddRange(pastSem, currentSem);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.OfficialExamSessions.AddRange(pastSession, currentSession);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(copyQuestion);
        db.ExamSets.Add(reusedSet);
        db.ExamAuthoringAssignments.Add(removableAssignment);
        db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(), SessionId = pastSession.Id, SemesterId = pastSem.Id, CourseId = course.Id,
            ExamSetId = reusedSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.NewAuthored,
            HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow.AddMonths(-3)
        });
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);

        // 1. DeleteAssignment trước khi HandOver -> phát EXAM_AUTHORING_ASSIGNMENT_REMOVED và KHÔNG chứa assignmentId
        var delRes = await workflow.Handle(new ExamPreparationCommand(
            removableAssignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.DeleteAssignment), CancellationToken.None);
        delRes.IsSuccess.Should().BeTrue(delRes.Error);

        var removedNotif = await db.Notifications.AsNoTracking()
            .SingleAsync(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.ExamAuthoringAssignmentRemoved);
        var removedMeta = JsonSerializer.Deserialize<Dictionary<string, string?>>(removedNotif.MetadataJson!)!;
        removedMeta.Should().NotContainKey("assignmentId");
        removedMeta["courseId"].Should().Be(course.Id.ToString());
        removedMeta["sessionId"].Should().Be(currentSession.Id.ToString());

        // 2. HandOver bộ đề đã dùng kỳ SU26 -> ReuseWarnings phải phản ánh lịch sử kỳ trước
        var hoRes = await workflow.Handle(new ExamPreparationCommand(
            currentSession.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver,
            Delivery: new HandOverExamPreparation([reusedSet.Id])), CancellationToken.None);
        hoRes.IsSuccess.Should().BeTrue(hoRes.Error);

        var hoJson = JsonSerializer.SerializeToElement(hoRes.Value);
        var warnings = hoJson.GetProperty("ReuseWarnings").EnumerateArray().Select(e => e.GetString()).ToList();
        warnings.Should().ContainSingle();
        warnings[0].Should().Contain("PRN-REUSE-01").And.Contain("SU26");
    }

    [Fact(DisplayName = "R2-12: ReturnExamSetForRevision phát EXAM_SET_NEEDS_REVISION, Submit chặn trực tiếp REJECTED, GetExamSet fallback SessionId và Create/Update trả đủ chi tiết + BankCurationStatus")]
    public async Task ExamSetLifecycle_Notification_RejectedBlock_SessionFallback_AndFullDtoDetails()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head-es@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec-es@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Design", BloomLevel = BloomLevel.Analyze, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "THEORY", Name = "Lý thuyết", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var structureV1 = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP v1", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 30, IsActive = false };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP v2", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = structureV1.Id, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 30, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "SWD392 FA26", ExamDate = new(2026, 12, 18), Status = "scheduled" };
        var bankAssignment = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = null, StructureId = structure.Id, LecturerId = lec.Id, AssignedBy = head.Id, SetCount = 2, Deadline = DateTime.UtcNow.AddDays(5) };

        db.Users.AddRange(head, lec);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(qType);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        db.ExamStructures.AddRange(structureV1, structure);
        db.OfficialExamSessions.Add(session);
        db.ExamAuthoringAssignments.Add(bankAssignment);
        await db.SaveChangesAsync();

        // 1. CreateExamSet với câu inline -> phải trả đầy đủ SampleAnswer, ImageUrl, RubricName, Criteria, KeyPoints và BankCurationStatus = PENDING_CURATION
        var created = await new CreateExamSetCommandHandler(db).Handle(new CreateExamSetCommand(
            structure.Id,
            course.Id,
            null,
            "SWD-FULL-01",
            [],
            lec.Id,
            UserRole.Lecturer,
            IsSampleSet: false,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline Full Details",
                    Content = "Phân tích kiến trúc Microservices và Eventual Consistency.",
                    SampleAnswer = ValidSampleAnswer,
                    KeyPoints = ["Bounded Context", "Saga Pattern"],
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Analyze,
                    CloId = clo.Id,
                    QuestionTypeId = qType.Id,
                    ImageUrl = "/uploads/questions/arch.png",
                    ImageDescription = "Sơ đồ kiến trúc",
                    Rubric = BuildRubricDraft("Rubric Microservices")
                }
            ]), CancellationToken.None);
        created.IsSuccess.Should().BeTrue(created.Error);
        var createdQ = created.Value.Questions.Should().ContainSingle().Subject;
        createdQ.SampleAnswer.Should().Be(ValidSampleAnswer);
        createdQ.ImageUrl.Should().Be("/uploads/questions/arch.png");
        createdQ.ImageDescription.Should().Be("Sơ đồ kiến trúc");
        createdQ.RubricName.Should().Be("Rubric Microservices");
        createdQ.Criteria.Should().HaveCount(2);
        createdQ.KeyPoints.Should().Contain("Bounded Context");
        createdQ.IsBankQuestion.Should().BeFalse();
        createdQ.Source.Should().Be(QuestionSource.Manual);
        createdQ.BankCurationStatus.Should().Be(BankCurationStatus.PendingCuration);

        // 2. Submit -> ReturnExamSetForRevision -> Notification Type = EXAM_SET_NEEDS_REVISION
        (await new SubmitExamSetForReviewCommandHandler(db).Handle(
            new SubmitExamSetForReviewCommand(created.Value.Id, lec.Id, UserRole.Lecturer), CancellationToken.None))
            .IsSuccess.Should().BeTrue();

        var returned = await new ReturnExamSetForRevisionCommandHandler(db).Handle(
            new ReturnExamSetForRevisionCommand(created.Value.Id, "Vui lòng bổ sung so sánh CAP theorem.", head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        returned.IsSuccess.Should().BeTrue(returned.Error);

        var revNotif = await db.Notifications.AsNoTracking()
            .SingleAsync(n => n.UserId == lec.Id && n.RelatedEntityId == created.Value.Id);
        revNotif.Type.Should().Be(WorkflowNotificationTypes.ExamSetNeedsRevision);
        var revMeta = JsonSerializer.Deserialize<Dictionary<string, string?>>(revNotif.MetadataJson!)!;
        revMeta["examSetId"].Should().Be(created.Value.Id.ToString());
        revMeta["courseId"].Should().Be(course.Id.ToString());
        revMeta.Should().ContainKey("sessionId").And.ContainKey("assignmentId");

        // 3. Chặn nộp duyệt trực tiếp bộ đề NEEDS_REVISION trước khi chỉnh sửa/lưu nháp
        var directSubmitRevision = await new SubmitExamSetForReviewCommandHandler(db).Handle(
            new SubmitExamSetForReviewCommand(created.Value.Id, lec.Id, UserRole.Lecturer), CancellationToken.None);
        directSubmitRevision.IsSuccess.Should().BeFalse();
        directSubmitRevision.Error.Should().Contain("EXAM_SET_NEEDS_REVISION");

        // 4. UpdateExamSet trả đầy đủ chi tiết & BankCurationStatus = PENDING_CURATION
        var updated = await new UpdateExamSetCommandHandler(db).Handle(
            new UpdateExamSetCommand(created.Value.Id, null, null, lec.Id, UserRole.Lecturer),
            CancellationToken.None);
        updated.IsSuccess.Should().BeTrue(updated.Error);
        var updatedQ = updated.Value.Questions.Should().ContainSingle().Subject;
        updatedQ.SampleAnswer.Should().Be(ValidSampleAnswer);
        updatedQ.RubricName.Should().Be("Rubric Microservices");
        updatedQ.Criteria.Should().HaveCount(2);
        updatedQ.IsBankQuestion.Should().BeFalse();
        updatedQ.Source.Should().Be(QuestionSource.Manual);
        updatedQ.BankCurationStatus.Should().Be(BankCurationStatus.PendingCuration);

        // 5. Bank assignment (Assignment.SessionId == null) sau khi bàn giao vào kỳ thi -> GetExamSetById & GetExamSets fallback SessionId sang SessionSets
        var handedSet = new ExamSet
        {
            Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, AssignmentId = bankAssignment.Id,
            CreatedBy = lec.Id, SetCode = "SWD-BANK-HO", Status = ExamSetStatus.Official, IsActive = true
        };
        db.ExamSets.Add(handedSet);
        db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id,
            ExamSetId = handedSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var byId = await new GetExamSetByIdQueryHandler(db).Handle(new GetExamSetByIdQuery(handedSet.Id, head.Id, UserRole.DepartmentHead), CancellationToken.None);
        byId.IsSuccess.Should().BeTrue(byId.Error);
        byId.Value.SessionId.Should().Be(session.Id);

        var list = await new GetExamSetsQueryHandler(db).Handle(new GetExamSetsQuery(course.Id, null, null, head.Id, UserRole.DepartmentHead), CancellationToken.None);
        list.IsSuccess.Should().BeTrue(list.Error);
        list.Value.Single(x => x.Id == handedSet.Id).SessionId.Should().Be(session.Id);

        // 6. GetExamStructures trả additive StructureKind và Version
        var structures = await new GetExamStructuresQueryHandler(db).Handle(
            new GetExamStructuresQuery(CourseId: course.Id, ActorUserId: head.Id, ActorRole: UserRole.DepartmentHead),
            CancellationToken.None);
        structures.IsSuccess.Should().BeTrue(structures.Error);
        var bpDto = structures.Value.Single(s => s.Id == structure.Id);
        bpDto.StructureKind.Should().Be(ExamStructureKind.Official);
        bpDto.Version.Should().Be(2);
    }

    [Fact(DisplayName = "R2-13: PaperBankRules.Candidates loại bỏ câu đã CuratedIntoBank in-place dù sau đó bị tắt IsActive = false")]
    public async Task PaperBankRules_ExcludesInPlaceCuratedQuestionAfterDeactivation()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head-pbr@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN222", Name = "PRN222", DepartmentHeadUserId = head.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };
        var rubric = BuildRubric(course.Id);

        var curatedThenDisabledSource = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id,
            Title = "Curated In-Place", Content = "Explain SignalR Backplane", SampleAnswer = ValidSampleAnswer,
            ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.CuratedIntoBank,
            CuratedBy = head.Id, CuratedAt = DateTime.UtcNow.AddDays(-1), IsPaperCopy = false, IsActive = false
        };
        var paperCopy = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id,
            Title = curatedThenDisabledSource.Title, Content = curatedThenDisabledSource.Content, SampleAnswer = ValidSampleAnswer,
            ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.ExcludedFromBank,
            IsPaperCopy = true, IsActive = true
        };
        var paper = new ExamSet
        {
            Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id,
            SetCode = "PBR-01", Status = ExamSetStatus.Official, IsActive = true,
            ExamSetQuestions =
            [
                new ExamSetQuestion { Id = Guid.NewGuid(), ExamQuestionId = paperCopy.Id, SourceQuestionId = curatedThenDisabledSource.Id, IsBankQuestion = false, OrderIndex = 1 }
            ]
        };

        db.Users.Add(head);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.AddRange(curatedThenDisabledSource, paperCopy);
        db.ExamSets.Add(paper);
        await db.SaveChangesAsync();

        var candidates = await PaperBankRules.Candidates(db, paper.Id, CancellationToken.None);
        candidates.Should().BeEmpty();
    }

    [Fact(DisplayName = "R2-14: 5 Controllers MF-03/QuestionBank bóc sạch prefix mã máy vào Extensions[errorCode] và giữ Detail tiếng Việt sạch")]
    public async Task FiveControllers_StripMachineErrorPrefixesIntoErrorCodeExtension()
    {
        var actorId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var id = Guid.NewGuid();
        var sender = new Mock<ISender>();

        // 1. CourseQuestionTypesController
        sender.Setup(s => s.Send(It.IsAny<DeleteCourseQuestionTypeCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Failure("CONFLICT: QUESTION_TYPE_IN_USE: Loại câu hỏi đang được tham chiếu."));
        var qtController = new CourseQuestionTypesController(sender.Object) { ControllerContext = CreateControllerContext(actorId, UserRole.DepartmentHead) };
        var qtProblem = ((ObjectResult)await qtController.Delete(courseId, id)).Value.Should().BeOfType<ProblemDetails>().Subject;
        qtProblem.Status.Should().Be(StatusCodes.Status409Conflict);
        qtProblem.Detail.Should().Be("Loại câu hỏi đang được tham chiếu.");
        qtProblem.Extensions["errorCode"].Should().Be("QUESTION_TYPE_IN_USE");

        // 2. OfficialBlueprintsController
        sender.Setup(s => s.Send(It.IsAny<SaveOfficialBlueprintCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: BLUEPRINT_POINTS_SUM_INVALID: Tổng điểm phải bằng 10.00."));
        var bpController = new OfficialBlueprintsController(sender.Object) { ControllerContext = CreateControllerContext(actorId, UserRole.DepartmentHead) };
        var bpProblem = ((ObjectResult)await bpController.Save(courseId, new SaveOfficialBlueprintRequest())).Value.Should().BeOfType<ProblemDetails>().Subject;
        bpProblem.Status.Should().Be(StatusCodes.Status422UnprocessableEntity);
        bpProblem.Detail.Should().Be("Tổng điểm phải bằng 10.00.");
        bpProblem.Extensions["errorCode"].Should().Be("BLUEPRINT_POINTS_SUM_INVALID");

        // 3. ExamSetBankController
        sender.Setup(s => s.Send(It.IsAny<RevokeHandedOverSessionSetCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Failure("UNPROCESSABLE: REVOKE_REASON_REQUIRED: Bắt buộc nhập lý do thu hồi bộ đề."));
        var bankController = new ExamSetBankController(sender.Object) { ControllerContext = CreateControllerContext(actorId, UserRole.DepartmentHead) };
        var bankProblem = ((ObjectResult)await bankController.RevokeHandedOverSet(courseId, id)).Value.Should().BeOfType<ProblemDetails>().Subject;
        bankProblem.Status.Should().Be(StatusCodes.Status422UnprocessableEntity);
        bankProblem.Detail.Should().Be("Bắt buộc nhập lý do thu hồi bộ đề.");
        bankProblem.Extensions["errorCode"].Should().Be("REVOKE_REASON_REQUIRED");

        // 4. ExamPreparationsController
        sender.Setup(s => s.Send(It.IsAny<ExamPreparationCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Failure("CONFLICT: EXAM_SET_ALREADY_USED_IN_SEMESTER: Bộ đề đã dùng trong học kỳ."));
        var prepController = new ExamPreparationsController(sender.Object) { ControllerContext = CreateControllerContext(actorId, UserRole.DepartmentHead) };
        var prepProblem = ((ObjectResult)await prepController.HandOver(courseId, new HandOverExamPreparation([id]), CancellationToken.None))
            .Value.Should().BeOfType<ProblemDetails>().Subject;
        prepProblem.Status.Should().Be(StatusCodes.Status409Conflict);
        prepProblem.Detail.Should().Be("Bộ đề đã dùng trong học kỳ.");
        prepProblem.Extensions["errorCode"].Should().Be("EXAM_SET_ALREADY_USED_IN_SEMESTER");

        // 5. QuestionReviewRequestsController
        sender.Setup(s => s.Send(It.IsAny<DecideQuestionReviewRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<bool>.Failure("CONFLICT: Yêu cầu đã thay đổi. Vui lòng tải lại."));
        var qrController = new QuestionReviewRequestsController(sender.Object) { ControllerContext = CreateControllerContext(actorId, UserRole.DepartmentHead) };
        var qrProblem = ((ObjectResult)await qrController.Decide(id, new ReviewRequestDecision([Guid.NewGuid()], ApprovalStatus.Approved, null, 0), CancellationToken.None))
            .Value.Should().BeOfType<ProblemDetails>().Subject;
        qrProblem.Status.Should().Be(StatusCodes.Status409Conflict);
        qrProblem.Detail.Should().Be("Yêu cầu đã thay đổi. Vui lòng tải lại.");
        qrProblem.Extensions["errorCode"].Should().Be("CONFLICT");
    }
}
