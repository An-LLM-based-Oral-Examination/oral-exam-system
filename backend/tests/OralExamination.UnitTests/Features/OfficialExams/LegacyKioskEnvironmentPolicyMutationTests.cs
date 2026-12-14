using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.KioskEnvironmentPolicy;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class LegacyKioskEnvironmentPolicyMutationTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Update_AcquiresShiftLockBeforeReadingStateChangedByConcurrentActor(bool deviceBound)
    {
        await using var context = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var officer = new User { Email = "policy@test.local", FullName = "Officer",
            Role = UserRole.ExaminationOfficer, IsActive = true };
        var shift = new RealExamSessionShift { ShiftName = "Policy test", RoomLab = "Lab",
            StartTime = DateTime.UtcNow.AddDays(1) };
        var ticket = new StudentExamTicket { ShiftId = shift.Id, StudentId = Guid.NewGuid() };
        context.Users.Add(officer);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        var guardedContext = new Mock<IApplicationDbContext>(MockBehavior.Strict);
        guardedContext.SetupGet(db => db.Users).Returns(context.Users);
        guardedContext.SetupGet(db => db.RealExamSessionShifts).Returns(context.RealExamSessionShifts);
        guardedContext.SetupGet(db => db.StudentExamTickets).Returns(context.StudentExamTickets);
        guardedContext.SetupGet(db => db.ExamQuestionSubmissions).Returns(context.ExamQuestionSubmissions);
        guardedContext.SetupGet(db => db.ExamAntiCheatLogs).Returns(context.ExamAntiCheatLogs);
        guardedContext.SetupGet(db => db.AuditLogs).Returns(context.AuditLogs);
        guardedContext.Setup(db => db.ExecuteShiftMutationAsync(
                shift.Id, true,
                It.IsAny<Func<CancellationToken, Task<Result<KioskEnvironmentPolicyResponse>>>>(),
                It.IsAny<CancellationToken>()))
            .Returns(async (Guid _, bool _, Func<CancellationToken, Task<Result<KioskEnvironmentPolicyResponse>>> mutation,
                CancellationToken ct) =>
            {
                // Model another actor committing while this request waits for the shift lock.
                if (deviceBound) ticket.DeviceId = "bound-before-policy-lock";
                else shift.IsExamPublished = true;
                await context.SaveChangesAsync(ct);
                return await mutation(ct);
            });

        var result = await new UpdateKioskEnvironmentPolicyCommandHandler(guardedContext.Object).Handle(
            new(officer.Id, shift.Id, true, null), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(deviceBound ? ShiftMutationErrors.HasUsedTickets : ShiftMutationErrors.Published);
        shift.AllowMultipleDisplays.Should().BeFalse();
        (await context.AuditLogs.CountAsync()).Should().Be(0);
        guardedContext.Verify(db => db.ExecuteShiftMutationAsync(
            shift.Id, true, It.IsAny<Func<CancellationToken, Task<Result<KioskEnvironmentPolicyResponse>>>>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Theory]
    [InlineData("published")]
    [InlineData("used")]
    public async Task Controller_MutationConflict_Returns409WithWorkflowCode(string scenario)
    {
        var error = scenario == "published" ? ShiftMutationErrors.Published : ShiftMutationErrors.HasUsedTickets;
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<UpdateKioskEnvironmentPolicyCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<KioskEnvironmentPolicyResponse>.Failure(error));
        var controller = new OfficialExamsController(sender.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext() }
        };

        var response = await controller.UpdateKioskEnvironmentPolicy(Guid.NewGuid(), new() { AllowMultipleDisplays = true });

        var objectResult = response.Should().BeOfType<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(409);
        objectResult.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["code"]
            .Should().Be(scenario == "published" ? "SHIFT_EXAM_PUBLISHED" : "SHIFT_HAS_USED_TICKETS");
    }
}
