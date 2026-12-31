using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.ApproveExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank.Commands.BatchSubmitQuestionsForReview;
using OralExamination.Application.Features.QuestionBank.Commands.ReviewQuestionDecision;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class WorkflowNotificationsAndManualSeatTests
{
    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"WorkflowNotifManualSeat_{Guid.NewGuid():N}")
            .Options);

    [Theory]
    [InlineData(ExamDistributionModes.SharedPerShift, 2, 2, 2)]
    [InlineData(ExamDistributionModes.UniquePerStudent, 32, 7, 32)]
    [InlineData(ExamDistributionModes.Legacy, 20, 4, 80)]
    public async Task RequestQuantity_SeparatesEstimatedRoomsFromActualTicketsAndTracksOfficerChanges(
        string mode, int estimated, int actual, int initialCount)
    {
        await using var db = CreateDb();
        var officer = new User { Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Email = "dh@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var course = new Course { Code = "TEST", Name = "Test", DepartmentHeadUserId = head.Id, IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = course.Id, SemesterId = Guid.NewGuid(), Title = "FE", ExamDistributionMode = mode, Status = "scheduled"
        };
        db.Users.AddRange(officer, head);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        var time = DateTime.UtcNow.AddDays(10);
        var rooms = new[] { 20, 15, 12, 10 }.Select((capacity, i) => new RealExamSessionShift
        {
            SessionId = session.Id, ShiftName = $"Room {i}", RoomLab = $"Lab {i}", MaxSeats = capacity,
            StartTime = time.AddHours(i / 2), EndTime = time.AddHours(i / 2 + 1),
            OriginalEndTime = time.AddHours(i / 2 + 1), Status = "scheduled"
        }).ToArray();
        rooms[0].EndTime = rooms[0].EndTime.AddMinutes(5);
        db.RealExamSessionShifts.AddRange(rooms);
        await db.SaveChangesAsync();
        var workflow = new ExamPreparationCommandHandler(db);
        var deadline = time.AddDays(-1);
        if (mode != ExamDistributionModes.Legacy)
        {
            var overCap = await workflow.Handle(
                new ExamPreparationCommand(session.Id, officer.Id, officer.Role, PreparationAction.Request,
                    Request: new(initialCount + 1, deadline, "Reserve")),
                default);
            overCap.IsSuccess.Should().BeFalse();
            overCap.Error.Should().StartWith("VALIDATION:");
        }
        var request = new ExamPreparationCommand(session.Id, officer.Id, officer.Role, PreparationAction.Request,
            Request: new(initialCount, deadline, "Reserve"));
        var initial = await workflow.Handle(request, default);
        initial.IsSuccess.Should().BeTrue(initial.Error);
        var estimate = System.Text.Json.JsonSerializer.SerializeToElement(initial.Value);
        estimate.GetProperty("SuggestedRequiredSetCount").GetInt32().Should().Be(estimated);
        estimate.GetProperty("IsSetCountEstimate").GetBoolean().Should().Be(mode != ExamDistributionModes.SharedPerShift);

        foreach (var (room, count) in rooms.Zip(new[] { 2, 3, 4, 1 }))
            for (var i = 0; i < count; i++)
                db.StudentExamTickets.Add(new StudentExamTicket { ShiftId = room.Id, StudentId = Guid.NewGuid(), SeatNumber = i + 1 });
        await db.SaveChangesAsync();

        var update = request with { Action = PreparationAction.UpdateRequest, Request = new(actual, deadline.AddDays(1)) };
        (await workflow.Handle(update with { ActorId = head.Id, ActorRole = head.Role }, default)).IsSuccess.Should().BeFalse();
        (await workflow.Handle(update with { Request = new(actual - 1, deadline) }, default)).IsSuccess.Should().BeFalse();
        var result = await workflow.Handle(update, default);
        result.IsSuccess.Should().BeTrue(result.Error);
        var response = System.Text.Json.JsonSerializer.SerializeToElement(result.Value);
        response.GetProperty("MinimumRequiredSetCount").GetInt32().Should().Be(actual);
        response.GetProperty("SuggestedRequiredSetCount").GetInt32().Should().Be(actual);
        session.PreparationDeadline.Should().Be(deadline);
        session.PreparationNotes.Should().Be("Reserve");
        if (initialCount != actual)
        {
            (await db.AuditLogs.SingleAsync(a => a.Action == "UPDATE_PREPARATION_COUNT")).OldValues.Should().Be(initialCount.ToString());
            (await db.Notifications.CountAsync(n => n.UserId == head.Id)).Should().Be(2);
        }
        else
        {
            (await db.AuditLogs.CountAsync(a => a.Action == "UPDATE_PREPARATION_COUNT")).Should().Be(0);
            (await db.Notifications.CountAsync(n => n.UserId == head.Id)).Should().Be(1);
        }
        // P0-2: Khi đã bàn giao `actual` bộ đề -> không được hạ thấp hơn số bộ đã bàn giao, còn tăng lên (nếu mode cho phép) vẫn hợp lệ
        for (var i = 0; i < actual; i++)
        {
            db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                SemesterId = session.SemesterId,
                CourseId = course.Id,
                ExamSetId = Guid.NewGuid(),
                StructureId = Guid.NewGuid(),
                SourceType = SessionSetSourceType.FromBank,
                HandedOverBy = head.Id,
                HandedOverAt = DateTime.UtcNow
            });
        }
        session.HandedOverAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        (await workflow.Handle(update with { Request = new(Math.Max(1, actual - 1), deadline) }, default)).IsSuccess.Should().BeFalse();
        if (actual < initialCount)
        {
            (await workflow.Handle(update with { Request = new(initialCount, deadline) }, default)).IsSuccess.Should().BeTrue();
        }
    }

    [Fact]
    public async Task ExamPreparationLifecycle_ShouldEmitNotificationsAcrossOfficerHeadAndLecturer()
    {
        await using var db = CreateDb();
        var officer = new User { Email = "eo@fpt.edu.vn", FullName = "Cán bộ Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Email = "dh@fpt.edu.vn", FullName = "Trưởng BM SE", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "gv@fpt.edu.vn", FullName = "Giảng viên A", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var program = new AcademicProgram { Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Code = "SWD392", Name = "Software Architecture", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { CourseId = course.Id, CloCode = "CLO1", Description = "Design architecture", BloomLevel = "Apply", IsActive = true };
        var questionType = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp chuẩn", IsActive = true, CreatedBy = head.Id };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "SWD392 · Thi lần 1", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(10)), Status = "scheduled" };
        var shift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 201",
            StartTime = DateTime.UtcNow.AddDays(10),
            EndTime = DateTime.UtcNow.AddDays(10).AddHours(2),
            ProctorUserId = officer.Id,
            MaxSeats = 24,
            Status = "scheduled"
        };
        db.Users.AddRange(officer, head, lecturer);
        db.Semesters.Add(semester);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(questionType);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, SemesterId = semester.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);

        // 1. EO requests preparation -> DH gets notification
        var reqResult = await workflow.Handle(new ExamPreparationCommand(
            session.Id,
            officer.Id,
            UserRole.ExaminationOfficer,
            PreparationAction.Request,
            Request: new RequestExamPreparation(1, DateTime.UtcNow.AddDays(5), "Chuẩn bị 1 bộ đề")), CancellationToken.None);
        reqResult.IsSuccess.Should().BeTrue(reqResult.Error);

        var headRequestNotif = await db.Notifications.SingleAsync(n => n.UserId == head.Id && n.Type == WorkflowNotificationTypes.ExamPreparationRequested);
        headRequestNotif.RelatedEntityId.Should().Be(session.Id);
        headRequestNotif.MetadataJson.Should().Contain(session.Id.ToString());

        // 2. DH configures blueprint & assigns batch -> Lecturer gets notification
        var configResult = await workflow.Handle(new ExamPreparationCommand(
            session.Id,
            head.Id,
            UserRole.DepartmentHead,
            PreparationAction.Configure,
            Blueprint: new ConfigureExamBlueprint("Cấu trúc SWD392", 1, 30, 0, 1, 0, [clo.Id], 30)), CancellationToken.None);
        configResult.IsSuccess.Should().BeTrue(configResult.Error);

        var structureId = (await db.OfficialExamSessions.AsNoTracking().SingleAsync(x => x.Id == session.Id)).ExamStructureId!.Value;
        var assignResult = await workflow.Handle(new ExamPreparationCommand(
            session.Id,
            head.Id,
            UserRole.DepartmentHead,
            PreparationAction.AssignBatch,
            Assignments: new AssignExamAuthors(structureId, [new ExamAuthorAllocation(lecturer.Id, 1)], DateTime.UtcNow.AddDays(3), "Làm gấp")), CancellationToken.None);
        assignResult.IsSuccess.Should().BeTrue(assignResult.Error);

        var assignment = await db.ExamAuthoringAssignments.SingleAsync(a => a.LecturerId == lecturer.Id);
        var lecturerAssignNotif = await db.Notifications.SingleAsync(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.ExamAuthoringAssigned);
        lecturerAssignNotif.RelatedEntityId.Should().Be(assignment.Id);
        lecturerAssignNotif.MetadataJson.Should().Contain(assignment.Id.ToString());

        // 3. Lecturer creates & submits exam set -> DH gets notification
        var rubric = new Rubric
        {
            CourseId = course.Id,
            Name = "Rubric SWD",
            Criteria =
            [
                new RubricCriterion { CriterionName = "Kiến thức", MaxScore = 6.00m, Weight = 0.60m, OrderIndex = 1 },
                new RubricCriterion { CriterionName = "Ví dụ", MaxScore = 4.00m, Weight = 0.40m, OrderIndex = 2 }
            ]
        };
        var question = new ExamQuestion
        {
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = questionType.Id,
            Title = "Clean Architecture Layers",
            Content = "Giải thích 4 tầng Clean Architecture và chiều phụ thuộc.",
            Difficulty = "medium",
            BloomLevel = "Apply",
            SampleAnswer = new string('A', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = lecturer.Id,
            RubricId = rubric.Id,
            IsActive = true
        };
        var examSet = new ExamSet
        {
            CourseId = course.Id,
            StructureId = structureId,
            AssignmentId = assignment.Id,
            CreatedBy = lecturer.Id,
            SetCode = "DE-01",
            Status = ExamSetStatus.Draft,
            IsActive = true
        };
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(question);
        db.ExamSets.Add(examSet);
        await db.SaveChangesAsync();

        var saveDraftResult = await workflow.Handle(new ExamPreparationCommand(
            examSet.Id,
            lecturer.Id,
            UserRole.Lecturer,
            PreparationAction.SaveDraft,
            Draft: new SaveExamSetDraft([question.Id])), CancellationToken.None);
        saveDraftResult.IsSuccess.Should().BeTrue(saveDraftResult.Error);

        var submitHandler = new SubmitExamSetForReviewCommandHandler(db);
        var submitResult = await submitHandler.Handle(new SubmitExamSetForReviewCommand(examSet.Id, lecturer.Id, UserRole.Lecturer), CancellationToken.None);
        submitResult.IsSuccess.Should().BeTrue(submitResult.Error);

        (await db.Notifications.CountAsync(n => n.UserId == head.Id && n.Type == WorkflowNotificationTypes.ExamSetSubmitted))
            .Should().Be(1);

        // 4. DH requests changes -> Lecturer gets needs-revision notification, resubmits, DH approves -> Lecturer gets approved notification
        var changesResult = await workflow.Handle(new ExamPreparationCommand(
            examSet.Id,
            head.Id,
            UserRole.DepartmentHead,
            PreparationAction.RequestChanges,
            Review: new ReviewExamSet("Bổ sung ví dụ thực tế")), CancellationToken.None);
        changesResult.IsSuccess.Should().BeTrue(changesResult.Error);

        (await db.Notifications.CountAsync(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.ExamSetNeedsRevision))
            .Should().Be(1);

        var saveAgain = await workflow.Handle(new ExamPreparationCommand(
            examSet.Id,
            lecturer.Id,
            UserRole.Lecturer,
            PreparationAction.SaveDraft,
            Draft: new SaveExamSetDraft([question.Id])), CancellationToken.None);
        saveAgain.IsSuccess.Should().BeTrue(saveAgain.Error);

        var submitAgain = await submitHandler.Handle(new SubmitExamSetForReviewCommand(examSet.Id, lecturer.Id, UserRole.Lecturer), CancellationToken.None);
        submitAgain.IsSuccess.Should().BeTrue(submitAgain.Error);

        var approveHandler = new ApproveExamSetCommandHandler(db);
        var approveResult = await approveHandler.Handle(new ApproveExamSetCommand(examSet.Id, "Đạt chuẩn", head.Id, UserRole.DepartmentHead), CancellationToken.None);
        approveResult.IsSuccess.Should().BeTrue(approveResult.Error);

        (await db.Notifications.CountAsync(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.ExamSetApproved))
            .Should().Be(1);

        // 5. DH hands over -> EO gets notification
        var handOverResult = await workflow.Handle(new ExamPreparationCommand(
            session.Id,
            head.Id,
            UserRole.DepartmentHead,
            PreparationAction.HandOver,
            Delivery: new HandOverExamPreparation([examSet.Id])), CancellationToken.None);
        handOverResult.IsSuccess.Should().BeTrue(handOverResult.Error);

        var eoNotif = await db.Notifications.SingleAsync(n => n.UserId == officer.Id && n.Type == WorkflowNotificationTypes.ExamPreparationHandedOver);
        eoNotif.RelatedEntityId.Should().Be(session.Id);
    }

    [Fact]
    public async Task QuestionReviewLifecycle_ShouldNotifyDepartmentHeadAndAuthor()
    {
        await using var db = CreateDb();
        var head = new User { Email = "dh-q@fpt.edu.vn", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "gv-q@fpt.edu.vn", FullName = "Giảng viên B", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var program = new AcademicProgram { Code = "SE", Name = "SE", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Code = "PRN231", Name = "Backend", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { CourseId = course.Id, CloCode = "CLO1", Description = "REST API", BloomLevel = "Apply", IsActive = true };
        var rubric = new Rubric
        {
            CourseId = course.Id,
            Name = "Rubric PRN",
            Criteria =
            [
                new RubricCriterion { CriterionName = "Khái niệm", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 1 },
                new RubricCriterion { CriterionName = "Triển khai", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 2 }
            ]
        };
        var question = new PracticeQuestion
        {
            CourseId = course.Id,
            CloId = clo.Id,
            Title = "REST vs GraphQL",
            Content = "So sánh REST và GraphQL trong hệ thống lớn.",
            Difficulty = "medium",
            BloomLevel = "Analyze",
            SampleAnswer = new string('B', 60),
            ApprovalStatus = ApprovalStatus.Draft,
            SubmittedBy = lecturer.Id,
            RubricId = rubric.Id,
            IsActive = false
        };
        db.Users.AddRange(head, lecturer);
        db.Semesters.Add(semester);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, SemesterId = semester.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        db.Rubrics.Add(rubric);
        db.PracticeQuestions.Add(question);
        await db.SaveChangesAsync();

        var batchSubmit = new BatchSubmitQuestionsForReviewCommandHandler(db);
        var submitResult = await batchSubmit.Handle(new BatchSubmitQuestionsForReviewCommand(course.Id, lecturer.Id, [question.Id], "Nhờ duyệt"), CancellationToken.None);
        submitResult.IsSuccess.Should().BeTrue(submitResult.Error);

        (await db.Notifications.CountAsync(n => n.UserId == head.Id && n.Type == WorkflowNotificationTypes.QuestionReviewSubmitted))
            .Should().Be(1);

        var decisionHandler = new ReviewQuestionDecisionCommandHandler(db);
        var decisionResult = await decisionHandler.Handle(new ReviewQuestionDecisionCommand(question.Id, head.Id, ApprovalStatus.Approved, "Tốt", "practice"), CancellationToken.None);
        decisionResult.IsSuccess.Should().BeTrue(decisionResult.Error);

        (await db.Notifications.CountAsync(n => n.UserId == lecturer.Id && n.Type == WorkflowNotificationTypes.QuestionReviewDecided))
            .Should().Be(1);
    }

    [Fact]
    public async Task AssignExamTicket_WhenAllowWithoutExamSetTrue_ShouldSeatStudentAndSyncCandidateRoster()
    {
        await using var db = CreateDb();
        var officer = new User { Email = "eo2@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = "gt@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Email = "gk@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Email = "sv@fpt.edu.vn", FullName = "Sinh viên 1", StudentCode = "SE180123", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Code = "SWP391", Name = "Software Project", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "SWP391 · Thi lần 1", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5)), Status = "scheduled" };
        var shift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 301",
            StartTime = DateTime.UtcNow.AddDays(5),
            EndTime = DateTime.UtcNow.AddDays(5).AddHours(2),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            MaxSeats = 24,
            Status = "scheduled"
        };
        db.Users.AddRange(officer, proctor, examiner, student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        await db.SaveChangesAsync();

        var handler = new AssignExamTicketCommandHandler(db, new AssignExamTicketCommandValidator());

        // Legacy default keeps strict HANDED_OVER check
        var strictFail = await handler.Handle(new AssignExamTicketCommand(officer.Id, shift.Id, Guid.Empty, 1, null, "SE180123"), CancellationToken.None);
        strictFail.IsSuccess.Should().BeFalse();

        // Manual room seat mode allows seating before exam sets are handed over and syncs OfficialExamCandidates
        var manualResult = await handler.Handle(
            new AssignExamTicketCommand(officer.Id, shift.Id, Guid.Empty, 1, null, "SE180123", AllowWithoutExamSet: true),
            CancellationToken.None);
        manualResult.IsSuccess.Should().BeTrue(manualResult.Error);
        manualResult.Value.ExamSetId.Should().BeNull();
        manualResult.Value.SeatNumber.Should().Be(1);

        var syncedCandidate = await db.OfficialExamCandidates.SingleOrDefaultAsync(c => c.SessionId == session.Id && c.StudentId == student.Id);
        syncedCandidate.Should().NotBeNull();
    }

    [Fact]
    public async Task AssignExamTicket_AllowWithoutExamSet_ShouldBlockNonOfficerAndPublishedShiftAndNotDuplicateCandidate()
    {
        await using var db = CreateDb();
        var officer = new User { Email = "eo3@fpt.edu.vn", FullName = "Khảo thí 3", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = "gt3@fpt.edu.vn", FullName = "Giám thị 3", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Email = "gk3@fpt.edu.vn", FullName = "Giám khảo 3", Role = UserRole.Lecturer, IsActive = true };
        var student1 = new User { Email = "sv31@fpt.edu.vn", FullName = "SV 31", StudentCode = "SE180301", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Email = "sv32@fpt.edu.vn", FullName = "SV 32", StudentCode = "SE180302", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Code = "SWP391", Name = "Project", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "SWP391 · Thi lần 1", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5)), Status = "scheduled" };
        var publishedShift = new RealExamSessionShift
        {
            SessionId = session.Id, ShiftName = "Ca đã mở đề", RoomLab = "Lab 302",
            StartTime = DateTime.UtcNow.AddDays(5), EndTime = DateTime.UtcNow.AddDays(5).AddHours(2),
            ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, MaxSeats = 24,
            Status = "scheduled", IsExamPublished = true
        };
        var singleSeatShift = new RealExamSessionShift
        {
            SessionId = session.Id, ShiftName = "Ca 1 ghế", RoomLab = "Lab 303",
            StartTime = DateTime.UtcNow.AddDays(6), EndTime = DateTime.UtcNow.AddDays(6).AddHours(2),
            ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, MaxSeats = 1,
            Status = "scheduled", IsExamPublished = false
        };
        db.Users.AddRange(officer, proctor, examiner, student1, student2);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.AddRange(publishedShift, singleSeatShift);
        db.OfficialExamCandidates.Add(new OfficialExamCandidate { SessionId = session.Id, StudentId = student1.Id, ImportedBy = officer.Id, ImportedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();

        var handler = new AssignExamTicketCommandHandler(db, new AssignExamTicketCommandValidator());

        // Non-EO rejected
        var nonEo = await handler.Handle(new AssignExamTicketCommand(proctor.Id, singleSeatShift.Id, Guid.Empty, 1, null, "SE180301", AllowWithoutExamSet: true), CancellationToken.None);
        nonEo.IsSuccess.Should().BeFalse();

        // Published shift without exam sets rejected with CONFLICT
        var pubResult = await handler.Handle(new AssignExamTicketCommand(officer.Id, publishedShift.Id, Guid.Empty, 1, null, "SE180301", AllowWithoutExamSet: true), CancellationToken.None);
        pubResult.IsSuccess.Should().BeFalse();
        pubResult.Error.Should().StartWith("CONFLICT:");

        // Already-in-candidates student does not duplicate OfficialExamCandidates
        var seatOk = await handler.Handle(new AssignExamTicketCommand(officer.Id, singleSeatShift.Id, Guid.Empty, 1, null, "SE180301", AllowWithoutExamSet: true), CancellationToken.None);
        seatOk.IsSuccess.Should().BeTrue(seatOk.Error);
        (await db.OfficialExamCandidates.CountAsync(c => c.SessionId == session.Id && c.StudentId == student1.Id)).Should().Be(1);

        // Full room rejected
        var fullRoom = await handler.Handle(new AssignExamTicketCommand(officer.Id, singleSeatShift.Id, Guid.Empty, 1, null, "SE180302", AllowWithoutExamSet: true), CancellationToken.None);
        fullRoom.IsSuccess.Should().BeFalse();
        fullRoom.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task HandOver_WhenRequestingOfficerIsInactive_ShouldNotifyActiveOfficersFallback()
    {
        await using var db = CreateDb();
        var inactiveOfficer = new User { Email = "eo-old@fpt.edu.vn", FullName = "Khảo thí cũ", Role = UserRole.ExaminationOfficer, IsActive = false };
        var activeOfficer = new User { Email = "eo-active@fpt.edu.vn", FullName = "Khảo thí mới", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Email = "dh-fb@fpt.edu.vn", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "gv-fb@fpt.edu.vn", FullName = "Giảng viên", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var program = new AcademicProgram { Code = "SE", Name = "SE", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "SWD392 · Thi lại",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(10)),
            Status = "scheduled",
            RequiredSetCount = 1,
            ReusePercent = 30,
            PreparationDeadline = DateTime.UtcNow.AddDays(5),
            PreparationRequestedBy = inactiveOfficer.Id,
            PreparationRequestedAt = DateTime.UtcNow
        };
        var questionType = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp chuẩn", IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure
        {
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Struct",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = 30,
            MediumCount = 1,
            RequiredSetCount = 1,
            IsActive = true
        };
        var clo = new CourseClo { CourseId = course.Id, CloCode = "CLO1", Description = "Design", BloomLevel = "Apply", IsActive = true };
        var section = new ExamStructureSection { StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot
        {
            SectionId = section.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = questionType.Id,
            CloId = clo.Id,
            Difficulty = "medium",
            MaxPoints = 10.00m
        };
        var rubric = new Rubric
        {
            CourseId = course.Id, Name = "R", Criteria =
            [
                new RubricCriterion { CriterionName = "A", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 1 },
                new RubricCriterion { CriterionName = "B", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 2 }
            ]
        };
        var question = new ExamQuestion
        {
            CourseId = course.Id, CloId = clo.Id, QuestionTypeId = questionType.Id, Title = "Q1", Content = "Content", Difficulty = "medium",
            BloomLevel = "Apply", SampleAnswer = new string('X', 60), ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = lecturer.Id, RubricId = rubric.Id, IsActive = true
        };
        session.ExamStructureId = structure.Id;
        var assignment = new ExamAuthoringAssignment { CourseId = course.Id, SessionId = session.Id, StructureId = structure.Id, LecturerId = lecturer.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(3) };
        var examSet = new ExamSet
        {
            CourseId = course.Id, StructureId = structure.Id, AssignmentId = assignment.Id,
            CreatedBy = lecturer.Id, SetCode = "DE-FB", Status = ExamSetStatus.Draft, IsActive = true
        };
        db.Users.AddRange(inactiveOfficer, activeOfficer, head, lecturer);
        db.Semesters.Add(semester);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(questionType);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, SemesterId = semester.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.OfficialExamSessions.Add(session);
        db.ExamAuthoringAssignments.Add(assignment);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(question);
        db.ExamSets.Add(examSet);
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        (await workflow.Handle(new ExamPreparationCommand(
            examSet.Id, lecturer.Id, UserRole.Lecturer, PreparationAction.SaveDraft,
            Draft: new SaveExamSetDraft([question.Id])), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await new SubmitExamSetForReviewCommandHandler(db).Handle(
            new SubmitExamSetForReviewCommand(examSet.Id, lecturer.Id, UserRole.Lecturer), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await new ApproveExamSetCommandHandler(db).Handle(
            new ApproveExamSetCommand(examSet.Id, "OK", head.Id, UserRole.DepartmentHead), CancellationToken.None)).IsSuccess.Should().BeTrue();

        var result = await workflow.Handle(new ExamPreparationCommand(
            session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver,
            Delivery: new HandOverExamPreparation([examSet.Id])), CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);

        (await db.Notifications.CountAsync(n => n.UserId == inactiveOfficer.Id)).Should().Be(0);
        (await db.Notifications.CountAsync(n => n.UserId == activeOfficer.Id && n.Type == WorkflowNotificationTypes.ExamPreparationHandedOver)).Should().Be(1);
    }
}
