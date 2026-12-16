using System;
using System.Collections.Generic;
using System.Linq;
using System.Linq.Expressions;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Query;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.Commands.AssignAppealLecturer;
using OralExamination.Application.Features.Appeals.Commands.BatchAssignAppeals;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal;
using OralExamination.Application.Features.Appeals.Queries.GetAppealById;
using OralExamination.Application.Features.Appeals.Queries.GetAppeals;
using OralExamination.Application.Features.Student.Commands.AcknowledgeOfficialGrade;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.Appeals;

public sealed class Mf04AppealsV4UpgradeTests
{
    private static OralExamDbContext CreateDb(string? dbName = null, bool withLock = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"mf04-appeals-v4-{Guid.NewGuid():N}");
        if (withLock)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private static User MakeUser(string role, string tag, string? studentCode = null) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{tag}-{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {tag}",
        StudentCode = studentCode,
        Role = role,
        IsActive = true
    };

    [Fact(DisplayName = "V4-A1-01: Khóa trần 12 SV phân biệt / GV / môn / học kỳ cho cả gán lẻ và gán hàng loạt, 1 SV nhiều đơn tính là 1 SV, khác môn/kỳ vẫn nhận đến 24")]
    public async Task DistinctStudentCourseSemesterCap_EnforcedForSingleAndBatch_AndAllowsSameStudentAndOtherCourses()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo");
        var lecturer = MakeUser(UserRole.Lecturer, "gv1");
        var sem1 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var sem2 = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "Spring 2027", IsActive = true };
        var courseA = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", IsActive = true };
        var courseB = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET Backend", IsActive = true };
        var offeringA1 = new CourseOffering { Id = Guid.NewGuid(), CourseId = courseA.Id, SemesterId = sem1.Id, IsEnabled = true };
        var offeringA2 = new CourseOffering { Id = Guid.NewGuid(), CourseId = courseA.Id, SemesterId = sem2.Id, IsEnabled = true };
        var offeringB1 = new CourseOffering { Id = Guid.NewGuid(), CourseId = courseB.Id, SemesterId = sem1.Id, IsEnabled = true };

        var sessionA1 = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseA.Id, SemesterId = sem1.Id, Title = "FE SWD392 FA26", ExamDate = new DateOnly(2026, 11, 1) };
        var sessionA2 = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseA.Id, SemesterId = sem2.Id, Title = "FE SWD392 SP27", ExamDate = new DateOnly(2027, 3, 1) };
        var sessionB1 = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseB.Id, SemesterId = sem1.Id, Title = "FE PRN231 FA26", ExamDate = new DateOnly(2026, 11, 2) };

        var shiftA1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionA1.Id, ShiftName = "Ca A1", RoomLab = "Lab 1", ExaminerUserId = Guid.NewGuid() };
        var shiftA2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionA2.Id, ShiftName = "Ca A2", RoomLab = "Lab 2", ExaminerUserId = Guid.NewGuid() };
        var shiftB1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionB1.Id, ShiftName = "Ca B1", RoomLab = "Lab 3", ExaminerUserId = Guid.NewGuid() };

        db.Users.AddRange(officer, lecturer);
        db.Semesters.AddRange(sem1, sem2);
        db.Courses.AddRange(courseA, courseB);
        db.CourseOfferings.AddRange(offeringA1, offeringA2, offeringB1);
        db.CourseLecturers.AddRange(
            new CourseLecturer { CourseId = courseA.Id, CourseOfferingId = offeringA1.Id, SemesterId = sem1.Id, LecturerUserId = lecturer.Id, AssignedByUserId = officer.Id, IsActive = true },
            new CourseLecturer { CourseId = courseA.Id, CourseOfferingId = offeringA2.Id, SemesterId = sem2.Id, LecturerUserId = lecturer.Id, AssignedByUserId = officer.Id, IsActive = true },
            new CourseLecturer { CourseId = courseB.Id, CourseOfferingId = offeringB1.Id, SemesterId = sem1.Id, LecturerUserId = lecturer.Id, AssignedByUserId = officer.Id, IsActive = true });
        db.OfficialExamSessions.AddRange(sessionA1, sessionA2, sessionB1);
        db.RealExamSessionShifts.AddRange(shiftA1, shiftA2, shiftB1);

        // Seed 13 sinh viên cho (courseA, sem1)
        var studentsA1 = Enumerable.Range(1, 13).Select(i => MakeUser(UserRole.Student, $"svA1-{i}", $"SE1900{i:D2}")).ToList();
        var appealsA1 = new List<AppealRequest>();
        for (int i = 0; i < 13; i++)
        {
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftA1.Id, StudentId = studentsA1[i].Id, SeatNumber = i + 1, Status = ExamTicketStatus.Published };
            var appeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = studentsA1[i].Id, SessionId = sessionA1.Id, Reason = $"Đơn {i + 1}", Status = AppealStatus.SubmittedToExamOffice };
            db.StudentExamTickets.Add(ticket);
            db.AppealRequests.Add(appeal);
            appealsA1.Add(appeal);
        }

        // Đơn thứ 2 của chính sinh viên #1 trong cùng (courseA, sem1)
        var repeatTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftA1.Id, StudentId = studentsA1[0].Id, SeatNumber = 20, Status = ExamTicketStatus.Published };
        var repeatAppeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = repeatTicket.Id, StudentId = studentsA1[0].Id, SessionId = sessionA1.Id, Reason = "Đơn câu 2 của SV #1", Status = AppealStatus.SubmittedToExamOffice };
        db.StudentExamTickets.Add(repeatTicket);
        db.AppealRequests.Add(repeatAppeal);

        // Đơn ở môn B cùng kỳ và môn A khác kỳ
        var studentOther = MakeUser(UserRole.Student, "svOther", "SE199999");
        var ticketA2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftA2.Id, StudentId = studentOther.Id, SeatNumber = 1, Status = ExamTicketStatus.Published };
        var appealA2 = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticketA2.Id, StudentId = studentOther.Id, SessionId = sessionA2.Id, Reason = "Khác kỳ", Status = AppealStatus.SubmittedToExamOffice };
        var ticketB1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftB1.Id, StudentId = studentOther.Id, SeatNumber = 1, Status = ExamTicketStatus.Published };
        var appealB1 = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticketB1.Id, StudentId = studentOther.Id, SessionId = sessionB1.Id, Reason = "Khác môn", Status = AppealStatus.SubmittedToExamOffice };

        db.Users.AddRange(studentsA1);
        db.Users.Add(studentOther);
        db.StudentExamTickets.AddRange(ticketA2, ticketB1);
        db.AppealRequests.AddRange(appealA2, appealB1);
        await db.SaveChangesAsync();

        var batchHandler = new BatchAssignAppealsCommandHandler(db, new BatchAssignAppealsCommandValidator());

        // Batch 13 sinh viên khác nhau trong cùng (courseA, sem1) -> PHẢI thất bại nguyên tử với CONFLICT
        var tooManyBatch = await batchHandler.Handle(
            new BatchAssignAppealsCommand(officer.Id, appealsA1.Select(a => new AppealAssignmentItemDto { AppealId = a.Id, LecturerId = lecturer.Id }).ToList()),
            CancellationToken.None);
        tooManyBatch.IsSuccess.Should().BeFalse();
        tooManyBatch.Error.Should().StartWith("CONFLICT:");
        (await db.AppealRequests.CountAsync(a => a.AssignedTo == lecturer.Id)).Should().Be(0);

        // Batch 12 sinh viên đầu + đơn thứ 2 của SV #1 (13 đơn, 12 SV phân biệt) -> PHẢI thành công
        var validBatchItems = appealsA1.Take(12).Append(repeatAppeal)
            .Select(a => new AppealAssignmentItemDto { AppealId = a.Id, LecturerId = lecturer.Id })
            .ToList();
        var validBatch = await batchHandler.Handle(new BatchAssignAppealsCommand(officer.Id, validBatchItems), CancellationToken.None);
        validBatch.IsSuccess.Should().BeTrue(validBatch.Error);
        validBatch.Value.TotalAssigned.Should().Be(13);

        // Phân công lẻ SV #13 trong cùng (courseA, sem1) -> PHẢI bị chặn 12 SV/môn/kỳ
        var assignHandler = new AssignAppealLecturerCommandHandler(db);
        var thirteenth = await assignHandler.Handle(new AssignAppealLecturerCommand(appealsA1[12].Id, officer.Id, lecturer.Id), CancellationToken.None);
        thirteenth.IsSuccess.Should().BeFalse();
        thirteenth.Error.Should().StartWith("CONFLICT:");
        thirteenth.Error.Should().Contain("12");

        // Cùng GV vẫn nhận được đơn ở môn B cùng kỳ và môn A kỳ sau (vì tổng tải 13 < 24)
        var otherCourseRes = await assignHandler.Handle(new AssignAppealLecturerCommand(appealB1.Id, officer.Id, lecturer.Id), CancellationToken.None);
        otherCourseRes.IsSuccess.Should().BeTrue(otherCourseRes.Error);
        var otherSemRes = await assignHandler.Handle(new AssignAppealLecturerCommand(appealA2.Id, officer.Id, lecturer.Id), CancellationToken.None);
        otherSemRes.IsSuccess.Should().BeTrue(otherSemRes.Error);
    }

    [Fact(DisplayName = "V4-A3-01: Lọc GV đủ điều kiện theo đúng Học kỳ (SemesterId) và giữ chế độ không tham số trả toàn bộ GV đang dạy khi 0 đơn chờ")]
    public async Task SemesterScopedEligibility_ExcludesOtherSemesterLecturers_AndUnscopedProposalReturnsActiveLecturersWhenZeroPending()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-sem");
        var student = MakeUser(UserRole.Student, "sv-sem", "SE191001");
        var lecturerSem1 = MakeUser(UserRole.Lecturer, "gv-sem1");
        var lecturerSem2 = MakeUser(UserRole.Lecturer, "gv-sem2");
        var classLecturerSem1 = MakeUser(UserRole.Lecturer, "gv-class-sem1");

        var sem1 = new Semester { Id = Guid.NewGuid(), Code = "SP26", Name = "Spring 2026", IsActive = false };
        var sem2 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWP391", Name = "Software Project", IsActive = true };
        var offering1 = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, IsEnabled = true };
        var offering2 = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem2.Id, IsEnabled = true };

        db.Users.AddRange(officer, student, lecturerSem1, lecturerSem2, classLecturerSem1);
        db.Semesters.AddRange(sem1, sem2);
        db.Courses.Add(course);
        db.CourseOfferings.AddRange(offering1, offering2);
        db.CourseLecturers.AddRange(
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = offering1.Id, SemesterId = sem1.Id, LecturerUserId = lecturerSem1.Id, AssignedByUserId = officer.Id, IsActive = true },
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = offering2.Id, SemesterId = sem2.Id, LecturerUserId = lecturerSem2.Id, AssignedByUserId = officer.Id, IsActive = true });
        db.Classes.Add(new Class
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CourseOfferingId = offering1.Id,
            SemesterId = sem1.Id,
            Code = "SE1801",
            Name = "SE1801",
            JoinCode = "JOIN01",
            LecturerId = classLecturerSem1.Id,
            IsActive = true
        });
        await db.SaveChangesAsync();

        // 1. Khi 0 đơn chờ, gọi không tham số PHẢI vẫn trả danh sách GV đang giảng dạy (tương thích course.service.ts getShiftStaffCandidates)
        var proposalHandler = new GetAppealAllocationProposalQueryHandler(db);
        var unscopedEmpty = await proposalHandler.Handle(
            new GetAppealAllocationProposalQuery(SessionId: null, ActorUserId: officer.Id, ActorRole: officer.Role),
            CancellationToken.None);
        unscopedEmpty.IsSuccess.Should().BeTrue(unscopedEmpty.Error);
        unscopedEmpty.Value.TotalAppeals.Should().Be(0);
        unscopedEmpty.Value.LecturerSummaries.Select(s => s.LecturerId)
            .Should().BeEquivalentTo([lecturerSem1.Id, lecturerSem2.Id, classLecturerSem1.Id]);

        // 2. Tạo đơn ở sem2 -> GV chỉ dạy sem1 (cả CourseLecturer và Class) PHẢI bị từ chối ở Assign, BatchAssign và Proposal
        var session2 = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem2.Id, Title = "FE SWP391 FA26", ExamDate = new DateOnly(2026, 11, 20) };
        var shift2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session2.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", ExaminerUserId = Guid.NewGuid() };
        var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift2.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published };
        var appeal2 = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket2.Id, StudentId = student.Id, SessionId = session2.Id, Reason = "Phúc khảo FA26", Status = AppealStatus.SubmittedToExamOffice };
        db.OfficialExamSessions.Add(session2);
        db.RealExamSessionShifts.Add(shift2);
        db.StudentExamTickets.Add(ticket2);
        db.AppealRequests.Add(appeal2);
        await db.SaveChangesAsync();

        var scopedProposal = await proposalHandler.Handle(
            new GetAppealAllocationProposalQuery(SessionId: null, ActorUserId: officer.Id, ActorRole: officer.Role, CourseId: course.Id, SemesterId: sem2.Id),
            CancellationToken.None);
        scopedProposal.IsSuccess.Should().BeTrue(scopedProposal.Error);
        scopedProposal.Value.LecturerSummaries.Select(s => s.LecturerId).Should().Equal([lecturerSem2.Id]);
        scopedProposal.Value.LecturerSummaries.Single().CourseStudentCount.Should().Be(0);
        scopedProposal.Value.LecturerSummaries.Single().RemainingCourseStudentQuota.Should().Be(12);
        scopedProposal.Value.Items.Single().EligibleLecturerIds.Should().Equal([lecturerSem2.Id]);
        scopedProposal.Value.Items.Single().CourseCode.Should().Be("SWP391");
        scopedProposal.Value.Items.Single().SemesterCode.Should().Be("FA26");

        var assignHandler = new AssignAppealLecturerCommandHandler(db);
        var wrongSemAssign = await assignHandler.Handle(new AssignAppealLecturerCommand(appeal2.Id, officer.Id, lecturerSem1.Id), CancellationToken.None);
        wrongSemAssign.IsSuccess.Should().BeFalse();
        wrongSemAssign.Error.Should().StartWith("UNPROCESSABLE:");

        var wrongClassSemAssign = await assignHandler.Handle(new AssignAppealLecturerCommand(appeal2.Id, officer.Id, classLecturerSem1.Id), CancellationToken.None);
        wrongClassSemAssign.IsSuccess.Should().BeFalse();
        wrongClassSemAssign.Error.Should().StartWith("UNPROCESSABLE:");

        var batchWrongSem = await new BatchAssignAppealsCommandHandler(db, new BatchAssignAppealsCommandValidator()).Handle(
            new BatchAssignAppealsCommand(officer.Id, [new AppealAssignmentItemDto { AppealId = appeal2.Id, LecturerId = lecturerSem1.Id }]),
            CancellationToken.None);
        batchWrongSem.IsSuccess.Should().BeFalse();
        batchWrongSem.Error.Should().StartWith("UNPROCESSABLE:");
    }

    [Fact(DisplayName = "V4-B1-B2-01: Đổi GV khi ASSIGNED_TO_LECTURER ghi audit APPEAL_REASSIGNED + thông báo 2 chiều, và DTO trả đủ Course/Semester + bộ lọc")]
    public async Task Reassignment_AuditsAndNotifiesBothLecturers_AndEnrichedDtoPopulatesCourseAndSemesterAcrossEndpoints()
    {
        await using var db = CreateDb(withLock: true);
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-re");
        var student = MakeUser(UserRole.Student, "sv-re", "SE195555");
        var lecturer1 = MakeUser(UserRole.Lecturer, "gv-re-1");
        var lecturer2 = MakeUser(UserRole.Lecturer, "gv-re-2");
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWT301", Name = "Software Testing", IsActive = true };
        var offering = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, IsEnabled = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE SWT301", ExamDate = new DateOnly(2026, 11, 22) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 2", ExaminerUserId = Guid.NewGuid() };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
        var submission = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = Guid.NewGuid(), AiScore = 6.0m, FinalScore = 6.0m, GradingStatus = "audited" };

        db.Users.AddRange(officer, student, lecturer1, lecturer2);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.CourseOfferings.Add(offering);
        db.CourseLecturers.AddRange(
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = offering.Id, SemesterId = sem.Id, LecturerUserId = lecturer1.Id, AssignedByUserId = officer.Id, IsActive = true },
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = offering.Id, SemesterId = sem.Id, LecturerUserId = lecturer2.Id, AssignedByUserId = officer.Id, IsActive = true });
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        db.ExamQuestionSubmissions.Add(submission);
        await db.SaveChangesAsync();

        // 1. CreateAppeal trả đầy đủ Course & Semester
        var createRes = await new CreateAppealCommandHandler(db).Handle(
            new CreateAppealCommand(student.Id, ticket.Id, submission.Id, "Xin chấm lại câu 1."),
            CancellationToken.None);
        createRes.IsSuccess.Should().BeTrue(createRes.Error);
        createRes.Value.CourseId.Should().Be(course.Id);
        createRes.Value.CourseCode.Should().Be("SWT301");
        createRes.Value.CourseName.Should().Be("Software Testing");
        createRes.Value.SemesterId.Should().Be(sem.Id);
        createRes.Value.SemesterCode.Should().Be("FA26");
        var appealId = createRes.Value.Id;

        // 2. GetAppeals lọc theo courseId + semesterId & GetAppealById trả đủ Course/Semester
        var listRes = await new GetAppealsQueryHandler(db).Handle(
            new GetAppealsQuery(RequesterId: officer.Id, RequesterRole: officer.Role, CourseId: course.Id, SemesterId: sem.Id),
            CancellationToken.None);
        listRes.IsSuccess.Should().BeTrue(listRes.Error);
        listRes.Value.Should().ContainSingle(a => a.Id == appealId && a.CourseCode == "SWT301" && a.SemesterCode == "FA26");

        var wrongCourseList = await new GetAppealsQueryHandler(db).Handle(
            new GetAppealsQuery(RequesterId: officer.Id, RequesterRole: officer.Role, CourseId: Guid.NewGuid()),
            CancellationToken.None);
        wrongCourseList.IsSuccess.Should().BeTrue();
        wrongCourseList.Value.Should().BeEmpty();

        var byIdRes = await new GetAppealByIdQueryHandler(db).Handle(
            new GetAppealByIdQuery(appealId, officer.Id, officer.Role),
            CancellationToken.None);
        byIdRes.IsSuccess.Should().BeTrue();
        byIdRes.Value.CourseCode.Should().Be("SWT301");
        byIdRes.Value.SemesterCode.Should().Be("FA26");

        // 3. Phân công cho lecturer1 rồi đổi sang lecturer2
        var assignHandler = new AssignAppealLecturerCommandHandler(db);
        var firstAssign = await assignHandler.Handle(new AssignAppealLecturerCommand(appealId, officer.Id, lecturer1.Id), CancellationToken.None);
        firstAssign.IsSuccess.Should().BeTrue(firstAssign.Error);

        // Phân lại cho cùng lecturer1 -> CONFLICT
        var sameLecturer = await assignHandler.Handle(new AssignAppealLecturerCommand(appealId, officer.Id, lecturer1.Id), CancellationToken.None);
        sameLecturer.IsSuccess.Should().BeFalse();
        sameLecturer.Error.Should().StartWith("CONFLICT:");

        // Đổi sang lecturer2 -> thành công, ghi APPEAL_REASSIGNED và báo cả 2 GV
        var reassignRes = await assignHandler.Handle(new AssignAppealLecturerCommand(appealId, officer.Id, lecturer2.Id), CancellationToken.None);
        reassignRes.IsSuccess.Should().BeTrue(reassignRes.Error);
        reassignRes.Value.AssignedTo.Should().Be(lecturer2.Id);
        reassignRes.Value.AssignedToName.Should().Be(lecturer2.FullName);
        reassignRes.Value.CourseCode.Should().Be("SWT301");
        reassignRes.Value.SemesterCode.Should().Be("FA26");

        (await db.AuditLogs.AnyAsync(l => l.Action == "APPEAL_REASSIGNED" && l.EntityId == appealId)).Should().BeTrue();
        (await db.Notifications.AnyAsync(n => n.UserId == lecturer1.Id && n.Type == "APPEAL_REASSIGNED_OUT" && n.RelatedEntityId == appealId)).Should().BeTrue();
        (await db.Notifications.AnyAsync(n => n.UserId == lecturer2.Id && n.Type == "APPEAL_ASSIGNED" && n.RelatedEntityId == appealId)).Should().BeTrue();

        // 4. GV mới (lecturer2) chấm lại chốt điểm trực tiếp -> sau đó đổi GV nữa phải bị chặn CONFLICT
        var regradeRes = await new RegradeAppealCommandHandler(db).Handle(
            new RegradeAppealCommand(appealId, lecturer2.Id, 8.0m, "Đã rà soát lại tiêu chí kiểm thử."),
            CancellationToken.None);
        regradeRes.IsSuccess.Should().BeTrue(regradeRes.Error);
        regradeRes.Value.Status.Should().Be(AppealStatus.Approved);
        regradeRes.Value.CourseCode.Should().Be("SWT301");

        var reassignAfterDone = await assignHandler.Handle(new AssignAppealLecturerCommand(appealId, officer.Id, lecturer1.Id), CancellationToken.None);
        reassignAfterDone.IsSuccess.Should().BeFalse();
        reassignAfterDone.Error.Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "V4-RT-01: BatchAssignAppeals chặn payload chứa AppealId trùng lặp, không ghi thông báo ma hay sai TotalAssigned")]
    public async Task BatchAssignAppeals_DuplicateAppealIdInPayload_IsRejectedWithoutGhostNotifications()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-dup");
        var student = MakeUser(UserRole.Student, "sv-dup", "SE197777");
        var lecturer1 = MakeUser(UserRole.Lecturer, "gv-dup-1");
        var lecturer2 = MakeUser(UserRole.Lecturer, "gv-dup-2");
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", IsActive = true };
        var offering = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, IsEnabled = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE PRN231", ExamDate = new DateOnly(2026, 11, 25) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", ExaminerUserId = Guid.NewGuid() };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published };
        var appeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id, Reason = "Phúc khảo trùng ID", Status = AppealStatus.SubmittedToExamOffice };

        db.Users.AddRange(officer, student, lecturer1, lecturer2);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.CourseOfferings.Add(offering);
        db.CourseLecturers.AddRange(
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = offering.Id, SemesterId = sem.Id, LecturerUserId = lecturer1.Id, AssignedByUserId = officer.Id, IsActive = true },
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = offering.Id, SemesterId = sem.Id, LecturerUserId = lecturer2.Id, AssignedByUserId = officer.Id, IsActive = true });
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        db.AppealRequests.Add(appeal);
        await db.SaveChangesAsync();

        var handler = new BatchAssignAppealsCommandHandler(db, new BatchAssignAppealsCommandValidator());

        var dupDifferentLecturers = await handler.Handle(
            new BatchAssignAppealsCommand(officer.Id,
            [
                new AppealAssignmentItemDto { AppealId = appeal.Id, LecturerId = lecturer1.Id },
                new AppealAssignmentItemDto { AppealId = appeal.Id, LecturerId = lecturer2.Id }
            ]),
            CancellationToken.None);
        dupDifferentLecturers.IsSuccess.Should().BeFalse();
        dupDifferentLecturers.Error.Should().StartWith("UNPROCESSABLE:");

        var dupSameLecturer = await handler.Handle(
            new BatchAssignAppealsCommand(officer.Id,
            [
                new AppealAssignmentItemDto { AppealId = appeal.Id, LecturerId = lecturer1.Id },
                new AppealAssignmentItemDto { AppealId = appeal.Id, LecturerId = lecturer1.Id }
            ]),
            CancellationToken.None);
        dupSameLecturer.IsSuccess.Should().BeFalse();
        dupSameLecturer.Error.Should().StartWith("UNPROCESSABLE:");

        var persisted = await db.AppealRequests.AsNoTracking().SingleAsync(a => a.Id == appeal.Id);
        persisted.Status.Should().Be(AppealStatus.SubmittedToExamOffice);
        persisted.AssignedTo.Should().BeNull();
        (await db.Notifications.CountAsync()).Should().Be(0);
        (await db.AuditLogs.CountAsync()).Should().Be(0);
    }

    [Fact(DisplayName = "V4-R2.1: RegradeAppeal chỉ ghi ReviewNotes và giữ DecisionNotes = null trong luồng chốt điểm 3 bước")]
    public async Task RegradeAppeal_SetsReviewNotesOnly_AndLeavesDecisionNotesNull()
    {
        await using var db = CreateDb(withLock: true);
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-r21");
        var student = MakeUser(UserRole.Student, "sv-r21", "SE198101");
        var lecturer = MakeUser(UserRole.Lecturer, "gv-r21");
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET Backend", IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE PRN231", ExamDate = new DateOnly(2026, 11, 20) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", ExaminerUserId = Guid.NewGuid() };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
        var submission = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = Guid.NewGuid(), AiScore = 6.0m, FinalScore = 6.0m, GradingStatus = "audited" };
        var appeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = student.Id,
            SessionId = session.Id,
            SubmissionId = submission.Id,
            Reason = "Xin chấm lại câu 1.",
            Status = AppealStatus.AssignedToLecturer,
            AssignedTo = lecturer.Id,
            OriginalScore = 6.0m
        };

        db.Users.AddRange(officer, student, lecturer);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        db.ExamQuestionSubmissions.Add(submission);
        db.AppealRequests.Add(appeal);
        await db.SaveChangesAsync();

        const string expectedNotes = "Biên bản chấm lại chi tiết từ giảng viên độc lập.";
        var result = await new RegradeAppealCommandHandler(db).Handle(
            new RegradeAppealCommand(appeal.Id, lecturer.Id, 8.25m, $"  {expectedNotes}  "),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Status.Should().Be(AppealStatus.Approved);
        result.Value.Decision.Should().Be(AppealStatus.Approved);
        result.Value.ReviewNotes.Should().Be(expectedNotes);
        result.Value.DecisionNotes.Should().BeNull();

        var persisted = await db.AppealRequests.AsNoTracking().SingleAsync(a => a.Id == appeal.Id);
        persisted.ReviewNotes.Should().Be(expectedNotes);
        persisted.DecisionNotes.Should().BeNull();
    }

    [Fact(DisplayName = "V4-R2.2: Cho phép xem/xác nhận điểm khi vé chỉ có đơn Cancelled, vẫn chặn CONFLICT khi có đơn Submitted/Approved/Rejected")]
    public async Task AcknowledgeOfficialGrade_AllowsAcknowledgement_WhenOnlyCancelledAppealsExist()
    {
        await using var db = CreateDb();
        var student = MakeUser(UserRole.Student, "sv-r22", "SE198201");
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 11, 20) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1" };

        var publishedAt = DateTime.UtcNow.AddHours(-2);
        var cancelledOnlyTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Published,
            GradesPublishedAt = publishedAt,
            StudentAcknowledgementStatus = "PENDING"
        };
        db.AppealRequests.Add(new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = cancelledOnlyTicket.Id,
            StudentId = student.Id,
            SessionId = session.Id,
            Reason = "Đơn đã hủy trước đó.",
            Status = AppealStatus.Cancelled
        });

        var blockedCases = new[]
        {
            AppealStatus.SubmittedToExamOffice,
            AppealStatus.Approved,
            AppealStatus.Rejected
        };
        var blockedTickets = new List<(string Status, StudentExamTicket Ticket)>();
        for (int i = 0; i < blockedCases.Length; i++)
        {
            var t = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = student.Id,
                SeatNumber = i + 2,
                Status = ExamTicketStatus.Published,
                GradesPublishedAt = publishedAt,
                StudentAcknowledgementStatus = "PENDING"
            };
            blockedTickets.Add((blockedCases[i], t));
            db.AppealRequests.AddRange(
                new AppealRequest
                {
                    Id = Guid.NewGuid(),
                    TicketId = t.Id,
                    StudentId = student.Id,
                    SessionId = session.Id,
                    Reason = "Đơn đã hủy",
                    Status = AppealStatus.Cancelled
                },
                new AppealRequest
                {
                    Id = Guid.NewGuid(),
                    TicketId = t.Id,
                    StudentId = student.Id,
                    SessionId = session.Id,
                    Reason = $"Đơn {blockedCases[i]}",
                    Status = blockedCases[i]
                });
        }

        db.Users.Add(student);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(cancelledOnlyTicket);
        db.StudentExamTickets.AddRange(blockedTickets.Select(x => x.Ticket));
        await db.SaveChangesAsync();

        var gradeQueryHandler = new GetOfficialExamGradeQueryHandler(db);
        var ackHandler = new AcknowledgeOfficialGradeCommandHandler(db);

        // 1. Vé chỉ có đơn Cancelled -> GetOfficialExamGrade cho phép acknowledge & appeal, và Acknowledge thành công
        var gradeAllowed = await gradeQueryHandler.Handle(new GetOfficialExamGradeQuery(cancelledOnlyTicket.Id, student.Id), CancellationToken.None);
        gradeAllowed.IsSuccess.Should().BeTrue(gradeAllowed.Error);
        gradeAllowed.Value.InternalAppeal.CanAcknowledge.Should().BeTrue();
        gradeAllowed.Value.InternalAppeal.CanAppeal.Should().BeTrue();

        var ackAllowed = await ackHandler.Handle(new AcknowledgeOfficialGradeCommand(cancelledOnlyTicket.Id, student.Id), CancellationToken.None);
        ackAllowed.IsSuccess.Should().BeTrue(ackAllowed.Error);
        ackAllowed.Value.StudentAcknowledgementStatus.Should().Be("ACKNOWLEDGED");

        // 2. Vé có đơn SubmittedToExamOffice / Approved / Rejected (kể cả kèm Cancelled) -> canAcknowledge=false & Acknowledge trả CONFLICT
        foreach (var (status, ticket) in blockedTickets)
        {
            var gradeBlocked = await gradeQueryHandler.Handle(new GetOfficialExamGradeQuery(ticket.Id, student.Id), CancellationToken.None);
            gradeBlocked.IsSuccess.Should().BeTrue(gradeBlocked.Error);
            gradeBlocked.Value.InternalAppeal.CanAcknowledge.Should().BeFalse($"status {status} must block acknowledgement");

            var ackBlocked = await ackHandler.Handle(new AcknowledgeOfficialGradeCommand(ticket.Id, student.Id), CancellationToken.None);
            ackBlocked.IsSuccess.Should().BeFalse($"status {status} must be rejected");
            ackBlocked.Error.Should().StartWith("CONFLICT:");
        }
    }

    [Fact(DisplayName = "V4-R3.1: GetAppeals của Trưởng Bộ Môn fallback sang appeal.Session.CourseId khi Ticket navigation null")]
    public async Task GetAppeals_DepartmentHead_FallsBackToSessionCourseId_WhenTicketNavigationIsNull()
    {
        var deptHead = MakeUser(UserRole.DepartmentHead, "tbm-r31");
        var otherDeptHead = MakeUser(UserRole.DepartmentHead, "tbm-other");
        var student = MakeUser(UserRole.Student, "sv-r31", "SE198301");
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var ownedCourse = new Course { Id = Guid.NewGuid(), Code = "SWR302", Name = "Requirements", DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var otherCourse = new Course { Id = Guid.NewGuid(), Code = "SWP391", Name = "Capstone Prep", DepartmentHeadUserId = otherDeptHead.Id, IsActive = true };
        var ownedSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = ownedCourse.Id, Course = ownedCourse, SemesterId = sem.Id, Semester = sem, Title = "FE SWR302", ExamDate = new DateOnly(2026, 11, 22) };
        var otherSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = otherCourse.Id, Course = otherCourse, SemesterId = sem.Id, Semester = sem, Title = "FE SWP391", ExamDate = new DateOnly(2026, 11, 23) };

        var ownedAppealWithoutTicket = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = Guid.NewGuid(),
            Ticket = null!,
            StudentId = student.Id,
            Student = student,
            SessionId = ownedSession.Id,
            Session = ownedSession,
            Reason = "Đơn môn TBM quản lý khi Ticket null",
            Status = AppealStatus.SubmittedToExamOffice
        };
        var otherAppealWithoutTicket = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = Guid.NewGuid(),
            Ticket = null!,
            StudentId = student.Id,
            Student = student,
            SessionId = otherSession.Id,
            Session = otherSession,
            Reason = "Đơn môn TBM khác khi Ticket null",
            Status = AppealStatus.SubmittedToExamOffice
        };

        var mockContext = new Mock<IApplicationDbContext>();
        mockContext.SetupGet(c => c.Users).Returns(CreateAsyncDbSet([deptHead, otherDeptHead, student]));
        mockContext.SetupGet(c => c.Courses).Returns(CreateAsyncDbSet([ownedCourse, otherCourse]));
        mockContext.SetupGet(c => c.Semesters).Returns(CreateAsyncDbSet([sem]));
        mockContext.SetupGet(c => c.AppealRequests).Returns(CreateAsyncDbSet([ownedAppealWithoutTicket, otherAppealWithoutTicket]));

        var result = await new GetAppealsQueryHandler(mockContext.Object).Handle(
            new GetAppealsQuery(RequesterId: deptHead.Id, RequesterRole: UserRole.DepartmentHead),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Should().ContainSingle(a => a.Id == ownedAppealWithoutTicket.Id && a.CourseId == ownedCourse.Id);
        result.Value.Should().NotContain(a => a.Id == otherAppealWithoutTicket.Id);
    }

    [Fact(DisplayName = "M4-AUDIT: AppealsController chuẩn hóa lỗi qua ApiErrorMessageSanitizer và bảo toàn extensions[\"errorCode\"]")]
    public async Task AppealsController_SanitizesStackedPrefixes_AndPreservesMachineErrorCodeInExtensions()
    {
        var senderMock = new Mock<ISender>();
        var actorId = Guid.NewGuid();
        var controller = new AppealsController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, actorId.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.ExaminationOfficer)
                    ], "TestAuth"))
                }
            }
        };

        senderMock.Setup(s => s.Send(It.IsAny<AssignAppealLecturerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AppealResponseDto>.Failure("CONFLICT: APPEAL_QUOTA_EXCEEDED: Giảng viên đã đạt trần 24 đơn."));
        var assignAction = await controller.AssignLecturer(
            Guid.NewGuid(),
            new AssignAppealLecturerRequestDto { LecturerId = Guid.NewGuid() },
            CancellationToken.None);
        var assignProblem = assignAction.Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        assignProblem.Status.Should().Be(StatusCodes.Status409Conflict);
        assignProblem.Detail.Should().Be("Giảng viên đã đạt trần 24 đơn.");
        assignProblem.Extensions.Should().ContainKey("errorCode").WhoseValue.Should().Be("APPEAL_QUOTA_EXCEEDED");

        senderMock.Setup(s => s.Send(It.IsAny<CreateAppealCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AppealResponseDto>.Failure("LOCKED: Vé thi chưa được công bố chính thức."));
        var createLocked = await controller.CreateAppeal(
            new CreateAppealRequestDto { TicketId = Guid.NewGuid(), Reason = "Kiểm tra map LOCKED" },
            CancellationToken.None);
        var lockedProblem = createLocked.Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        lockedProblem.Status.Should().Be(StatusCodes.Status403Forbidden);
        lockedProblem.Detail.Should().Be("Vé thi chưa được công bố chính thức.");
        lockedProblem.Extensions.Should().ContainKey("errorCode").WhoseValue.Should().Be("LOCKED");

        senderMock.Setup(s => s.Send(It.IsAny<BatchAssignAppealsCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<BatchAssignAppealsResponseDto>.Failure("VALIDATION: Danh sách phân công không hợp lệ."));
        var batchValidation = await controller.BatchAssign(new BatchAssignAppealsRequestDto(), CancellationToken.None);
        var validationProblem = batchValidation.Should().BeOfType<BadRequestObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        validationProblem.Status.Should().Be(StatusCodes.Status400BadRequest);
        validationProblem.Detail.Should().Be("Danh sách phân công không hợp lệ.");
        validationProblem.Extensions.Should().ContainKey("errorCode").WhoseValue.Should().Be("VALIDATION_FAILED");

        senderMock.Setup(s => s.Send(It.IsAny<GetAppealByIdQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AppealResponseDto>.Failure("NOT_FOUND: APPEAL_NOT_FOUND — Đơn phúc khảo không tồn tại."));
        var detailNotFound = await controller.GetAppealById(Guid.NewGuid(), CancellationToken.None);
        var notFoundProblem = detailNotFound.Should().BeOfType<NotFoundObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        notFoundProblem.Status.Should().Be(StatusCodes.Status404NotFound);
        notFoundProblem.Detail.Should().Be("Đơn phúc khảo không tồn tại.");
        notFoundProblem.Extensions.Should().ContainKey("errorCode").WhoseValue.Should().Be("APPEAL_NOT_FOUND");
    }

    private static DbSet<T> CreateAsyncDbSet<T>(IEnumerable<T> data) where T : class
    {
        var queryable = data.AsQueryable();
        var provider = new EfMockAsyncQueryProvider<T>(queryable.Provider);
        var dbSet = new Mock<DbSet<T>>();
        dbSet.As<IAsyncEnumerable<T>>().Setup(m => m.GetAsyncEnumerator(It.IsAny<CancellationToken>()))
            .Returns(() => new EfMockAsyncEnumerator<T>(queryable.GetEnumerator()));
        dbSet.As<IQueryable<T>>().Setup(m => m.Provider).Returns(provider);
        dbSet.As<IQueryable<T>>().Setup(m => m.Expression).Returns(queryable.Expression);
        dbSet.As<IQueryable<T>>().Setup(m => m.ElementType).Returns(queryable.ElementType);
        dbSet.As<IQueryable<T>>().Setup(m => m.GetEnumerator()).Returns(() => queryable.GetEnumerator());
        return dbSet.Object;
    }

    private sealed class StripEfAnnotationsVisitor : ExpressionVisitor
    {
        private static readonly HashSet<string> EfMethodNames =
        [
            nameof(EntityFrameworkQueryableExtensions.AsNoTracking),
            nameof(EntityFrameworkQueryableExtensions.Include),
            nameof(EntityFrameworkQueryableExtensions.ThenInclude),
            "AsSplitQuery"
        ];

        protected override Expression VisitMethodCall(MethodCallExpression node)
        {
            if (node.Method.DeclaringType == typeof(EntityFrameworkQueryableExtensions) &&
                EfMethodNames.Contains(node.Method.Name) &&
                node.Arguments.Count > 0)
            {
                return Visit(node.Arguments[0]);
            }

            return base.VisitMethodCall(node);
        }
    }

    private sealed class EfMockAsyncQueryProvider<TEntity>(IQueryProvider inner) : IAsyncQueryProvider
    {
        private static readonly StripEfAnnotationsVisitor Stripper = new();

        public IQueryable CreateQuery(Expression expression) => new EfMockAsyncEnumerable<TEntity>(Stripper.Visit(expression));
        public IQueryable<TElement> CreateQuery<TElement>(Expression expression) => new EfMockAsyncEnumerable<TElement>(Stripper.Visit(expression));
        public object? Execute(Expression expression) => inner.Execute(Stripper.Visit(expression));
        public TResult Execute<TResult>(Expression expression) => inner.Execute<TResult>(Stripper.Visit(expression));

        public TResult ExecuteAsync<TResult>(Expression expression, CancellationToken cancellationToken = default)
        {
            var expectedResultType = typeof(TResult).GetGenericArguments()[0];
            var executionResult = typeof(IQueryProvider)
                .GetMethod(nameof(IQueryProvider.Execute), 1, [typeof(Expression)])!
                .MakeGenericMethod(expectedResultType)
                .Invoke(this, [expression]);

            return (TResult)typeof(Task).GetMethod(nameof(Task.FromResult))!
                .MakeGenericMethod(expectedResultType)
                .Invoke(null, [executionResult])!;
        }
    }

    private sealed class EfMockAsyncEnumerable<T>(Expression expression)
        : EnumerableQuery<T>(expression), IAsyncEnumerable<T>, IQueryable<T>
    {
        IQueryProvider IQueryable.Provider => new EfMockAsyncQueryProvider<T>(this);

        public IAsyncEnumerator<T> GetAsyncEnumerator(CancellationToken cancellationToken = default) =>
            new EfMockAsyncEnumerator<T>(this.AsEnumerable().GetEnumerator());
    }

    private sealed class EfMockAsyncEnumerator<T>(IEnumerator<T> inner) : IAsyncEnumerator<T>
    {
        public T Current => inner.Current;
        public ValueTask DisposeAsync() { inner.Dispose(); return ValueTask.CompletedTask; }
        public ValueTask<bool> MoveNextAsync() => new(inner.MoveNext());
    }
}
