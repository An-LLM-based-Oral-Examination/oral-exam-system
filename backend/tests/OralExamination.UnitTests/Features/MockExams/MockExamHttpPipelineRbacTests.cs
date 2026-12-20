using System;
using System.Collections.Generic;
using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Moq;
using OralExamination.API.Configuration;
using OralExamination.Application;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.Commands;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamQuota;
using OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;
using OralExamination.Domain.Entities;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.MockExams;

public sealed class MockExamHttpPipelineRbacTests : IDisposable
{
    private const string SigningKey = "SuperSecretKeyForMockRbacPipelineMustBeAtLeast32BytesLong!";
    private const string Issuer = "OralExamMockTestIssuer";
    private const string Audience = "OralExamMockTestAudience";
    private readonly TestServer _server;
    private readonly HttpClient _client;
    private readonly Guid _courseId = Guid.NewGuid();
    private readonly Guid _sessionId = Guid.NewGuid();
    private readonly Dictionary<string, User> _users = new();

    public MockExamHttpPipelineRbacTests()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Authentication:JwtSigningKey"] = SigningKey,
            ["Authentication:JwtIssuer"] = Issuer,
            ["Authentication:JwtAudience"] = Audience,
            ["Authentication:AccessTokenMinutes"] = "60"
        }).Build();
        var dbName = Guid.NewGuid().ToString();
        var builder = new WebHostBuilder()
            .ConfigureAppConfiguration((_, config) => config.AddConfiguration(configuration))
            .ConfigureServices((ctx, services) =>
            {
                services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
                services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
                services.AddApplication();
                services.AddOralExamAuthentication(ctx.Configuration);
                services.AddSingleton(new Mock<IGradingQueueChannel>().Object);
                services.AddControllers().AddApplicationPart(typeof(MockExamsController).Assembly);
                services.AddRouting();
            })
            .Configure(app =>
            {
                app.UseRouting();
                app.UseAuthentication();
                app.UseAuthorization();
                app.UseEndpoints(endpoints => endpoints.MapControllers());
            });
        _server = new TestServer(builder);
        _client = _server.CreateClient();

        using var scope = _server.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        foreach (var role in new[] { "student", "lecturer", "department_head", "admin", "proctor", "examination_officer" })
        {
            var user = new User
            {
                Email = role + "@fpt.edu.vn", FullName = role, Role = role, IsActive = true, AuthVersion = 1
            };
            _users.Add(role, user);
            db.Users.Add(user);
        }
        db.SaveChanges();
    }

    private string JwtFor(string role)
    {
        var user = _users[role];
        var token = new JwtSecurityTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(new[]
            {
                new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
                new Claim(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
                new Claim(ClaimTypes.Email, user.Email),
                new Claim(ClaimTypes.Name, user.FullName),
                new Claim(ClaimTypes.Role, role),
                new Claim("role", role),
                new Claim("auth_version", user.AuthVersion.ToString())
            }),
            Expires = DateTime.UtcNow.AddMinutes(30),
            Issuer = Issuer,
            Audience = Audience,
            SigningCredentials = new SigningCredentials(
                new SymmetricSecurityKey(Encoding.UTF8.GetBytes(SigningKey)), SecurityAlgorithms.HmacSha256Signature)
        });
        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    private async Task<HttpStatusCode> SendAsync(string method, string route, string? role)
    {
        using var request = new HttpRequestMessage(new HttpMethod(method), route);
        if (route.EndsWith("/answers", StringComparison.Ordinal))
            request.Content = new MultipartFormDataContent();
        else if (method == "POST")
            request.Content = new StringContent("{\"courseId\":\"" + _courseId + "\"}", Encoding.UTF8, "application/json");
        if (role is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", JwtFor(role));
        using var response = await _client.SendAsync(request);
        return response.StatusCode;
    }

    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData("lecturer", HttpStatusCode.Forbidden)]
    [InlineData("department_head", HttpStatusCode.Forbidden)]
    [InlineData("admin", HttpStatusCode.Forbidden)]
    [InlineData("proctor", HttpStatusCode.Forbidden)]
    [InlineData("examination_officer", HttpStatusCode.Forbidden)]
    public async Task ExamActions_EnforceStudentRoleInRealPipeline(string? role, HttpStatusCode expected)
    {
        var routes = new (string Method, string Route)[]
        {
            ("POST", "/api/v1/mock-exams/sessions"),
            ("POST", $"/api/v1/mock-exams/sessions/{_sessionId}/answers"),
            ("POST", $"/api/v1/mock-exams/sessions/{_sessionId}/submit"),
            ("POST", $"/api/v1/mock-exams/sessions/{_sessionId}/pause"),
            ("POST", $"/api/v1/mock-exams/sessions/{_sessionId}/resume"),
            ("GET", "/api/v1/mock-exams/history"),
            ("GET", $"/api/v1/mock-exams/history/{_sessionId}")
        };
        foreach (var (method, route) in routes)
        {
            (await SendAsync(method, route, role)).Should().Be(expected, $"{method} {route} với role {role ?? "anonymous"}");
        }
    }

    [Fact(DisplayName = "MF-02 HTTP-02: MockExamsController bảo toàn errorCode đặc hiệu (QUOTA_EXCEEDED, VOICE_FIRST_GATE, SESSION_EXPIRED) sau ApiProblems.Enrich")]
    public async Task MockExamsController_PreservesSpecificErrorCodes_AcrossProblemDetailsPipeline()
    {
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<StartMockExamCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<StartMockExamResponse>.Failure("QUOTA_EXCEEDED: Bạn đã dùng hết lượt thi thử trong ngày."));
        senderMock.Setup(s => s.Send(It.IsAny<SubmitMockExamAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitMockExamAnswerResponse>.Failure("VOICE_FIRST_GATE: Bắt buộc ghi âm qua microphone trước khi hiệu đính."));
        senderMock.Setup(s => s.Send(It.IsAny<PauseMockExamSessionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<int>.Failure("SESSION_EXPIRED: Ca thi đã hết thời gian làm bài."));
        senderMock.Setup(s => s.Send(It.IsAny<ResumeMockExamSessionQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<ResumeMockExamResponse>.Failure("SESSION_EXPIRED: Ca thi đã hết thời gian làm bài."));

        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Authentication:JwtSigningKey"] = SigningKey,
            ["Authentication:JwtIssuer"] = Issuer,
            ["Authentication:JwtAudience"] = Audience,
            ["Authentication:AccessTokenMinutes"] = "60"
        }).Build();

        var isolatedDbName = Guid.NewGuid().ToString();
        using var server = new TestServer(new WebHostBuilder()
            .ConfigureAppConfiguration((_, config) => config.AddConfiguration(configuration))
            .ConfigureServices((ctx, services) =>
            {
                services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(isolatedDbName));
                services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
                services.AddOralExamAuthentication(ctx.Configuration);
                services.AddAuthorization();
                services.AddApiErrorContracts();
                services.AddSingleton(senderMock.Object);
                services.AddControllers().AddApplicationPart(typeof(MockExamsController).Assembly);
                services.AddRouting();
            })
            .Configure(app =>
            {
                app.UseRouting();
                app.UseApiErrorContracts();
                app.UseAuthentication();
                app.UseAuthorization();
                app.UseEndpoints(endpoints => endpoints.MapControllers());
            }));
        using (var scope = server.Services.CreateScope())
        {
            var isolatedDb = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var student = _users["student"];
            isolatedDb.Users.Add(new User
            {
                Id = student.Id,
                Email = student.Email,
                FullName = student.FullName,
                Role = student.Role,
                IsActive = student.IsActive,
                AuthVersion = student.AuthVersion
            });
            isolatedDb.SaveChanges();
        }
        using var client = server.CreateClient();
        var jwt = JwtFor("student");

        using var startReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/mock-exams/sessions")
        {
            Content = new StringContent("{\"courseId\":\"" + _courseId + "\",\"hasFollowUp\":false}", Encoding.UTF8, "application/json")
        };
        startReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        using var startRes = await client.SendAsync(startReq);
        startRes.StatusCode.Should().Be(HttpStatusCode.TooManyRequests);
        using var startJson = JsonDocument.Parse(await startRes.Content.ReadAsStringAsync());
        startJson.RootElement.GetProperty("errorCode").GetString().Should().Be("QUOTA_EXCEEDED");
        startJson.RootElement.GetProperty("detail").GetString().Should().Be("Bạn đã dùng hết lượt thi thử trong ngày.");

        using var answerForm = new MultipartFormDataContent();
        answerForm.Add(new StringContent(Guid.NewGuid().ToString()), "QuestionId");
        answerForm.Add(new StringContent("Clean Architecture"), "Transcript");
        using var answerReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/mock-exams/sessions/{_sessionId}/answers")
        {
            Content = answerForm
        };
        answerReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        using var answerRes = await client.SendAsync(answerReq);
        answerRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        using var answerJson = JsonDocument.Parse(await answerRes.Content.ReadAsStringAsync());
        answerJson.RootElement.GetProperty("errorCode").GetString().Should().Be("VOICE_FIRST_GATE");
        answerJson.RootElement.GetProperty("detail").GetString().Should().NotStartWith("VOICE_FIRST_GATE:");

        using var pauseReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/mock-exams/sessions/{_sessionId}/pause");
        pauseReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        using var pauseRes = await client.SendAsync(pauseReq);
        pauseRes.StatusCode.Should().Be(HttpStatusCode.Gone);
        using var pauseJson = JsonDocument.Parse(await pauseRes.Content.ReadAsStringAsync());
        pauseJson.RootElement.GetProperty("errorCode").GetString().Should().Be("SESSION_EXPIRED");
        pauseJson.RootElement.GetProperty("detail").GetString().Should().NotStartWith("SESSION_EXPIRED:");

        using var resumeReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/mock-exams/sessions/{_sessionId}/resume");
        resumeReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        using var resumeRes = await client.SendAsync(resumeReq);
        resumeRes.StatusCode.Should().Be(HttpStatusCode.Gone);
        using var resumeJson = JsonDocument.Parse(await resumeRes.Content.ReadAsStringAsync());
        resumeJson.RootElement.GetProperty("errorCode").GetString().Should().Be("SESSION_EXPIRED");
        resumeJson.RootElement.GetProperty("detail").GetString().Should().NotStartWith("SESSION_EXPIRED:");
    }

    [Fact(DisplayName = "MF-02 HTTP-03: GetQuota & Mf03ProblemHelper bảo toàn errorCode đặc hiệu qua dấu gạch ngang/em-dash và cắt sạch khoảng trắng đầu")]
    public async Task MockExamsController_GetQuota_AndMf03ProblemHelper_PreserveSpecificErrorCodesAndTrimDelimiters()
    {
        Mf03ProblemHelper.ExtractSpecificErrorCode("VOICE_FIRST_GATE — Bắt buộc ghi âm.").Should().Be("VOICE_FIRST_GATE");
        Mf03ProblemHelper.ExtractSpecificErrorCode("CONFLICT: TICKET_ALREADY_LOCKED - Vé đã khóa.").Should().Be("TICKET_ALREADY_LOCKED");
        Mf03ProblemHelper.ExtractSpecificErrorCode("QUOTA_EXCEEDED – Hết lượt thi.").Should().Be("QUOTA_EXCEEDED");
        Mf03ProblemHelper.ExtractSpecificErrorCode("FORBIDDEN: Không có quyền.").Should().BeNull();
        var (parsedDetail, parsedCode) = Mf03ProblemHelper.ParseError("UNPROCESSABLE:SUB_ITEMS_COUNT_OUT_OF_RANGE: DE-01: test");
        parsedCode.Should().Be("SUB_ITEMS_COUNT_OUT_OF_RANGE");
        parsedDetail.Should().Be("DE-01: test");

        var senderMock = new Mock<ISender>();
        senderMock.SetupSequence(s => s.Send(It.IsAny<GetMockExamQuotaQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<MockExamQuotaDto>.Failure("FORBIDDEN: Bạn chưa tham gia lớp học phần này."))
            .ReturnsAsync(Result<MockExamQuotaDto>.Failure("NOT_FOUND: COURSE_DISABLED — Môn học đã khóa hoặc không tồn tại."))
            .ReturnsAsync(Result<MockExamQuotaDto>.Failure("QUOTA_LOOKUP_UNAVAILABLE — Không thể tra cứu hạn ngạch lúc này."));

        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Authentication:JwtSigningKey"] = SigningKey,
            ["Authentication:JwtIssuer"] = Issuer,
            ["Authentication:JwtAudience"] = Audience,
            ["Authentication:AccessTokenMinutes"] = "60"
        }).Build();

        var isolatedDbName = Guid.NewGuid().ToString();
        using var server = new TestServer(new WebHostBuilder()
            .ConfigureAppConfiguration((_, config) => config.AddConfiguration(configuration))
            .ConfigureServices((ctx, services) =>
            {
                services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(isolatedDbName));
                services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
                services.AddOralExamAuthentication(ctx.Configuration);
                services.AddAuthorization();
                services.AddApiErrorContracts();
                services.AddSingleton(senderMock.Object);
                services.AddControllers().AddApplicationPart(typeof(MockExamsController).Assembly);
                services.AddRouting();
            })
            .Configure(app =>
            {
                app.UseRouting();
                app.UseApiErrorContracts();
                app.UseAuthentication();
                app.UseAuthorization();
                app.UseEndpoints(endpoints => endpoints.MapControllers());
            }));
        using (var scope = server.Services.CreateScope())
        {
            var isolatedDb = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var student = _users["student"];
            isolatedDb.Users.Add(new User
            {
                Id = student.Id,
                Email = student.Email,
                FullName = student.FullName,
                Role = student.Role,
                IsActive = student.IsActive,
                AuthVersion = student.AuthVersion
            });
            isolatedDb.SaveChanges();
        }
        using var client = server.CreateClient();
        var jwt = JwtFor("student");

        using var forbiddenReq = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/mock-exams/quota?courseId={_courseId}");
        forbiddenReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        using var forbiddenRes = await client.SendAsync(forbiddenReq);
        forbiddenRes.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        using var forbiddenJson = JsonDocument.Parse(await forbiddenRes.Content.ReadAsStringAsync());
        forbiddenJson.RootElement.GetProperty("errorCode").GetString().Should().Be("FORBIDDEN");
        forbiddenJson.RootElement.GetProperty("detail").GetString().Should().Be("Bạn chưa tham gia lớp học phần này.");

        using var notFoundReq = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/mock-exams/quota?courseId={_courseId}");
        notFoundReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        using var notFoundRes = await client.SendAsync(notFoundReq);
        notFoundRes.StatusCode.Should().Be(HttpStatusCode.NotFound);
        using var notFoundJson = JsonDocument.Parse(await notFoundRes.Content.ReadAsStringAsync());
        notFoundJson.RootElement.GetProperty("errorCode").GetString().Should().Be("COURSE_DISABLED");
        notFoundJson.RootElement.GetProperty("detail").GetString().Should().Be("Môn học đã khóa hoặc không tồn tại.");

        using var badReq = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/mock-exams/quota?courseId={_courseId}");
        badReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        using var badRes = await client.SendAsync(badReq);
        badRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        using var badJson = JsonDocument.Parse(await badRes.Content.ReadAsStringAsync());
        badJson.RootElement.GetProperty("errorCode").GetString().Should().Be("QUOTA_LOOKUP_UNAVAILABLE");
        badJson.RootElement.GetProperty("detail").GetString().Should().Be("Không thể tra cứu hạn ngạch lúc này.");
    }

    public void Dispose()
    {
        _client.Dispose();
        _server.Dispose();
    }
}
