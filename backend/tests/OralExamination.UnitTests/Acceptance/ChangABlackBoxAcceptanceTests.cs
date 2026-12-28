using System;
using System.Collections.Generic;
using System.IdentityModel.Tokens.Jwt;
using System.IO;
using System.Linq;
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
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Moq;
using OfficeOpenXml;
using OralExamination.API.Configuration;
using OralExamination.Application;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Reporting;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Acceptance;

public sealed class ChangABlackBoxAcceptanceTests
{
    private const string SigningKey = "ChangABlackBoxAcceptanceSigningKeyMinimum32Bytes!!";
    private const string Issuer = "ChangAAcceptanceIssuer";
    private const string Audience = "ChangAAcceptanceAudience";
    private static readonly DateTime FixedNowUtc = new(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc);
    private static readonly byte[] ValidMp3Bytes = [0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFB, 0x90, 0x00];

    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
    }

    private sealed class AcceptanceTestHost : IDisposable
    {
        private readonly TestServer _server;
        public HttpClient Client { get; }
        public Mock<IStorageService> StorageMock { get; } = new(MockBehavior.Strict);
        public Mock<ISpeechToTextService> SttMock { get; } = new(MockBehavior.Strict);
        public Mock<IPronunciationAssessmentService> PronunciationMock { get; } = new(MockBehavior.Strict);
        public Mock<IAiQuestionGenerationService> AiGenMock { get; } = new(MockBehavior.Strict);
        public IServiceProvider Services => _server.Services;

        public AcceptanceTestHost(DateTime? nowUtc = null)
        {
            var dbName = $"ChangABlackBox_{Guid.NewGuid():N}";
            var configuration = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Authentication:JwtSigningKey"] = SigningKey,
                    ["Authentication:JwtIssuer"] = Issuer,
                    ["Authentication:JwtAudience"] = Audience,
                    ["Authentication:AccessTokenMinutes"] = "60"
                })
                .Build();

            var builder = new WebHostBuilder()
                .ConfigureAppConfiguration((_, config) => config.AddConfiguration(configuration))
                .ConfigureServices((ctx, services) =>
                {
                    services.AddDbContext<OralExamDbContext>(opt => opt
                        .UseInMemoryDatabase(dbName)
                        .AddInterceptors(new OralExamination.Infrastructure.Persistence.Interceptors.OneWayLockInterceptor()));
                    services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
                    services.AddSingleton<TimeProvider>(new FixedTimeProvider(nowUtc ?? FixedNowUtc));
                    services.AddSingleton<IQuestionGenerationGuidanceProvider, QuestionGenerationGuidanceProvider>();
                    services.AddScoped<IExamGradeReportExporter, ExamGradeReportExporter>();

                    services.AddSingleton(StorageMock.Object);
                    services.AddSingleton(SttMock.Object);
                    services.AddSingleton(PronunciationMock.Object);
                    services.AddSingleton(AiGenMock.Object);

                    services.AddApplication();
                    services.AddApiErrorContracts();
                    services.AddOralExamAuthentication(ctx.Configuration);
                    services.AddControllers().AddApplicationPart(typeof(OfficialExamsController).Assembly);
                    services.AddRouting();
                })
                .Configure(app =>
                {
                    app.UseRouting();
                    app.UseApiErrorContracts();
                    app.UseAuthentication();
                    app.UseAuthorization();
                    app.UseEndpoints(endpoints => endpoints.MapControllers());
                });

            _server = new TestServer(builder);
            Client = _server.CreateClient();
        }

        public async Task SeedAsync(Action<OralExamDbContext> seedAction)
        {
            using var scope = _server.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            seedAction(db);
            await db.SaveChangesAsync();
        }

        public async Task<T> QueryDbAsync<T>(Func<OralExamDbContext, Task<T>> query)
        {
            using var scope = _server.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            return await query(db);
        }

        public async Task<HttpResponseMessage> SendAsync(HttpMethod method, string route, User actor, object? body = null)
        {
            using var request = new HttpRequestMessage(method, route);
            if (body is not null)
            {
                request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
            }

            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", CreateJwt(actor));
            return await Client.SendAsync(request);
        }

        private static string CreateJwt(User user)
        {
            var token = new JwtSecurityTokenHandler().CreateToken(new SecurityTokenDescriptor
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
                Expires = DateTime.UtcNow.AddMinutes(30),
                Issuer = Issuer,
                Audience = Audience,
                SigningCredentials = new SigningCredentials(
                    new SymmetricSecurityKey(Encoding.UTF8.GetBytes(SigningKey)),
                    SecurityAlgorithms.HmacSha256Signature)
            });
            return new JwtSecurityTokenHandler().WriteToken(token);
        }

        public void Dispose()
        {
            Client.Dispose();
            _server.Dispose();
        }
    }

    private static User CreateUser(string role, string? studentCode = null) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{role}-{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"Test {role}",
        StudentCode = studentCode,
        Role = role,
        IsActive = true,
        AuthVersion = 1
    };

    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    private static string? ReadErrorCode(JsonElement json)
    {
        if (json.TryGetProperty("errorCode", out var topLevel))
        {
            return topLevel.GetString();
        }

        if (json.TryGetProperty("extensions", out var ext) && ext.TryGetProperty("errorCode", out var nested))
        {
            return nested.GetString();
        }

        return null;
    }

    private static RubricDraftDto CreateValidEnglishRubricDraft() => new(
        "Speaking Rubric",
        "Band-aligned evaluation criteria",
        10.00m,
        [
            new RubricCriterionDraftDto("Accuracy and Task Response", 5.00m, 0.50m, BloomLevel.Understand, "Answers accurately from the source.", 1,
                "[{\"band\":\"9-10\",\"descriptor\":\"Fully accurate\"},{\"band\":\"0-4\",\"descriptor\":\"Inaccurate\"}]"),
            new RubricCriterionDraftDto("Fluency and Vocabulary", 5.00m, 0.50m, BloomLevel.Apply, "Clear delivery and appropriate vocabulary.", 2,
                "[{\"band\":\"9-10\",\"descriptor\":\"Natural fluency\"},{\"band\":\"0-4\",\"descriptor\":\"Frequent pauses\"}]")
        ]);

    // =========================================================================
    // CT-2: POST /api/v1/questions/transcribe-stimulus-audio
    // =========================================================================

    [Fact(DisplayName = "CT2-HTTP-01: TranscribeStimulusAudio enforces RBAC, cross-course key check, malformed key 422, >25MB 413, and 200 with zero Azure PA1")]
    public async Task TranscribeStimulusAudio_BlackBoxHttpContracts()
    {
        using var host = new AcceptanceTestHost();

        var student = CreateUser(UserRole.Student, "SE180901");
        var officer = CreateUser(UserRole.ExaminationOfficer);
        var assignedLecturer = CreateUser(UserRole.Lecturer);
        var unassignedLecturer = CreateUser(UserRole.Lecturer);
        var owningHead = CreateUser(UserRole.DepartmentHead);

        var semester = new Semester
        {
            Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true
        };
        var program = new AcademicProgram
        {
            Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = owningHead.Id, IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4",
            SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = owningHead.Id, IsActive = true
        };
        var otherCourse = new Course
        {
            Id = Guid.NewGuid(), Code = "ENT303", Name = "English 3",
            SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = owningHead.Id, IsActive = true
        };

        await host.SeedAsync(db =>
        {
            db.Users.AddRange(student, officer, assignedLecturer, unassignedLecturer, owningHead);
            db.Semesters.Add(semester);
            db.AcademicPrograms.Add(program);
            db.Courses.AddRange(course, otherCourse);
            db.CourseLecturers.Add(new CourseLecturer
            {
                CourseId = course.Id,
                LecturerUserId = assignedLecturer.Id,
                AssignedByUserId = owningHead.Id,
                SemesterId = semester.Id,
                IsActive = true
            });
        });

        var validKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var crossCourseKey = $"exam-media/questions/{otherCourse.Id:D}/{Guid.NewGuid():N}.mp3";
        var oversizedKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";

        // 1. 403 for student, examination_officer, unassigned lecturer, cross-course audioObjectKey
        foreach (var forbiddenActor in new[] { student, officer, unassignedLecturer })
        {
            using var resp = await host.SendAsync(
                HttpMethod.Post,
                "/api/v1/questions/transcribe-stimulus-audio",
                forbiddenActor,
                new { courseId = course.Id, audioObjectKey = validKey });
            resp.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        }

        using (var crossResp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/transcribe-stimulus-audio",
            assignedLecturer,
            new { courseId = course.Id, audioObjectKey = crossCourseKey }))
        {
            crossResp.StatusCode.Should().Be(HttpStatusCode.Forbidden);
            var json = await ReadJsonAsync(crossResp);
            ReadErrorCode(json).Should().Be("INVALID_AUDIO_OBJECT_KEY");
        }

        // 2. 422 for malformed audioObjectKey
        foreach (var badKey in new[] { "../escape.mp3", "invalid/path/file.mp3", "exam-media/questions/not-a-guid/file.mp3" })
        {
            using var badResp = await host.SendAsync(
                HttpMethod.Post,
                "/api/v1/questions/transcribe-stimulus-audio",
                assignedLecturer,
                new { courseId = course.Id, audioObjectKey = badKey });
            badResp.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
            var json = await ReadJsonAsync(badResp);
            ReadErrorCode(json).Should().Be("INVALID_AUDIO_OBJECT_KEY");
        }

        using (var emptyResp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/transcribe-stimulus-audio",
            assignedLecturer,
            new { courseId = course.Id, audioObjectKey = "" }))
        {
            emptyResp.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        }

        // 3. 413 for > 25MB
        host.StorageMock
            .Setup(s => s.GetObjectMetadataAsync(oversizedKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(
                oversizedKey,
                25L * 1024 * 1024 + 1,
                "audio/mpeg",
                "etag-big",
                FixedNowUtc));

        using (var tooLargeResp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/transcribe-stimulus-audio",
            assignedLecturer,
            new { courseId = course.Id, audioObjectKey = oversizedKey }))
        {
            tooLargeResp.StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);
        }

        // 4. 200 OK with expected payload and zero Azure PA1 calls
        host.StorageMock
            .Setup(s => s.GetObjectMetadataAsync(validKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(validKey, ValidMp3Bytes.Length, "audio/mpeg", "etag-ok", FixedNowUtc));
        host.StorageMock
            .Setup(s => s.OpenReadStreamAsync(validKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(ValidMp3Bytes));
        host.SttMock
            .Setup(s => s.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                SpeechCourseLanguage.EnglishHint,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(
                "Good morning, everyone. Please check your lab schedule.",
                "  Good morning, everyone. Please check your lab schedule.  ",
                "CloudflareWhisper",
                false,
                null,
                0.94));

        using var okResp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/transcribe-stimulus-audio",
            assignedLecturer,
            new { courseId = course.Id, audioObjectKey = validKey });

        okResp.StatusCode.Should().Be(HttpStatusCode.OK);
        var okJson = await ReadJsonAsync(okResp);
        okJson.GetProperty("courseId").GetGuid().Should().Be(course.Id);
        okJson.GetProperty("audioObjectKey").GetString().Should().Be(validKey);
        okJson.GetProperty("transcript").GetString().Should().Be("Good morning, everyone. Please check your lab schedule.");
        okJson.GetProperty("rawTranscript").GetString().Should().Be("Good morning, everyone. Please check your lab schedule.");
        okJson.GetProperty("provider").GetString().Should().Be("CloudflareWhisper");
        okJson.GetProperty("usedFallback").GetBoolean().Should().BeFalse();
        okJson.GetProperty("confidenceScore").GetDouble().Should().BeApproximately(0.94, 0.0001);

        host.PronunciationMock.VerifyNoOtherCalls();
    }

    // =========================================================================
    // CT-2: POST /api/v1/questions/generate-from-clo
    // =========================================================================

    [Fact(DisplayName = "CT2-HTTP-02: GenerateFromClo enforces Part4 Practice gate, Listening audio gate, ENT Cloze 200, and SE legacy 200/400")]
    public async Task GenerateFromClo_BlackBoxHttpContracts()
    {
        using var host = new AcceptanceTestHost();

        var head = CreateUser(UserRole.DepartmentHead);
        var lecturer = CreateUser(UserRole.Lecturer);
        var semester = new Semester
        {
            Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true
        };
        var entProgram = new AcademicProgram
        {
            Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true
        };
        var seProgram = new AcademicProgram
        {
            Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id, IsActive = true
        };
        var entCourse = new Course
        {
            Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4",
            SemesterId = semester.Id, AcademicProgramId = entProgram.Id, DepartmentHeadUserId = head.Id, IsActive = true
        };
        var seCourse = new Course
        {
            Id = Guid.NewGuid(), Code = "PRN231", Name = "Backend .NET",
            SemesterId = semester.Id, AcademicProgramId = seProgram.Id, DepartmentHeadUserId = head.Id, IsActive = true
        };
        var seClo = new CourseClo
        {
            Id = Guid.NewGuid(), CourseId = seCourse.Id, CloCode = "CLO1",
            Description = "Thiết kế và triển khai REST API với ASP.NET Core", BloomLevel = BloomLevel.Apply,
            OrderIndex = 1, IsActive = true
        };
        var roleplayType = new CourseQuestionType
        {
            Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "ROLEPLAY", Name = "Part 4 Roleplay",
            ArchetypeCode = QuestionArchetype.AiRoleplay, IsActive = true
        };
        var listeningType = new CourseQuestionType
        {
            Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "AUDIO_PROMPT", Name = "Part 4C Listening Oral",
            ArchetypeCode = QuestionArchetype.AudioPromptOral, IsActive = true
        };
        var clozeType = new CourseQuestionType
        {
            Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "CLOZE_READ", Name = "Part 1 Cloze Read Aloud",
            ArchetypeCode = QuestionArchetype.OralClozeReadAloud, IsActive = true
        };

        await host.SeedAsync(db =>
        {
            db.Users.AddRange(head, lecturer);
            db.Semesters.Add(semester);
            db.AcademicPrograms.AddRange(entProgram, seProgram);
            db.Courses.AddRange(entCourse, seCourse);
            db.CourseClos.Add(seClo);
            db.CourseQuestionTypes.AddRange(roleplayType, listeningType, clozeType);
            db.CourseLecturers.AddRange(
                new CourseLecturer { CourseId = entCourse.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, SemesterId = semester.Id, IsActive = true },
                new CourseLecturer { CourseId = seCourse.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, SemesterId = semester.Id, IsActive = true });
        });

        // 1. 422 PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK for AI_ROLEPLAY in PRACTICE
        using (var part4Resp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/generate-from-clo",
            lecturer,
            new
            {
                courseId = entCourse.Id,
                targetBank = "PRACTICE",
                questionTypeId = roleplayType.Id,
                cefrLevel = "B2",
                topic = "Project Deadline Negotiation",
                numberOfQuestions = 1
            }))
        {
            part4Resp.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
            var json = await ReadJsonAsync(part4Resp);
            ReadErrorCode(json).Should().Be("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");
        }

        // 2. 422 AUDIO_SOURCE_REQUIRED for listening without verified transcript
        var audioKey = $"exam-media/questions/{entCourse.Id:D}/{Guid.NewGuid():N}.mp3";
        using (var audioGateResp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/generate-from-clo",
            lecturer,
            new
            {
                courseId = entCourse.Id,
                targetBank = "OFFICIAL",
                questionTypeId = listeningType.Id,
                cefrLevel = "B2",
                topic = "Campus Tour",
                audioObjectKey = audioKey,
                verifiedTranscript = "",
                numberOfQuestions = 1
            }))
        {
            audioGateResp.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
            var json = await ReadJsonAsync(audioGateResp);
            ReadErrorCode(json).Should().Be("AUDIO_SOURCE_REQUIRED");
        }

        // 3. 200 OK for ENT PRACTICE (ORAL_CLOZE_READ_ALOUD)
        host.AiGenMock
            .Setup(s => s.GenerateQuestionsAsync(
                It.Is<AiQuestionGenerationParams>(p =>
                    p.CourseCode == "ENT403"
                    && p.ArchetypeCode == QuestionArchetype.OralClozeReadAloud
                    && p.UsageScope == UsageScope.Practice),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(
            [
                new GeneratedQuestionDraftDto(
                    "tmp-ent-1",
                    string.Empty,
                    "Read Aloud: Campus Innovation Hub",
                    "Students collaborate at the [1:li_____] to build [2:pr________] every Friday afternoon.",
                    "medium",
                    BloomLevel.Apply,
                    QuestionSource.AiGenerated,
                    UsageScope.Practice,
                    "Students collaborate at the library to build prototypes every Friday afternoon.",
                    ["library", "prototypes"],
                    false,
                    null,
                    CreateValidEnglishRubricDraft(),
                    Items:
                    [
                        new ExamQuestionItemInput(1, "library", "library", "Clear /l/ and /r/ cluster.", 1.00m),
                        new ExamQuestionItemInput(2, "prototypes", "prototypes", "Plural -s ending.", 1.00m)
                    ])
            ]);

        using (var entResp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/generate-from-clo",
            lecturer,
            new
            {
                courseId = entCourse.Id,
                targetBank = "PRACTICE",
                questionTypeId = clozeType.Id,
                cefrLevel = "B2",
                subItemCount = 2,
                sourcePassage = "Students collaborate at the library to build prototypes every Friday afternoon.",
                numberOfQuestions = 1
            }))
        {
            entResp.StatusCode.Should().Be(HttpStatusCode.OK);
            var json = await ReadJsonAsync(entResp);
            json.GetProperty("courseId").GetGuid().Should().Be(entCourse.Id);
            json.GetProperty("courseCode").GetString().Should().Be("ENT403");
            json.GetProperty("generatedCount").GetInt32().Should().Be(1);
            var first = json.GetProperty("questions")[0];
            first.GetProperty("archetypeCode").GetString().Should().Be(QuestionArchetype.OralClozeReadAloud);
            first.GetProperty("cefrLevel").GetString().Should().Be("B2");
            first.GetProperty("usageScope").GetString().Should().Be(UsageScope.Practice);
            first.GetProperty("items").GetArrayLength().Should().Be(2);
        }

        // 4. 200 OK for SE legacy request & 400 on invalid legacy SE request
        host.AiGenMock
            .Setup(s => s.GenerateQuestionsAsync(
                It.Is<AiQuestionGenerationParams>(p => p.CourseCode == "PRN231" && p.ArchetypeCode == null),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(
            [
                new GeneratedQuestionDraftDto(
                    "tmp-se-1",
                    "CLO1",
                    "Giải thích vòng đời DI trong ASP.NET Core",
                    "Hãy phân tích sự khác nhau giữa Transient, Scoped và Singleton.",
                    "medium",
                    BloomLevel.Apply,
                    QuestionSource.AiGenerated,
                    UsageScope.Practice,
                    "Transient tạo mới mỗi lần inject, Scoped giữ theo HTTP request và Singleton dùng chung toàn ứng dụng.",
                    ["Transient", "Scoped", "Singleton"],
                    false,
                    null,
                    new RubricDraftDto(
                        "Rubric DI",
                        "Tiêu chí chấm SE",
                        10.00m,
                        [
                            new RubricCriterionDraftDto("Phân biệt 3 lifetime", 6.00m, 0.60m, BloomLevel.Apply, "Nêu đúng phạm vi tồn tại", 1),
                            new RubricCriterionDraftDto("Ví dụ thực tế", 4.00m, 0.40m, BloomLevel.Understand, "Nêu ví dụ DbContext", 2)
                        ]))
            ]);

        using (var seOkResp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/generate-from-clo",
            lecturer,
            new
            {
                courseId = seCourse.Id,
                selectedCloCodes = new[] { "CLO1" },
                topics = new[] { "Dependency Injection" },
                numberOfQuestions = 1,
                usageScope = "practice",
                targetBloomLevels = new[] { BloomLevel.Apply },
                difficultyDistribution = new { easy = 0, medium = 1, hard = 0 }
            }))
        {
            seOkResp.StatusCode.Should().Be(HttpStatusCode.OK);
            var json = await ReadJsonAsync(seOkResp);
            json.GetProperty("courseCode").GetString().Should().Be("PRN231");
            json.GetProperty("generatedCount").GetInt32().Should().Be(1);
            json.GetProperty("questions")[0].GetProperty("cloCode").GetString().Should().Be("CLO1");
        }

        using (var seBadResp = await host.SendAsync(
            HttpMethod.Post,
            "/api/v1/questions/generate-from-clo",
            lecturer,
            new
            {
                courseId = seCourse.Id,
                selectedCloCodes = new[] { "CLO1" },
                topics = new[] { "Dependency Injection" },
                numberOfQuestions = 2,
                usageScope = "practice",
                targetBloomLevels = new[] { BloomLevel.Apply },
                difficultyDistribution = new { easy = 0, medium = 1, hard = 0 } // mismatch sum 1 != 2
            }))
        {
            seBadResp.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        }

        host.PronunciationMock.VerifyNoOtherCalls();
    }

    // =========================================================================
    // CT-8 (KT-03): POST /api/v1/official-exams/shifts/{shiftId}/unpublish
    // =========================================================================

    [Fact(DisplayName = "CT8-HTTP-01: UnpublishShift returns 403 for non-EO, 409 when checked-in/bound, and 200 when 0 active tickets")]
    public async Task UnpublishShift_BlackBoxHttpContracts()
    {
        using var host = new AcceptanceTestHost();

        var officer = CreateUser(UserRole.ExaminationOfficer);
        var student = CreateUser(UserRole.Student, "SE180101");
        var lecturer = CreateUser(UserRole.Lecturer);
        var proctor = CreateUser(UserRole.Proctor);
        var head = CreateUser(UserRole.DepartmentHead);

        var semester = new Semester
        {
            Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true
        };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "SWD392 FE", ExamDate = new DateOnly(2026, 11, 25), Status = "scheduled", CreatedBy = officer.Id };
        var cleanShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101",
            StartTime = FixedNowUtc.AddHours(2), EndTime = FixedNowUtc.AddHours(3),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = true, PublishedAt = FixedNowUtc.AddMinutes(-10)
        };
        var boundShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "Lab 102",
            StartTime = FixedNowUtc.AddHours(4), EndTime = FixedNowUtc.AddHours(5),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = true, PublishedAt = FixedNowUtc.AddMinutes(-10)
        };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var boundTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = boundShift.Id, StudentId = student.Id, CandidateId = cand.Id,
            SeatNumber = 1, Status = ExamTicketStatus.Scheduled,
            DeviceId = "kiosk-device-bound-001", DeviceLockedAt = FixedNowUtc.AddMinutes(-5)
        };

        await host.SeedAsync(db =>
        {
            db.Users.AddRange(officer, student, lecturer, proctor, head);
            db.Semesters.Add(semester);
            db.AcademicPrograms.Add(program);
            db.Courses.Add(course);
            db.ExamStructures.Add(structure);
            db.OfficialExamSessions.Add(session);
            db.RealExamSessionShifts.AddRange(cleanShift, boundShift);
            db.OfficialExamCandidates.Add(cand);
            db.StudentExamTickets.Add(boundTicket);
        });

        // 1. 403 for non-EO
        foreach (var nonEo in new[] { student, lecturer, proctor, head })
        {
            using var resp = await host.SendAsync(HttpMethod.Post, $"/api/v1/official-exams/shifts/{cleanShift.Id}/unpublish", nonEo);
            resp.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        }

        // 2. 409 SHIFT_HAS_CHECKED_IN_OR_BOUND_TICKETS when a ticket has device binding
        using (var conflictResp = await host.SendAsync(HttpMethod.Post, $"/api/v1/official-exams/shifts/{boundShift.Id}/unpublish", officer))
        {
            conflictResp.StatusCode.Should().Be(HttpStatusCode.Conflict);
            var json = await ReadJsonAsync(conflictResp);
            ReadErrorCode(json).Should().Be("SHIFT_HAS_CHECKED_IN_OR_BOUND_TICKETS");
        }

        // 3. 200 OK when 0 active/checked-in tickets
        using (var okResp = await host.SendAsync(HttpMethod.Post, $"/api/v1/official-exams/shifts/{cleanShift.Id}/unpublish", officer))
        {
            okResp.StatusCode.Should().Be(HttpStatusCode.OK);
            var json = await ReadJsonAsync(okResp);
            json.GetProperty("success").GetBoolean().Should().BeTrue();
            json.GetProperty("shiftId").GetGuid().Should().Be(cleanShift.Id);
            json.GetProperty("isExamPublished").GetBoolean().Should().BeFalse();
        }

        var updated = await host.QueryDbAsync(db => db.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == cleanShift.Id));
        updated.IsExamPublished.Should().BeFalse();
        updated.PublishedAt.Should().BeNull();
    }

    // =========================================================================
    // CT-8 (KT-12): POST /api/v1/official-exams/tickets/{ticketId}/reschedule-makeup
    // =========================================================================

    [Fact(DisplayName = "CT8-HTTP-02: RescheduleTicketForMakeup validates reason length (422), distinct exam set (422), and succeeds (200)")]
    public async Task RescheduleTicketForMakeup_BlackBoxHttpContracts()
    {
        using var host = new AcceptanceTestHost();

        var officer = CreateUser(UserRole.ExaminationOfficer);
        var head = CreateUser(UserRole.DepartmentHead);
        var lecturer = CreateUser(UserRole.Lecturer);
        var proctor = CreateUser(UserRole.Proctor);
        var student = CreateUser(UserRole.Student, "SE180202");

        var semester = new Semester
        {
            Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true
        };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "Describe a landmark.", Difficulty = "medium", BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var setA = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "SET-A", Status = ExamSetStatus.Official, IsActive = true };
        var setB = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "SET-B", Status = ExamSetStatus.Official, IsActive = true };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id,
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            Title = "ENT403 FE", ExamDate = new DateOnly(2026, 11, 20), Status = "in_progress", CreatedBy = officer.Id
        };
        var ssA = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = setA.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = FixedNowUtc.AddDays(-2) };
        var ssB = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = setB.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = FixedNowUtc.AddDays(-1) };

        var sourceShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 201",
            StartTime = FixedNowUtc.AddMinutes(-30), EndTime = FixedNowUtc.AddMinutes(30),
            OriginalStartTime = FixedNowUtc.AddMinutes(-30), OriginalEndTime = FixedNowUtc.AddMinutes(30),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.InProgress, IsExamPublished = true, PublishedAt = FixedNowUtc.AddMinutes(-35)
        };
        // Same time slot under SHARED_PER_SHIFT with another student already using setA -> only setA allowed in same slot!
        var sameSlotShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1B", RoomLab = "Lab 202",
            StartTime = FixedNowUtc.AddMinutes(-30), EndTime = FixedNowUtc.AddMinutes(30),
            OriginalStartTime = FixedNowUtc.AddMinutes(-30), OriginalEndTime = FixedNowUtc.AddMinutes(30),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.InProgress, IsExamPublished = true, PublishedAt = FixedNowUtc.AddMinutes(-35)
        };
        var laterMakeupShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "Lab 203",
            StartTime = FixedNowUtc.AddHours(3), EndTime = FixedNowUtc.AddHours(4),
            OriginalStartTime = FixedNowUtc.AddHours(3), OriginalEndTime = FixedNowUtc.AddHours(4),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = true, PublishedAt = FixedNowUtc.AddMinutes(-10)
        };

        var peerStudent = CreateUser(UserRole.Student, "SE180203");
        var peerCand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = peerStudent.Id, ImportedBy = officer.Id };
        var peerTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = sameSlotShift.Id, StudentId = peerStudent.Id, CandidateId = peerCand.Id,
            SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress
        };

        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = sourceShift.Id, StudentId = student.Id, CandidateId = cand.Id,
            SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress,
            DeviceId = "byod-broken-01", ExamStartedAt = FixedNowUtc.AddMinutes(-20),
            AudioObjectKey = $"exam-media/official/{sourceShift.Id:D}/01_SE180202.webm"
        };
        ticket.AssignExamCode("ENT403-FA26-CA1-FE-111111");
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = question.Id,
            AudioObjectKey = $"exam-media/official/{sourceShift.Id:D}/q1_SE180202.webm",
            AudioR2Url = "private", AudioHashSha256 = new string('a', 64),
            GradingStatus = "pending"
        };

        await host.SeedAsync(db =>
        {
            db.Users.AddRange(officer, head, lecturer, proctor, student, peerStudent);
            db.Semesters.Add(semester);
            db.AcademicPrograms.Add(program);
            db.Courses.Add(course);
            db.ExamStructures.Add(structure);
            db.Rubrics.Add(rubric);
            db.ExamQuestions.Add(question);
            db.ExamSets.AddRange(setA, setB);
            db.OfficialExamSessions.Add(session);
            db.OfficialExamSessionSets.AddRange(ssA, ssB);
            db.RealExamSessionShifts.AddRange(sourceShift, sameSlotShift, laterMakeupShift);
            db.OfficialExamCandidates.AddRange(cand, peerCand);
            db.StudentExamTickets.AddRange(ticket, peerTicket);
            db.ExamQuestionSubmissions.Add(submission);
        });

        // 1. 422 MAKEUP_REASON_TOO_SHORT (< 15 chars)
        using (var shortReasonResp = await host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/official-exams/tickets/{ticket.Id}/reschedule-makeup",
            officer,
            new { targetShiftId = laterMakeupShift.Id, reason = "Quá ngắn" }))
        {
            shortReasonResp.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
            var json = await ReadJsonAsync(shortReasonResp);
            ReadErrorCode(json).Should().Be("MAKEUP_REASON_TOO_SHORT");
        }

        // 2. 422 MAKEUP_REQUIRES_DISTINCT_EXAM_SET (same SHARED_PER_SHIFT time slot locked to setA)
        using (var sameSetResp = await host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/official-exams/tickets/{ticket.Id}/reschedule-makeup",
            officer,
            new { targetShiftId = sameSlotShift.Id, reason = "Sự cố phần cứng máy thí sinh cần chuyển ca thi bù." }))
        {
            sameSetResp.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
            var json = await ReadJsonAsync(sameSetResp);
            ReadErrorCode(json).Should().Be("MAKEUP_REQUIRES_DISTINCT_EXAM_SET");
        }

        // 3. 200 OK when valid distinct ExamSetId (setB) exists in laterMakeupShift
        using (var okResp = await host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/official-exams/tickets/{ticket.Id}/reschedule-makeup",
            officer,
            new { targetShiftId = laterMakeupShift.Id, reason = "Máy thí sinh hỏng micro giữa ca, hủy bài để thi bù ca sau." }))
        {
            okResp.StatusCode.Should().Be(HttpStatusCode.OK);
            var json = await ReadJsonAsync(okResp);
            json.GetProperty("previousShiftId").GetGuid().Should().Be(sourceShift.Id);
            json.GetProperty("previousExamSetId").GetGuid().Should().Be(setA.Id);
            json.GetProperty("queuedRecordingDeletionCount").GetInt32().Should().Be(2);
            json.GetProperty("auditLogId").GetGuid().Should().NotBe(Guid.Empty);

            var ticketJson = json.GetProperty("ticket");
            ticketJson.GetProperty("id").GetGuid().Should().Be(ticket.Id);
            ticketJson.GetProperty("candidateId").GetGuid().Should().Be(cand.Id);
            ticketJson.GetProperty("shiftId").GetGuid().Should().Be(laterMakeupShift.Id);
            ticketJson.GetProperty("status").GetString().Should().Be(ExamTicketStatus.Scheduled);
            ticketJson.GetProperty("examSetId").GetGuid().Should().Be(setB.Id);
            ticketJson.GetProperty("examCode").GetString().Should().StartWith("ENT403-FA26-CA2-FE-");
        }
    }

    // =========================================================================
    // CT-8 (KT-07): PublishGrades early-partial guard & PublishSessionGrades + ExportSessionExcel
    // =========================================================================

    [Fact(DisplayName = "CT8-HTTP-03: PublishGrades enforces early-partial 409/200, PublishSessionGrades publishes all shifts 200, ExportSessionExcel enforces RBAC & returns xlsx")]
    public async Task PublishGrades_PublishSessionGrades_And_ExportSessionExcel_BlackBoxHttpContracts()
    {
        using var host = new AcceptanceTestHost();

        var officer = CreateUser(UserRole.ExaminationOfficer);
        var owningHead = CreateUser(UserRole.DepartmentHead);
        var otherHead = CreateUser(UserRole.DepartmentHead);
        var lecturer = CreateUser(UserRole.Lecturer);
        var proctor = CreateUser(UserRole.Proctor);
        var admin = CreateUser(UserRole.Admin);
        var student1 = CreateUser(UserRole.Student, "SE180301");
        var student2 = CreateUser(UserRole.Student, "SE180302");

        var semester = new Semester
        {
            Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true
        };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = owningHead.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWP391", Name = "Capstone", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = owningHead.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = owningHead.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain CQRS.", Difficulty = "medium", BloomLevel = BloomLevel.Understand, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var set1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = owningHead.Id, SetCode = "SET-01", Status = ExamSetStatus.Official, IsActive = true };

        // Session A: tests single-shift PublishGrades early partial publish (shiftA1 ended, shiftA2 not ended)
        var sessionA = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id,
            Title = "Session Single Shift Guard", ExamDate = new DateOnly(2026, 11, 20), Status = "in_progress", CreatedBy = officer.Id
        };
        var ssA = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionA.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = set1.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = owningHead.Id, HandedOverAt = FixedNowUtc.AddDays(-1) };
        var shiftA1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionA.Id, ShiftName = "Ca 1", RoomLab = "Lab 301",
            StartTime = FixedNowUtc.AddHours(-2), EndTime = FixedNowUtc.AddMinutes(-10),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Completed, IsExamPublished = true, GradingFinalizedAt = FixedNowUtc.AddMinutes(-5)
        };
        var shiftA2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionA.Id, ShiftName = "Ca 2", RoomLab = "Lab 302",
            StartTime = FixedNowUtc.AddMinutes(-10), EndTime = FixedNowUtc.AddMinutes(40),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.InProgress, IsExamPublished = true
        };
        var candA1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionA.Id, StudentId = student1.Id, ImportedBy = officer.Id };
        var ticketA1 = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shiftA1.Id, StudentId = student1.Id, CandidateId = candA1.Id,
            SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true
        };
        var subA1 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(), TicketId = ticketA1.Id, ExamQuestionId = question.Id,
            AudioR2Url = "private", AudioHashSha256 = new string('c', 64),
            AiScore = 8.0m, FinalScore = 8.0m, GradingStatus = "ai_graded"
        };

        // Session B: tests atomic PublishSessionGrades & ExportSessionExcel across 2 ended, finalized shifts
        var sessionB = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id,
            Title = "Session Batch Publish", ExamDate = new DateOnly(2026, 11, 20), Status = "in_progress", CreatedBy = officer.Id
        };
        var ssB = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionB.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = set1.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = owningHead.Id, HandedOverAt = FixedNowUtc.AddDays(-1) };
        var shiftB1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionB.Id, ShiftName = "Ca B1", RoomLab = "Lab 401",
            StartTime = FixedNowUtc.AddHours(-3), EndTime = FixedNowUtc.AddHours(-2),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Completed, IsExamPublished = true, GradingFinalizedAt = FixedNowUtc.AddMinutes(-30)
        };
        var shiftB2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionB.Id, ShiftName = "Ca B2", RoomLab = "Lab 402",
            StartTime = FixedNowUtc.AddHours(-2), EndTime = FixedNowUtc.AddHours(-1),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Completed, IsExamPublished = true, GradingFinalizedAt = FixedNowUtc.AddMinutes(-15)
        };
        var candB1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionB.Id, StudentId = student1.Id, ImportedBy = officer.Id };
        var candB2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionB.Id, StudentId = student2.Id, ImportedBy = officer.Id };
        var ticketB1 = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shiftB1.Id, StudentId = student1.Id, CandidateId = candB1.Id,
            SessionSetId = ssB.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true
        };
        var ticketB2 = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shiftB2.Id, StudentId = student2.Id, CandidateId = candB2.Id,
            SessionSetId = ssB.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true
        };
        var subB1 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(), TicketId = ticketB1.Id, ExamQuestionId = question.Id,
            AudioR2Url = "private", AudioHashSha256 = new string('d', 64),
            AiScore = 7.5m, FinalScore = 7.5m, GradingStatus = "ai_graded"
        };
        var subB2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(), TicketId = ticketB2.Id, ExamQuestionId = question.Id,
            AudioR2Url = "private", AudioHashSha256 = new string('e', 64),
            AiScore = 9.0m, FinalScore = 9.0m, GradingStatus = "ai_graded"
        };

        await host.SeedAsync(db =>
        {
            db.Users.AddRange(officer, owningHead, otherHead, lecturer, proctor, admin, student1, student2);
            db.Semesters.Add(semester);
            db.AcademicPrograms.Add(program);
            db.Courses.Add(course);
            db.ExamStructures.Add(structure);
            db.Rubrics.Add(rubric);
            db.ExamQuestions.Add(question);
            db.ExamSets.Add(set1);
            db.OfficialExamSessions.AddRange(sessionA, sessionB);
            db.OfficialExamSessionSets.AddRange(ssA, ssB);
            db.RealExamSessionShifts.AddRange(shiftA1, shiftA2, shiftB1, shiftB2);
            db.OfficialExamCandidates.AddRange(candA1, candB1, candB2);
            db.StudentExamTickets.AddRange(ticketA1, ticketB1, ticketB2);
            db.ExamQuestionSubmissions.AddRange(subA1, subB1, subB2);
        });

        // 1. 409 EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED on single-shift publish when another shift hasn't ended
        using (var earlyResp = await host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/official-exams/shifts/{shiftA1.Id}/publish-grades",
            officer,
            new { confirmEarlyPartialPublish = false }))
        {
            earlyResp.StatusCode.Should().Be(HttpStatusCode.Conflict);
            var json = await ReadJsonAsync(earlyResp);
            ReadErrorCode(json).Should().Be("EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED");
        }

        // 2. 200 OK on single-shift publish with confirmEarlyPartialPublish = true
        using (var confirmResp = await host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/official-exams/shifts/{shiftA1.Id}/publish-grades",
            officer,
            new { confirmEarlyPartialPublish = true }))
        {
            confirmResp.StatusCode.Should().Be(HttpStatusCode.OK);
            var json = await ReadJsonAsync(confirmResp);
            json.GetProperty("shiftId").GetGuid().Should().Be(shiftA1.Id);
            json.GetProperty("totalPublished").GetInt32().Should().Be(1);
        }

        // 3. 200 OK on sessions/{sessionId}/publish-grades
        using (var sessionPublishResp = await host.SendAsync(
            HttpMethod.Post,
            $"/api/v1/official-exams/sessions/{sessionB.Id}/publish-grades",
            officer,
            new { }))
        {
            sessionPublishResp.StatusCode.Should().Be(HttpStatusCode.OK);
            var json = await ReadJsonAsync(sessionPublishResp);
            json.GetProperty("sessionId").GetGuid().Should().Be(sessionB.Id);
            json.GetProperty("publishedShiftCount").GetInt32().Should().Be(2);
            json.GetProperty("totalPublishedTickets").GetInt32().Should().Be(2);
            json.GetProperty("sessionStatus").GetString().Should().Be("concluded");
        }

        // 4. GET sessions/{sessionId}/export-excel -> 403 for student & unowned department_head; 200 xlsx for EO, admin, owning department_head
        foreach (var forbiddenActor in new[] { student1, otherHead })
        {
            using var forbiddenResp = await host.SendAsync(
                HttpMethod.Get,
                $"/api/v1/official-exams/sessions/{sessionB.Id}/export-excel",
                forbiddenActor);
            forbiddenResp.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        }

        foreach (var authorizedActor in new[] { officer, admin, owningHead })
        {
            using var excelResp = await host.SendAsync(
                HttpMethod.Get,
                $"/api/v1/official-exams/sessions/{sessionB.Id}/export-excel",
                authorizedActor);
            excelResp.StatusCode.Should().Be(HttpStatusCode.OK);
            excelResp.Content.Headers.ContentType!.MediaType
                .Should().Be("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

            var bytes = await excelResp.Content.ReadAsByteArrayAsync();
            bytes.Length.Should().BeGreaterThan(100);
            bytes[0].Should().Be((byte)'P');
            bytes[1].Should().Be((byte)'K');

            using var ms = new MemoryStream(bytes);
            using var pkg = new ExcelPackage(ms);
            pkg.Workbook.Worksheets.Should().NotBeEmpty();
        }
    }

    // =========================================================================
    // CT-8 (KT-06): GET /api/v1/official-exams/sessions/{reSessionId}/retake-candidates-from-fe
    // =========================================================================

    [Fact(DisplayName = "CT8-HTTP-04: GetRetakeCandidatesFromFe returns 403 for non-EO and 200 with eligible retake candidates not yet in RE")]
    public async Task GetRetakeCandidatesFromFe_BlackBoxHttpContracts()
    {
        using var host = new AcceptanceTestHost();

        var officer = CreateUser(UserRole.ExaminationOfficer);
        var head = CreateUser(UserRole.DepartmentHead);
        var lecturer = CreateUser(UserRole.Lecturer);
        var studentAbsent = CreateUser(UserRole.Student, "SE180401");
        var studentFailed = CreateUser(UserRole.Student, "SE180402");
        var studentPassed = CreateUser(UserRole.Student, "SE180403");
        var studentAlreadyInRe = CreateUser(UserRole.Student, "SE180404");

        var semester = new Semester
        {
            Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true
        };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN221", Name = "WPF & SignalR", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain SignalR.", Difficulty = "medium", BloomLevel = BloomLevel.Understand, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var set1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "SET-FE", Status = ExamSetStatus.Official, IsActive = true };

        var feSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id,
            ExamAttemptType = OfficialExamAttemptType.FinalExam, Title = "PRN221 FE", ExamDate = new DateOnly(2026, 11, 10),
            Status = "concluded", CreatedBy = officer.Id
        };
        var reSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id,
            ExamAttemptType = OfficialExamAttemptType.RetakeExam, Title = "PRN221 RE", ExamDate = new DateOnly(2026, 11, 28),
            Status = "scheduled", CreatedBy = officer.Id
        };
        var ssFe = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = feSession.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = set1.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = FixedNowUtc.AddDays(-10) };
        var feShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = feSession.Id, ShiftName = "Ca FE", RoomLab = "Lab 501",
            StartTime = FixedNowUtc.AddDays(-5), EndTime = FixedNowUtc.AddDays(-5).AddHours(1),
            Status = ExamShiftWindow.Completed, IsExamPublished = true, GradingFinalizedAt = FixedNowUtc.AddDays(-4)
        };

        var candAbs = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = feSession.Id, StudentId = studentAbsent.Id, ImportedBy = officer.Id };
        var candFail = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = feSession.Id, StudentId = studentFailed.Id, ImportedBy = officer.Id };
        var candPass = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = feSession.Id, StudentId = studentPassed.Id, ImportedBy = officer.Id };
        var candInReFe = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = feSession.Id, StudentId = studentAlreadyInRe.Id, ImportedBy = officer.Id };
        var candAlreadyRe = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = reSession.Id, StudentId = studentAlreadyInRe.Id, ImportedBy = officer.Id };

        var ticketAbs = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = feShift.Id, StudentId = studentAbsent.Id, CandidateId = candAbs.Id, SessionSetId = ssFe.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddDays(-4) };
        var ticketFail = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = feShift.Id, StudentId = studentFailed.Id, CandidateId = candFail.Id, SessionSetId = ssFe.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddDays(-4) };
        var ticketPass = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = feShift.Id, StudentId = studentPassed.Id, CandidateId = candPass.Id, SessionSetId = ssFe.Id, SeatNumber = 3, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddDays(-4) };
        var ticketInRe = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = feShift.Id, StudentId = studentAlreadyInRe.Id, CandidateId = candInReFe.Id, SessionSetId = ssFe.Id, SeatNumber = 4, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddDays(-4) };

        var auditAbs = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticketAbs.Id, LecturerId = lecturer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[ABSENT] Vắng thi chính thức", IsLocked = true };
        var subFail = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketFail.Id, ExamQuestionId = question.Id, AudioR2Url = "private", AudioHashSha256 = new string('f', 64), AiScore = 4.50m, FinalScore = 4.50m, GradingStatus = "ai_graded" };
        var subPass = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketPass.Id, ExamQuestionId = question.Id, AudioR2Url = "private", AudioHashSha256 = new string('1', 64), AiScore = 6.50m, FinalScore = 6.50m, GradingStatus = "ai_graded" };
        var subInRe = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticketInRe.Id, ExamQuestionId = question.Id, AudioR2Url = "private", AudioHashSha256 = new string('2', 64), AiScore = 3.00m, FinalScore = 3.00m, GradingStatus = "ai_graded" };

        await host.SeedAsync(db =>
        {
            db.Users.AddRange(officer, head, lecturer, studentAbsent, studentFailed, studentPassed, studentAlreadyInRe);
            db.Semesters.Add(semester);
            db.AcademicPrograms.Add(program);
            db.Courses.Add(course);
            db.ExamStructures.Add(structure);
            db.Rubrics.Add(rubric);
            db.ExamQuestions.Add(question);
            db.ExamSets.Add(set1);
            db.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = set1.Id, ExamQuestionId = question.Id, OrderIndex = 1 });
            db.OfficialExamSessions.AddRange(feSession, reSession);
            db.OfficialExamSessionSets.Add(ssFe);
            db.RealExamSessionShifts.Add(feShift);
            db.OfficialExamCandidates.AddRange(candAbs, candFail, candPass, candInReFe, candAlreadyRe);
            db.StudentExamTickets.AddRange(ticketAbs, ticketFail, ticketPass, ticketInRe);
            db.LecturerAudits.Add(auditAbs);
            db.ExamQuestionSubmissions.AddRange(subFail, subPass, subInRe);
        });

        // 1. 403 for non-EO
        foreach (var nonEo in new[] { studentPassed, lecturer, head })
        {
            using var resp = await host.SendAsync(HttpMethod.Get, $"/api/v1/official-exams/sessions/{reSession.Id}/retake-candidates-from-fe", nonEo);
            resp.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        }

        // 2. 200 OK for EO returning ABSENT & FAILED_BELOW_5 not yet in RE
        using var okResp = await host.SendAsync(HttpMethod.Get, $"/api/v1/official-exams/sessions/{reSession.Id}/retake-candidates-from-fe", officer);
        okResp.StatusCode.Should().Be(HttpStatusCode.OK);
        var json = await ReadJsonAsync(okResp);
        json.GetProperty("reSessionId").GetGuid().Should().Be(reSession.Id);
        json.GetProperty("feSessionId").GetGuid().Should().Be(feSession.Id);

        var candidates = json.GetProperty("candidates").EnumerateArray().ToList();
        candidates.Should().HaveCount(2);
        candidates.Select(c => c.GetProperty("studentCode").GetString()).Should().BeEquivalentTo(["SE180401", "SE180402"]);
        candidates.Single(c => c.GetProperty("studentCode").GetString() == "SE180401")
            .GetProperty("retakeReason").GetString().Should().Be("ABSENT");
        candidates.Single(c => c.GetProperty("studentCode").GetString() == "SE180402")
            .GetProperty("retakeReason").GetString().Should().Be("FAILED_BELOW_5");
    }

    // =========================================================================
    // CT-8 (KT-04, KT-05): GET /api/v1/official-exams/sessions & /shifts filters + AcademicProgram fields
    // =========================================================================

    [Fact(DisplayName = "CT8-HTTP-05: GetSessions & GetShifts filter by semesterId & academicProgramId and return AcademicProgram metadata")]
    public async Task GetSessionsAndShifts_WithSemesterAndAcademicProgramFilters_BlackBoxHttpContracts()
    {
        using var host = new AcceptanceTestHost();

        var officer = CreateUser(UserRole.ExaminationOfficer);
        var seHead = CreateUser(UserRole.DepartmentHead);
        var entHead = CreateUser(UserRole.DepartmentHead);

        var fa26 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var sp27 = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "Spring 2027", StartDate = new DateOnly(2027, 1, 1), EndDate = new DateOnly(2027, 4, 30), IsActive = true };

        var seProg = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = seHead.Id, IsActive = true };
        var entProg = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = entHead.Id, IsActive = true };

        var seCourse = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Backend .NET", SemesterId = fa26.Id, AcademicProgramId = seProg.Id, DepartmentHeadUserId = seHead.Id, IsActive = true };
        var entCourseFa26 = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", SemesterId = fa26.Id, AcademicProgramId = entProg.Id, DepartmentHeadUserId = entHead.Id, IsActive = true };
        var entCourseSp27 = new Course { Id = Guid.NewGuid(), Code = "ENT503", Name = "English 5", SemesterId = sp27.Id, AcademicProgramId = entProg.Id, DepartmentHeadUserId = entHead.Id, IsActive = true };

        var seSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = seCourse.Id, SemesterId = fa26.Id, Title = "SE FA26", ExamDate = new DateOnly(2026, 11, 20), Status = "scheduled", CreatedBy = officer.Id };
        var entFa26Session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = entCourseFa26.Id, SemesterId = fa26.Id, Title = "ENT FA26", ExamDate = new DateOnly(2026, 11, 21), Status = "scheduled", CreatedBy = officer.Id };
        var entSp27Session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = entCourseSp27.Id, SemesterId = sp27.Id, Title = "ENT SP27", ExamDate = new DateOnly(2027, 3, 21), Status = "scheduled", CreatedBy = officer.Id };

        var seShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = seSession.Id, ShiftName = "Ca SE", RoomLab = "Lab 101", StartTime = FixedNowUtc.AddHours(1), EndTime = FixedNowUtc.AddHours(2), Status = ExamShiftWindow.Scheduled };
        var entFa26Shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = entFa26Session.Id, ShiftName = "Ca ENT FA26", RoomLab = "Lab 102", StartTime = FixedNowUtc.AddHours(3), EndTime = FixedNowUtc.AddHours(4), Status = ExamShiftWindow.Scheduled };
        var entSp27Shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = entSp27Session.Id, ShiftName = "Ca ENT SP27", RoomLab = "Lab 103", StartTime = FixedNowUtc.AddHours(5), EndTime = FixedNowUtc.AddHours(6), Status = ExamShiftWindow.Scheduled };

        await host.SeedAsync(db =>
        {
            db.Users.AddRange(officer, seHead, entHead);
            db.Semesters.AddRange(fa26, sp27);
            db.AcademicPrograms.AddRange(seProg, entProg);
            db.Courses.AddRange(seCourse, entCourseFa26, entCourseSp27);
            db.OfficialExamSessions.AddRange(seSession, entFa26Session, entSp27Session);
            db.RealExamSessionShifts.AddRange(seShift, entFa26Shift, entSp27Shift);
        });

        using (var sessionsResp = await host.SendAsync(
            HttpMethod.Get,
            $"/api/v1/official-exams/sessions?semesterId={fa26.Id}&academicProgramId={entProg.Id}",
            officer))
        {
            sessionsResp.StatusCode.Should().Be(HttpStatusCode.OK);
            var arr = (await ReadJsonAsync(sessionsResp)).EnumerateArray().ToList();
            arr.Should().ContainSingle();
            arr[0].GetProperty("id").GetGuid().Should().Be(entFa26Session.Id);
            arr[0].GetProperty("academicProgramId").GetGuid().Should().Be(entProg.Id);
            arr[0].GetProperty("academicProgramCode").GetString().Should().Be("ENT");
            arr[0].GetProperty("academicProgramName").GetString().Should().Be("English");
        }

        using (var shiftsResp = await host.SendAsync(
            HttpMethod.Get,
            $"/api/v1/official-exams/shifts?semesterId={fa26.Id}&academicProgramId={entProg.Id}",
            officer))
        {
            shiftsResp.StatusCode.Should().Be(HttpStatusCode.OK);
            var arr = (await ReadJsonAsync(shiftsResp)).EnumerateArray().ToList();
            arr.Should().ContainSingle();
            arr[0].GetProperty("id").GetGuid().Should().Be(entFa26Shift.Id);
            arr[0].GetProperty("sessionId").GetGuid().Should().Be(entFa26Session.Id);
        }
    }
}
