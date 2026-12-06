using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Appeals.Handlers;

public sealed class GetAppealEvidenceQueryHandlerTests
{
    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }

    [Fact]
    public async Task Handle_Should_Reject_Missing_Actor_Identity()
    {
        await using var context = CreateDbContext();
        var handler = new GetAppealEvidenceQueryHandler(context);

        var result = await handler.Handle(
            new GetAppealEvidenceQuery(Guid.NewGuid(), Guid.Empty),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("FORBIDDEN:");
    }

    [Fact]
    public async Task Handle_Should_Return_Not_Found_When_Appeal_Does_Not_Exist()
    {
        await using var context = CreateDbContext();
        var officer = new User
        {
            Id = Guid.NewGuid(),
            Email = "appeal.evidence.officer@fpt.edu.vn",
            FullName = "Appeal Evidence Officer",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };
        context.Users.Add(officer);
        await context.SaveChangesAsync();
        var handler = new GetAppealEvidenceQueryHandler(context);

        var result = await handler.Handle(
            new GetAppealEvidenceQuery(Guid.NewGuid(), officer.Id),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("NOT_FOUND:");
    }
}
