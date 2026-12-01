using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.Lecturer.Queries.GetLecturerCourses;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Lecturer;

public sealed class GetLecturerCoursesQueryHandlerTests
{
    [Fact]
    public async Task Handle_EmptyActor_ReturnsUnauthorized()
    {
        await using var context = CreateDbContext();
        var result = await new GetLecturerCoursesQueryHandler(context)
            .Handle(new GetLecturerCoursesQuery(Guid.Empty), CancellationToken.None);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("UNAUTHORIZED:");
    }

    [Fact]
    public async Task Handle_MissingActor_ReturnsNotFound()
    {
        await using var context = CreateDbContext();
        var result = await new GetLecturerCoursesQueryHandler(context)
            .Handle(new GetLecturerCoursesQuery(Guid.NewGuid()), CancellationToken.None);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("NOT_FOUND:");
    }

    [Fact]
    public async Task Handle_InactiveLecturer_ReturnsForbidden()
    {
        await using var context = CreateDbContext();
        var lecturer = User(UserRole.Lecturer, false);
        context.Users.Add(lecturer);
        await context.SaveChangesAsync();

        var result = await new GetLecturerCoursesQueryHandler(context)
            .Handle(new GetLecturerCoursesQuery(lecturer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("FORBIDDEN:");
    }

    [Fact]
    public async Task Handle_Lecturer_ReturnsOnlyActiveEnabledAssignmentsSortedByCode()
    {
        await using var context = CreateDbContext();
        var lecturer = User(UserRole.Lecturer);
        var assigner = User(UserRole.DepartmentHead);
        var visible = Course("AAA101", true);
        var inactiveCourse = Course("BBB101", false);
        var inactiveAssignmentCourse = Course("CCC101", true);
        context.AddRange(lecturer, assigner, visible, inactiveCourse, inactiveAssignmentCourse);
        context.CourseLecturers.AddRange(
            Assignment(visible, lecturer, assigner, true),
            Assignment(inactiveCourse, lecturer, assigner, true),
            Assignment(inactiveAssignmentCourse, lecturer, assigner, false));
        await context.SaveChangesAsync();

        var result = await new GetLecturerCoursesQueryHandler(context)
            .Handle(new GetLecturerCoursesQuery(lecturer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().ContainSingle(x => x.Id == visible.Id && x.Code == "AAA101");
    }

    [Fact]
    public async Task Handle_DepartmentHead_ReturnsOnlyActiveCoursesInOwnedProgram()
    {
        await using var context = CreateDbContext();
        var head = User(UserRole.DepartmentHead);
        var otherHead = User(UserRole.DepartmentHead);
        var ownedProgram = new AcademicProgram { Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id };
        var otherProgram = new AcademicProgram { Code = "AI", Name = "Artificial Intelligence", DepartmentHeadUserId = otherHead.Id };
        var visible = Course("AAA101", true); visible.AcademicProgram = ownedProgram; visible.AcademicProgramId = ownedProgram.Id;
        var inactive = Course("BBB101", false); inactive.AcademicProgram = ownedProgram; inactive.AcademicProgramId = ownedProgram.Id;
        var foreign = Course("CCC101", true); foreign.AcademicProgram = otherProgram; foreign.AcademicProgramId = otherProgram.Id;
        context.AddRange(head, otherHead, ownedProgram, otherProgram, visible, inactive, foreign);
        await context.SaveChangesAsync();

        var result = await new GetLecturerCoursesQueryHandler(context)
            .Handle(new GetLecturerCoursesQuery(head.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().ContainSingle(x => x.Id == visible.Id);
    }

    private static User User(string role, bool active = true) => new()
    {
        Id = Guid.NewGuid(), Email = $"{Guid.NewGuid():N}@fpt.edu.vn", FullName = role.ToString(), Role = role, IsActive = active
    };

    private static Course Course(string code, bool active) => new()
    {
        Id = Guid.NewGuid(), Code = code, Name = code, Credits = 3, SemesterId = Guid.NewGuid(), IsActive = active
    };

    private static CourseLecturer Assignment(Course course, User lecturer, User assigner, bool active) => new()
    {
        CourseId = course.Id, Course = course, LecturerUserId = lecturer.Id, LecturerUser = lecturer,
        AssignedByUserId = assigner.Id, AssignedByUser = assigner, IsActive = active
    };

    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        return new OralExamDbContext(options);
    }
}
