using System.Text.RegularExpressions;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class AssignedExamCodeTests
{
    private static OralExamDbContext CreateContext() => new(new DbContextOptionsBuilder<OralExamDbContext>()
        .UseInMemoryDatabase($"AssignedExamCode_{Guid.NewGuid():N}").Options);

    [Fact]
    public async Task AssignTicket_CreatesPublicExamCodeWithSixDifferentDigits_AndKeepsItOnSeatChange()
    {
        await using var context = CreateContext();
        var officer = new User { Email = "officer@code.test", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Email = "student@code.test", FullName = "Student", StudentCode = "SE180001", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)) };
        var course = new Course { Code = "PRN231", Name = "Programming", Semester = semester };
        var structure = new ExamStructure { Course = course, Name = "Official", TotalQuestions = 1, CreatedBy = officer.Id };
        var session = new OfficialExamSession { Course = course, Semester = semester, ExamStructure = structure, Title = "Final", ExamAttemptType = OfficialExamAttemptType.FinalExam, ExamDate = new DateOnly(2026, 12, 12) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "Lab 1", MaxSeats = 24, StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(2) };
        var examSet = new ExamSet { Course = course, Structure = structure, SetCode = "BANK-001", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, Structure = structure, ExamSet = examSet, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
        context.AddRange(officer, student, semester, course, session, shift, sessionSet);
        await context.SaveChangesAsync();

        var result = await new AssignExamTicketCommandHandler(context, new AssignExamTicketCommandValidator())
            .Handle(new AssignExamTicketCommand(officer.Id, shift.Id, student.Id, 1, null), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.ExamCode.Should().MatchRegex("^PRN231-FA26-CA1-FE-[0-9]{6}$");
        var suffix = result.Value.ExamCode![^6..];
        suffix.Distinct().Should().HaveCount(6);
        (await context.StudentExamTickets.SingleAsync()).ExamCode.Should().Be(result.Value.ExamCode);

        var persisted = await context.StudentExamTickets.SingleAsync();
        persisted.SeatNumber = 2;
        await context.SaveChangesAsync();
        persisted.ExamCode.Should().Be(result.Value.ExamCode);

        var secondStudent = new User { Email = "student2@code.test", FullName = "Student 2", StudentCode = "SE180002", Role = UserRole.Student, IsActive = true };
        context.Users.Add(secondStudent);
        await context.SaveChangesAsync();
        var noPaperYet = await new AssignExamTicketCommandHandler(context, new AssignExamTicketCommandValidator())
            .Handle(new AssignExamTicketCommand(officer.Id, shift.Id, secondStudent.Id, 3, null, AllowWithoutExamSet: true), default);
        noPaperYet.IsSuccess.Should().BeTrue(noPaperYet.Error);
        noPaperYet.Value.ExamCode.Should().BeNull();
    }

    [Fact]
    public async Task Allocator_RetriesExistingCodeAndKeepsBatchUnique()
    {
        await using var context = CreateContext();
        const string prefix = "PRN231-FA26-CA1-FE";
        var existing = new StudentExamTicket { ShiftId = Guid.NewGuid(), StudentId = Guid.NewGuid(), CandidateId = Guid.NewGuid(), SeatNumber = 1 };
        existing.AssignExamCode(prefix + "-012345");
        context.StudentExamTickets.Add(existing);
        await context.SaveChangesAsync();

        var first = new StudentExamTicket { ShiftId = Guid.NewGuid(), StudentId = Guid.NewGuid(), CandidateId = Guid.NewGuid(), SeatNumber = 1 };
        var second = new StudentExamTicket { ShiftId = Guid.NewGuid(), StudentId = Guid.NewGuid(), CandidateId = Guid.NewGuid(), SeatNumber = 1 };
        var random = new SequenceRandomGenerator(Enumerable.Repeat(0, 12).Concat([1, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0]).ToArray());
        await ExamTicketCodeAllocator.AllocateCodesAsync(context,
            [(first, prefix), (second, prefix)], default, random);

        first.ExamCode.Should().Be(prefix + "-102345");
        second.ExamCode.Should().NotBe(first.ExamCode).And.NotBe(existing.ExamCode);
        Regex.IsMatch(second.ExamCode!, "^[A-Z0-9-]+-[0-9]{6}$").Should().BeTrue();
        second.ExamCode![^6..].Distinct().Should().HaveCount(6);
    }

    [Fact]
    public async Task PersistedExamCode_CannotBeChangedByEntityOrTrackedUpdate()
    {
        await using var context = CreateContext();
        var ticket = new StudentExamTicket { ShiftId = Guid.NewGuid(), StudentId = Guid.NewGuid(), CandidateId = Guid.NewGuid(), SeatNumber = 1 };
        ticket.AssignExamCode("PRN231-FA26-CA1-FE-012345");
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        var action = () => ticket.AssignExamCode("PRN231-FA26-CA2-FE-012345");
        action.Should().Throw<InvalidOperationException>();
        ticket.ReplaceExamCodeBeforePersisting("PRN231-FA26-CA2-FE-012345");
        await FluentActions.Invoking(() => context.SaveChangesAsync())
            .Should().ThrowAsync<OneWayLockException>();
    }

    [Fact]
    public async Task AutoAllocation_GivesEveryStudentAUniqueExamCode()
    {
        await using var context = CreateContext();
        var officer = new User { Email = "officer@auto-code.test", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)) };
        var course = new Course { Code = "PRN231", Name = "Programming", Semester = semester };
        var session = new OfficialExamSession { Course = course, Semester = semester, Title = "Final", ExamDate = new DateOnly(2026, 12, 12) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "Lab 1", MaxSeats = 24, StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(2) };
        var students = Enumerable.Range(1, 3).Select(index => new User
        {
            Email = $"student{index}@auto-code.test", FullName = $"Student {index}", StudentCode = $"SE18{index:0000}",
            Role = UserRole.Student, IsActive = true
        }).ToArray();
        var structure = new ExamStructure { Course = course, Name = "Official", TotalQuestions = 1, CreatedBy = officer.Id };
        session.ExamStructure = structure;
        context.AddRange(officer, semester, shift);
        context.Users.AddRange(students);
        context.OfficialExamSessionSets.AddRange(Enumerable.Range(1, 3).Select(index =>
        {
            var examSet = new ExamSet { Course = course, Structure = structure, SetCode = $"BANK-{index:000}", Status = ExamSetStatus.Official, IsActive = true };
            return new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, Structure = structure, ExamSet = examSet, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
        }));
        context.OfficialExamCandidates.AddRange(students.Select(student => new OfficialExamCandidate
        {
            SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id
        }));
        await context.SaveChangesAsync();

        var result = await new AutoAllocateSessionStudentsCommandHandler(context)
            .Handle(new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, AssignHandedOverExamSets: true), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        var codes = await context.StudentExamTickets.Select(ticket => ticket.ExamCode).ToListAsync();
        codes.Should().HaveCount(3).And.OnlyHaveUniqueItems();
        codes.Should().OnlyContain(code => code != null && Regex.IsMatch(code, "^PRN231-FA26-CA1-FE-[0-9]{6}$")
            && code.Substring(code.Length - 6).Distinct().Count() == 6);
    }

    [Fact]
    public async Task ImportRoster_ReturnsAndPersistsPublicExamCodeSeparatelyFromBankCode()
    {
        await using var context = CreateContext();
        var officer = new User { Email = "officer@import-code.test", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Email = "student@import-code.test", FullName = "Student", StudentCode = "SE180010", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)) };
        var course = new Course { Code = "PRN231", Name = "Programming", Semester = semester };
        var structure = new ExamStructure { Course = course, Name = "Official", TotalQuestions = 1, CreatedBy = officer.Id };
        var session = new OfficialExamSession { Course = course, Semester = semester, ExamStructure = structure, Title = "Final", ExamDate = new DateOnly(2026, 12, 12) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 2", RoomLab = "Lab 2", MaxSeats = 24, StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(2) };
        var examSet = new ExamSet { Course = course, Structure = structure, SetCode = "BANK-001", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet
        {
            Session = session, Semester = semester, Course = course, ExamSet = examSet, Structure = structure,
            SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow
        };
        context.AddRange(officer, student, semester, shift, sessionSet);
        await context.SaveChangesAsync();

        var result = await new CommitExamRosterImportCommandHandler(context).Handle(
            new CommitExamRosterImportCommand(officer.Id, shift.Id,
                [new BulkExamTicketImportRow(2, student.StudentCode!, 1, "10.0.0.1")]), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        var response = result.Value.Tickets.Should().ContainSingle().Subject;
        response.ExamSetCode.Should().Be("BANK-001");
        response.ExamCode.Should().MatchRegex("^PRN231-FA26-CA2-FE-[0-9]{6}$");
        (await context.StudentExamTickets.SingleAsync()).ExamCode.Should().Be(response.ExamCode);
    }

    [Fact]
    public async Task ShiftTransfer_ReissuesCodeBeforeExamAndKeepsCodeOnSeatChange()
    {
        await using var context = CreateContext();
        var officer = new User { Email = "officer@transfer-code.test", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Email = "student@transfer-code.test", FullName = "Student", StudentCode = "SE180020", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)) };
        var course = new Course { Code = "PRN231", Name = "Programming", Semester = semester };
        var structure = new ExamStructure { Course = course, Name = "Official", TotalQuestions = 1, CreatedBy = officer.Id };
        var session = new OfficialExamSession { Course = course, Semester = semester, ExamStructure = structure, Title = "Final", ExamDate = new DateOnly(2026, 12, 12) };
        var futureStart = DateTime.UtcNow.AddDays(2);
        var firstShift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "Lab 1", MaxSeats = 24, StartTime = futureStart, EndTime = futureStart.AddHours(2) };
        var secondShift = new RealExamSessionShift { Session = session, ShiftName = "Ca 2", RoomLab = "Lab 2", MaxSeats = 24, StartTime = futureStart, EndTime = futureStart.AddHours(2) };
        var examSet = new ExamSet { Course = course, Structure = structure, SetCode = "BANK-001", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, Structure = structure, ExamSet = examSet, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = DateTime.UtcNow };
        context.AddRange(officer, student, semester, firstShift, secondShift, sessionSet);
        await context.SaveChangesAsync();
        var assigned = await new AssignExamTicketCommandHandler(context, new AssignExamTicketCommandValidator()).Handle(
            new AssignExamTicketCommand(officer.Id, firstShift.Id, student.Id, 1, null), default);
        assigned.IsSuccess.Should().BeTrue(assigned.Error);

        var handler = new UpdateExamTicketCommandHandler(context);
        var transferred = await handler.Handle(new UpdateExamTicketCommand(
            officer.Id, UserRole.ExaminationOfficer, assigned.Value.Id, secondShift.Id, 1), default);
        transferred.IsSuccess.Should().BeTrue(transferred.Error);
        transferred.Value.ExamCode.Should().MatchRegex("^PRN231-FA26-CA2-FE-[0-9]{6}$");
        transferred.Value.ExamCode.Should().NotBe(assigned.Value.ExamCode);

        var reseated = await handler.Handle(new UpdateExamTicketCommand(
            officer.Id, UserRole.ExaminationOfficer, assigned.Value.Id, secondShift.Id, 2), default);
        reseated.IsSuccess.Should().BeTrue(reseated.Error);
        reseated.Value.ExamCode.Should().Be(transferred.Value.ExamCode);
        var audit = await context.AuditLogs.AsNoTracking().FirstAsync(log => log.EntityId == assigned.Value.Id);
        audit.OldValues.Should().Contain(assigned.Value.ExamCode);
        audit.NewValues.Should().Contain(transferred.Value.ExamCode);

        var afterEnd = new UpdateExamTicketCommandHandler(context, new FixedTimeProvider(futureStart.AddHours(2).AddMinutes(1)));
        var denied = await afterEnd.Handle(new UpdateExamTicketCommand(
            officer.Id, UserRole.ExaminationOfficer, assigned.Value.Id, firstShift.Id, 1), default);
        denied.IsSuccess.Should().BeFalse();
        (await context.StudentExamTickets.SingleAsync()).ExamCode.Should().Be(transferred.Value.ExamCode);
    }

    private sealed class FixedTimeProvider(DateTime nowUtc) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(nowUtc);
    }

    private sealed class SequenceRandomGenerator(params int[] values) : IOfficialExamRandomGenerator
    {
        private int _index;

        public int NextInt32(int toExclusive)
        {
            var value = values[_index++];
            if (value >= toExclusive)
                throw new InvalidOperationException("Giá trị test nằm ngoài giới hạn bộ sinh số.");
            return value;
        }
    }
}
