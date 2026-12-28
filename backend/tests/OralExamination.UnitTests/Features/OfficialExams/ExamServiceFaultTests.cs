using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.API.Middlewares;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class ExamServiceFaultTests
{
    [Theory]
    [InlineData("OfficialExamKiosk", "CompleteSection", 503, true, true)]
    [InlineData("OfficialExamKiosk", "SaveWritingDraft", 503, true, true)]
    [InlineData("OfficialExamSubmissions", "RequestNextFollowUp", 503, true, true)]
    [InlineData("OfficialExamSubmissions", "SealAudio", 503, true, true)]
    [InlineData("OfficialExamSubmissions", "Submit", 503, true, true)]
    [InlineData("OfficialExamSubmissions", "CreateAudioUploadAuthorization", 503, true, true)]
    [InlineData("OfficialExamKiosk", "CompleteSection", 500, true, false)]
    [InlineData("OfficialExamKiosk", "CompleteSection", 503, false, false)]
    [InlineData("OfficialExamKiosk", "Heartbeat", 503, true, false)]
    public async Task OnlyBoundBlockingOperationsCanSupplyEvidence(string controller, string action, int status, bool bound, bool expected)
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var services = new ServiceCollection()
            .AddScoped<IApplicationDbContext>(_ => new OralExamDbContext(options)).BuildServiceProvider();
        await using var db = new OralExamDbContext(options);
        const string token = "test-session-1234567890-1234567890";
        var ticket = new StudentExamTicket
        {
            StudentId = Guid.NewGuid(), Status = ExamTicketStatus.InProgress, ResumeState = "ACTIVE",
            ExamStartedAt = DateTime.UtcNow.AddMinutes(-1), ExamDeadlineUtc = DateTime.UtcNow.AddMinutes(1),
            DeviceId = "BYOD-SERVICE-TEST-0001", DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token)
        };
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();
        var http = new DefaultHttpContext
        {
            RequestServices = services,
            User = new ClaimsPrincipal(new ClaimsIdentity(new[]
            {
                new Claim("sub", ticket.StudentId.ToString()), new Claim(ClaimTypes.Role, "student")
            }, "test"))
        };
        http.SetEndpoint(new Endpoint(null, new EndpointMetadataCollection(
            new ControllerActionDescriptor { ControllerName = controller, ActionName = action }), "test"));
        http.Request.RouteValues["ticketId"] = ticket.Id;
        http.Request.Headers[OfficialExamDeviceGuard.DeviceIdHeaderName] = ticket.DeviceId;
        http.Request.Headers[OfficialExamDeviceGuard.SessionTokenHeaderName] = bound ? token : "invalid";
        var middleware = new ExamServiceFaultMiddleware(ctx =>
        {
            ctx.Response.StatusCode = status;
            return Task.CompletedTask;
        }, NullLogger<ExamServiceFaultMiddleware>.Instance);
        await middleware.InvokeAsync(http);
        Assert.Equal(expected, await db.AuditLogs.AnyAsync(l => l.Action == "SERVICE_FAILURE" &&
            l.EntityName == "ExamSystemFault" && l.EntityId == ticket.Id && l.UserId == ticket.StudentId));
        status = 200;
        await middleware.InvokeAsync(http);
        await middleware.InvokeAsync(http);
        Assert.Equal(expected ? 1 : 0, await db.AuditLogs.CountAsync(l => l.Action == "SERVICE_RECOVERED"));
    }
}
