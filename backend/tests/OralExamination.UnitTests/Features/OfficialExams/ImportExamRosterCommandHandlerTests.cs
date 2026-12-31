using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class ImportExamRosterCommandHandlerTests
{
    private static OralExamDbContext CreateContext() => new(new DbContextOptionsBuilder<OralExamDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options);

    private static async Task<(User Officer, RealExamSessionShift Shift)> SeedAsync(
        OralExamDbContext context, int handedOverSetCount)
    {
        var officer = new User { Email = "officer@import.test", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Code = "IMP101", Name = "Import test course", Semester = semester };
        var structure = new ExamStructure { Course = course, Name = "Import structure", TotalQuestions = 1, CreatedBy = officer.Id };
        var session = new OfficialExamSession { Course = course, Semester = semester, ExamStructure = structure, Title = "Import session", ExamDate = new DateOnly(2026, 11, 15) };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Import shift", RoomLab = "L-101", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2) };
        context.AddRange(officer, semester, shift);

        for (var index = 0; index < handedOverSetCount; index++)
        {
            var examSet = new ExamSet
            {
                Course = course,
                Structure = structure,
                SetCode = $"HANDOVER-{index + 1}",
                Status = ExamSetStatus.Official,
                IsActive = true
            };
            context.ExamSets.Add(examSet);
            context.OfficialExamSessionSets.Add(new OfficialExamSessionSet
            {
                Session = session,
                Semester = semester,
                Course = course,
                ExamSet = examSet,
                Structure = structure,
                SourceType = SessionSetSourceType.FromBank,
                HandedOverBy = officer.Id,
                HandedOverAt = DateTime.UtcNow.AddMinutes(-index)
            });
        }
        await context.SaveChangesAsync();
        return (officer, shift);
    }

    private static async Task AddStudentsAsync(OralExamDbContext context, params string[] codes)
    {
        context.Users.AddRange(codes.Select((code, index) => new User
        {
            Email = $"{code.ToLowerInvariant()}@student.test",
            FullName = $"Student {index + 1}",
            StudentCode = code,
            Role = UserRole.Student,
            IsActive = true
        }));
        await context.SaveChangesAsync();
    }

    [Theory]
    [InlineData(ExamDistributionModes.SharedPerShift, 2)]
    [InlineData(ExamDistributionModes.UniquePerStudent, 3)]
    [InlineData(ExamDistributionModes.Legacy, 2)]
    public async Task Commit_RespectsOriginalSlotAndRoomPolicy(string mode, int paperCount)
    {
        await using var db = CreateContext();
        var (officer, first) = await SeedAsync(db, paperCount);
        first.Session.ExamDistributionMode = mode;
        var sibling = new RealExamSessionShift
        {
            Session = first.Session, ShiftName = "A", RoomLab = "L-102",
            StartTime = first.StartTime, EndTime = first.EndTime.AddMinutes(10),
            OriginalStartTime = first.StartTime, OriginalEndTime = first.EndTime
        };
        var later = new RealExamSessionShift
        {
            Session = first.Session, ShiftName = "B", RoomLab = "L-103",
            StartTime = first.StartTime.AddHours(3), EndTime = first.EndTime.AddHours(3)
        };
        db.AddRange(sibling, later);
        await AddStudentsAsync(db, "SE100001", "SE100002", "SE100003", "SE100004", "SE100005");

        async Task<bool> Commit(Guid room, params string[] students)
        {
            var rows = students.Select((student, i) => new BulkExamTicketImportRow(
                i + 2, student, i + 1, $"10.0.0.{i + 1}")).ToArray();
            var result = await new CommitExamRosterImportCommandHandler(db)
                .Handle(new CommitExamRosterImportCommand(officer.Id, room, rows), default);
            return result.IsSuccess;
        }

        (await Commit(first.Id, "SE100001", "SE100002")).Should().BeTrue();
        (await Commit(sibling.Id, "SE100003")).Should().BeTrue();
        (await Commit(later.Id, "SE100004")).Should().BeTrue();
        var tickets = await db.StudentExamTickets.AsNoTracking().ToListAsync();
        var assigned = tickets.Where(t => t.ShiftId == first.Id).Select(t => t.SessionSetId).Distinct().ToList();
        assigned.Should().HaveCount(mode == ExamDistributionModes.SharedPerShift ? 1 : 2);
        assigned.Should().Contain(tickets.Single(t => t.ShiftId == sibling.Id).SessionSetId);
        var last = tickets.Single(t => t.ShiftId == later.Id).SessionSetId;
        if (mode == ExamDistributionModes.Legacy)
            assigned.Should().Contain(last);
        else
            assigned.Should().NotContain(last);
    }

    [Fact]
    public async Task Preview_WhenHandedOverSetsAreInsufficient_ReportsWholeBatchConflict()
    {
        await using var context = CreateContext();
        var (officer, shift) = await SeedAsync(context, handedOverSetCount: 1);
        await AddStudentsAsync(context, "SE100001", "SE100002");
        var rows = new[]
        {
            new BulkExamTicketImportRow(2, "SE100001", 1, "10.0.0.1"),
            new BulkExamTicketImportRow(3, "SE100002", 2, "10.0.0.2")
        };

        var result = await new PreviewExamRosterImportQueryHandler(context)
            .Handle(new PreviewExamRosterImportQuery(officer.Id, shift.Id, rows), default);

        result.IsSuccess.Should().BeTrue();
        result.Value.CanCommit.Should().BeFalse();
        result.Value.Issues.Should().ContainSingle(issue => issue.Message.Contains("Thiếu bộ đề HANDED_OVER"));

        var commit = await new CommitExamRosterImportCommandHandler(context)
            .Handle(new CommitExamRosterImportCommand(officer.Id, shift.Id, rows), default);
        commit.IsSuccess.Should().BeFalse();
        (await context.StudentExamTickets.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Commit_WhenPreviewIsValid_CreatesEveryTicketWithDistinctHandedOverSetsAndAudit()
    {
        await using var context = CreateContext();
        var (officer, shift) = await SeedAsync(context, handedOverSetCount: 2);
        await AddStudentsAsync(context, "SE100001", "SE100002");
        var rows = new[]
        {
            new BulkExamTicketImportRow(2, "SE100001", 1, "10.0.0.1"),
            new BulkExamTicketImportRow(3, "SE100002", 2, "10.0.0.2")
        };

        var result = await new CommitExamRosterImportCommandHandler(context)
            .Handle(new CommitExamRosterImportCommand(officer.Id, shift.Id, rows), default);

        result.IsSuccess.Should().BeTrue();
        result.Value.CreatedTicketCount.Should().Be(2);
        var createdTickets = await context.StudentExamTickets.Where(ticket => ticket.ShiftId == shift.Id).ToListAsync();
        createdTickets.Select(ticket => ticket.SessionSetId).Should().OnlyHaveUniqueItems().And.NotContainNulls();
        var assignedSessionSetIds = createdTickets.Select(ticket => ticket.SessionSetId!.Value).ToList();
        var assignedSessionSets = await context.OfficialExamSessionSets
            .Include(ss => ss.ExamSet)
            .Where(ss => assignedSessionSetIds.Contains(ss.Id))
            .ToListAsync();
        assignedSessionSets.Should().HaveCount(2);
        assignedSessionSets.Should().OnlyContain(ss => ss.SessionId == shift.SessionId && ss.RevokedAt == null && ss.ExamSet.Status == ExamSetStatus.Official);
        (await context.ExamSets.Where(set => result.Value.Tickets.Select(ticket => ticket.ExamSetId).Contains(set.Id))
            .Select(set => set.Status).ToListAsync()).Should().OnlyContain(status => status == ExamSetStatus.Official);
        (await context.AuditLogs.CountAsync(log => log.Action == "BULK_EXAM_TICKETS_IMPORTED" && log.EntityId == shift.Id)).Should().Be(1);
    }

    [Fact]
    public async Task Preview_ResolvesFullNameFromStudentCodeWithoutRequiringItInFile()
    {
        await using var context = CreateContext();
        var (officer, shift) = await SeedAsync(context, handedOverSetCount: 1);
        await AddStudentsAsync(context, "SE100001");

        var preview = await new PreviewExamRosterImportQueryHandler(context).Handle(
            new PreviewExamRosterImportQuery(officer.Id, shift.Id,
                [new BulkExamTicketImportRow(2, "SE100001", 1, "10.0.0.1")]), default);

        preview.IsSuccess.Should().BeTrue();
        preview.Value.Rows.Should().ContainSingle();
        preview.Value.Rows![0].StudentCode.Should().Be("SE100001");
        preview.Value.Rows[0].FullName.Should().Be("Student 1");
        preview.Value.Rows[0].IsValid.Should().BeTrue();
    }

    [Fact]
    public async Task Preview_WhenSeatOrBatchExceedsConfiguredCapacity_RejectsWholeImport()
    {
        await using var context = CreateContext();
        var (officer, shift) = await SeedAsync(context, handedOverSetCount: 2);
        shift.MaxSeats = 1;
        await AddStudentsAsync(context, "SE100001", "SE100002");
        var rows = new[]
        {
            new BulkExamTicketImportRow(2, "SE100001", 1, "10.0.0.1"),
            new BulkExamTicketImportRow(3, "SE100002", 2, "10.0.0.2")
        };

        var preview = await new PreviewExamRosterImportQueryHandler(context)
            .Handle(new PreviewExamRosterImportQuery(officer.Id, shift.Id, rows), default);

        preview.IsSuccess.Should().BeTrue();
        preview.Value.CanCommit.Should().BeFalse();
        preview.Value.Issues.Should().Contain(issue => issue.SourceRow == 3 && issue.Message.Contains("1 đến 1"));
        preview.Value.Issues.Should().Contain(issue => issue.SourceRow == null && issue.Message.Contains("vượt sức chứa"));
        (await context.StudentExamTickets.CountAsync()).Should().Be(0);
    }
}
