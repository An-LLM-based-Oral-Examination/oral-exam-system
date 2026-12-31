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
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.AcademicHierarchy.Queries.LookupClassStudent;
using OralExamination.Application.Features.Appeals.Commands.AssignAppealLecturer;
using OralExamination.Application.Features.Appeals.Commands.BatchAssignAppeals;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;
using OralExamination.Application.Features.Appeals.Commands.ReviewAppealDecision;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal;
using OralExamination.Application.Features.Appeals.Queries.GetAppealById;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Application.Features.Appeals.Queries.GetAppeals;
using OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftCurrentPassword;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.BatchCreateOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.DistributeShiftTickets;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Queries.GetSemesterEligibleExamCourses;
using OralExamination.Application.Features.OfficialExams.Queries.GetSessionCandidates;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class M2Mf04Mf05RegressionTests
{
    private static OralExamDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"m2-reg-{Guid.NewGuid():N}")
            .Options);

    private static User MakeUser(string role, string? studentCode = null, string? emailPrefix = null) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{emailPrefix ?? role}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {role}",
        StudentCode = studentCode,
        Role = role,
        IsActive = true
    };

    private sealed class FixedPasswordHasher : OralExamination.Application.Common.Interfaces.IPasswordHasher
    {
        public string Hash(string password) => $"HASH:{password}";
        public bool Verify(string password, string passwordHash) => passwordHash == $"HASH:{password}";
    }

    // =========================================================================
    // M4-1: Phúc khảo kiểm tra GV dạy/được phân công môn & EligibleLecturerIds
    // =========================================================================

    [Fact(DisplayName = "M4-1: AssignAppealLecturer từ chối GV không dạy môn (422) và chấp nhận GV dạy qua Class")]
    public async Task M4_1_AssignAppealLecturer_EnforcesCourseAssignment()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student = MakeUser(UserRole.Student, "SE180001");
        var outsiderLecturer = MakeUser(UserRole.Lecturer);
        var classLecturer = MakeUser(UserRole.Lecturer);
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "SWD392", Name = "Software Architecture", Semester = semester, IsActive = true };
        var cls = new Class
        {
            Code = "SE1801", Name = "SE1801", JoinCode = "SE1801",
            Course = course, Semester = semester, LecturerId = classLecturer.Id, IsActive = true
        };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 11, 1) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L101", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1) };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };
        var appeal = new AppealRequest
        {
            Ticket = ticket, Student = student, Session = session,
            Reason = "Xin phúc khảo", Status = AppealStatus.SubmittedToExamOffice, AssignedTo = null
        };
        context.AddRange(officer, student, outsiderLecturer, classLecturer, semester, course, cls, session, shift, ticket, appeal);
        await context.SaveChangesAsync();

        var handler = new AssignAppealLecturerCommandHandler(context);

        var rejected = await handler.Handle(new AssignAppealLecturerCommand(appeal.Id, officer.Id, outsiderLecturer.Id), default);
        rejected.IsSuccess.Should().BeFalse();
        rejected.Error.Should().StartWith("UNPROCESSABLE:");

        var accepted = await handler.Handle(new AssignAppealLecturerCommand(appeal.Id, officer.Id, classLecturer.Id), default);
        accepted.IsSuccess.Should().BeTrue();
        accepted.Value.AssignedTo.Should().Be(classLecturer.Id);
    }

    [Fact(DisplayName = "M4-1: BatchAssignAppeals từ chối nếu bất kỳ đơn nào gán cho GV không dạy môn của đơn")]
    public async Task M4_1_BatchAssignAppeals_RejectsLecturerNotAssignedToCourse()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student = MakeUser(UserRole.Student, "SE180002");
        var lecturerCourseA = MakeUser(UserRole.Lecturer);
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var courseA = new Course { Code = "PRN231", Name = "Course A", Semester = semester, IsActive = true };
        var courseB = new Course { Code = "PRJ301", Name = "Course B", Semester = semester, IsActive = true };
        var sessionB = new OfficialExamSession { Course = courseB, SemesterId = semester.Id, Title = "FE B", ExamDate = new DateOnly(2026, 11, 2) };
        var shiftB = new RealExamSessionShift { Session = sessionB, ShiftName = "Ca 1", RoomLab = "L102", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1) };
        var ticketB = new StudentExamTicket { Shift = shiftB, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };
        var appealB = new AppealRequest { Ticket = ticketB, Student = student, Session = sessionB, Reason = "Phúc khảo B", Status = AppealStatus.SubmittedToExamOffice };
        context.AddRange(officer, student, lecturerCourseA, semester, courseA, courseB,
            new CourseLecturer { Course = courseA, LecturerUser = lecturerCourseA, AssignedByUser = officer, IsActive = true },
            sessionB, shiftB, ticketB, appealB);
        await context.SaveChangesAsync();

        var handler = new BatchAssignAppealsCommandHandler(context, new BatchAssignAppealsCommandValidator());
        var result = await handler.Handle(
            new BatchAssignAppealsCommand(officer.Id, new List<AppealAssignmentItemDto>
            {
                new() { AppealId = appealB.Id, LecturerId = lecturerCourseA.Id }
            }),
            default);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("UNPROCESSABLE:");
    }

    [Fact(DisplayName = "M4-1: GetAppealAllocationProposal trả EligibleLecturerIds đúng theo từng môn của mỗi đơn")]
    public async Task M4_1_GetAppealAllocationProposal_PopulatesPerAppealEligibleLecturerIds()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student = MakeUser(UserRole.Student, "SE180003");
        var lecA = MakeUser(UserRole.Lecturer);
        var lecB = MakeUser(UserRole.Lecturer);
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var courseA = new Course { Code = "CEA201", Name = "Course A", Semester = semester, IsActive = true };
        var courseB = new Course { Code = "CSI104", Name = "Course B", Semester = semester, IsActive = true };
        var sessionA = new OfficialExamSession { Course = courseA, SemesterId = semester.Id, Title = "FE A", ExamDate = new DateOnly(2026, 11, 2) };
        var sessionB = new OfficialExamSession { Course = courseB, SemesterId = semester.Id, Title = "FE B", ExamDate = new DateOnly(2026, 11, 3) };
        var shiftA = new RealExamSessionShift { Session = sessionA, ShiftName = "Ca A", RoomLab = "L101", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1) };
        var shiftB = new RealExamSessionShift { Session = sessionB, ShiftName = "Ca B", RoomLab = "L102", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1) };
        var ticketA = new StudentExamTicket { Shift = shiftA, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published };
        var ticketB = new StudentExamTicket { Shift = shiftB, Student = student, SeatNumber = 2, Status = ExamTicketStatus.Published };
        var appealA = new AppealRequest { Ticket = ticketA, Student = student, Session = sessionA, Reason = "A", Status = AppealStatus.SubmittedToExamOffice };
        var appealB = new AppealRequest { Ticket = ticketB, Student = student, Session = sessionB, Reason = "B", Status = AppealStatus.SubmittedToExamOffice };
        context.AddRange(officer, student, lecA, lecB, semester, courseA, courseB,
            new CourseLecturer { Course = courseA, LecturerUser = lecA, AssignedByUser = officer, IsActive = true },
            new CourseLecturer { Course = courseB, LecturerUser = lecB, AssignedByUser = officer, IsActive = true },
            sessionA, sessionB, shiftA, shiftB, ticketA, ticketB, appealA, appealB);
        await context.SaveChangesAsync();

        var result = await new GetAppealAllocationProposalQueryHandler(context)
            .Handle(new GetAppealAllocationProposalQuery(null, officer.Id, officer.Role), default);

        result.IsSuccess.Should().BeTrue();
        var itemA = result.Value.Items.Single(i => i.AppealId == appealA.Id);
        var itemB = result.Value.Items.Single(i => i.AppealId == appealB.Id);
        itemA.EligibleLecturerIds.Should().Equal(lecA.Id);
        itemB.EligibleLecturerIds.Should().Equal(lecB.Id);
    }

    // =========================================================================
    // M4-2: CreateAppeal / GetAppeals / GetAppealById với AssignedTo = null
    // =========================================================================

    [Fact(DisplayName = "M4-2: GetAppeals & GetAppealById trả AssignedTo = null, AssignedToName = null cho đơn mới nộp")]
    public async Task M4_2_GetAppeals_ReturnsNullAssignedTo_ForUnassignedAppeal()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student = MakeUser(UserRole.Student, "SE180004");
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, Title = "FE PRN231", ExamDate = new DateOnly(2026, 11, 1) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L101", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1) };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow };
        context.AddRange(officer, student, semester, course, session, shift, ticket);
        await context.SaveChangesAsync();

        var created = await new CreateAppealCommandHandler(context)
            .Handle(new CreateAppealCommand(student.Id, ticket.Id, null, "Đề nghị phúc khảo bài thi."), default);
        created.IsSuccess.Should().BeTrue();
        created.Value.AssignedTo.Should().BeNull();
        created.Value.AssignedToName.Should().BeNull();

        var listResult = await new GetAppealsQueryHandler(context)
            .Handle(new GetAppealsQuery(RequesterId: officer.Id, RequesterRole: officer.Role), default);
        listResult.IsSuccess.Should().BeTrue();
        listResult.Value.Should().ContainSingle();
        listResult.Value[0].AssignedTo.Should().BeNull();
        listResult.Value[0].AssignedToName.Should().BeNull();

        var detailResult = await new GetAppealByIdQueryHandler(context)
            .Handle(new GetAppealByIdQuery(created.Value.Id, officer.Id, officer.Role), default);
        detailResult.IsSuccess.Should().BeTrue();
        detailResult.Value.AssignedTo.Should().BeNull();
        detailResult.Value.AssignedToName.Should().BeNull();
    }

    // =========================================================================
    // M4-4: Hủy ca thi thu hồi vé SCHEDULED & 6 handler lọc != cancelled
    // =========================================================================

    [Fact(DisplayName = "M4-4: Hủy ca thi (cancelled) thu hồi vé SCHEDULED, mở lại thí sinh cho cả 6 handler và tái phân bổ")]
    public async Task M4_4_CancelShift_RevokesScheduledTickets_And_SixHandlersIgnoreCancelledShift()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student = MakeUser(UserRole.Student, "SE180005");
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var structure = new ExamStructure { Course = course, Name = "Main", IsActive = true };
        var session = new OfficialExamSession
        {
            Course = course, SemesterId = semester.Id, ExamStructure = structure,
            Title = "FE PRN231", ExamDate = new DateOnly(2026, 11, 5), Status = "scheduled"
        };
        var cancelledShift = new RealExamSessionShift
        {
            Session = session, ShiftName = "Ca 1 Hủy", RoomLab = "L101",
            StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2),
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled
        };
        var newShift = new RealExamSessionShift
        {
            Session = session, ShiftName = "Ca 2 Mới", RoomLab = "L102",
            StartTime = DateTime.UtcNow.AddHours(3), EndTime = DateTime.UtcNow.AddHours(4),
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled
        };
        var candidate = new OfficialExamCandidate { Session = session, Student = student, ImportedBy = officer.Id };
        var oldTicket = new StudentExamTicket { Shift = cancelledShift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        context.AddRange(officer, student, semester, course, structure, session, cancelledShift, newShift, candidate, oldTicket);
        await context.SaveChangesAsync();

        var cancelResult = await new UpdateExamShiftStatusCommandHandler(context)
            .Handle(new UpdateExamShiftStatusCommand(officer.Id, officer.Role, cancelledShift.Id, ExamShiftWindow.Cancelled, "Hủy ca thu hồi vé"), default);
        cancelResult.IsSuccess.Should().BeTrue();
        (await context.StudentExamTickets.AnyAsync(t => t.ShiftId == cancelledShift.Id)).Should().BeFalse();

        // 1. GetSessionCandidates: candidate phải hiện chưa phân bổ
        var candidatesRes = await new GetSessionCandidatesQueryHandler(context)
            .Handle(new GetSessionCandidatesQuery(officer.Id, session.Id), default);
        candidatesRes.IsSuccess.Should().BeTrue();
        candidatesRes.Value.AllocatedCount.Should().Be(0);
        candidatesRes.Value.UnallocatedCount.Should().Be(1);

        // 2. GetOfficialExamSessions: AllocatedCandidateCount == 0
        var sessionsRes = await new GetOfficialExamSessionsQueryHandler(context)
            .Handle(new GetOfficialExamSessionsQuery(course.Id, null, semester.Id, null, officer.Id, officer.Role), default);
        sessionsRes.IsSuccess.Should().BeTrue();
        sessionsRes.Value.Single(s => s.Id == session.Id).AllocatedCandidateCount.Should().Be(0);

        // 3. GetSemesterEligibleExamCourses: AllocatedCount == 0
        var eligibleRes = await new GetSemesterEligibleExamCoursesQueryHandler(context)
            .Handle(new GetSemesterEligibleExamCoursesQuery(officer.Id, semester.Id), default);
        eligibleRes.IsSuccess.Should().BeTrue();
        eligibleRes.Value.Single(c => c.CourseId == course.Id).FeSession!.AllocatedCount.Should().Be(0);

        // 4. AutoAllocateSessionStudents: có thể phân bổ lại vào newShift
        var allocateRes = await new AutoAllocateSessionStudentsCommandHandler(context)
            .Handle(new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, null, false, false), default);
        allocateRes.IsSuccess.Should().BeTrue();
        allocateRes.Value.NewlyAllocatedCount.Should().Be(1);
        (await context.StudentExamTickets.AnyAsync(t => t.ShiftId == newShift.Id && t.StudentId == student.Id)).Should().BeTrue();

        // Hủy newShift rồi test RemoveSessionCandidate & CandidateRosterImport REPLACE không bị chặn bởi ca cancelled
        var cancelNewShift = await new UpdateExamShiftStatusCommandHandler(context)
            .Handle(new UpdateExamShiftStatusCommand(officer.Id, officer.Role, newShift.Id, ExamShiftWindow.Cancelled, "Hủy ca mới để nhập lại DSSV"), default);
        cancelNewShift.IsSuccess.Should().BeTrue();

        // 5. CandidateRosterImportPreview (REPLACE) không bị chặn khi toàn bộ ca đều cancelled
        var previewRes = await new PreviewSessionCandidateImportQueryHandler(context)
            .Handle(new PreviewSessionCandidateImportQuery(officer.Id, session.Id, "REPLACE",
                [new CandidateRosterImportRow(2, student.StudentCode!, student.FullName)]), default);
        previewRes.IsSuccess.Should().BeTrue();

        // 6. RemoveSessionCandidate thành công sau khi ca đã cancelled
        var removeRes = await new RemoveSessionCandidateCommandHandler(context)
            .Handle(new RemoveSessionCandidateCommand(officer.Id, session.Id, student.Id), default);
        removeRes.IsSuccess.Should().BeTrue();
    }

    [Fact(DisplayName = "M4-4: Hủy ca thi bị chặn CONFLICT nếu vé SCHEDULED đã có ExamAntiCheatLogs hoặc DeviceId")]
    public async Task M4_4_CancelShift_BlocksWhenTicketHasAntiCheatOrDevice()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student = MakeUser(UserRole.Student, "SE180006");
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, Title = "FE", ExamDate = new DateOnly(2026, 11, 5) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L101", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2), Status = ExamShiftWindow.Scheduled };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Scheduled, DeviceId = "DEVICE-LOCKED-123456" };
        context.AddRange(officer, student, semester, course, session, shift, ticket);
        await context.SaveChangesAsync();

        var result = await new UpdateExamShiftStatusCommandHandler(context)
            .Handle(new UpdateExamShiftStatusCommand(officer.Id, officer.Role, shift.Id, ExamShiftWindow.Cancelled, "Hủy ca kiểm tra khóa thiết bị"), default);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:");
    }

    // =========================================================================
    // M4-5: LockExamTicket dùng .All(...) khớp PublishGrades
    // =========================================================================

    [Fact(DisplayName = "M4-5: LockExamTicket chặn nếu thiếu điểm ở 1 trong N câu (All) và cho phép khi đủ hết")]
    public async Task M4_5_LockExamTicket_RequiresAllSubmissionsScored()
    {
        await using var context = CreateDbContext();
        var examiner = MakeUser(UserRole.Lecturer);
        var student = MakeUser(UserRole.Student, "SE180007");
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, Title = "FE", ExamDate = new DateOnly(2026, 11, 5) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L101", ExaminerUserId = examiner.Id, StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = ExamShiftWindow.Completed };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.AiGraded };
        var sub1 = new ExamQuestionSubmission { Ticket = ticket, ExamQuestionId = Guid.NewGuid(), AiScore = 8.0m, GradingStatus = "ai_graded" };
        var sub2 = new ExamQuestionSubmission { Ticket = ticket, ExamQuestionId = Guid.NewGuid(), AiScore = null, FinalScore = null, GradingStatus = "pending" };
        context.AddRange(examiner, student, semester, course, session, shift, ticket, sub1, sub2);
        await context.SaveChangesAsync();

        var handler = new LockExamTicketCommandHandler(context);
        var incomplete = await handler.Handle(new LockExamTicketCommand(examiner.Id, ticket.Id), default);
        incomplete.IsSuccess.Should().BeFalse();
        incomplete.Error.Should().StartWith("UNPROCESSABLE:");

        sub2.AiScore = 7.5m;
        sub2.GradingStatus = "ai_graded";
        await context.SaveChangesAsync();

        var complete = await handler.Handle(new LockExamTicketCommand(examiner.Id, ticket.Id), default);
        complete.IsSuccess.Should().BeTrue();
        complete.Value.IsLocked.Should().BeTrue();
    }

    // =========================================================================
    // M4-7: AssignExamTicket & ImportExamRoster chặn ca cancelled/completed, trùng ca & MSSV lowercase
    // =========================================================================

    [Fact(DisplayName = "M4-7: AssignExamTicket & ImportExamRoster chặn ca completed/cancelled, chặn SV trùng ca khác trong session và khớp MSSV lowercase")]
    public async Task M4_7_TicketAssignmentAndRosterImport_EnforceShiftStatusCrossShiftAndCaseInsensitiveCode()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student1 = MakeUser(UserRole.Student, "SE180101");
        var student2 = MakeUser(UserRole.Student, "SE180102");
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var structure = new ExamStructure { Course = course, Name = "S1", TotalQuestions = 1, IsActive = true };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, ExamStructure = structure, Title = "FE", ExamDate = new DateOnly(2026, 11, 5) };
        var completedShift = new RealExamSessionShift { Session = session, ShiftName = "Ca Xong", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-3), EndTime = DateTime.UtcNow.AddHours(-2), Status = ExamShiftWindow.Completed };
        var activeShift1 = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L2", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2), Status = ExamShiftWindow.Scheduled };
        var activeShift2 = new RealExamSessionShift { Session = session, ShiftName = "Ca 2", RoomLab = "L3", StartTime = DateTime.UtcNow.AddHours(3), EndTime = DateTime.UtcNow.AddHours(4), Status = ExamShiftWindow.Scheduled };
        var cancelledShift = new RealExamSessionShift { Session = session, ShiftName = "Ca Hủy", RoomLab = "L4", StartTime = DateTime.UtcNow.AddHours(5), EndTime = DateTime.UtcNow.AddHours(6), Status = ExamShiftWindow.Cancelled };
        var set1 = new ExamSet { Course = course, Structure = structure, SetCode = "SET-01", Status = ExamSetStatus.Official, IsActive = true };
        var set2 = new ExamSet { Course = course, Structure = structure, SetCode = "SET-02", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet1 = new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, ExamSet = set1, Structure = structure, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow.AddMinutes(-2) };
        var sessionSet2 = new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, ExamSet = set2, Structure = structure, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow.AddMinutes(-1) };
        context.AddRange(officer, student1, student2, semester, course, structure, session, completedShift, activeShift1, activeShift2, cancelledShift, set1, set2, sessionSet1, sessionSet2);
        await context.SaveChangesAsync();

        var assignHandler = new AssignExamTicketCommandHandler(context, new AssignExamTicketCommandValidator());
        var assignCompleted = await assignHandler.Handle(new AssignExamTicketCommand(officer.Id, completedShift.Id, student1.Id, 1, null), default);
        assignCompleted.IsSuccess.Should().BeFalse();
        assignCompleted.Error.Should().StartWith("CONFLICT:");

        var importCancelled = await new PreviewExamRosterImportQueryHandler(context)
            .Handle(new PreviewExamRosterImportQuery(officer.Id, cancelledShift.Id, [new BulkExamTicketImportRow(2, "se180101", 1, "")]), default);
        importCancelled.IsSuccess.Should().BeFalse();
        importCancelled.Error.Should().StartWith("CONFLICT:");

        // Gán student1 vào activeShift1 qua lowercase MSSV import
        var importLower = await new CommitExamRosterImportCommandHandler(context)
            .Handle(new CommitExamRosterImportCommand(officer.Id, activeShift1.Id, [new BulkExamTicketImportRow(2, "se180101", 1, "")]), default);
        importLower.IsSuccess.Should().BeTrue();

        // KT-03: AssignExamTicket chuyển vé SCHEDULED chưa thi của student1 từ activeShift1 -> activeShift2 thành công
        var movedCrossShift = await assignHandler.Handle(new AssignExamTicketCommand(officer.Id, activeShift2.Id, student1.Id, 1, null), default);
        movedCrossShift.IsSuccess.Should().BeTrue(movedCrossShift.Error);
        movedCrossShift.Value.ShiftId.Should().Be(activeShift2.Id);

        // Preview import student1 vào activeShift1 (trong khi student1 đang có vé ở activeShift2) -> vẫn báo issue trùng ca trong session
        var previewCrossShift = await new PreviewExamRosterImportQueryHandler(context)
            .Handle(new PreviewExamRosterImportQuery(officer.Id, activeShift1.Id, [new BulkExamTicketImportRow(2, "SE180101", 1, "")]), default);
        previewCrossShift.IsSuccess.Should().BeTrue();
        previewCrossShift.Value.CanCommit.Should().BeFalse();
        previewCrossShift.Value.Issues.Should().Contain(i => i.Message.Contains("ca thi khác trong cùng kỳ thi"));

        // Khi vé ở activeShift2 đã bắt đầu thi (IN_PROGRESS), AssignExamTicket chuyển sang activeShift1 phải bị chặn CONFLICT
        var activeTicket = await context.StudentExamTickets.SingleAsync(t => t.StudentId == student1.Id);
        activeTicket.Status = ExamTicketStatus.InProgress;
        activeTicket.ExamStartedAt = DateTime.UtcNow;
        await context.SaveChangesAsync();

        var blockedActiveMove = await assignHandler.Handle(new AssignExamTicketCommand(officer.Id, activeShift1.Id, student1.Id, 1, null), default);
        blockedActiveMove.IsSuccess.Should().BeFalse();
        blockedActiveMove.Error.Should().StartWith("CONFLICT:");
    }

    // =========================================================================
    // M4-8: CreateSession inherit HasFollowUp, BatchCreate check Semester.IsActive,
    //       0-ticket guards, AppealsController 409/403/422, DecisionNotes & Evidence read-only
    // =========================================================================

    [Fact(DisplayName = "M4-8: CreateOfficialExamSession kế thừa HasFollowUp & MaxFollowUpQuestions từ Course")]
    public async Task M4_8_CreateSession_InheritsCourseFollowUpPolicy()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "SWD392", Name = "SWD392", Semester = semester, IsActive = true, HasFollowUp = true, MaxFollowUpQuestions = 4 };
        context.AddRange(officer, semester, course);
        await context.SaveChangesAsync();

        var result = await new CreateOfficialExamSessionCommandHandler(context, new CreateOfficialExamSessionCommandValidator())
            .Handle(new CreateOfficialExamSessionCommand(officer.Id, course.Id, null, "FE SWD392", new DateOnly(2026, 11, 20),
                false, OfficialExamRules.DefaultFollowUpQuestions, ExamInputMode.VoiceWithTranscriptEdit, 60, "FE", semester.Id), default);

        result.IsSuccess.Should().BeTrue();
        result.Value.HasFollowUp.Should().BeTrue();
        result.Value.MaxFollowUpQuestions.Should().Be(4);
    }

    [Fact(DisplayName = "M4-8: BatchCreateOfficialExamSessions chặn học kỳ ngừng hoạt động (UNPROCESSABLE)")]
    public async Task M4_8_BatchCreateSessions_RejectsInactiveSemester()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var inactiveSemester = new Semester { Code = "FA25", Name = "Fall 2025", IsActive = false };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = inactiveSemester, IsActive = true };
        context.AddRange(officer, inactiveSemester, course);
        await context.SaveChangesAsync();

        var result = await new BatchCreateOfficialExamSessionsCommandHandler(context)
            .Handle(new BatchCreateOfficialExamSessionsCommand(
                officer.Id, inactiveSemester.Id, new DateOnly(2026, 11, 20),
                ExamInputMode.VoiceWithTranscriptEdit, 60, false,
                [new BatchCreateOfficialExamSessionCourseItemDto { CourseId = course.Id }],
                OfficialExamAttemptType.FinalExam), default);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("UNPROCESSABLE:");
    }

    [Fact(DisplayName = "M4-8: Mở ca in_progress, PublishExamShift và DistributeShiftTickets đều chặn CONFLICT khi ca có 0 vé")]
    public async Task M4_8_ZeroTicketsShift_BlocksStartPublishAndDistribute()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, Title = "FE", ExamDate = new DateOnly(2026, 11, 20) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca Trống", RoomLab = "L101", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2), Status = ExamShiftWindow.Scheduled };
        context.AddRange(officer, semester, course, session, shift);
        await context.SaveChangesAsync();

        var startRes = await new UpdateExamShiftStatusCommandHandler(context)
            .Handle(new UpdateExamShiftStatusCommand(officer.Id, officer.Role, shift.Id, ExamShiftWindow.InProgress), default);
        startRes.IsSuccess.Should().BeFalse();
        startRes.Error.Should().StartWith("CONFLICT:");

        var pubRes = await new PublishExamShiftCommandHandler(context)
            .Handle(new PublishExamShiftCommand(shift.Id, officer.Id, officer.Role), default);
        pubRes.IsSuccess.Should().BeFalse();
        pubRes.Error.Should().StartWith("CONFLICT:");

        var distRes = await new DistributeShiftTicketsCommandHandler(context)
            .Handle(new DistributeShiftTicketsCommand(officer.Id, officer.Role, shift.Id), default);
        distRes.IsSuccess.Should().BeFalse();
        distRes.Error.Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "M4-8: AppealsController trả 409 cho lỗi trạng thái 'Chỉ đơn phúc khảo...', 403 cho FORBIDDEN và 422 cho UNPROCESSABLE")]
    public async Task M4_8_AppealsController_MapsStatusErrors409_Forbidden403_Unprocessable422()
    {
        var senderMock = new Mock<ISender>();
        var controller = new AppealsController(senderMock.Object);
        var actorId = Guid.NewGuid();
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                [
                    new Claim(ClaimTypes.NameIdentifier, actorId.ToString()),
                    new Claim(ClaimTypes.Role, UserRole.ExaminationOfficer)
                ], "TestAuth"))
            }
        };

        senderMock.Setup(s => s.Send(It.IsAny<AssignAppealLecturerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AppealResponseDto>.Failure("Chỉ đơn phúc khảo đang ở trạng thái PENDING mới được phân công."));
        var conflictRes = await controller.AssignLecturer(Guid.NewGuid(), new AssignAppealLecturerRequestDto { LecturerId = Guid.NewGuid() }, default);
        conflictRes.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status409Conflict);

        senderMock.Setup(s => s.Send(It.IsAny<AssignAppealLecturerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AppealResponseDto>.Failure("UNPROCESSABLE: Giảng viên không được phân công giảng dạy môn học của đơn phúc khảo."));
        var unprocRes = await controller.AssignLecturer(Guid.NewGuid(), new AssignAppealLecturerRequestDto { LecturerId = Guid.NewGuid() }, default);
        unprocRes.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);

        senderMock.Setup(s => s.Send(It.IsAny<RegradeAppealCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AppealResponseDto>.Failure("FORBIDDEN: Chỉ giảng viên đang hoạt động mới được gửi kết quả chấm lại."));
        var forbiddenRes = await controller.Regrade(Guid.NewGuid(), new RegradeAppealRequestDto { NewScore = 8m, ReviewNotes = "Note" }, default);
        forbiddenRes.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
    }

    [Fact(DisplayName = "M4-8: ReviewAppealDecision lưu DecisionNotes riêng, không ghi đè ReviewNotes của GV; GV xem/nghe được evidence sau APPROVED/REJECTED")]
    public async Task M4_8_ReviewAppealDecision_PreservesLecturerReviewNotes_And_EvidenceReadableAfterResolution()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var lecturer = MakeUser(UserRole.Lecturer);
        var student = MakeUser(UserRole.Student, "SE180008");
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, Title = "FE", ExamDate = new DateOnly(2026, 11, 5) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L101", StartTime = DateTime.UtcNow.AddHours(-3), EndTime = DateTime.UtcNow.AddHours(-2), Status = ExamShiftWindow.Completed };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, AudioR2Url = "https://cdn.example.test/audio.webm" };
        var sub = new ExamQuestionSubmission { Ticket = ticket, ExamQuestionId = Guid.NewGuid(), AiScore = 6m, FinalScore = 6m, GradingStatus = "audited" };
        var appeal = new AppealRequest
        {
            Ticket = ticket, Student = student, Session = session, Submission = sub,
            Reason = "Phúc khảo", Status = AppealStatus.RegradedByLecturer,
            AssignedTo = lecturer.Id, OriginalScore = 6m, ProposedScore = 8.5m,
            ReviewNotes = "Ghi chú chuyên môn của giảng viên chấm lại"
        };
        context.AddRange(officer, lecturer, student, semester, course, session, shift, ticket, sub, appeal);
        await context.SaveChangesAsync();

        var reviewRes = await new ReviewAppealDecisionCommandHandler(context)
            .Handle(new ReviewAppealDecisionCommand(appeal.Id, officer.Id, AppealStatus.Approved, 8.5m, "Quyết định cuối của Khảo thí"), default);

        reviewRes.IsSuccess.Should().BeTrue();
        reviewRes.Value.ReviewNotes.Should().Be("Ghi chú chuyên môn của giảng viên chấm lại");
        reviewRes.Value.DecisionNotes.Should().Be("Quyết định cuối của Khảo thí");

        var saved = await context.AppealRequests.AsNoTracking().SingleAsync(a => a.Id == appeal.Id);
        saved.ReviewNotes.Should().Be("Ghi chú chuyên môn của giảng viên chấm lại");
        saved.DecisionNotes.Should().Be("Quyết định cuối của Khảo thí");

        var evidenceRes = await new GetAppealEvidenceQueryHandler(context)
            .Handle(new GetAppealEvidenceQuery(appeal.Id, lecturer.Id), default);
        evidenceRes.IsSuccess.Should().BeTrue();

        var audioRes = await new GetOfficialExamAudioPlaybackUrlQueryHandler(context)
            .Handle(new GetOfficialExamAudioPlaybackUrlQuery(lecturer.Id, ticket.Id), default);
        audioRes.IsSuccess.Should().BeTrue();
        audioRes.Value.DownloadUrl.Should().Be("https://cdn.example.test/audio.webm");
    }

    // =========================================================================
    // M5-4, M5-5, M5-6: InClassShifts & LookupClassStudent
    // =========================================================================

    [Fact(DisplayName = "M5-4: FinalizeInClassShiftGrades tự đóng ca IN_PROGRESS quá giờ EndTime qua TryCloseIfDue")]
    public async Task M5_4_FinalizeGrades_AutoClosesExpiredInProgressShift()
    {
        await using var context = CreateDbContext();
        var lecturer = MakeUser(UserRole.Lecturer);
        var student = MakeUser(UserRole.Student, "SE180201");
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "CSD201", Name = "CSD201", Semester = semester, IsActive = true };
        var cls = new Class { Code = "SE1801", Name = "SE1801", JoinCode = "SE1801", Course = course, Semester = semester, LecturerId = lecturer.Id, IsActive = true };
        var qId = Guid.NewGuid();
        var shift = new InClassExamShift
        {
            Class = cls, LecturerId = lecturer.Id, ShiftName = "Ca Lab 1",
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(),
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddMinutes(-5),
            Status = "IN_PROGRESS",
            TotalQuestionsPerStudent = 1
        };
        var participant = new InClassShiftParticipant
        {
            Shift = shift, Student = student, AssignedQuestionId = qId,
            AssignedQuestionIdsJson = $"[\"{qId}\"]", Status = "GRADED"
        };
        var submission = new InClassExamSubmission
        {
            Shift = shift, Student = student, QuestionId = qId,
            Transcript = "Trả lời đầy đủ", AiScore = 8.5m, FinalScore = 8.5m, Status = "GRADED"
        };
        context.AddRange(lecturer, student, semester, course, cls, shift, participant, submission);
        await context.SaveChangesAsync();

        var result = await new FinalizeInClassShiftGradesCommandHandler(context)
            .Handle(new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id), default);

        result.IsSuccess.Should().BeTrue();
        result.Value.Status.Should().Be("FINALIZED");
        result.Value.IsLocked.Should().BeTrue();
    }

    [Fact(DisplayName = "M5-5: GetInClassShiftCurrentPassword trả GracePeriodSeconds = 45")]
    public async Task M5_5_GetInClassShiftCurrentPassword_ReturnsGracePeriod45()
    {
        await using var context = CreateDbContext();
        var lecturer = MakeUser(UserRole.Lecturer);
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "CSD201", Name = "CSD201", Semester = semester, IsActive = true };
        var cls = new Class { Code = "SE1801", Name = "SE1801", JoinCode = "SE1801", Course = course, Semester = semester, LecturerId = lecturer.Id, IsActive = true };
        var shift = new InClassExamShift
        {
            Class = cls, LecturerId = lecturer.Id, ShiftName = "Ca Lab TOTP",
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(),
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            Status = "IN_PROGRESS"
        };
        context.AddRange(lecturer, semester, course, cls, shift);
        await context.SaveChangesAsync();

        var result = await new GetInClassShiftCurrentPasswordQueryHandler(context, new FixedPasswordHasher())
            .Handle(new GetInClassShiftCurrentPasswordQuery(lecturer.Id, shift.Id), default);

        result.IsSuccess.Should().BeTrue();
        result.Value.GracePeriodSeconds.Should().Be(45);
    }

    [Theory(DisplayName = "M5-6: LookupClassStudent tìm email mixed-case và MSSV 7/9 ký tự không phân biệt hoa thường")]
    [InlineData("Mixed.Student@FPT.EDU.VN", "SE12345")]
    [InlineData("mixed.student@fpt.edu.vn", "se12345")]
    [InlineData("long.student@fpt.edu.vn", "SE1812345")]
    [InlineData("long.student@fpt.edu.vn", "se1812345")]
    public async Task M5_6_LookupClassStudent_SupportsMixedCaseEmailAndVariableLengthStudentCode(string queryEmail, string queryCode)
    {
        await using var context = CreateDbContext();
        var s1 = new User { Email = "Mixed.Student@fpt.edu.vn", FullName = "SV 7 ký tự", StudentCode = "SE12345", Role = UserRole.Student, IsActive = true };
        var s2 = new User { Email = "Long.Student@fpt.edu.vn", FullName = "SV 9 ký tự", StudentCode = "SE1812345", Role = UserRole.Student, IsActive = true };
        context.Users.AddRange(s1, s2);
        await context.SaveChangesAsync();

        var handler = new LookupClassStudentQueryHandler(context);

        var byEmail = await handler.Handle(new LookupClassStudentQuery(queryEmail), default);
        byEmail.IsSuccess.Should().BeTrue();

        var byCode = await handler.Handle(new LookupClassStudentQuery(queryCode), default);
        byCode.IsSuccess.Should().BeTrue();
    }

    [Fact(DisplayName = "RT-1: CreateAppeal từ chối CONFLICT nếu vé không gắn kỳ thi thay vì chọn bừa kỳ thi khác")]
    public async Task RT_1_CreateAppeal_RejectsMissingSessionInsteadOfFallback()
    {
        await using var context = CreateDbContext();
        var student = MakeUser(UserRole.Student, "SE180999");
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var unrelatedSession = new OfficialExamSession
        {
            Course = course, SemesterId = semester.Id, Title = "Unrelated Session", ExamDate = new DateOnly(2026, 11, 5)
        };
        var orphanShift = new RealExamSessionShift
        {
            SessionId = Guid.Empty, ShiftName = "Ca lỗi", RoomLab = "L999",
            StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1)
        };
        var ticket = new StudentExamTicket
        {
            Shift = orphanShift, Student = student, SeatNumber = 1,
            Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = DateTime.UtcNow
        };
        context.AddRange(student, semester, course, unrelatedSession, orphanShift, ticket);
        await context.SaveChangesAsync();

        var result = await new CreateAppealCommandHandler(context)
            .Handle(new CreateAppealCommand(student.Id, ticket.Id, null, "Xin phúc khảo"), default);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Match(e => e.StartsWith("CONFLICT:") || e.StartsWith("NOT_FOUND:"));
        (await context.AppealRequests.CountAsync()).Should().Be(0);
    }

    [Fact(DisplayName = "RT-3: BatchOpenExamShifts trả thông báo tiếng Việt thân thiện, không lộ tên trường JSON")]
    public async Task RT_3_BatchOpenExamShifts_ReturnsCleanVietnameseValidationErrors()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        context.Users.Add(officer);
        await context.SaveChangesAsync();

        var handler = new OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts.BatchOpenExamShiftsCommandHandler(context);
        var start = DateTime.UtcNow.AddHours(2);
        var end = start.AddHours(1);

        var emptyGroup = await handler.Handle(
            new OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts.BatchOpenExamShiftsCommand(
                officer.Id, Guid.NewGuid(), "", start, end, []),
            default);
        emptyGroup.IsSuccess.Should().BeFalse();
        emptyGroup.Error.Should().NotContain("shiftGroupName");

        var emptyRoom = await handler.Handle(
            new OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts.BatchOpenExamShiftsCommand(
                officer.Id, Guid.NewGuid(), "Ca 1", start, end,
                [new BatchOpenExamShiftRoomDto { RoomLab = "", MaxSeats = 24 }]),
            default);
        emptyRoom.IsSuccess.Should().BeFalse();
        emptyRoom.Error.Should().NotContain("roomLab");

        // Single-room batch keeps clean ShiftName without duplicating roomLab, and rejects invalid proctor without leaking JSON/role tokens
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "ENT001", Name = "English Prep 1", Semester = semester, IsActive = true };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, Title = "ENT001 FE", ExamDate = DateOnly.FromDateTime(start) };
        var proctor = MakeUser(UserRole.Proctor);
        var examiner = MakeUser(UserRole.Lecturer);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.Users.AddRange(proctor, examiner);
        await context.SaveChangesAsync();

        var singleRoomOk = await handler.Handle(
            new OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts.BatchOpenExamShiftsCommand(
                officer.Id, session.Id, "Ca 2", start, end,
                [new BatchOpenExamShiftRoomDto { RoomLab = "Phòng 102", MaxSeats = 24, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id }]),
            default);
        singleRoomOk.IsSuccess.Should().BeTrue(singleRoomOk.Error);
        singleRoomOk.Value.Shifts.Should().ContainSingle();
        singleRoomOk.Value.Shifts[0].ShiftName.Should().Be("Ca 2");

        var wrongProctorRole = await handler.Handle(
            new OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts.BatchOpenExamShiftsCommand(
                officer.Id, session.Id, "Ca 3", start.AddHours(2), end.AddHours(2),
                [new BatchOpenExamShiftRoomDto { RoomLab = "Phòng 103", MaxSeats = 24, ProctorUserId = examiner.Id, ExaminerUserId = proctor.Id }]),
            default);
        wrongProctorRole.IsSuccess.Should().BeFalse();
        wrongProctorRole.Error.Should().NotContain("proctorUserId").And.NotContain("(proctor)");
    }

    [Fact(DisplayName = "RT-2: ReviewAppealDecision chặn quyết định không hợp lệ và xử lý an toàn ReviewNotes null")]
    public async Task RT_2_ReviewAppealDecision_GuardsInvalidDecisionAndNullNotes()
    {
        await using var context = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer);
        var student = MakeUser(UserRole.Student, "SE180888");
        var lecturer = MakeUser(UserRole.Lecturer);
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, IsActive = true };
        var session = new OfficialExamSession { Course = course, SemesterId = semester.Id, Title = "FE PRN231", ExamDate = new DateOnly(2026, 11, 5) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L101", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1) };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };
        var appeal = new AppealRequest
        {
            Ticket = ticket, Student = student, Session = session, AssignedTo = lecturer.Id,
            Reason = "Xin phúc khảo", Status = AppealStatus.RegradedByLecturer, ProposedScore = 8.0m
        };
        context.AddRange(officer, student, lecturer, semester, course, session, shift, ticket, appeal);
        await context.SaveChangesAsync();

        var handler = new ReviewAppealDecisionCommandHandler(context);

        var invalid = await handler.Handle(new ReviewAppealDecisionCommand(appeal.Id, officer.Id, "SUBMITTED_TO_EXAM_OFFICE", null, null!), default);
        invalid.IsSuccess.Should().BeFalse();
        invalid.Error.Should().StartWith("UNPROCESSABLE:");

        var rejectedWithNullNotes = await handler.Handle(new ReviewAppealDecisionCommand(appeal.Id, officer.Id, AppealStatus.Rejected, null, null!), default);
        rejectedWithNullNotes.IsSuccess.Should().BeTrue();
        rejectedWithNullNotes.Value.Status.Should().Be(AppealStatus.Rejected);
        rejectedWithNullNotes.Value.DecisionNotes.Should().Be(string.Empty);
    }
}
