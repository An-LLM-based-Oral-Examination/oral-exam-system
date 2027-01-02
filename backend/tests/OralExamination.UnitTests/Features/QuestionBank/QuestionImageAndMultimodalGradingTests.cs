using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.Practice.Commands.NextQuestion;
using OralExamination.Application.Features.Practice.Commands.StartPracticeSession;
using OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;
using OralExamination.Application.Features.QuestionBank.Commands.BatchSubmitQuestionsForReview;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.ReviewQuestionDecision;
using OralExamination.Application.Features.QuestionBank.Commands.UploadQuestionImage;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestionById;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.UnitTests.TestSupport;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.QuestionBank;

[Collection("CurrentDirectorySequential")]
public sealed class QuestionImageAndMultimodalGradingTests
{
    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"QuestionImageTests_{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static byte[] CreateValidPngBytes()
    {
        // 8-byte PNG signature + minimal IHDR/IEND bytes
        return new byte[]
        {
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52
        };
    }

    [Fact]
    public async Task GeminiGrading_RedactsStudentIdentifiersBeforeSendingTranscript()
    {
        string? sentBody = null;
        var grading = JsonSerializer.Serialize(new
        {
            Score = 8.0m, ConfidenceScore = 0.9m, IsSuspicious = false,
            Feedback = "Giải thích được cách áp dụng dependency injection.",
            Details = Array.Empty<object>()
        });
        var handler = new CaptureHttpMessageHandler(body =>
        {
            sentBody = body;
            var response = new { candidates = new[] { new { content = new { parts = new[] { new { text = grading } } } } } };
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(response), Encoding.UTF8, "application/json")
            };
        });
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["Gemini:ApiKey"] = "test-key-redaction" }).Build();
        var service = new GeminiAiGradingService(new HttpClient(handler), configuration);

        await service.GradeAnswerAsync(new AiGradingRequest
        {
            QuestionContent = "Giải thích Dependency Injection trong ứng dụng .NET.",
            SampleAnswer = "Dependency Injection cung cấp phụ thuộc qua constructor, giúp giảm coupling và dễ kiểm thử hơn.",
            Transcript = "Tôi tên là Nguyễn Văn Thành. MSSV SE170001, email thanh@example.com, số điện thoại 0912345678. " +
                "Dependency Injection đưa service qua constructor, giúp thay thế implementation và kiểm thử độc lập dễ hơn."
        }, CancellationToken.None);

        sentBody.Should().NotBeNullOrWhiteSpace();
        sentBody.Should().NotContain("Nguyễn Văn Thành");
        sentBody.Should().NotContain("SE170001");
        sentBody.Should().NotContain("thanh@example.com");
        sentBody.Should().NotContain("0912345678");
        sentBody.Should().Contain("Dependency Injection đưa service");
    }

    [Fact]
    public async Task GeminiGrading_RejectsResponseWithoutRequiredScore()
    {
        var handler = new CaptureHttpMessageHandler(_ =>
        {
            var invalid = new { ConfidenceScore = 0.9m, IsSuspicious = false,
                Feedback = "Looks plausible", Details = Array.Empty<object>() };
            var response = new { candidates = new[] { new { content = new
                { parts = new[] { new { text = JsonSerializer.Serialize(invalid) } } } } } };
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(response), Encoding.UTF8, "application/json")
            };
        });
        var config = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["Gemini:ApiKey"] = "test-key-schema" }).Build();
        var service = new GeminiAiGradingService(new HttpClient(handler), config);

        Func<Task> act = () => service.GradeAnswerAsync(new AiGradingRequest
        {
            QuestionContent = "Giải thích Dependency Injection trong ứng dụng .NET.",
            SampleAnswer = "Dependency Injection cung cấp phụ thuộc qua constructor, giảm coupling và dễ kiểm thử hơn.",
            Transcript = "Dependency Injection đưa service qua constructor, giúp thay thế implementation và kiểm thử độc lập dễ hơn."
        }, CancellationToken.None);

        await act.Should().ThrowAsync<HttpRequestException>();
    }

    [Fact]
    public async Task UploadQuestionImage_ShouldAcceptValidPng_AndResolveInGeminiMultimodalGrading()
    {
        var pngBytes = CreateValidPngBytes();
        using var stream = new MemoryStream(pngBytes);
        var handler = new UploadQuestionImageCommandHandler(storageService: null);

        var uploadResult = await handler.Handle(new UploadQuestionImageCommand(
            stream,
            "clean-arch-diagram.png",
            "image/png",
            pngBytes.Length,
            "Sơ đồ kiến trúc Clean Architecture 4 tầng: Domain, Application, Infrastructure, API"),
            CancellationToken.None);

        uploadResult.IsSuccess.Should().BeTrue();
        uploadResult.Value.Should().NotBeNull();
        uploadResult.Value.ImageUrl.Should().StartWith("/uploads/questions/");
        uploadResult.Value.ImageUrl.Should().EndWith(".png");
        uploadResult.Value.ContentType.Should().Be("image/png");
        uploadResult.Value.SizeBytes.Should().Be(pngBytes.Length);
        uploadResult.Value.Description.Should().Contain("Clean Architecture 4 tầng");

        var relativePath = uploadResult.Value.ImageUrl.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
        var savedFullPath = Path.Combine(Directory.GetCurrentDirectory(), "wwwroot", relativePath);
        File.Exists(savedFullPath).Should().BeTrue();

        try
        {
            string? capturedRequestBody = null;
            var fakeHttpHandler = new CaptureHttpMessageHandler(reqBody =>
            {
                capturedRequestBody = reqBody;
                var geminiResponse = new
                {
                    candidates = new[]
                    {
                        new
                        {
                            content = new
                            {
                                parts = new[]
                                {
                                    new
                                    {
                                        text = JsonSerializer.Serialize(new
                                        {
                                            Score = 9.0m,
                                            ConfidenceScore = 0.96m,
                                            IsSuspicious = false,
                                            Feedback = "Sinh viên phân tích đúng sơ đồ Clean Architecture 4 tầng đính kèm.",
                                            CotTrace = "Đã đối chiếu sơ đồ PNG và câu trả lời.",
                                            Details = new[]
                                            {
                                                new { CriterionId = "crit-1", Score = 5.0m, Comment = "Đúng chiều phụ thuộc vào Domain." },
                                                new { CriterionId = "crit-2", Score = 4.0m, Comment = "Giải thích rõ Infrastructure và API." }
                                            }
                                        })
                                    }
                                }
                            }
                        }
                    }
                };

                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(JsonSerializer.Serialize(geminiResponse), Encoding.UTF8, "application/json")
                };
            });

            using var httpClient = new HttpClient(fakeHttpHandler);
            var configuration = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Gemini:ApiKey"] = "test-gemini-key-multimodal"
                })
                .Build();

            var gradingService = new GeminiAiGradingService(httpClient, configuration);
            var gradingResult = await gradingService.GradeAnswerAsync(new AiGradingRequest
            {
                QuestionContent = "Quan sát sơ đồ kiến trúc đính kèm và giải thích chiều phụ thuộc giữa các tầng.",
                QuestionImageUrl = uploadResult.Value.ImageUrl,
                QuestionImageDescription = uploadResult.Value.Description,
                SampleAnswer = "Trong sơ đồ Clean Architecture, các tầng bên ngoài (API, Infrastructure) phụ thuộc hướng vào tầng Application và tầng lõi Domain.",
                Transcript = "Theo sơ đồ đính kèm, tầng Domain nằm ở tâm và không phụ thuộc bất kỳ tầng nào, còn Infrastructure và API phụ thuộc vào Application và Domain.",
                Criteria = new List<AiGradingCriterion>
                {
                    new() { Id = "crit-1", Name = "Chiều phụ thuộc", Description = "Giải thích đúng chiều mũi tên vào Domain", MaxScore = 5.0m, Weight = 0.5m },
                    new() { Id = "crit-2", Name = "Vai trò các tầng", Description = "Phân tích đúng Infrastructure và API", MaxScore = 5.0m, Weight = 0.5m }
                }
            }, CancellationToken.None);

            gradingResult.Score.Should().Be(9.0m);
            capturedRequestBody.Should().NotBeNullOrWhiteSpace();
            capturedRequestBody.Should().Contain("inline_data");
            capturedRequestBody.Should().Contain("image/png");
            capturedRequestBody.Should().Contain(Convert.ToBase64String(pngBytes));
            capturedRequestBody.Should().Contain("Clean Architecture 4 tầng");
        }
        finally
        {
            if (File.Exists(savedFullPath))
            {
                File.Delete(savedFullPath);
            }
        }
    }

    [Fact]
    public async Task UploadQuestionImage_ShouldRejectInvalidMagicBytes_AndOversizedPayload()
    {
        var handler = new UploadQuestionImageCommandHandler(storageService: null);

        // 1. Fake .png with executable/text magic bytes
        var fakeBytes = Encoding.UTF8.GetBytes("MZ-fake-executable-content-not-an-image");
        using var fakeStream = new MemoryStream(fakeBytes);
        var fakeResult = await handler.Handle(new UploadQuestionImageCommand(
            fakeStream,
            "malicious.png",
            "image/png",
            fakeBytes.Length), CancellationToken.None);

        fakeResult.IsSuccess.Should().BeFalse();
        fakeResult.Error.Should().StartWith("UNSUPPORTED_MEDIA_TYPE:");

        // 2. Oversized > 5MB
        using var smallStream = new MemoryStream(CreateValidPngBytes());
        var oversizedResult = await handler.Handle(new UploadQuestionImageCommand(
            smallStream,
            "huge.png",
            "image/png",
            5 * 1024 * 1024 + 1), CancellationToken.None);

        oversizedResult.IsSuccess.Should().BeFalse();
        oversizedResult.Error.Should().StartWith("PAYLOAD_TOO_LARGE:");
    }

    [Fact]
    public async Task CreateDraftQuestion_ShouldAllowImageForManualQuestion_AndRejectImageForFlmApiQuestion()
    {
        using var context = CreateDbContext();
        var courseId = Guid.NewGuid();
        var lecturerId = Guid.NewGuid();

        context.Courses.Add(new Course
        {
            Id = courseId,
            Code = "SWD392",
            Name = "Software Architecture and Design",
            Credits = 3,
            IsActive = true
        });
        context.Users.Add(new User
        {
            Id = lecturerId,
            Email = "lecturer.swd@fpt.edu.vn",
            FullName = "Giảng viên SWD",
            Role = "lecturer",
            IsActive = true
        });
        var cloId = Guid.NewGuid();
        context.CourseClos.Add(new CourseClo
        {
            Id = cloId,
            CourseId = courseId,
            CloCode = "CLO1",
            Description = "Sequence Diagram CLO",
            BloomLevel = BloomLevel.Analyze,
            OrderIndex = 1,
            IsActive = true
        });
        context.CourseLecturers.Add(new CourseLecturer
        {
            CourseId = courseId, LecturerUserId = lecturerId, AssignedByUserId = lecturerId
        });
        await context.SaveChangesAsync();

        var rubric = new RubricDraftDto(
            "Barem Sơ Đồ UML",
            "Đánh giá đọc hiểu sơ đồ Sequence Diagram",
            10.00m,
            new List<RubricCriterionDraftDto>
            {
                new("Luồng thông điệp", 5.00m, 0.5m, "Analyze", "Giải thích đúng thứ tự message"),
                new("Xử lý bất đồng bộ", 5.00m, 0.5m, "Evaluate", "Chỉ ra điểm nghẽn queue")
            });

        var createHandler = new CreateDraftQuestionCommandHandler(context);

        // 1. Chặn nếu Source = "flm_api" mà cố tình gắn ImageUrl
        var flmWithImageResult = await createHandler.Handle(new CreateDraftQuestionCommand(
            courseId,
            lecturerId,
            "Câu hỏi AI không được gắn ảnh tay",
            "Phân tích sơ đồ sau?",
            "Câu trả lời mẫu dài hơn 50 ký tự để thỏa mãn điều kiện kiểm tra độ dài tối thiểu của hệ thống.",
            new List<string> { "Ý 1", "Ý 2" },
            "medium",
            "Analyze",
            "flm_api",
            "practice",
            false,
            null,
            rubric,
             null,
            null,
            "/uploads/questions/202610/test.png",
            "Mô tả ảnh",
            CloId: cloId), CancellationToken.None);

        flmWithImageResult.IsSuccess.Should().BeFalse();
        flmWithImageResult.Error.Should().Contain("manual");

        // 2. Cho phép khi Source = "manual" và lưu độc lập vào PracticeQuestions (usageScope = "practice")
        var manualWithImageResult = await createHandler.Handle(new CreateDraftQuestionCommand(
            courseId,
            lecturerId,
            "Phân tích Sequence Diagram OAuth2",
            "Dựa vào hình ảnh Sequence Diagram đính kèm, hãy giải thích bước trao đổi Authorization Code lấy Access Token.",
            "Sinh viên cần chỉ rõ Client gửi Authorization Code kèm Client Secret lên Token Endpoint để nhận JWT Access Token.",
            new List<string> { "Authorization Code", "Token Endpoint" },
            "hard",
            "Analyze",
            "manual",
            "practice",
            true,
            "Nếu Authorization Code bị đánh cắp trên đường truyền thì PKCE bảo vệ như thế nào?",
            rubric,
            null,
            null,
            "/uploads/questions/202610/oauth2-sequence.png",
            "Sơ đồ tuần tự OAuth 2.0 Authorization Code Flow với PKCE",
            CloId: cloId), CancellationToken.None);

        manualWithImageResult.IsSuccess.Should().BeTrue();

        var savedPracticeQuestion = await context.PracticeQuestions.FirstAsync(q => q.Id == manualWithImageResult.Value);
        savedPracticeQuestion.ImageUrl.Should().Be("/uploads/questions/202610/oauth2-sequence.png");
        savedPracticeQuestion.ImageDescription.Should().Contain("PKCE");
        savedPracticeQuestion.IsActive.Should().BeFalse("câu hỏi do giảng viên tạo ở trạng thái DRAFT chưa được kích hoạt vào kho luyện tập trước khi Trưởng Bộ môn duyệt");
        (await context.ExamQuestions.CountAsync()).Should().Be(0, "câu hỏi luyện tập không được ghi lẫn vào kho đề thi thật");

        // Trưởng Bộ môn phê duyệt để kích hoạt câu hỏi vào kho luyện tập
        var headId = Guid.NewGuid();
        context.Users.Add(new User
        {
            Id = headId,
            Email = "head.swd@fpt.edu.vn",
            FullName = "Trưởng Bộ Môn SWD",
            Role = "department_head",
            IsActive = true
        });
        (await context.Courses.FindAsync(courseId))!.DepartmentHeadUserId = headId;
        await context.SaveChangesAsync();

        var submitResult = await new BatchSubmitQuestionsForReviewCommandHandler(context).Handle(
            new BatchSubmitQuestionsForReviewCommand(courseId, lecturerId,
                new List<Guid> { savedPracticeQuestion.Id }, "Gửi thẩm định câu hỏi có hình ảnh"), CancellationToken.None);
        submitResult.IsSuccess.Should().BeTrue();
        var reviewHandler = new ReviewQuestionDecisionCommandHandler(context);
        var approveResult = await reviewHandler.Handle(new ReviewQuestionDecisionCommand(
            savedPracticeQuestion.Id,
            headId,
            ApprovalStatus.Approved,
            "Duyệt câu hỏi sơ đồ Sequence Diagram OAuth2",
            "practice"), CancellationToken.None);
        approveResult.IsSuccess.Should().BeTrue();
        savedPracticeQuestion.IsActive.Should().BeTrue();

        // 3. Kiểm tra Query chi tiết câu hỏi (MF-03) trả về đúng ImageUrl & ImageDescription
        var getByIdHandler = new GetQuestionByIdQueryHandler(context);
        var detailResult = await getByIdHandler.Handle(new GetQuestionByIdQuery(savedPracticeQuestion.Id, lecturerId, "lecturer"), CancellationToken.None);
        detailResult.IsSuccess.Should().BeTrue();
        detailResult.Value.ImageUrl.Should().Be("/uploads/questions/202610/oauth2-sequence.png");
        detailResult.Value.ImageDescription.Should().Contain("PKCE");

        // 4. Kiểm tra StartPracticeSession (MF-01) trả về đúng ImageUrl & ImageDescription
        var practiceStudentId = Guid.NewGuid();
        await StudentEnrollmentFixture.EnrollAsync(context, courseId, practiceStudentId);
        var startPracticeHandler = new StartPracticeSessionCommandHandler(context);
        var practiceResult = await startPracticeHandler.Handle(new StartPracticeSessionCommand(
            practiceStudentId,
            courseId,
            "hard",
            1,
            false), CancellationToken.None);

        practiceResult.IsSuccess.Should().BeTrue();
        practiceResult.Value.Questions.Should().ContainSingle();
        practiceResult.Value.Questions[0].ImageUrl.Should().Be("/uploads/questions/202610/oauth2-sequence.png");
        practiceResult.Value.Questions[0].ImageDescription.Should().Contain("PKCE");
    }

    [Fact]
    public async Task ReviewQuestionDecision_ShouldKeepExamQuestionIsolatedFromPracticePool_WhenApproved()
    {
        using var context = CreateDbContext();
        var courseId = Guid.NewGuid();
        var headId = Guid.NewGuid();
        var rubricId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        context.Courses.Add(new Course { Id = courseId, Code = "PRN231", Name = "Backend .NET", Credits = 3, IsActive = true, DepartmentHeadUserId = headId });
        context.Users.Add(new User { Id = headId, Email = "head@fpt.edu.vn", FullName = "Trưởng BM", Role = "department_head", IsActive = true });
        context.Rubrics.Add(new Rubric
        {
            Id = rubricId,
            CourseId = courseId,
            Name = "Rubric Chuẩn 10đ",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria = new List<RubricCriterion>
            {
                new() { Id = Guid.NewGuid(), RubricId = rubricId, CriterionName = "Ý 1", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 1 },
                new() { Id = Guid.NewGuid(), RubricId = rubricId, CriterionName = "Ý 2", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 2 }
            }
        });
        context.ExamQuestions.Add(new ExamQuestion
        {
            Id = questionId,
            CourseId = courseId,
            RubricId = rubricId,
            QuestionType = new CourseQuestionType { CourseId = courseId, Name = "Oral", CreatedBy = headId },
            Title = "Câu hỏi sơ đồ ERD",
            Content = "Quan sát sơ đồ ERD đính kèm và phân tích mối quan hệ 1-N.",
            SampleAnswer = "Đáp án mẫu chi tiết dài trên 50 ký tự giải thích khóa ngoại và chuẩn hóa 3NF.",
            KeyPoints = "[\"3NF\",\"Foreign Key\"]",
            Difficulty = "medium",
            BloomLevel = "Analyze",
            Source = "manual",
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            ImageUrl = "/uploads/questions/202610/erd-3nf.png",
            ImageDescription = "Sơ đồ ERD 30 bảng chuẩn 3NF",
            IsActive = true
        });
        await context.SaveChangesAsync();

        var reviewHandler = new ReviewQuestionDecisionCommandHandler(context);
        var reviewResult = await reviewHandler.Handle(new ReviewQuestionDecisionCommand(
            questionId,
            headId,
            ApprovalStatus.Approved,
            "Sơ đồ ERD rất rõ ràng, duyệt cho kho đề thi thật.",
            "exam"), CancellationToken.None);

        reviewResult.IsSuccess.Should().BeTrue();
        var approvedExamQuestion = await context.ExamQuestions.FirstAsync(q => q.Id == questionId);
        approvedExamQuestion.ApprovalStatus.Should().Be(ApprovalStatus.Approved);
        approvedExamQuestion.ImageUrl.Should().Be("/uploads/questions/202610/erd-3nf.png");
        (await context.PracticeQuestions.CountAsync()).Should().Be(0, "câu hỏi thi thật phải cô lập tuyệt đối khỏi kho luyện tập");
    }

    [Fact]
    public async Task OfficialExamKioskAndAudit_ShouldAutoAssignExamSet_AndDeliverQuestionImageMetadata()
    {
        using var context = CreateDbContext();
        var semesterId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var headId = Guid.NewGuid();
        var studentId = Guid.NewGuid();
        var rubricId = Guid.NewGuid();
        var questionTypeId = Guid.NewGuid();
        var structureId = Guid.NewGuid();
        var sectionId = Guid.NewGuid();
        var slotId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        var examQuestionId = Guid.NewGuid();
        var now = DateTime.UtcNow;

        context.Semesters.Add(new Semester { Id = semesterId, Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true });
        context.Courses.Add(new Course { Id = courseId, Code = "SWD392", Name = "Software Architecture", Credits = 3, SemesterId = semesterId, IsActive = true });
        context.Users.AddRange(
            new User { Id = headId, Email = "officer@fpt.edu.vn", FullName = "Cán bộ Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true },
            new User { Id = studentId, Email = "sv@fpt.edu.vn", StudentCode = "SE170999", FullName = "Nguyễn Văn A", Role = UserRole.Student, IsActive = true });
        context.CourseQuestionTypes.Add(new CourseQuestionType
        {
            Id = questionTypeId,
            CourseId = courseId,
            Code = "ORAL_STD",
            Name = "Vấn đáp chuẩn",
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = headId
        });
        context.Rubrics.Add(new Rubric { Id = rubricId, CourseId = courseId, Name = "Rubric 10", TotalMaxScore = 10m, IsActive = true });
        context.ExamStructures.Add(new ExamStructure { Id = structureId, CourseId = courseId, CreatedBy = headId, Name = "Cấu trúc Kiosk", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 15, IsActive = true });
        context.ExamStructureSections.Add(new ExamStructureSection
        {
            Id = sectionId,
            StructureId = structureId,
            OrderIndex = 1,
            Title = "Phần 1",
            DurationMinutes = 15
        });
        context.ExamStructureSlots.Add(new ExamStructureSlot
        {
            Id = slotId,
            SectionId = sectionId,
            StructureId = structureId,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = questionTypeId,
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Analyze,
            MaxPoints = 10m,
            InputMode = ExamInputMode.VoiceWithTranscriptEdit,
            TranscriptBufferSeconds = 90,
            HasFollowUp = true,
            MaxFollowUpQuestions = 2
        });
        context.ExamQuestions.Add(new ExamQuestion
        {
            Id = examQuestionId,
            CourseId = courseId,
            QuestionTypeId = questionTypeId,
            RubricId = rubricId,
            Title = "Sơ đồ kiến trúc Microservices",
            Content = "Quan sát sơ đồ API Gateway đính kèm và phân tích luồng định tuyến.",
            SampleAnswer = "API Gateway tiếp nhận request từ client, xác thực JWT và định tuyến tới các microservice nội bộ.",
            Difficulty = "hard",
            BloomLevel = "Analyze",
            Source = "manual",
            ApprovalStatus = ApprovalStatus.Approved,
            ImageUrl = "/uploads/questions/202610/api-gateway.png",
            ImageDescription = "Sơ đồ kiến trúc API Gateway & Microservices",
            IsActive = true
        });
        context.OfficialExamSessions.Add(new OfficialExamSession
        {
            Id = sessionId,
            SemesterId = semesterId,
            CourseId = courseId,
            ExamStructureId = structureId,
            Title = "Kỳ thi Cuối kỳ FA26",
            ExamDate = DateOnly.FromDateTime(now),
            Status = "in_progress"
        });
        var examSetId = Guid.NewGuid();
        context.ExamSets.Add(new ExamSet
        {
            Id = examSetId,
            CourseId = courseId,
            StructureId = structureId,
            SetCode = "SWD392-HANDED-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        });
        context.OfficialExamSessionSets.Add(new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = sessionId,
            SemesterId = semesterId,
            CourseId = courseId,
            ExamSetId = examSetId,
            StructureId = structureId,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = headId,
            HandedOverAt = now.AddMinutes(-30)
        });
        context.ExamSetQuestions.Add(new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSetId,
            ExamQuestionId = examQuestionId,
            StructureSlotId = slotId,
            OrderIndex = 1
        });
        context.RealExamSessionShifts.Add(new RealExamSessionShift
        {
            Id = shiftId,
            SessionId = sessionId,
            ShiftName = "Ca 1 Phòng Lab 301",
            RoomLab = "Lab 301",
            StartTime = now.AddMinutes(15),
            EndTime = now.AddMinutes(75),
            IsExamPublished = false,
            Status = "scheduled"
        });
        await context.SaveChangesAsync();

        // 1. AssignExamTicket gán bộ đề HANDED_OVER hợp lệ khi ca chưa mở đề và chưa tới giờ bắt đầu
        var assignHandler = new AssignExamTicketCommandHandler(context, new AssignExamTicketCommandValidator());
        var assignResult = await assignHandler.Handle(new AssignExamTicketCommand(
            headId,
            shiftId,
            studentId,
            1,
            "192.168.1.105"), CancellationToken.None);

        assignResult.IsSuccess.Should().BeTrue(assignResult.Error);
        assignResult.Value.ExamSetId.Should().Be(examSetId);

        // Mở ca & chuyển vé sang IN_PROGRESS (đã check-in gắn thiết bị BYOD + phiên) để đủ điều kiện nhận đề thi
        var openedShift = await context.RealExamSessionShifts.FirstAsync(s => s.Id == shiftId);
        openedShift.StartTime = now.AddMinutes(-15);
        openedShift.EndTime = now.AddMinutes(45);
        openedShift.IsExamPublished = true;
        openedShift.Status = "in_progress";
        const string boundDeviceId = "BYOD-MULTIMODAL-TEST-0001";
        const string rawSessionToken = "multimodal-session-token-0001";
        var assignedTicket = await context.StudentExamTickets.FirstAsync(t => t.Id == assignResult.Value.Id);
        assignedTicket.Status = ExamTicketStatus.InProgress;
        assignedTicket.DeviceId = boundDeviceId;
        assignedTicket.DeviceLockedAt = now;
        assignedTicket.ExamStartedAt = now;
        assignedTicket.DeviceSessionTokenHash = OralExamination.Application.Features.OfficialExams.Common.OfficialExamDeviceGuard.HashSessionToken(rawSessionToken);
        await context.SaveChangesAsync();

        // 2. GetMyWorkstationTicket trả về danh sách câu hỏi kèm ImageUrl & ImageDescription cho Kiosk
        var workstationHandler = new GetMyWorkstationTicketQueryHandler(context, new GetMyWorkstationTicketQueryValidator());
        var workstationResult = await workstationHandler.Handle(new GetMyWorkstationTicketQuery(
            studentId,
            "192.168.1.105",
            now,
            boundDeviceId,
            rawSessionToken), CancellationToken.None);

        workstationResult.IsSuccess.Should().BeTrue();
        workstationResult.Value.ExamSetId.Should().Be(assignResult.Value.ExamSetId);
        workstationResult.Value.TranscriptBufferSeconds.Should().Be(90);
        workstationResult.Value.Questions.Should().NotBeNull().And.ContainSingle();
        workstationResult.Value.Questions![0].QuestionId.Should().Be(examQuestionId);
        workstationResult.Value.Questions[0].ImageUrl.Should().Be("/uploads/questions/202610/api-gateway.png");
        workstationResult.Value.Questions[0].ImageDescription.Should().Be("Sơ đồ kiến trúc API Gateway & Microservices");

        // 3. Giả lập bài nộp và công bố điểm -> kiểm tra GetAuditEvidence & GetOfficialExamGrade
        var ticket = await context.StudentExamTickets.FirstAsync(t => t.Id == assignResult.Value.Id);
        ticket.Status = ExamTicketStatus.Published;
        ticket.IsLocked = true;
        context.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = examQuestionId,
            TranscriptWhisper = "API Gateway định tuyến request và kiểm tra JWT.",
            AiScore = 8.5m,
            FinalScore = 8.5m,
            GradingStatus = "completed",
            SubmittedAt = now
        });
        await context.SaveChangesAsync();

        var auditHandler = new GetAuditEvidenceQueryHandler(context);
        var auditResult = await auditHandler.Handle(new GetAuditEvidenceQuery(shiftId, headId), CancellationToken.None);
        auditResult.IsSuccess.Should().BeTrue();
        auditResult.Value.Should().ContainSingle();
        auditResult.Value[0].QuestionId.Should().Be(examQuestionId);
        auditResult.Value[0].QuestionTitle.Should().Be("Sơ đồ kiến trúc Microservices");
        auditResult.Value[0].QuestionImageUrl.Should().Be("/uploads/questions/202610/api-gateway.png");

        var gradeHandler = new GetOfficialExamGradeQueryHandler(context);
        var gradeResult = await gradeHandler.Handle(new GetOfficialExamGradeQuery(ticket.Id, studentId), CancellationToken.None);
        gradeResult.IsSuccess.Should().BeTrue();
        gradeResult.Value.DetailedScorecard.Should().ContainSingle();
        gradeResult.Value.DetailedScorecard[0].QuestionTitle.Should().Be("Sơ đồ kiến trúc Microservices");
        gradeResult.Value.DetailedScorecard[0].QuestionImageUrl.Should().Be("/uploads/questions/202610/api-gateway.png");
        gradeResult.Value.DetailedScorecard[0].QuestionImageDescription.Should().Be("Sơ đồ kiến trúc API Gateway & Microservices");
    }

    [Fact]
    public async Task PracticeController_StartSession_MapsContractAliases_PracticeMode_SelectedDifficulties_TotalQuestions()
    {
        OralExamination.Application.Features.Practice.Commands.StartPracticeSession.StartPracticeSessionCommand? capturedCommand = null;
        var senderMock = new Moq.Mock<MediatR.ISender>();
        senderMock
            .Setup(s => s.Send(
                Moq.It.IsAny<OralExamination.Application.Features.Practice.Commands.StartPracticeSession.StartPracticeSessionCommand>(),
                Moq.It.IsAny<CancellationToken>()))
            .Callback<object, CancellationToken>((cmd, _) =>
            {
                capturedCommand = (OralExamination.Application.Features.Practice.Commands.StartPracticeSession.StartPracticeSessionCommand)cmd;
            })
            .Returns(Task.FromResult(OralExamination.Application.Common.Models.Result<OralExamination.Application.Features.Practice.DTOs.StartPracticeSessionResponse>.Success(
                new OralExamination.Application.Features.Practice.DTOs.StartPracticeSessionResponse(
                    Guid.NewGuid(),
                    60,
                    new List<OralExamination.Application.Features.Practice.DTOs.PracticeQuestionDto>()))));

        var controller = new global::API.Controllers.v1.PracticeController(senderMock.Object);
        var courseId = Guid.NewGuid();
        var studentId = Guid.NewGuid();

        var user = new System.Security.Claims.ClaimsPrincipal(
            new System.Security.Claims.ClaimsIdentity(
                new[] { new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier, studentId.ToString()) },
                "TestAuth"));
        controller.ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext
        {
            HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext { User = user }
        };

        var request = new OralExamination.Application.Features.Practice.DTOs.StartPracticeSessionRequest(
            CourseId: courseId,
            StudentId: studentId,
            PracticeMode: "full_session",
            SelectedDifficulties: new List<string> { "easy", "medium" },
            TotalQuestions: 6);

        var actionResult = await controller.StartSession(request);

        actionResult.Should().BeOfType<Microsoft.AspNetCore.Mvc.OkObjectResult>();
        capturedCommand.Should().NotBeNull();
        capturedCommand!.CourseId.Should().Be(courseId);
        capturedCommand.StudentId.Should().Be(studentId);
        capturedCommand.IsFullSession.Should().BeTrue();
        capturedCommand.QuestionCount.Should().Be(6);
        capturedCommand.Difficulty.Should().Be("easy");
        capturedCommand.Difficulties.Should().BeEquivalentTo(new[] { "easy", "medium" });
    }

    private sealed class CaptureHttpMessageHandler(Func<string, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content != null
                ? await request.Content.ReadAsStringAsync(cancellationToken)
                : string.Empty;
            return responder(body);
        }
    }
}
