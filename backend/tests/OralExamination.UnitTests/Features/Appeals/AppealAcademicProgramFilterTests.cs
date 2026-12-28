using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.Appeals.Queries.GetAppealById;
using OralExamination.Application.Features.Appeals.Queries.GetAppeals;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Appeals;

public sealed class AppealAcademicProgramFilterTests
{
    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"AppealProgram_{Guid.NewGuid():N}")
            .Options);

    [Fact]
    public async Task GetAppeals_And_GetAppealById_Should_Populate_AcademicProgram_Fields()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo-ap@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec-ap@fpt.edu.vn", FullName = "Lecturer AP", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-ap@fpt.edu.vn", FullName = "SV", StudentCode = "SE180001", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English Preparation", IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", SemesterId = semester.Id, AcademicProgramId = program.Id, IsActive = true };
        var courseLecturer = new CourseLecturer { CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = officer.Id, SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "ENT403 FE", ExamDate = new DateOnly(2026, 12, 1), Status = "concluded" };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101", StartTime = DateTime.UtcNow.AddDays(-2), EndTime = DateTime.UtcNow.AddDays(-2).AddHours(1), Status = "completed" };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = DateTime.UtcNow.AddDays(-1) };
        var appeal = new AppealRequest { Id = Guid.NewGuid(), SessionId = session.Id, TicketId = ticket.Id, StudentId = student.Id, Reason = "Xin phúc khảo lại điểm phần nghe nói.", Status = AppealStatus.SubmittedToExamOffice, OriginalScore = 4.5m };

        db.AddRange(officer, lecturer, student, program, semester, course, courseLecturer, session, shift, candidate, ticket, appeal);
        await db.SaveChangesAsync();

        var listResult = await new GetAppealsQueryHandler(db).Handle(
            new GetAppealsQuery(RequesterId: officer.Id, RequesterRole: UserRole.ExaminationOfficer),
            CancellationToken.None);

        listResult.IsSuccess.Should().BeTrue(listResult.Error);
        listResult.Value.Should().ContainSingle();
        var item = listResult.Value[0];
        item.AcademicProgramId.Should().Be(program.Id);
        item.AcademicProgramCode.Should().Be("ENT");
        item.AcademicProgramName.Should().Be("English Preparation");

        var byIdResult = await new GetAppealByIdQueryHandler(db).Handle(
            new GetAppealByIdQuery(appeal.Id, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);

        byIdResult.IsSuccess.Should().BeTrue(byIdResult.Error);
        byIdResult.Value.AcademicProgramId.Should().Be(program.Id);
        byIdResult.Value.AcademicProgramCode.Should().Be("ENT");
        byIdResult.Value.AcademicProgramName.Should().Be("English Preparation");

        var proposalResult = await new OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal.GetAppealAllocationProposalQueryHandler(db)
            .Handle(new OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal.GetAppealAllocationProposalQuery(
                ActorUserId: officer.Id,
                ActorRole: UserRole.ExaminationOfficer),
                CancellationToken.None);

        proposalResult.IsSuccess.Should().BeTrue(proposalResult.Error);
        proposalResult.Value.Items.Should().ContainSingle();
        proposalResult.Value.Items[0].AcademicProgramId.Should().Be(program.Id);
        proposalResult.Value.Items[0].AcademicProgramCode.Should().Be("ENT");
        proposalResult.Value.Items[0].AcademicProgramName.Should().Be("English Preparation");
    }

    [Fact]
    public async Task GetAppeals_When_Course_Has_No_AcademicProgram_Should_Return_Null_Program_Fields()
    {
        await using var db = CreateDb();
        var student = new User { Id = Guid.NewGuid(), Email = "sv-noprog@fpt.edu.vn", FullName = "SV2", StudentCode = "SE180002", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "PRN231 FE", ExamDate = new DateOnly(2026, 12, 1), Status = "concluded" };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 102", StartTime = DateTime.UtcNow.AddDays(-2), EndTime = DateTime.UtcNow.AddDays(-2).AddHours(1), Status = "completed" };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = DateTime.UtcNow.AddDays(-1) };
        var appeal = new AppealRequest { Id = Guid.NewGuid(), SessionId = session.Id, TicketId = ticket.Id, StudentId = student.Id, Reason = "Xin phúc khảo bài thi.", Status = AppealStatus.SubmittedToExamOffice, OriginalScore = 4.0m };

        db.AddRange(student, semester, course, session, shift, candidate, ticket, appeal);
        await db.SaveChangesAsync();

        var listResult = await new GetAppealsQueryHandler(db).Handle(
            new GetAppealsQuery(RequesterId: student.Id, RequesterRole: UserRole.Student),
            CancellationToken.None);

        listResult.IsSuccess.Should().BeTrue(listResult.Error);
        listResult.Value.Should().ContainSingle();
        listResult.Value[0].AcademicProgramId.Should().BeNull();
        listResult.Value[0].AcademicProgramCode.Should().BeNull();
        listResult.Value[0].AcademicProgramName.Should().BeNull();
    }
}
