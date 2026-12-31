using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Claims;
using System.Text;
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
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.Commands.AssignAppealLecturer;
using OralExamination.Application.Features.Appeals.Commands.BatchAssignAppeals;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Application.Features.Appeals.Commands.ReviewAppealDecision;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.DeadLetterQueue.Commands.ReplayDlqTask;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate;
using OralExamination.Application.Features.Proctor.Queries.GetShiftAttendance;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Application.Features.Student.Queries.GetStudentDashboard;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using OralExamination.Infrastructure.Services;
using Xunit;
using DlqEntity = OralExamination.Domain.Entities.DeadLetterQueue;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Round2Mf04AndSwaggerHardeningTests
{
    private static OralExamDbContext CreateDbContext(string? dbName = null, bool withLockInterceptor = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"r2-mf04-{Guid.NewGuid():N}");
        if (withLockInterceptor)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private static User MakeUser(string role, string prefix, string? studentCode = null, bool isActive = true) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{prefix}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {prefix}",
        StudentCode = studentCode,
        Role = role,
        IsActive = isActive
    };

    private static ControllerContext BuildControllerContext(Guid userId, string role) => new()
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Role, role)
            ], "TestAuth"))
        }
    };

    // =========================================================================
    // 1. Swagger OpenAPI 500 Guard + OfficialExamWorkflowProblem 409 Conflict
    // =========================================================================

    [Fact(DisplayName = "R2-MF04-01: 4 action import trên OfficialExamsController bọc Form DTO (không còn [FromForm] IFormFile trần gây Swagger 500)")]
    public void OfficialExamsController_ImportActions_WrapIFormFileInFormDtos_PreventingSwagger500()
    {
        var controllerType = typeof(OfficialExamsController);

        // No public action on OfficialExamsController may bind [FromForm] directly on IFormFile
        var actions = controllerType.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly);
        foreach (var action in actions)
        {
            foreach (var parameter in action.GetParameters())
            {
                var hasFromForm = parameter.GetCustomAttribute<FromFormAttribute>() is not null;
                var isFormFile = typeof(IFormFile).IsAssignableFrom(parameter.ParameterType);
                (hasFromForm && isFormFile).Should().BeFalse(
                    $"Action {action.Name} parameter '{parameter.Name}' must not combine [FromForm] directly with IFormFile (breaks Swashbuckle swagger.json with HTTP 500)");
            }
        }

        var candidateActions = new[]
        {
            nameof(OfficialExamsController.PreviewSessionCandidatesImport),
            nameof(OfficialExamsController.CommitSessionCandidatesImport)
        };
        foreach (var name in candidateActions)
        {
            var method = controllerType.GetMethod(name);
            method.Should().NotBeNull();
            method!.GetParameters().Should().Contain(p =>
                p.ParameterType == typeof(CandidateRosterImportFormRequest)
                && p.GetCustomAttribute<FromFormAttribute>() != null);
        }

        var ticketActions = new[]
        {
            nameof(OfficialExamsController.PreviewTicketImport),
            nameof(OfficialExamsController.CommitTicketImport)
        };
        foreach (var name in ticketActions)
        {
            var method = controllerType.GetMethod(name);
            method.Should().NotBeNull();
            method!.GetParameters().Should().Contain(p =>
                p.ParameterType == typeof(TicketRosterImportFormRequest)
                && p.GetCustomAttribute<FromFormAttribute>() != null);
        }
    }

    [Theory(DisplayName = "R2-MF04-02: OfficialExamWorkflowProblem ánh xạ đủ 11 lỗi xung đột OfficialExamErrors sang HTTP 409 Conflict")]
    [InlineData(OfficialExamErrors.SeatTaken)]
    [InlineData(OfficialExamErrors.StudentAlreadyAssigned)]
    [InlineData(OfficialExamErrors.TicketNotScheduled)]
    [InlineData(OfficialExamErrors.ShiftNotOpen)]
    [InlineData(OfficialExamErrors.ShiftClosed)]
    [InlineData(OfficialExamErrors.OverlappingShifts)]
    [InlineData(OfficialExamErrors.TicketNotInProgress)]
    [InlineData(OfficialExamErrors.AudioAlreadySealed)]
    [InlineData(OfficialExamErrors.SubmissionAlreadyExists)]
    [InlineData(OfficialExamErrors.NoAvailableExamSet)]
    [InlineData(OfficialExamErrors.ShiftNotScheduledForPublish)]
    public async Task OfficialExamsController_MapsConflictErrors_To409Conflict(string error)
    {
        var senderMock = new Mock<ISender>();
        senderMock
            .Setup(s => s.Send(It.IsAny<GetMyWorkstationTicketQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<StudentWorkstationTicketResponse>.Failure(error));

        var controller = new OfficialExamsController(senderMock.Object)
        {
            ControllerContext = BuildControllerContext(Guid.NewGuid(), UserRole.Student)
        };

        var actionResult = await controller.GetMyWorkstationTicket(CancellationToken.None);

        var objectResult = actionResult.Should().BeOfType<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        var problem = objectResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Status.Should().Be(StatusCodes.Status409Conflict);
        problem.Detail.Should().Be(error);
    }

    // =========================================================================
    // 2. ExamRosterFileParser + PreviewExamRosterImport Valid/Total/Error Counts
    // =========================================================================

    [Fact(DisplayName = "R2-MF04-03: ExamRosterFileParser hỗ trợ CSV ';', chặn binary giả .csv, kiểm tra ZIP magic bytes và bắt lỗi .xlsx hỏng không văng 500")]
    public async Task ExamRosterFileParser_SupportsSemicolonCsv_RejectsBinaryAndCorruptXlsxSafely()
    {
        var parser = new ExamRosterFileParser();

        // 1. Semicolon CSV with UTF-8 BOM
        var semicolonCsv = "\uFEFFstudentCode;seatNumber;ipAddress\r\nSE170001;1;10.0.0.1\r\nSE170002;2;10.0.0.2\r\n";
        await using (var csvStream = new MemoryStream(Encoding.UTF8.GetBytes(semicolonCsv)))
        {
            var csvResult = await parser.ParseAsync(csvStream, "roster-vn.csv");
            csvResult.Errors.Should().BeEmpty();
            csvResult.Rows.Should().HaveCount(2);
            csvResult.Rows[0].StudentCode.Should().Be("SE170001");
            csvResult.Rows[0].SeatNumber.Should().Be(1);
            csvResult.Rows[1].StudentCode.Should().Be("SE170002");
            csvResult.Rows[1].SeatNumber.Should().Be(2);
        }

        // 2. PE/EXE binary payload disguised as .csv
        await using (var binCsvStream = new MemoryStream([0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00]))
        {
            var binResult = await parser.ParseAsync(binCsvStream, "spoofed.csv");
            binResult.Rows.Should().BeEmpty();
            binResult.Errors.Should().ContainSingle(e => e.Contains("nhị phân"));
        }

        // 3. Plain text renamed to .xlsx (wrong magic bytes)
        await using (var fakeXlsxStream = new MemoryStream(Encoding.UTF8.GetBytes("studentCode,seatNumber,ipAddress\nSE170001,1,10.0.0.1")))
        {
            var fakeXlsxResult = await parser.ParseAsync(fakeXlsxStream, "spoofed.xlsx");
            fakeXlsxResult.Rows.Should().BeEmpty();
            fakeXlsxResult.Errors.Should().ContainSingle(e => e.Contains("Magic Bytes"));
        }

        // 4. Corrupt ZIP with valid ZIP magic bytes -> must NOT throw unhandled exception
        await using (var corruptZipStream = new MemoryStream([0x50, 0x4B, 0x03, 0x04, 0xDE, 0xAD, 0xBE, 0xEF, 0x00, 0x01]))
        {
            var corruptResult = await parser.ParseAsync(corruptZipStream, "corrupt.xlsx");
            corruptResult.Rows.Should().BeEmpty();
            corruptResult.Errors.Should().ContainSingle(e => e.Contains("Không thể đọc nội dung tệp .xlsx"));
        }
    }

    [Fact(DisplayName = "R2-MF04-04: PreviewExamRosterImport chỉ cộng ValidRowCount & giữ chỗ đề cho dòng không có lỗi, trả đủ TotalRowCount và ErrorRowCount")]
    public async Task PreviewExamRosterImport_CountsOnlyErrorFreeRowsAsValid_AndExposesTotalAndErrorCounts()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-roster");
        var s1 = MakeUser(UserRole.Student, "sv1", "SE100001");
        var s2 = MakeUser(UserRole.Student, "sv2", "SE100002");
        var s3 = MakeUser(UserRole.Student, "sv3", "SE100003");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", SemesterId = semester.Id, Semester = semester };
        var structure = new ExamStructure { Id = Guid.NewGuid(), Course = course, Name = "S", TotalQuestions = 1, CreatedBy = officer.Id };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), Course = course, Semester = semester, ExamStructure = structure, Title = "Session", ExamDate = new(2026, 11, 20) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), Session = session, ShiftName = "Ca 1", RoomLab = "Lab 101", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2), MaxSeats = 24 };

        var set1 = new ExamSet { Id = Guid.NewGuid(), Course = course, Structure = structure, SetCode = "SET-01", Status = ExamSetStatus.Official, IsActive = true };
        var set2 = new ExamSet { Id = Guid.NewGuid(), Course = course, Structure = structure, SetCode = "SET-02", Status = ExamSetStatus.Official, IsActive = true };
        var set3 = new ExamSet { Id = Guid.NewGuid(), Course = course, Structure = structure, SetCode = "SET-03", Status = ExamSetStatus.Official, IsActive = true };
        var ss1 = new OfficialExamSessionSet { Id = Guid.NewGuid(), Session = session, Semester = semester, Course = course, ExamSet = set1, Structure = structure, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id };
        var ss2 = new OfficialExamSessionSet { Id = Guid.NewGuid(), Session = session, Semester = semester, Course = course, ExamSet = set2, Structure = structure, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id };
        var ss3 = new OfficialExamSessionSet { Id = Guid.NewGuid(), Session = session, Semester = semester, Course = course, ExamSet = set3, Structure = structure, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id };

        // Existing ticket occupies Seat 1 for SE100001 with ss1
        var existingCandidate = new OfficialExamCandidate { Id = Guid.NewGuid(), Session = session, StudentId = s1.Id, ImportedBy = officer.Id };
        var existingTicket = new StudentExamTicket { Id = Guid.NewGuid(), Shift = shift, StudentId = s1.Id, Candidate = existingCandidate, SessionSet = ss1, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        context.AddRange(officer, s1, s2, s3, semester, course, structure, session, shift, set1, set2, set3, ss1, ss2, ss3, existingCandidate, existingTicket);
        await context.SaveChangesAsync();

        var rows = new[]
        {
            new BulkExamTicketImportRow(2, "SE100002", 1, "10.0.0.2"), // Seat 1 taken
            new BulkExamTicketImportRow(3, "SE100001", 2, "10.0.0.1"), // Student already assigned
            new BulkExamTicketImportRow(4, "SE100003", 3, "10.0.0.3")  // Valid!
        };

        var result = await new PreviewExamRosterImportQueryHandler(context)
            .Handle(new PreviewExamRosterImportQuery(officer.Id, shift.Id, rows), CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.CanCommit.Should().BeFalse();
        result.Value.TotalRowCount.Should().Be(3);
        result.Value.ValidRowCount.Should().Be(1);
        result.Value.ErrorRowCount.Should().Be(2);
        result.Value.ReservedExamSetCodes.Should().HaveCount(1);
        result.Value.Rows.Should().HaveCount(3);
        result.Value.Rows![0].IsValid.Should().BeFalse();
        result.Value.Rows[1].IsValid.Should().BeFalse();
        result.Value.Rows[2].IsValid.Should().BeTrue();
    }

    // =========================================================================
    // 3. VerifyGradeCertificate 400 Bad Request + 200 OK isTampered: true
    // =========================================================================

    [Fact(DisplayName = "R2-MF04-05: VerifyGradeCertificate trả VALIDATION (400 Bad Request) cho hash sai định dạng và 200 OK (IsValid=false, IsTampered=true) khi dữ liệu bị giả mạo")]
    public async Task VerifyGradeCertificate_Returns400OnMalformedHash_AndReturnsTamperedDtoOnDbTamper()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ver");
        var student = MakeUser(UserRole.Student, "sv-ver", "SE170777");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, Semester = semester };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), Course = course, Semester = semester, Title = "FE SWD", ExamDate = new(2026, 11, 20), Status = "published", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), Session = session, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
        var audit = new LecturerAudit { Id = Guid.NewGuid(), Ticket = ticket, LecturerId = officer.Id, OriginalAiScore = 8.0m, AuditedScore = 8.0m, OverrideReason = "OK", IsLocked = true };

        context.AddRange(officer, student, semester, course, session, shift, ticket, audit);
        await context.SaveChangesAsync();

        // Compute & persist valid certificate hash
        shift.StudentExamTickets = [ticket];
        var rows = ExamShiftCertificateHashGenerator.BuildGradeRows(shift);
        var originalHash = ExamShiftCertificateHashGenerator.ComputeCertificateHash(shift, rows);
        shift.CertificateHash = originalHash;
        await context.SaveChangesAsync();

        var handler = new VerifyGradeCertificateQueryHandler(context);

        // 1. Malformed hash -> VALIDATION failure -> Controller maps to 400 Bad Request
        var malformedResult = await handler.Handle(new VerifyGradeCertificateQuery("short-invalid-hash"), CancellationToken.None);
        malformedResult.IsSuccess.Should().BeFalse();
        malformedResult.Error.Should().StartWith("VALIDATION:");

        var senderMock = new Mock<ISender>();
        senderMock
            .Setup(s => s.Send(It.IsAny<VerifyGradeCertificateQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(malformedResult);
        var controller = new VerificationController(senderMock.Object);
        var badRequest = await controller.VerifyGradeCertificate("short-invalid-hash", CancellationToken.None);
        badRequest.Should().BeOfType<BadRequestObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>().Which.Status.Should().Be(StatusCodes.Status400BadRequest);

        // 2. Tamper live DB score while leaving stored shift.CertificateHash unchanged -> 200 OK with IsValid=false, IsTampered=true
        audit.AuditedScore = 10.0m;
        await context.SaveChangesAsync();

        var tamperedResult = await handler.Handle(new VerifyGradeCertificateQuery(originalHash), CancellationToken.None);
        tamperedResult.IsSuccess.Should().BeTrue();
        tamperedResult.Value.Status.Should().Be("TAMPERED");
        tamperedResult.Value.IsTampered.Should().BeTrue();
        tamperedResult.Value.IsValid.Should().BeFalse();
        tamperedResult.Value.CertificateHash.Should().Be(originalHash);
    }

    // =========================================================================
    // 4. Appeals Notifications (appeal_requests + ticketId), Status Messages,
    //    Follow-up Bonus Removal under OneWayLock, & Whole-Ticket Non-Overwrite
    // =========================================================================

    [Fact(DisplayName = "R2-MF04-06: Appeals chuẩn hóa RelatedEntityName='appeal_requests' + MetadataJson(appealId,ticketId), tiếng Việt APPEAL_DECIDED & sửa thông báo trạng thái")]
    public async Task Appeals_NotificationsAndStatusErrors_UseNormalizedMetadataAndVietnameseMessages()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-ap");
        var deptHead = MakeUser(UserRole.DepartmentHead, "dh-ap");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-ap");
        var student = MakeUser(UserRole.Student, "sv-ap", "SE170888");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", SemesterId = semester.Id, DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), Course = course, Semester = semester, Title = "FE PRN231", ExamDate = new(2026, 11, 20), Status = "published" };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), Session = session, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
        var sub = new ExamQuestionSubmission { Id = Guid.NewGuid(), Ticket = ticket, ExamQuestionId = Guid.NewGuid(), AiScore = 6.0m, FinalScore = 6.0m, GradingStatus = "ai_graded" };

        context.AddRange(officer, deptHead, lecturer, student, semester, course, session, shift, ticket, sub);
        context.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = deptHead.Id, IsActive = true });
        await context.SaveChangesAsync();

        // 1. CreateAppeal -> APPEAL_SUBMITTED notifications use "appeal_requests" + MetadataJson containing appealId & ticketId
        var createRes = await new CreateAppealCommandHandler(context).Handle(
            new CreateAppealCommand(student.Id, ticket.Id, sub.Id, "Xin phúc khảo chi tiết câu 1."),
            CancellationToken.None);
        createRes.IsSuccess.Should().BeTrue(createRes.Error);
        var appealId = createRes.Value.Id;

        var submittedNotifications = await context.Notifications.Where(n => n.Type == "APPEAL_SUBMITTED").ToListAsync();
        submittedNotifications.Should().HaveCount(2);
        foreach (var notif in submittedNotifications)
        {
            notif.RelatedEntityName.Should().Be("appeal_requests");
            notif.MetadataJson.Should().NotBeNullOrWhiteSpace();
            using var doc = JsonDocument.Parse(notif.MetadataJson!);
            doc.RootElement.GetProperty("appealId").GetString().Should().Be(appealId.ToString("D"));
            doc.RootElement.GetProperty("ticketId").GetString().Should().Be(ticket.Id.ToString("D"));
        }

        // 2. ReviewAppealDecision BEFORE regrade -> distinct message (NOT "đã có quyết định")
        var prematureReview = await new ReviewAppealDecisionCommandHandler(context).Handle(
            new ReviewAppealDecisionCommand(appealId, officer.Id, AppealStatus.Approved, 8.0m, "Test"),
            CancellationToken.None);
        prematureReview.IsSuccess.Should().BeFalse();
        prematureReview.Error.Should().Contain("chưa được giảng viên độc lập chấm lại");
        prematureReview.Error.Should().NotContain("đã có quyết định xử lý trước đó");

        // 3. Assign appeal -> APPEAL_ASSIGNED has "appeal_requests" + metadata; assigning again reports SUBMITTED_TO_EXAM_OFFICE (not PENDING)
        var assignHandler = new AssignAppealLecturerCommandHandler(context);
        var assignOk = await assignHandler.Handle(new AssignAppealLecturerCommand(appealId, officer.Id, lecturer.Id), CancellationToken.None);
        assignOk.IsSuccess.Should().BeTrue(assignOk.Error);

        var assignAgain = await assignHandler.Handle(new AssignAppealLecturerCommand(appealId, officer.Id, lecturer.Id), CancellationToken.None);
        assignAgain.IsSuccess.Should().BeFalse();
        assignAgain.Error.Should().StartWith("CONFLICT:").And.Contain("đã được phân công cho giảng viên hiện tại");
        assignAgain.Error.Should().NotContain("PENDING");

        var batchAssignAgain = await new BatchAssignAppealsCommandHandler(context, new BatchAssignAppealsCommandValidator())
            .Handle(new BatchAssignAppealsCommand(officer.Id, [new AppealAssignmentItemDto { AppealId = appealId, LecturerId = lecturer.Id }]), CancellationToken.None);
        batchAssignAgain.IsSuccess.Should().BeFalse();
        batchAssignAgain.Error.Should().StartWith("CONFLICT:").And.Contain("không còn ở trạng thái chờ phân công");
        batchAssignAgain.Error.Should().NotContain("PENDING");

        // 4. Move to REGRADED_BY_LECTURER & Reject -> APPEAL_DECIDED has Vietnamese text + appealId & ticketId metadata
        var appealEntity = await context.AppealRequests.SingleAsync(a => a.Id == appealId);
        appealEntity.Status = AppealStatus.RegradedByLecturer;
        appealEntity.ProposedScore = 6.0m;
        await context.SaveChangesAsync();

        var rejectRes = await new ReviewAppealDecisionCommandHandler(context).Handle(
            new ReviewAppealDecisionCommand(appealId, officer.Id, AppealStatus.Rejected, null, "Giữ nguyên điểm gốc."),
            CancellationToken.None);
        rejectRes.IsSuccess.Should().BeTrue(rejectRes.Error);

        var decidedNotif = await context.Notifications.SingleAsync(n => n.UserId == student.Id && n.Type == "APPEAL_DECIDED");
        decidedNotif.RelatedEntityName.Should().Be("appeal_requests");
        decidedNotif.Message.Should().Contain("bị từ chối");
        decidedNotif.Message.Should().NotContain("REJECTED");
        using (var doc = JsonDocument.Parse(decidedNotif.MetadataJson!))
        {
            doc.RootElement.GetProperty("appealId").GetString().Should().Be(appealId.ToString("D"));
            doc.RootElement.GetProperty("ticketId").GetString().Should().Be(ticket.Id.ToString("D"));
        }
    }

    [Fact(DisplayName = "R2-MF04-07: Duyệt phúc khảo câu đơn đặt GradingStatus='audited' xuyên OneWayLock (chặn giữ nhầm bonus follow-up) & phúc khảo toàn vé không ghi đè điểm câu con")]
    public async Task ReviewAppealDecision_SetsAuditedStatusUnderOneWayLock_AndWholeTicketPreservesChildScores()
    {
        var dbName = $"r2-appeal-lock-{Guid.NewGuid():N}";
        Guid officerId, lecturerId, studentId, shiftId, ticketId, sub1MainId, sub2MainId, singleAppealId, wholeAppealId;

        await using (var seed = CreateDbContext(dbName, withLockInterceptor: false))
        {
            var officer = MakeUser(UserRole.ExaminationOfficer, "eo-lk");
            var lecturer = MakeUser(UserRole.Lecturer, "lec-lk");
            var student = MakeUser(UserRole.Student, "sv-lk", "SE170999");
            officerId = officer.Id;
            lecturerId = lecturer.Id;
            studentId = student.Id;

            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", IsActive = true, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "2x5", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 5.00m, HasFollowUp = true, MaxFollowUpQuestions = 2 };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, MaxPoints = 5.00m };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "C1", SampleAnswer = new string('a', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q2", Content = "C2", SampleAnswer = new string('b', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-LK", Status = ExamSetStatus.Official, IsActive = true };
            var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
            var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE SWD", ExamDate = new(2026, 11, 20), Status = "published" };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
            shiftId = shift.Id;
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
            ticketId = ticket.Id;

            // Q1 main=5.0 (ai_graded) + Q1 follow-up=8.0 -> pre-appeal effective Q1=8.0; Q2=10.0 -> weighted total=9.0
            var sub1Main = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, IsFollowUp = false, FollowUpIndex = 0, AiScore = 5.0m, FinalScore = 5.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-30) };
            var sub1Fu = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, IsFollowUp = true, ParentSubmissionId = sub1Main.Id, FollowUpIndex = 1, AiScore = 8.0m, FinalScore = 8.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-29) };
            var sub2Main = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q2.Id, IsFollowUp = false, FollowUpIndex = 0, AiScore = 10.0m, FinalScore = 10.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-28) };
            sub1MainId = sub1Main.Id;
            sub2MainId = sub2Main.Id;

            var audit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket.Id, LecturerId = officer.Id, OriginalAiScore = 9.0m, AuditedScore = 9.0m, OverrideReason = "Điểm ban đầu có bonus follow-up", IsLocked = true };
            var singleAppeal = new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = student.Id,
                SessionId = session.Id,
                SubmissionId = sub1Main.Id,
                Reason = "Phúc khảo câu 1 về đúng 5.0 (không tính bonus follow-up)",
                Status = AppealStatus.RegradedByLecturer,
                AssignedTo = lecturer.Id,
                OriginalScore = 8.0m,
                ProposedScore = 5.0m // Same as AiScore! Only GradingStatus changes to "audited"
            };
            singleAppealId = singleAppeal.Id;

            var wholeAppeal = new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = student.Id,
                SessionId = session.Id,
                SubmissionId = null,
                Reason = "Phúc khảo tổng điểm toàn vé lên 8.25",
                Status = AppealStatus.RegradedByLecturer,
                AssignedTo = lecturer.Id,
                OriginalScore = 7.50m,
                ProposedScore = 8.25m
            };
            wholeAppealId = wholeAppeal.Id;

            seed.AddRange(officer, lecturer, student, semester, course, qType, structure, section, slot1, slot2, rubric, q1, q2, examSet, esq1, esq2, session, sessionSet, shift, ticket, sub1Main, sub1Fu, sub2Main, audit, singleAppeal, wholeAppeal);
            await seed.SaveChangesAsync();
        }

        // 1. Single-submission appeal approving ProposedScore == AiScore (5.0m) sets GradingStatus="audited" under OneWayLock
        //    so follow-up bonus (8.0m) is no longer falsely added -> weighted total becomes (5.0*0.5 + 10.0*0.5) = 7.50m!
        await using (var lockedDb = CreateDbContext(dbName, withLockInterceptor: true))
        {
            var res = await new ReviewAppealDecisionCommandHandler(lockedDb).Handle(
                new ReviewAppealDecisionCommand(singleAppealId, officerId, AppealStatus.Approved, 5.0m, "Chốt điểm câu 1 đúng 5.0 theo phúc khảo."),
                CancellationToken.None);
            res.IsSuccess.Should().BeTrue(res.Error);

            var updatedSub1 = await lockedDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == sub1MainId);
            updatedSub1.FinalScore.Should().Be(5.0m);
            updatedSub1.GradingStatus.Should().Be("audited");

            var updatedAudit = await lockedDb.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == ticketId);
            updatedAudit.AuditedScore.Should().Be(7.50m);
        }

        // 2. Unauthorized mutation of GradingStatus on locked ticket without approved appeal MUST still throw OneWayLockException
        await using (var guardDb = CreateDbContext(dbName, withLockInterceptor: true))
        {
            var sub2 = await guardDb.ExamQuestionSubmissions.SingleAsync(s => s.Id == sub2MainId);
            sub2.GradingStatus = "audited";
            Func<Task> unauthorizedSave = () => guardDb.SaveChangesAsync();
            await unauthorizedSave.Should().ThrowAsync<OneWayLockException>();
        }

        // 3. Whole-ticket appeal (SubmissionId == null) updates LecturerAudit.AuditedScore = 8.25m & CertificateHash WITHOUT overwriting child sub1/sub2 FinalScores
        await using (var wholeDb = CreateDbContext(dbName, withLockInterceptor: true))
        {
            var wholeRes = await new ReviewAppealDecisionCommandHandler(wholeDb).Handle(
                new ReviewAppealDecisionCommand(wholeAppealId, officerId, AppealStatus.Approved, 8.25m, "Điều chỉnh điểm tổng toàn vé lên 8.25."),
                CancellationToken.None);
            wholeRes.IsSuccess.Should().BeTrue(wholeRes.Error);

            var sub1After = await wholeDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == sub1MainId);
            var sub2After = await wholeDb.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == sub2MainId);
            sub1After.FinalScore.Should().Be(5.0m);
            sub2After.FinalScore.Should().Be(10.0m);

            var auditAfter = await wholeDb.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == ticketId);
            auditAfter.AuditedScore.Should().Be(8.25m);

            var updatedShift = await wholeDb.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shiftId);
            var verifyRes = await new VerifyGradeCertificateQueryHandler(wholeDb)
                .Handle(new VerifyGradeCertificateQuery(updatedShift.CertificateHash!), CancellationToken.None);
            verifyRes.IsSuccess.Should().BeTrue(verifyRes.Error);
            verifyRes.Value.IsValid.Should().BeTrue();
            verifyRes.Value.StudentScores.Single().FinalScore.Should().Be(8.25m);
        }
    }

    // =========================================================================
    // 5. GetOfficialExamGrade (OverrideReason=null on unanswered + SlotOrder/QuestionType)
    //    & treatEmptyAsZero: true across 4 consumers
    // =========================================================================

    [Fact(DisplayName = "R2-MF04-08: GetOfficialExamGrade không copy OverrideReason lên câu trống 0đ, trả SlotOrder/QuestionTypeCode/Name & bài trắng công bố trả 0.00m đồng nhất")]
    public async Task OfficialExamGrade_UnansweredSlotMetadata_AndBlankPublishedTicketZeroScore()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-gr");
        var student1 = MakeUser(UserRole.Student, "sv-gr1", "SE171001");
        var student2 = MakeUser(UserRole.Student, "sv-gr2", "SE171002");
        var student3 = MakeUser(UserRole.Student, "sv-gr3", "SE171003");

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", SemesterId = semester.Id, IsActive = true };
        var qType1 = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "THEORY", Name = "Lý thuyết cốt lõi", IsActive = true, CreatedBy = officer.Id };
        var qType2 = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "CASE", Name = "Phân tích tình huống", IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType1.Id, MaxPoints = 4.00m };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qType2.Id, MaxPoints = 6.00m };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType1.Id, RubricId = rubric.Id, Title = "Q1", Content = "C1", SampleAnswer = new string('s', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType2.Id, RubricId = rubric.Id, Title = "Q2", Content = "C2", SampleAnswer = new string('s', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-GR", Status = ExamSetStatus.Official, IsActive = true };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
        var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE PRN231", ExamDate = new(2026, 11, 20), Status = "published", CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };

        // Ticket 1: Q1 answered, Q2 unanswered, with ticket-level LecturerAudit.OverrideReason
        var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
        var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket1.Id, ExamQuestionId = q1.Id, TranscriptWhisper = "Trả lời Q1", AiScore = 8.0m, FinalScore = 8.0m, GradingStatus = "audited" };
        var audit1 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket1.Id, LecturerId = officer.Id, OriginalAiScore = 3.20m, AuditedScore = 3.20m, OverrideReason = "Nhận xét tổng vé cho Q1", IsLocked = true };

        // Ticket 2: Blank published ticket (0 submissions, no LecturerAudit) -> MUST compute 0.00m across all 4 consumers
        var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, SessionSetId = sessionSet.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };

        // Ticket 3: Unsubmitted SCHEDULED ticket -> certificate hash row MUST stay null
        var ticket3 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student3.Id, SessionSetId = sessionSet.Id, SeatNumber = 3, Status = ExamTicketStatus.Scheduled, IsLocked = false };

        context.AddRange(officer, student1, student2, student3, semester, course, qType1, qType2, structure, section, slot1, slot2, rubric, q1, q2, examSet, esq1, esq2, session, sessionSet, shift, ticket1, sub1, audit1, ticket2, ticket3);
        await context.SaveChangesAsync();

        // 1. GetOfficialExamGrade for ticket1: SlotOrder + QuestionTypeCode/Name populated; Q2 unanswered has LecturerOverrideReason == null
        var grade1 = await new GetOfficialExamGradeQueryHandler(context).Handle(new GetOfficialExamGradeQuery(ticket1.Id, student1.Id), CancellationToken.None);
        grade1.IsSuccess.Should().BeTrue(grade1.Error);
        var q1Card = grade1.Value.DetailedScorecard.Single(c => c.QuestionId == q1.Id);
        var q2Card = grade1.Value.DetailedScorecard.Single(c => c.QuestionId == q2.Id);

        q1Card.SlotOrder.Should().Be(1);
        q1Card.QuestionTypeCode.Should().Be("THEORY");
        q1Card.QuestionTypeName.Should().Be("Lý thuyết cốt lõi");
        q1Card.LecturerOverrideReason.Should().Be("Nhận xét tổng vé cho Q1");

        q2Card.SlotOrder.Should().Be(2);
        q2Card.QuestionTypeCode.Should().Be("CASE");
        q2Card.QuestionTypeName.Should().Be("Phân tích tình huống");
        q2Card.Score.Should().Be(0m);
        q2Card.WeightedScore.Should().Be(0m);
        q2Card.LecturerOverrideReason.Should().BeNull("câu bỏ trống 0đ không được sao chép OverrideReason cấp vé");

        // 2. Blank published ticket2 -> 0.00m in GetOfficialExamGrade, GetStudentDashboard, ExamShiftCertificateHashGenerator, CreateAppeal
        var grade2 = await new GetOfficialExamGradeQueryHandler(context).Handle(new GetOfficialExamGradeQuery(ticket2.Id, student2.Id), CancellationToken.None);
        grade2.IsSuccess.Should().BeTrue(grade2.Error);
        grade2.Value.TotalScore.Should().Be(0.00m);

        var dash2 = await new GetStudentDashboardQueryHandler(context).Handle(new GetStudentDashboardQuery(student2.Id), CancellationToken.None);
        dash2.IsSuccess.Should().BeTrue(dash2.Error);
        dash2.Value.OfficialExamTickets.Single(t => t.TicketId == ticket2.Id).FinalScore.Should().Be(0.00m);

        var loadedShift = await context.RealExamSessionShifts
            .Include(s => s.StudentExamTickets).ThenInclude(t => t.Student)
            .Include(s => s.StudentExamTickets).ThenInclude(t => t.Submissions)
            .Include(s => s.StudentExamTickets).ThenInclude(t => t.LecturerAudit)
            .Include(s => s.StudentExamTickets).ThenInclude(t => t.SessionSet!).ThenInclude(ss => ss.ExamSet).ThenInclude(es => es.ExamSetQuestions).ThenInclude(esq => esq.StructureSlot)
            .SingleAsync(s => s.Id == shift.Id);
        var certRows = ExamShiftCertificateHashGenerator.BuildGradeRows(loadedShift);
        certRows.Single(r => r.StudentCode == "SE171002").FinalScore.Should().Be(0.00m);
        certRows.Single(r => r.StudentCode == "SE171003").FinalScore.Should().BeNull();

        var appeal2 = await new CreateAppealCommandHandler(context).Handle(
            new CreateAppealCommand(student2.Id, ticket2.Id, null, "Đề nghị kiểm tra lại bài nộp trống."),
            CancellationToken.None);
        appeal2.IsSuccess.Should().BeTrue(appeal2.Error);
        appeal2.Value.OriginalScore.Should().Be(0.00m);
    }

    // =========================================================================
    // 6. DLQ Replay Skipped on Locked/Published Ticket + ProctorSeatItemDto.IsLocked
    //    + AutoAllocate SCHEDULED Ticket CheckedInAt == null in Attendance View
    // =========================================================================

    [Fact(DisplayName = "R2-MF04-09: DLQ Replay trên vé đã khóa/công bố trả SKIPPED -> Controller trả status='skipped' (không nói dối 'requeued')")]
    public async Task DlqReplay_OnLockedPublishedTicket_ResolvesDlqAndReturnsSkippedStatus()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-dlq-skip");
        var student = MakeUser(UserRole.Student, "sv-dlq-skip", "SE172001");
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = Guid.NewGuid(), ShiftName = "Ca DLQ", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
        var lockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
        var sub = new ExamQuestionSubmission { Id = Guid.NewGuid(), Ticket = lockedTicket, ExamQuestionId = Guid.NewGuid(), GradingStatus = "failed" };
        var job = new GradingJob { Id = Guid.NewGuid(), Submission = sub, Status = "failed", AttemptCount = 3 };
        var dlq = new DlqEntity
        {
            Id = Guid.NewGuid(),
            TaskType = "OfficialExamGrading",
            FlowType = "OFFICIAL_EXAM",
            ManagedByRole = "examination_officer",
            CorrelationId = job.Id,
            PayloadJson = JsonSerializer.Serialize(new OfficialExamGradingTask(job.Id, sub.Id)),
            ErrorMessage = "Transient error before publish",
            Status = "pending"
        };

        context.AddRange(officer, student, shift, lockedTicket, sub, job, dlq);
        await context.SaveChangesAsync();

        var handler = new ReplayDlqTaskCommandHandler(context, new Mock<IGradingQueueChannel>().Object);
        var handlerRes = await handler.Handle(new ReplayDlqTaskCommand(dlq.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);

        handlerRes.IsSuccess.Should().BeFalse();
        handlerRes.Error.Should().StartWith("Bỏ qua xử lý lại")
            .And.NotContain("SKIPPED:");

        var savedDlq = await context.DeadLetterQueues.AsNoTracking().SingleAsync(d => d.Id == dlq.Id);
        savedDlq.Status.Should().Be("resolved");
        savedDlq.ResolutionNotes.Should().Contain("Bỏ qua xử lý lại");
        var savedJob = await context.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == job.Id);
        savedJob.Status.Should().Be("failed");

        // Controller maps SKIPPED: -> 200 OK { status = "skipped" }
        var senderMock = new Mock<ISender>();
        senderMock
            .Setup(s => s.Send(It.IsAny<ReplayDlqTaskCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(handlerRes);
        var controller = new DeadLetterQueueController(senderMock.Object)
        {
            ControllerContext = BuildControllerContext(officer.Id, UserRole.ExaminationOfficer)
        };

        var actionResult = await controller.ReplayExamOfficerDlqTask(dlq.Id);
        var ok = actionResult.Should().BeOfType<OkObjectResult>().Subject;
        var json = JsonSerializer.Serialize(ok.Value);
        using var doc = JsonDocument.Parse(json);
        doc.RootElement.GetProperty("status").GetString().Should().Be("skipped");
        doc.RootElement.GetProperty("message").GetString().Should().Contain("Bỏ qua xử lý lại");
    }

    [Fact(DisplayName = "R2-MF04-10: ProctorSeatItemDto.IsLocked phân biệt vé Kiosk blur-lock (false) vs One-Way Lock (true) & vé AutoAllocate SCHEDULED có CheckedInAt=null trên attendance")]
    public async Task GetShiftAttendance_MapsIsLocked_AndHidesCheckedInAtForAutoAllocatedScheduledTickets()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-pr");
        var proctor = MakeUser(UserRole.Proctor, "pr-pr");
        var sBlur = MakeUser(UserRole.Student, "sv-blur", "SE173001");
        var sSealed = MakeUser(UserRole.Student, "sv-seal", "SE173002");
        var sAuto = MakeUser(UserRole.Student, "sv-auto", "SE173003");

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", SemesterId = semester.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), Course = course, Name = "S", CreatedBy = officer.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), Course = course, Semester = semester, ExamStructure = structure, Title = "FE PRN", ExamDate = new(2026, 12, 10), Status = "scheduled", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), Session = session, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2), ProctorUserId = proctor.Id, Status = ExamShiftWindow.Scheduled, MaxSeats = 24 };

        var candBlur = new OfficialExamCandidate { Id = Guid.NewGuid(), Session = session, StudentId = sBlur.Id, ImportedBy = officer.Id };
        var candSealed = new OfficialExamCandidate { Id = Guid.NewGuid(), Session = session, StudentId = sSealed.Id, ImportedBy = officer.Id };
        var candAuto = new OfficialExamCandidate { Id = Guid.NewGuid(), Session = session, StudentId = sAuto.Id, ImportedBy = officer.Id };

        var blurLockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), Shift = shift, Student = sBlur, Candidate = candBlur, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = false };
        var oneWayLockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), Shift = shift, Student = sSealed, Candidate = candSealed, SeatNumber = 2, Status = ExamTicketStatus.Locked, IsLocked = true };

        context.AddRange(officer, proctor, sBlur, sSealed, sAuto, semester, course, structure, session, shift, candBlur, candSealed, candAuto, blurLockedTicket, oneWayLockedTicket);
        await context.SaveChangesAsync();

        // Auto-allocate the 3rd student into Seat 3 (Status = SCHEDULED)
        var allocRes = await new AutoAllocateSessionStudentsCommandHandler(context).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, [shift.Id], AssignHandedOverExamSets: false, DryRun: false),
            CancellationToken.None);
        allocRes.IsSuccess.Should().BeTrue(allocRes.Error);

        var attendanceRes = await new GetShiftAttendanceQueryHandler(context)
            .Handle(new GetShiftAttendanceQuery(shift.Id, officer.Id), CancellationToken.None);
        attendanceRes.IsSuccess.Should().BeTrue(attendanceRes.Error);

        var seat1 = attendanceRes.Value.Seats.Single(s => s.SeatNumber == 1);
        seat1.Status.Should().Be(ExamTicketStatus.Locked);
        seat1.IsLocked.Should().BeFalse("Kiosk blur-lock giữ IsLocked=false để EO có thể mở khóa thiết bị");

        var seat2 = attendanceRes.Value.Seats.Single(s => s.SeatNumber == 2);
        seat2.Status.Should().Be(ExamTicketStatus.Locked);
        seat2.IsLocked.Should().BeTrue("Vé đã khóa điểm One-Way Lock có IsLocked=true");

        var seat3 = attendanceRes.Value.Seats.Single(s => s.SeatNumber == 3);
        seat3.StudentCode.Should().Be("SE173003");
        seat3.Status.Should().Be(ExamTicketStatus.Scheduled);
        seat3.IsCheckedIn.Should().BeFalse();
        seat3.CheckedInAt.Should().BeNull();
        seat3.IsLocked.Should().BeFalse();
    }
}
