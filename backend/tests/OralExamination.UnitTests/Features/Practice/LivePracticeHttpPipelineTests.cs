using System;
using System.Collections.Generic;
using System.IdentityModel.Tokens.Jwt;
using System.IO;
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
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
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
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Practice;

public sealed class LivePracticeHttpPipelineTests : IDisposable
{
    private readonly TestServer _server;
    private readonly HttpClient _client;
    private readonly string _signingKey = "SuperSecretKeyForLivePracticeHttpPipelineMustBeAtLeast32BytesLong!";
    private readonly string _issuer = "OralExamLivePipelineIssuer";
    private readonly string _audience = "OralExamLivePipelineAudience";

    private readonly User _studentUser;
    private readonly User _adminUser;
    private readonly User _lecturerUser;
    private readonly User _deptHeadUser;
    private readonly User _proctorUser;
    private readonly User _officerUser;

    private readonly Guid _courseId = Guid.NewGuid();
    private readonly Guid _sessionId = Guid.NewGuid();

    public LivePracticeHttpPipelineTests()
    {
        var dbName = $"live_http_{Guid.NewGuid():N}";

        _studentUser = new User
        {
            Id = Guid.NewGuid(),
            Email = "student_live@fpt.edu.vn",
            FullName = "Student Live",
            StudentCode = "SE190001",
            Role = UserRole.Student,
            IsActive = true,
            AuthVersion = 1
        };
        _adminUser = new User
        {
            Id = Guid.NewGuid(),
            Email = "admin_live@fpt.edu.vn",
            FullName = "Admin Live",
            Role = UserRole.Admin,
            IsActive = true,
            AuthVersion = 1
        };
        _lecturerUser = new User
        {
            Id = Guid.NewGuid(),
            Email = "lecturer_live@fpt.edu.vn",
            FullName = "Lecturer Live",
            Role = UserRole.Lecturer,
            IsActive = true,
            AuthVersion = 1
        };
        _deptHeadUser = new User
        {
            Id = Guid.NewGuid(),
            Email = "head_live@fpt.edu.vn",
            FullName = "Head Live",
            Role = UserRole.DepartmentHead,
            IsActive = true,
            AuthVersion = 1
        };
        _proctorUser = new User
        {
            Id = Guid.NewGuid(),
            Email = "proctor_live@fpt.edu.vn",
            FullName = "Proctor Live",
            Role = UserRole.Proctor,
            IsActive = true,
            AuthVersion = 1
        };
        _officerUser = new User
        {
            Id = Guid.NewGuid(),
            Email = "officer_live@fpt.edu.vn",
            FullName = "Officer Live",
            Role = UserRole.ExaminationOfficer,
            IsActive = true,
            AuthVersion = 1
        };

        var configDict = new Dictionary<string, string?>
        {
            ["Authentication:JwtSigningKey"] = _signingKey,
            ["Authentication:JwtIssuer"] = _issuer,
            ["Authentication:JwtAudience"] = _audience,
            ["Authentication:AccessTokenMinutes"] = "60"
        };
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(configDict).Build();

        var builder = new WebHostBuilder()
            .ConfigureAppConfiguration((_, config) => config.AddConfiguration(configuration))
            .ConfigureServices((ctx, services) =>
            {
                services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
                services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
                services.AddApplication();
                services.AddOralExamAuthentication(ctx.Configuration);
                services.AddAuthorization();
                services.AddApiErrorContracts();
                services.AddApiAbuseProtection(ctx.Configuration);
                services.AddOralExamRateLimiting(ctx.Configuration);

                var tokenMock = new Mock<IGeminiLiveTokenService>();
                tokenMock.Setup(s => s.CreateEphemeralTokenAsync(It.IsAny<GeminiLiveTokenRequest>(), It.IsAny<CancellationToken>()))
                    .ReturnsAsync(Result<GeminiLiveTokenResult>.Success(new GeminiLiveTokenResult(
                        "auth_tokens/http-pipeline-test",
                        "gemini-3.8-live",
                        DateTime.UtcNow.AddSeconds(360),
                        DateTime.UtcNow.AddSeconds(60))));
                services.AddSingleton(tokenMock.Object);

                var gradingMock = new Mock<IAiGradingService>();
                services.AddSingleton(gradingMock.Object);

                var summaryMock = new Mock<ILivePracticeSummaryService>();
                summaryMock.Setup(s => s.GenerateStudySummaryAsync(It.IsAny<LivePracticeSummaryRequest>(), It.IsAny<CancellationToken>()))
                    .ReturnsAsync("1. Chủ đề đã trao đổi: Clean Architecture.\n2. Điểm nắm vững: DIP.\n3. Kiến thức cần củng cố: Testing.\n4. Gợi ý chủ đề tiếp theo: CQRS.");
                services.AddSingleton(summaryMock.Object);

                var sttMock = new Mock<ISpeechToTextService>();
                sttMock.Setup(s => s.NormalizeTranscript(It.IsAny<string?>()))
                    .Returns((string? s) => s ?? string.Empty);
                services.AddSingleton(sttMock.Object);

                services.AddSingleton(new Mock<IGradingQueueChannel>().Object);

                services.AddControllers()
                    .AddApplicationPart(typeof(PracticeController).Assembly);
                services.AddRouting();
            })
            .Configure(app =>
            {
                app.UseRouting();
                app.UseApiErrorContracts();
                app.UseAuthentication();
                app.UseApiAbuseProtection();
                app.UseAuthorization();
                app.UseEndpoints(endpoints => endpoints.MapControllers());
            });

        _server = new TestServer(builder);
        _client = _server.CreateClient();

        using var scope = _server.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        db.Users.AddRange(_studentUser, _adminUser, _lecturerUser, _deptHeadUser, _proctorUser, _officerUser);
        db.Courses.Add(new Course
        {
            Id = _courseId,
            Code = "PRN222",
            Name = "Cross-Platform Apps",
            Credits = 3,
            DepartmentHeadUserId = _deptHeadUser.Id,
            IsActive = true
        });
        db.PracticeSessions.Add(new PracticeSession
        {
            Id = _sessionId,
            CourseId = _courseId,
            StudentId = _studentUser.Id,
            PracticeMode = "live_voice",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow,
            LivePersona = "se_tech_lead"
        });
        db.SaveChanges();
    }

    public void Dispose()
    {
        _client.Dispose();
        _server.Dispose();
    }

    private string GenerateJwt(User user)
    {
        var tokenHandler = new JwtSecurityTokenHandler();
        var key = Encoding.UTF8.GetBytes(_signingKey);
        var descriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(new[]
            {
                new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
                new Claim(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
                new Claim(ClaimTypes.Email, user.Email),
                new Claim(ClaimTypes.Name, user.FullName),
                new Claim(ClaimTypes.Role, user.Role),
                new Claim("role", user.Role),
                new Claim("auth_version", user.AuthVersion.ToString())
            }),
            Expires = DateTime.UtcNow.AddMinutes(60),
            Issuer = _issuer,
            Audience = _audience,
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(key), SecurityAlgorithms.HmacSha256Signature)
        };
        return tokenHandler.WriteToken(tokenHandler.CreateToken(descriptor));
    }

    private static HttpRequestMessage CreateJsonRequest(HttpMethod method, string url, object? body = null, string? jwt = null)
    {
        var req = new HttpRequestMessage(method, url);
        if (body is not null)
        {
            req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        }
        if (!string.IsNullOrEmpty(jwt))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        }
        return req;
    }

    [Fact(DisplayName = "LIVE-HTTP-01: Anonymous trả 401 và mọi non-student role trả 403 trên config & live-sessions/{token,complete,abort}")]
    public async Task LivePracticeEndpoints_Enforce401Anonymous_And403NonStudentRoles()
    {
        var endpoints = new (HttpMethod Method, string Url, object? Body)[]
        {
            (HttpMethod.Get, $"/api/v1/practice/config?courseId={_courseId}", null),
            (HttpMethod.Post, "/api/v1/practice/live-sessions/token", new { courseId = _courseId }),
            (HttpMethod.Post, $"/api/v1/practice/live-sessions/{_sessionId}/complete", new { turns = Array.Empty<object>(), durationSeconds = 10, offTopicStrikes = 0, terminationReason = "completed_by_student" }),
            (HttpMethod.Post, $"/api/v1/practice/live-sessions/{_sessionId}/abort", new { reason = "ws_fail", hadAnyUserTurn = false })
        };

        foreach (var (method, url, body) in endpoints)
        {
            using var anonReq = CreateJsonRequest(method, url, body);
            var anonRes = await _client.SendAsync(anonReq);
            anonRes.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        }

        var nonStudentUsers = new[] { _adminUser, _lecturerUser, _deptHeadUser, _proctorUser, _officerUser };
        foreach (var user in nonStudentUsers)
        {
            var jwt = GenerateJwt(user);
            foreach (var (method, url, body) in endpoints)
            {
                using var req = CreateJsonRequest(method, url, body, jwt);
                var res = await _client.SendAsync(req);
                res.StatusCode.Should().Be(HttpStatusCode.Forbidden, $"Role {user.Role} phải bị 403 trên {method} {url}");
            }
        }
    }

    [Fact(DisplayName = "LIVE-HTTP-02: Lỗi FluentValidation trên /live-sessions/token và /live-sessions/{id}/complete trả đúng HTTP 422 (không phải 400)")]
    public async Task LivePracticeEndpoints_ReturnHttp422_OnFluentValidationFailures()
    {
        var studentJwt = GenerateJwt(_studentUser);

        // 1. Invalid persona -> 422
        using var badPersonaReq = CreateJsonRequest(
            HttpMethod.Post,
            "/api/v1/practice/live-sessions/token",
            new { courseId = _courseId, persona = "invalid_persona" },
            studentJwt);
        var badPersonaRes = await _client.SendAsync(badPersonaReq);
        badPersonaRes.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);

        // 2. turns.Count = 201 -> 422
        var overTurns = new List<object>(201);
        for (var i = 0; i < 201; i++)
        {
            overTurns.Add(new { role = "student", text = "hi", timestampMs = i });
        }
        using var overTurnsReq = CreateJsonRequest(
            HttpMethod.Post,
            $"/api/v1/practice/live-sessions/{_sessionId}/complete",
            new { turns = overTurns, durationSeconds = 20, offTopicStrikes = 0, terminationReason = "completed_by_student" },
            studentJwt);
        var overTurnsRes = await _client.SendAsync(overTurnsReq);
        overTurnsRes.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);

        // 3. Invalid terminationReason -> 422
        using var badReasonReq = CreateJsonRequest(
            HttpMethod.Post,
            $"/api/v1/practice/live-sessions/{_sessionId}/complete",
            new { turns = Array.Empty<object>(), durationSeconds = 20, offTopicStrikes = 0, terminationReason = "bogus_reason" },
            studentJwt);
        var badReasonRes = await _client.SendAsync(badReasonReq);
        badReasonRes.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);

        // 4. Negative durationSeconds -> 422
        using var negDurationReq = CreateJsonRequest(
            HttpMethod.Post,
            $"/api/v1/practice/live-sessions/{_sessionId}/complete",
            new { turns = Array.Empty<object>(), durationSeconds = -1, offTopicStrikes = 0, terminationReason = "completed_by_student" },
            studentJwt);
        var negDurationRes = await _client.SendAsync(negDurationReq);
        negDurationRes.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
    }

    [Fact(DisplayName = "LIVE-HTTP-03: AbuseProtection.Category phân loại /complete và /complete/ là 'submit', và /token là 'ai'")]
    public void AbuseProtectionCategory_ClassifiesLiveCompleteWithAndWithoutTrailingSlashAsSubmit()
    {
        var id = Guid.NewGuid();
        foreach (var path in new[]
        {
            $"/api/v1/practice/live-sessions/{id}/complete",
            $"/api/v1/practice/live-sessions/{id}/complete/"
        })
        {
            var ctx = new DefaultHttpContext();
            ctx.Request.Method = HttpMethods.Post;
            ctx.Request.Path = path;
            AbuseProtection.Category(ctx).Should().Be("submit");
        }

        var tokenCtx = new DefaultHttpContext();
        tokenCtx.Request.Method = HttpMethods.Post;
        tokenCtx.Request.Path = "/api/v1/practice/live-sessions/token";
        AbuseProtection.Category(tokenCtx).Should().Be("ai");
    }

    [Fact(DisplayName = "LIVE-HTTP-04: PUT /courses/{id}/configurations trả 422 khi maxLivePracticePerDay = 21 hoặc -1, và 403 khi department_head đặt maxLivePracticePerDay")]
    public async Task CoursesConfigurationEndpoint_Returns422OnOutOfBoundsQuota_And403ForDepartmentHead()
    {
        var adminJwt = GenerateJwt(_adminUser);
        var headJwt = GenerateJwt(_deptHeadUser);

        foreach (var badQuota in new[] { 21, -1 })
        {
            using var adminReq = CreateJsonRequest(
                HttpMethod.Put,
                $"/api/v1/courses/{_courseId}/configurations",
                new { transcriptBufferSeconds = 60, maxFollowUpQuestions = 2, maxLivePracticePerDay = badQuota },
                adminJwt);
            var adminRes = await _client.SendAsync(adminReq);
            adminRes.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        }

        using var headReq = CreateJsonRequest(
            HttpMethod.Put,
            $"/api/v1/courses/{_courseId}/configurations",
            new { transcriptBufferSeconds = 60, maxFollowUpQuestions = 2, maxLivePracticePerDay = 5 },
            headJwt);
        var headRes = await _client.SendAsync(headReq);
        headRes.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact(DisplayName = "LIVE-HTTP-05: ProblemDetails giữ nguyên errorCode đặc hiệu (QUOTA_EXCEEDED, SESSION_TIMEOUT_410) sau khi CleanDetail xóa prefix")]
    public async Task PracticeEndpoints_PreserveSpecificErrorCode_AfterDetailSanitization()
    {
        var quotaStudent = new User
        {
            Id = Guid.NewGuid(),
            Email = "student_live_errcode@fpt.edu.vn",
            FullName = "Student Live ErrorCode",
            StudentCode = "SE190099",
            Role = UserRole.Student,
            IsActive = true,
            AuthVersion = 1
        };
        var expiredPracticeSessionId = Guid.NewGuid();

        using (var scope = _server.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var classEntity = new Class
            {
                Id = Guid.NewGuid(),
                Code = "PRN222-LIVE",
                Name = "PRN222 Live",
                JoinCode = "LIVE01",
                CourseId = _courseId,
                LecturerId = _lecturerUser.Id,
                IsActive = true
            };
            db.Users.Add(quotaStudent);
            db.Classes.Add(classEntity);
            db.ClassEnrollments.Add(new ClassEnrollment
            {
                Id = Guid.NewGuid(),
                ClassId = classEntity.Id,
                StudentId = quotaStudent.Id,
                Status = "enrolled"
            });
            db.SystemConfigs.AddRange(
                new SystemConfig { Key = "Practice:LiveEnabled", Value = "true" },
                new SystemConfig { Key = "Practice:LiveMaxSessionsPerCoursePerDay", Value = "1" });
            db.PracticeSessions.AddRange(
                new PracticeSession
                {
                    Id = Guid.NewGuid(),
                    CourseId = _courseId,
                    StudentId = quotaStudent.Id,
                    PracticeMode = "live_voice",
                    Status = "completed",
                    StartedAt = DateTime.UtcNow.AddMinutes(-2),
                    CompletedAt = DateTime.UtcNow.AddMinutes(-1),
                    LastActivityAt = DateTime.UtcNow.AddMinutes(-1),
                    LiveTerminationReason = "completed_by_student"
                },
                new PracticeSession
                {
                    Id = expiredPracticeSessionId,
                    CourseId = _courseId,
                    StudentId = quotaStudent.Id,
                    PracticeMode = "per_question",
                    Status = "in_progress",
                    StartedAt = DateTime.UtcNow.AddMinutes(-20),
                    LastActivityAt = DateTime.UtcNow.AddMinutes(-15),
                    SelectedDifficulties = "[\"easy\"]"
                });
            await db.SaveChangesAsync();
        }

        var studentJwt = GenerateJwt(quotaStudent);

        using var quotaReq = CreateJsonRequest(
            HttpMethod.Post,
            "/api/v1/practice/live-sessions/token",
            new { courseId = _courseId },
            studentJwt);
        var quotaRes = await _client.SendAsync(quotaReq);
        quotaRes.StatusCode.Should().Be(HttpStatusCode.TooManyRequests);
        using var quotaJson = JsonDocument.Parse(await quotaRes.Content.ReadAsStringAsync());
        quotaJson.RootElement.GetProperty("errorCode").GetString().Should().Be("QUOTA_EXCEEDED");
        quotaJson.RootElement.GetProperty("detail").GetString().Should().NotStartWith("QUOTA_EXCEEDED:");

        using var timeoutReq = CreateJsonRequest(
            HttpMethod.Post,
            $"/api/v1/practice/sessions/{expiredPracticeSessionId}/next-question",
            null,
            studentJwt);
        var timeoutRes = await _client.SendAsync(timeoutReq);
        timeoutRes.StatusCode.Should().Be(HttpStatusCode.Gone);
        using var timeoutJson = JsonDocument.Parse(await timeoutRes.Content.ReadAsStringAsync());
        timeoutJson.RootElement.GetProperty("errorCode").GetString().Should().Be("SESSION_TIMEOUT_410");
        timeoutJson.RootElement.GetProperty("detail").GetString().Should().NotStartWith("SESSION_TIMEOUT_410:");
    }
}
