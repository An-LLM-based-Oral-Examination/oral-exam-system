using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.Auth;
using OralExamination.Application.Features.Auth.Commands.CreateGoogleLoginChallenge;
using OralExamination.Application.Features.Auth.Queries.GetCurrentUser;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Auth;

public sealed class AuthMissingHandlerTests
{
    [Fact]
    public async Task CreateGoogleLoginChallenge_ReturnsIssuedNonceAndConfiguredLifetime()
    {
        var handler = new CreateGoogleLoginChallengeCommandHandler(new AuthTestNonceStore());

        var result = await handler.Handle(new CreateGoogleLoginChallengeCommand(), CancellationToken.None);

        result.Nonce.Should().Be(AuthTestNonceStore.Value);
        result.ExpiresIn.Should().Be(GoogleLoginRules.NonceLifetimeSeconds);
    }

    [Fact]
    public async Task CreateGoogleLoginChallenge_WhenCancelled_ThrowsBeforeIssuingNonce()
    {
        var handler = new CreateGoogleLoginChallengeCommandHandler(new AuthTestNonceStore());
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();

        var act = () => handler.Handle(new CreateGoogleLoginChallengeCommand(), cancellation.Token);

        await act.Should().ThrowAsync<OperationCanceledException>();
    }

    [Fact]
    public async Task GetCurrentUser_ActiveUser_ReturnsProjectedIdentity()
    {
        await using var context = CreateDbContext();
        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = "student@fpt.edu.vn",
            Username = "studentse180001",
            FullName = "Student One",
            StudentCode = "SE180001",
            Role = UserRole.Student,
            IsActive = true,
            MustChangePassword = true
        };
        context.Users.Add(user);
        await context.SaveChangesAsync();

        var result = await new GetCurrentUserQueryHandler(context)
            .Handle(new GetCurrentUserQuery(user.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().BeEquivalentTo(new
        {
            user.Id,
            user.Email,
            user.Username,
            user.FullName,
            user.StudentCode,
            user.Role,
            user.IsActive,
            user.MustChangePassword
        });
    }

    [Fact]
    public async Task GetCurrentUser_MissingUser_ReturnsAccountNotFound()
    {
        await using var context = CreateDbContext();

        var result = await new GetCurrentUserQueryHandler(context)
            .Handle(new GetCurrentUserQuery(Guid.NewGuid()), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(AuthErrors.AccountNotFound);
    }

    [Fact]
    public async Task GetCurrentUser_InactiveUser_ReturnsAccountLocked()
    {
        await using var context = CreateDbContext();
        var user = new User
        {
            Id = Guid.NewGuid(), Email = "locked@fpt.edu.vn", FullName = "Locked User",
            Role = UserRole.Student, IsActive = false
        };
        context.Users.Add(user);
        await context.SaveChangesAsync();

        var result = await new GetCurrentUserQueryHandler(context)
            .Handle(new GetCurrentUserQuery(user.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(AuthErrors.AccountLocked);
    }

    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }
}
