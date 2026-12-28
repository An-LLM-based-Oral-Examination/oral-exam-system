using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;
using OralExamination.Application.Features.Practice.Commands.StartPracticeSession;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeAnswer;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeBatch;
using OralExamination.Application.Features.Practice.Commands.UploadAudioPractice;
using OralExamination.Application.Features.Practice.Queries.GetPracticeRuntimeConfig;
using OralExamination.Application.Features.Practice.Queries.GetPracticeSession;
using OralExamination.Application.Features.QuestionBank.ReviewRequests;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.UnitTests.TestSupport;
using Xunit;

namespace OralExamination.UnitTests.Features;

public sealed class Wave3VoiceModeBufferAndBatchReviewTests
{
    private const string ValidSampleAnswer =
        "Đây là đáp án mẫu chuẩn học thuật có độ dài tối thiểu 50 ký tự để vượt qua kiểm định phê duyệt câu hỏi.";

    private static OralExamDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"wave3-qa-{Guid.NewGuid():N}")
            .Options);

    private static byte[] CreateValidWavBytes()
    {
        var bytes = new byte[320];
        bytes[0] = (byte)'R';
        bytes[1] = (byte)'I';
        bytes[2] = (byte)'F';
        bytes[3] = (byte)'F';
        bytes[8] = (byte)'W';
        bytes[9] = (byte)'A';
        bytes[10] = (byte)'V';
        bytes[11] = (byte)'E';
        return bytes;
    }

    private static ClaimsPrincipal CreateStudentPrincipal(Guid studentId) =>
        new(new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, studentId.ToString()),
            new Claim(ClaimTypes.Role, UserRole.Student)
        ], "TestAuth"));

    private static Rubric CreateValidRubric(Guid courseId, out RubricCriterion crit1, out RubricCriterion crit2)
    {
        var rubricId = Guid.NewGuid();
        crit1 = new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubricId,
            CriterionName = "Độ chính xác kiến thức",
            Description = "Trình bày chính xác khái niệm cốt lõi",
            MaxScore = 5.00m,
            Weight = 0.50m,
            BloomLevel = BloomLevel.Understand,
            OrderIndex = 1
        };
        crit2 = new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubricId,
            CriterionName = "Ví dụ và vận dụng",
            Description = "Đưa ra ví dụ thực tế rõ ràng",
            MaxScore = 5.00m,
            Weight = 0.50m,
            BloomLevel = BloomLevel.Apply,
            OrderIndex = 2
        };

        return new Rubric
        {
            Id = rubricId,
            CourseId = courseId,
            Name = "Rubric Wave 3",
            Description = "Rubric chuẩn 10 điểm",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria = new List<RubricCriterion> { crit1, crit2 }
        };
    }

    private static Mock<IAiGradingService> CreatePassingAiGradingMock()
    {
        var mock = new Mock<IAiGradingService>();
        mock.Setup(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((AiGradingRequest req, CancellationToken _) => new AiGradingResult
            {
                Score = 8.0m,
                ConfidenceScore = 0.92m,
                Feedback = "Câu trả lời rõ ràng và bám sát tiêu chí.",
                CotTrace = "Phân tích CoT chuẩn.",
                Details = req.Criteria.Select(c => new GradingDetailDto
                {
                    CriterionId = c.Id,
                    Score = Math.Round(c.MaxScore * 0.8m, 2, MidpointRounding.AwayFromZero),
                    Comment = "Đạt mức tốt."
                }).ToList()
            });
        return mock;
    }

    private static async Task<(Course Course, User Student, List<PracticeQuestion> Questions, Rubric Rubric)> SeedLearningCourseAsync(
        OralExamDbContext context,
        int transcriptBufferSeconds,
        string examInputMode = ExamInputMode.VoiceWithTranscriptEdit,
        string? systemConfigBufferValue = null,
        string courseCode = "PRN231")
    {
        var courseId = Guid.NewGuid();
        var studentId = Guid.NewGuid();
        var cloId = Guid.NewGuid();

        var student = new User
        {
            Id = studentId,
            Email = $"sv-{studentId:N}@fpt.edu.vn",
            FullName = "Sinh Viên Kiểm Thử Wave 3",
            StudentCode = $"SE{Math.Abs(studentId.GetHashCode()) % 900000 + 100000}",
            Role = UserRole.Student,
            IsActive = true
        };

        var course = new Course
        {
            Id = courseId,
            Code = courseCode,
            Name = $"Môn học {courseCode}",
            TranscriptBufferSeconds = transcriptBufferSeconds,
            ExamInputMode = examInputMode,
            MaxFollowUpQuestions = 2,
            MaxMockExamsPerDay = 5,
            MockExamTotalQuestions = 2,
            MockExamDurationMinutes = 30,
            IsActive = true
        };

        var clo = new CourseClo
        {
            Id = cloId,
            CourseId = courseId,
            CloCode = "CLO1",
            Description = "Hiểu và vận dụng kiến thức nền tảng",
            BloomLevel = BloomLevel.Apply,
            IsActive = true
        };

        var rubric = CreateValidRubric(courseId, out _, out _);

        var q1 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            CloId = cloId,
            RubricId = rubric.Id,
            Title = "Câu hỏi 1",
            Content = "Trình bày nguyên lý Dependency Injection trong .NET 8.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Remember,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var q2 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            CloId = cloId,
            RubricId = rubric.Id,
            Title = "Câu hỏi 2",
            Content = "So sánh Scoped, Transient và Singleton lifetime trong DI container.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var q3 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            CloId = cloId,
            RubricId = rubric.Id,
            Title = "Câu hỏi 3",
            Content = "Phân tích rủi ro Captive Dependency khi tiêm Scoped vào Singleton.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var mockStructure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            BlueprintGroupId = Guid.NewGuid(),
            CourseId = courseId,
            CreatedBy = studentId,
            Name = "Cấu trúc thi thử chuẩn",
            StructureKind = ExamStructureKind.Mock,
            TotalQuestions = 2,
            DurationMinutes = 30,
            BloomDistribution = "{\"Remember\": 1, \"Understand\": 1}",
            IsActive = true
        };

        context.Users.Add(student);
        context.Courses.Add(course);
        context.CourseClos.Add(clo);
        context.Rubrics.Add(rubric);
        context.PracticeQuestions.AddRange(q1, q2, q3);
        context.ExamStructures.Add(mockStructure);

        if (systemConfigBufferValue is not null)
        {
            context.SystemConfigs.Add(new SystemConfig
            {
                Id = Guid.NewGuid(),
                Key = "TranscriptBufferSeconds",
                Value = systemConfigBufferValue
            });
        }

        await context.SaveChangesAsync();
        await StudentEnrollmentFixture.EnrollAsync(context, courseId, studentId);

        return (course, student, new List<PracticeQuestion> { q1, q2, q3 }, rubric);
    }

    // ════════════════════════════════════════════════════════════════════════
    // B4: TranscriptBufferSeconds Course-First Priority + Clamping Across ALL 7 Handlers
    // ════════════════════════════════════════════════════════════════════════

    [Theory(DisplayName = "B4-Helper: ResolveTranscriptBufferSeconds ưu tiên Course (>0) -> SystemConfig -> 60 và kẹp [10, 300]")]
    [InlineData(95, "120", 95)]
    [InlineData(0, "120", 120)]
    [InlineData(-10, "45", 45)]
    [InlineData(null, "75", 75)]
    [InlineData(0, null, 60)]
    [InlineData(0, "", 60)]
    [InlineData(0, "invalid-int", 60)]
    [InlineData(null, "not-a-number", 60)]
    [InlineData(4, "120", 10)]
    [InlineData(999, "120", 300)]
    [InlineData(0, "3", 10)]
    [InlineData(0, "0", 10)]
    [InlineData(0, "-50", 10)]
    [InlineData(0, "650", 300)]
    public void B4_CourseLearningPolicyHelper_ResolveTranscriptBufferSeconds_AllBoundaryCases(
        int? courseBuffer,
        string? systemConfigValue,
        int expected)
    {
        var actual = CourseLearningPolicyHelper.ResolveTranscriptBufferSeconds(courseBuffer, systemConfigValue);
        actual.Should().Be(expected);
    }

    [Theory(DisplayName = "B3-Helper: NormalizeExamInputMode và IsVoiceOnly chuẩn hóa an toàn mọi đầu vào")]
    [InlineData("VoiceOnly", ExamInputMode.VoiceOnly, true)]
    [InlineData("  voiceonly  ", ExamInputMode.VoiceOnly, true)]
    [InlineData("VOICEONLY", ExamInputMode.VoiceOnly, true)]
    [InlineData("VoiceWithTranscriptEdit", ExamInputMode.VoiceWithTranscriptEdit, false)]
    [InlineData(null, ExamInputMode.VoiceWithTranscriptEdit, false)]
    [InlineData("", ExamInputMode.VoiceWithTranscriptEdit, false)]
    [InlineData("   ", ExamInputMode.VoiceWithTranscriptEdit, false)]
    [InlineData("ArbitraryMode", ExamInputMode.VoiceWithTranscriptEdit, false)]
    public void B3_CourseLearningPolicyHelper_NormalizeAndIsVoiceOnly(
        string? raw,
        string expectedNormalized,
        bool expectedIsVoiceOnly)
    {
        CourseLearningPolicyHelper.NormalizeExamInputMode(raw).Should().Be(expectedNormalized);
        CourseLearningPolicyHelper.IsVoiceOnly(raw).Should().Be(expectedIsVoiceOnly);
    }

    [Fact(DisplayName = "B4-All7Handlers-Override: Course.TranscriptBufferSeconds (>0) thắng SystemConfig trên cả 7 handlers MF-01/MF-02")]
    public async Task B4_AllSevenHandlers_CourseOverrideWinsOverSystemConfig()
    {
        await using var context = CreateDbContext();
        var (course, student, questions, _) = await SeedLearningCourseAsync(
            context,
            transcriptBufferSeconds: 95,
            examInputMode: ExamInputMode.VoiceWithTranscriptEdit,
            systemConfigBufferValue: "120");

        // 1. StartPracticeSessionCommandHandler
        var startPractice = await new StartPracticeSessionCommandHandler(context).Handle(
            new StartPracticeSessionCommand(student.Id, course.Id, "easy", 1, false, null),
            CancellationToken.None);
        startPractice.IsSuccess.Should().BeTrue(startPractice.Error);
        startPractice.Value.TranscriptBufferSeconds.Should().Be(95);

        // 2. GetPracticeRuntimeConfigQueryHandler (with CourseId)
        var runtimeConfig = await new GetPracticeRuntimeConfigQueryHandler(context).Handle(
            new GetPracticeRuntimeConfigQuery(course.Id, student.Id),
            CancellationToken.None);
        runtimeConfig.IsSuccess.Should().BeTrue(runtimeConfig.Error);
        runtimeConfig.Value.TranscriptBufferSeconds.Should().Be(95);

        // 3. GetPracticeSessionQueryHandler
        var practiceDetail = await new GetPracticeSessionQueryHandler(context).Handle(
            new GetPracticeSessionQuery(startPractice.Value.SessionId, student.Id),
            CancellationToken.None);
        practiceDetail.IsSuccess.Should().BeTrue(practiceDetail.Error);
        practiceDetail.Value.TranscriptBufferSeconds.Should().Be(95);

        // 4. StartMockExamCommandHandler
        var startMock = await new StartMockExamCommandHandler(context).Handle(
            new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false),
            CancellationToken.None);
        startMock.IsSuccess.Should().BeTrue(startMock.Error);
        startMock.Value.TranscriptBufferSeconds.Should().Be(95);

        // 5. ResumeMockExamSessionQueryHandler
        var resumeMock = await new ResumeMockExamSessionQueryHandler(context).Handle(
            new ResumeMockExamSessionQuery(startMock.Value.SessionId, student.Id),
            CancellationToken.None);
        resumeMock.IsSuccess.Should().BeTrue(resumeMock.Error);
        resumeMock.Value.TranscriptBufferSeconds.Should().Be(95);

        // 6. SubmitMockExamSessionCommandHandler
        var mockAnswers = await context.MockExamAnswers
            .Where(a => a.SessionId == startMock.Value.SessionId && !a.IsFollowUp)
            .ToListAsync();
        mockAnswers.First().AnswerText = "Dependency injection giúp đảo ngược điều khiển giữa module.";
        mockAnswers.First().Status = "answered";
        await context.SaveChangesAsync();

        var aiMock = CreatePassingAiGradingMock();
        var submitMock = await new SubmitMockExamSessionCommandHandler(context, aiMock.Object).Handle(
            new SubmitMockExamSessionCommand(startMock.Value.SessionId, student.Id),
            CancellationToken.None);
        submitMock.IsSuccess.Should().BeTrue(submitMock.Error);
        submitMock.Value.TranscriptBufferSeconds.Should().Be(95);

        // 7. GetMockExamSessionDetailQueryHandler
        var mockDetail = await new GetMockExamSessionDetailQueryHandler(context).Handle(
            new GetMockExamSessionDetailQuery(startMock.Value.SessionId, student.Id, AttemptLazyGrading: false),
            CancellationToken.None);
        mockDetail.IsSuccess.Should().BeTrue(mockDetail.Error);
        mockDetail.Value.TranscriptBufferSeconds.Should().Be(95);

        // Xác nhận runtime config không truyền CourseId vẫn lấy SystemConfig = 120
        var runtimeWithoutCourse = await new GetPracticeRuntimeConfigQueryHandler(context).Handle(
            new GetPracticeRuntimeConfigQuery(CourseId: null, StudentId: student.Id),
            CancellationToken.None);
        runtimeWithoutCourse.IsSuccess.Should().BeTrue();
        runtimeWithoutCourse.Value.TranscriptBufferSeconds.Should().Be(120);
        questions.Should().NotBeEmpty();
    }

    [Fact(DisplayName = "B4-All7Handlers-Fallback: Course.TranscriptBufferSeconds <= 0 dùng SystemConfig trên cả 7 handlers MF-01/MF-02")]
    public async Task B4_AllSevenHandlers_CourseZeroFallsBackToSystemConfig()
    {
        await using var context = CreateDbContext();
        var (course, student, _, _) = await SeedLearningCourseAsync(
            context,
            transcriptBufferSeconds: 0,
            examInputMode: ExamInputMode.VoiceWithTranscriptEdit,
            systemConfigBufferValue: "135");

        var startPractice = await new StartPracticeSessionCommandHandler(context).Handle(
            new StartPracticeSessionCommand(student.Id, course.Id, "easy", 1, false, null),
            CancellationToken.None);
        startPractice.IsSuccess.Should().BeTrue(startPractice.Error);
        startPractice.Value.TranscriptBufferSeconds.Should().Be(135);

        var runtimeConfig = await new GetPracticeRuntimeConfigQueryHandler(context).Handle(
            new GetPracticeRuntimeConfigQuery(course.Id, student.Id),
            CancellationToken.None);
        runtimeConfig.IsSuccess.Should().BeTrue();
        runtimeConfig.Value.TranscriptBufferSeconds.Should().Be(135);

        var practiceDetail = await new GetPracticeSessionQueryHandler(context).Handle(
            new GetPracticeSessionQuery(startPractice.Value.SessionId, student.Id),
            CancellationToken.None);
        practiceDetail.IsSuccess.Should().BeTrue();
        practiceDetail.Value.TranscriptBufferSeconds.Should().Be(135);

        var startMock = await new StartMockExamCommandHandler(context).Handle(
            new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false),
            CancellationToken.None);
        startMock.IsSuccess.Should().BeTrue(startMock.Error);
        startMock.Value.TranscriptBufferSeconds.Should().Be(135);

        var resumeMock = await new ResumeMockExamSessionQueryHandler(context).Handle(
            new ResumeMockExamSessionQuery(startMock.Value.SessionId, student.Id),
            CancellationToken.None);
        resumeMock.IsSuccess.Should().BeTrue();
        resumeMock.Value.TranscriptBufferSeconds.Should().Be(135);

        var submitMock = await new SubmitMockExamSessionCommandHandler(context, CreatePassingAiGradingMock().Object).Handle(
            new SubmitMockExamSessionCommand(startMock.Value.SessionId, student.Id),
            CancellationToken.None);
        submitMock.IsSuccess.Should().BeTrue(submitMock.Error);
        submitMock.Value.TranscriptBufferSeconds.Should().Be(135);

        var mockDetail = await new GetMockExamSessionDetailQueryHandler(context).Handle(
            new GetMockExamSessionDetailQuery(startMock.Value.SessionId, student.Id, AttemptLazyGrading: false),
            CancellationToken.None);
        mockDetail.IsSuccess.Should().BeTrue();
        mockDetail.Value.TranscriptBufferSeconds.Should().Be(135);
    }

    [Fact(DisplayName = "B4-All7Handlers-DefaultAndClamp: Cả hai thiếu/lỗi dùng mặc định 60; giá trị ngoài biên kẹp cứng [10, 300]")]
    public async Task B4_AllSevenHandlers_Default60WhenInvalidAndClampOutOfRange()
    {
        // Phần 1: Cả Course (=0) lẫn SystemConfig (chuỗi hỏng) -> default 60 trên cả 7 handlers
        await using (var context = CreateDbContext())
        {
            var (course, student, _, _) = await SeedLearningCourseAsync(
                context,
                transcriptBufferSeconds: 0,
                systemConfigBufferValue: "invalid-buffer");

            var startPractice = await new StartPracticeSessionCommandHandler(context).Handle(
                new StartPracticeSessionCommand(student.Id, course.Id, "easy", 1, false, null),
                CancellationToken.None);
            startPractice.Value.TranscriptBufferSeconds.Should().Be(60);

            (await new GetPracticeRuntimeConfigQueryHandler(context).Handle(
                new GetPracticeRuntimeConfigQuery(course.Id, student.Id), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(60);

            (await new GetPracticeSessionQueryHandler(context).Handle(
                new GetPracticeSessionQuery(startPractice.Value.SessionId, student.Id), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(60);

            var startMock = await new StartMockExamCommandHandler(context).Handle(
                new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), CancellationToken.None);
            startMock.Value.TranscriptBufferSeconds.Should().Be(60);

            (await new ResumeMockExamSessionQueryHandler(context).Handle(
                new ResumeMockExamSessionQuery(startMock.Value.SessionId, student.Id), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(60);

            (await new SubmitMockExamSessionCommandHandler(context, CreatePassingAiGradingMock().Object).Handle(
                new SubmitMockExamSessionCommand(startMock.Value.SessionId, student.Id), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(60);

            (await new GetMockExamSessionDetailQueryHandler(context).Handle(
                new GetMockExamSessionDetailQuery(startMock.Value.SessionId, student.Id, AttemptLazyGrading: false), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(60);
        }

        // Phần 2: Clamping [10, 300] ở cả hai biên trên (Course=999 -> 300) và biên dưới (Course=0 + Sys=3 -> 10)
        await using (var context = CreateDbContext())
        {
            var (highCourse, student, _, _) = await SeedLearningCourseAsync(
                context,
                transcriptBufferSeconds: 999,
                systemConfigBufferValue: "3");

            (await new StartPracticeSessionCommandHandler(context).Handle(
                new StartPracticeSessionCommand(student.Id, highCourse.Id, "easy", 1, false, null), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(300);
            (await new GetPracticeRuntimeConfigQueryHandler(context).Handle(
                new GetPracticeRuntimeConfigQuery(highCourse.Id, student.Id), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(300);
            (await new StartMockExamCommandHandler(context).Handle(
                new StartMockExamCommand(highCourse.Id, student.Id, HasFollowUp: false), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(300);

            // Đổi course buffer = 0 để rơi về SystemConfig = "3" -> clamp lên 10
            highCourse.TranscriptBufferSeconds = 0;
            await context.SaveChangesAsync();

            (await new GetPracticeRuntimeConfigQueryHandler(context).Handle(
                new GetPracticeRuntimeConfigQuery(highCourse.Id, student.Id), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(10);
            (await new StartMockExamCommandHandler(context).Handle(
                new StartMockExamCommand(highCourse.Id, student.Id, HasFollowUp: false), CancellationToken.None))
                .Value.TranscriptBufferSeconds.Should().Be(10);
        }
    }

    // ════════════════════════════════════════════════════════════════════════
    // B3: Course.ExamInputMode Exposure Across All 6 DTOs & VoiceOnly Enforcement
    // ════════════════════════════════════════════════════════════════════════

    [Theory(DisplayName = "B3-DTOs: Cả 6 DTO phản hồi MF-01/MF-02 đều trả đúng ExamInputMode (VoiceOnly vs VoiceWithTranscriptEdit)")]
    [InlineData(ExamInputMode.VoiceOnly, ExamInputMode.VoiceOnly)]
    [InlineData(ExamInputMode.VoiceWithTranscriptEdit, ExamInputMode.VoiceWithTranscriptEdit)]
    public async Task B3_AllSixDtos_ExposeCourseExamInputModeAccurately(string configuredMode, string expectedMode)
    {
        await using var context = CreateDbContext();
        var (course, student, _, _) = await SeedLearningCourseAsync(
            context,
            transcriptBufferSeconds: 60,
            examInputMode: configuredMode);

        // DTO 1: StartPracticeSessionResponse (kiểm cả 3 nhánh: per_question on-demand, full_session progressive, single difficulty)
        var startOnDemand = await new StartPracticeSessionCommandHandler(context).Handle(
            new StartPracticeSessionCommand(student.Id, course.Id, null, null, false, null, new List<string> { "easy" }, "per_question"),
            CancellationToken.None);
        startOnDemand.IsSuccess.Should().BeTrue(startOnDemand.Error);
        startOnDemand.Value.ExamInputMode.Should().Be(expectedMode);

        var startProgressive = await new StartPracticeSessionCommandHandler(context).Handle(
            new StartPracticeSessionCommand(student.Id, course.Id, "progressive", 3, true, null),
            CancellationToken.None);
        startProgressive.IsSuccess.Should().BeTrue(startProgressive.Error);
        startProgressive.Value.ExamInputMode.Should().Be(expectedMode);

        var startSingle = await new StartPracticeSessionCommandHandler(context).Handle(
            new StartPracticeSessionCommand(student.Id, course.Id, "easy", 1, false, null),
            CancellationToken.None);
        startSingle.IsSuccess.Should().BeTrue(startSingle.Error);
        startSingle.Value.ExamInputMode.Should().Be(expectedMode);

        // DTO 2: PracticeRuntimeConfigDto
        var runtimeConfig = await new GetPracticeRuntimeConfigQueryHandler(context).Handle(
            new GetPracticeRuntimeConfigQuery(course.Id, student.Id),
            CancellationToken.None);
        runtimeConfig.IsSuccess.Should().BeTrue();
        runtimeConfig.Value.ExamInputMode.Should().Be(expectedMode);

        // DTO 3: PracticeSessionDetailDto
        var practiceDetail = await new GetPracticeSessionQueryHandler(context).Handle(
            new GetPracticeSessionQuery(startSingle.Value.SessionId, student.Id),
            CancellationToken.None);
        practiceDetail.IsSuccess.Should().BeTrue();
        practiceDetail.Value.ExamInputMode.Should().Be(expectedMode);

        // DTO 4: StartMockExamResponse
        var startMock = await new StartMockExamCommandHandler(context).Handle(
            new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false),
            CancellationToken.None);
        startMock.IsSuccess.Should().BeTrue(startMock.Error);
        startMock.Value.ExamInputMode.Should().Be(expectedMode);

        // DTO 5: ResumeMockExamResponse
        var resumeMock = await new ResumeMockExamSessionQueryHandler(context).Handle(
            new ResumeMockExamSessionQuery(startMock.Value.SessionId, student.Id),
            CancellationToken.None);
        resumeMock.IsSuccess.Should().BeTrue(resumeMock.Error);
        resumeMock.Value.ExamInputMode.Should().Be(expectedMode);

        // DTO 6a: MockExamScorecardDto từ SubmitMockExamSessionCommandHandler
        var submitMock = await new SubmitMockExamSessionCommandHandler(context, CreatePassingAiGradingMock().Object).Handle(
            new SubmitMockExamSessionCommand(startMock.Value.SessionId, student.Id),
            CancellationToken.None);
        submitMock.IsSuccess.Should().BeTrue(submitMock.Error);
        submitMock.Value.ExamInputMode.Should().Be(expectedMode);

        // DTO 6b: MockExamScorecardDto từ GetMockExamSessionDetailQueryHandler
        var mockDetail = await new GetMockExamSessionDetailQueryHandler(context).Handle(
            new GetMockExamSessionDetailQuery(startMock.Value.SessionId, student.Id, AttemptLazyGrading: false),
            CancellationToken.None);
        mockDetail.IsSuccess.Should().BeTrue(mockDetail.Error);
        mockDetail.Value.ExamInputMode.Should().Be(expectedMode);
    }

    [Fact(DisplayName = "B3-MF01-Answer: VoiceOnly chặn text tự gõ/sửa hoặc replay chéo SV bằng VOICE_ONLY_MODE; chấp nhận transcript từ UploadAudioPractice")]
    public async Task B3_PracticeSubmitAnswer_VoiceOnly_RejectsManualAndCrossStudent_AcceptsVerifiedStt()
    {
        await using var context = CreateDbContext();
        var (course, student, questions, _) = await SeedLearningCourseAsync(
            context,
            transcriptBufferSeconds: 60,
            examInputMode: ExamInputMode.VoiceOnly);

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            StudentId = student.Id,
            CourseId = course.Id,
            PracticeMode = "per_question",
            SelectedQuestionIdsJson = PracticeSession.SerializeQuestionIds([questions[0].Id]),
            Status = "in_progress",
            StartedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow
        };
        context.PracticeSessions.Add(session);
        await context.SaveChangesAsync();

        var queueMock = new Mock<IGradingQueueChannel>();
        var submitHandler = new SubmitPracticeAnswerCommandHandler(context, queueMock.Object);

        // 1. Chặn văn bản gõ tay / chỉnh sửa chưa qua Server STT
        var manualText = $"Văn bản sinh viên tự gõ tay không qua mic {Guid.NewGuid():N}";
        var manualRes = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(session.Id, questions[0].Id, student.Id, manualText, false, null),
            CancellationToken.None);
        manualRes.IsSuccess.Should().BeFalse();
        manualRes.Error.Should().StartWith("VOICE_ONLY_MODE:");
        (await context.PracticeAnswers.CountAsync(a => a.SessionId == session.Id)).Should().Be(0);
        queueMock.Verify(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()), Times.Never);

        // 2. Chặn replay transcript đã xác thực của một sinh viên KHÁC
        var otherStudentId = Guid.NewGuid();
        var otherStudentTranscript = $"Bản bóc băng của sinh viên khác {Guid.NewGuid():N}";
        TranscriptHelper.RegisterVerifiedTranscript(otherStudentTranscript, otherStudentId);
        var crossStudentRes = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(session.Id, questions[0].Id, student.Id, otherStudentTranscript, false, null),
            CancellationToken.None);
        crossStudentRes.IsSuccess.Should().BeFalse();
        crossStudentRes.Error.Should().StartWith("VOICE_ONLY_MODE:");

        // 3. Chấp nhận transcript được xác thực thật bởi UploadAudioPractice cho đúng sinh viên này
        var verifiedServerTranscript = $"Dependency Injection tách biệt khởi tạo phụ thuộc {Guid.NewGuid():N}";
        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(
                It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(verifiedServerTranscript, verifiedServerTranscript, "CloudflareWhisper", false, null, 0.96));
        sttMock.Setup(s => s.NormalizeTranscript(It.IsAny<string>())).Returns<string>(t => t);

        var uploadHandler = new UploadAudioPracticeCommandHandler(sttMock.Object, context);
        using var wavStream = new MemoryStream(CreateValidWavBytes());
        var uploadRes = await uploadHandler.Handle(
            new UploadAudioPracticeCommand(wavStream, "answer.wav", "audio/wav", null, null, student.Id, session.Id),
            CancellationToken.None);
        uploadRes.IsSuccess.Should().BeTrue(uploadRes.Error);
        uploadRes.Value.Transcript.Should().Be(verifiedServerTranscript);

        // Thử sửa 1 từ sau khi bóc băng -> vẫn bị chặn!
        var editedRes = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(session.Id, questions[0].Id, student.Id, $"{verifiedServerTranscript} đã tự sửa thêm", false, null),
            CancellationToken.None);
        editedRes.IsSuccess.Should().BeFalse();
        editedRes.Error.Should().StartWith("VOICE_ONLY_MODE:");

        // Nộp nguyên văn transcript từ Server STT -> thành công!
        var validRes = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(session.Id, questions[0].Id, student.Id, uploadRes.Value.Transcript, false, null),
            CancellationToken.None);
        validRes.IsSuccess.Should().BeTrue(validRes.Error);
        (await context.PracticeAnswers.CountAsync(a => a.SessionId == session.Id)).Should().Be(1);
        queueMock.Verify(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact(DisplayName = "B3-MF01-Batch: VoiceOnly chặn batch có bất kỳ câu tự sửa (atomic), chấp nhận STT verified + câu bỏ qua trống; VoiceWithTranscriptEdit vẫn cho sửa")]
    public async Task B3_PracticeSubmitBatch_VoiceOnlyAndEditableModes()
    {
        // A. VoiceOnly mode
        await using (var context = CreateDbContext())
        {
            var (course, student, questions, _) = await SeedLearningCourseAsync(
                context,
                transcriptBufferSeconds: 60,
                examInputMode: ExamInputMode.VoiceOnly);

            var session = new PracticeSession
            {
                Id = Guid.NewGuid(),
                StudentId = student.Id,
                CourseId = course.Id,
                PracticeMode = "full_session",
                SelectedQuestionIdsJson = PracticeSession.SerializeQuestionIds([questions[0].Id, questions[1].Id, questions[2].Id]),
                Status = "in_progress",
                StartedAt = DateTime.UtcNow,
                LastActivityAt = DateTime.UtcNow
            };
            context.PracticeSessions.Add(session);
            await context.SaveChangesAsync();

            var verified1 = $"Câu trả lời giọng nói chuẩn một {Guid.NewGuid():N}";
            var sttMock = new Mock<ISpeechToTextService>();
            sttMock.Setup(s => s.TranscribeDetailedAsync(
                    It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new SpeechTranscriptionResult(verified1, verified1, "CloudflareWhisper", false, null, 0.95));
            sttMock.Setup(s => s.NormalizeTranscript(It.IsAny<string>())).Returns<string>(t => t);

            using var wav = new MemoryStream(CreateValidWavBytes());
            var uploadRes = await new UploadAudioPracticeCommandHandler(sttMock.Object, context).Handle(
                new UploadAudioPracticeCommand(wav, "q1.wav", "audio/wav", null, null, student.Id, session.Id),
                CancellationToken.None);
            uploadRes.IsSuccess.Should().BeTrue();

            var queueMock = new Mock<IGradingQueueChannel>();
            var batchHandler = new SubmitPracticeBatchCommandHandler(context, queueMock.Object);

            // Batch chứa 1 câu verified + 1 câu tự gõ -> phải chặn nguyên khối với VOICE_ONLY_MODE
            var rejectedBatch = await batchHandler.Handle(
                new SubmitPracticeBatchCommand(session.Id, student.Id,
                [
                    new BatchAnswerDto(questions[0].Id, verified1, false, null),
                    new BatchAnswerDto(questions[1].Id, $"Văn bản giả mạo trong batch {Guid.NewGuid():N}", false, null),
                    new BatchAnswerDto(questions[2].Id, string.Empty, false, null)
                ]),
                CancellationToken.None);

            rejectedBatch.IsSuccess.Should().BeFalse();
            rejectedBatch.Error.Should().StartWith("VOICE_ONLY_MODE:");
            (await context.PracticeAnswers.CountAsync(a => a.SessionId == session.Id)).Should().Be(0);
            (await context.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).Status.Should().Be("in_progress");
            queueMock.Verify(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()), Times.Never);

            // Batch gồm 1 câu verified + 2 câu bỏ qua trống ("", "   ") -> chấp nhận và chỉ enqueue câu đã trả lời
            var acceptedBatch = await batchHandler.Handle(
                new SubmitPracticeBatchCommand(session.Id, student.Id,
                [
                    new BatchAnswerDto(questions[0].Id, verified1, false, null),
                    new BatchAnswerDto(questions[1].Id, string.Empty, false, null),
                    new BatchAnswerDto(questions[2].Id, "   ", false, null)
                ]),
                CancellationToken.None);

            acceptedBatch.IsSuccess.Should().BeTrue(acceptedBatch.Error);
            var savedAnswers = await context.PracticeAnswers.Where(a => a.SessionId == session.Id).ToListAsync();
            savedAnswers.Should().HaveCount(3);
            savedAnswers.Count(a => a.Status == "pending").Should().Be(1);
            savedAnswers.Count(a => a.Status == "graded" && a.AnswerText == string.Empty).Should().Be(2);
            queueMock.Verify(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()), Times.Once);
        }

        // B. VoiceWithTranscriptEdit mode vẫn cho phép văn bản chỉnh sửa bình thường ở cả Answer & Batch
        await using (var context = CreateDbContext())
        {
            var (course, student, questions, _) = await SeedLearningCourseAsync(
                context,
                transcriptBufferSeconds: 60,
                examInputMode: ExamInputMode.VoiceWithTranscriptEdit);

            var perQuestionSession = new PracticeSession
            {
                Id = Guid.NewGuid(),
                StudentId = student.Id,
                CourseId = course.Id,
                PracticeMode = "per_question",
                SelectedQuestionIdsJson = PracticeSession.SerializeQuestionIds([questions[0].Id]),
                Status = "in_progress",
                StartedAt = DateTime.UtcNow,
                LastActivityAt = DateTime.UtcNow
            };
            var fullSession = new PracticeSession
            {
                Id = Guid.NewGuid(),
                StudentId = student.Id,
                CourseId = course.Id,
                PracticeMode = "full_session",
                SelectedQuestionIdsJson = PracticeSession.SerializeQuestionIds([questions[0].Id, questions[1].Id]),
                Status = "in_progress",
                StartedAt = DateTime.UtcNow,
                LastActivityAt = DateTime.UtcNow
            };
            context.PracticeSessions.AddRange(perQuestionSession, fullSession);
            await context.SaveChangesAsync();

            var queueMock = new Mock<IGradingQueueChannel>();

            var editableSingle = await new SubmitPracticeAnswerCommandHandler(context, queueMock.Object).Handle(
                new SubmitPracticeAnswerCommand(perQuestionSession.Id, questions[0].Id, student.Id, "Văn bản chỉnh sửa thuật ngữ bình thường", false, null),
                CancellationToken.None);
            editableSingle.IsSuccess.Should().BeTrue(editableSingle.Error);

            var editableBatch = await new SubmitPracticeBatchCommandHandler(context, queueMock.Object).Handle(
                new SubmitPracticeBatchCommand(fullSession.Id, student.Id,
                [
                    new BatchAnswerDto(questions[0].Id, "Văn bản hiệu đính câu 1", false, null),
                    new BatchAnswerDto(questions[1].Id, "Văn bản hiệu đính câu 2", false, null)
                ]),
                CancellationToken.None);
            editableBatch.IsSuccess.Should().BeTrue(editableBatch.Error);
        }
    }

    [Fact(DisplayName = "B3-MF01-UploadAudio: VoiceOnly chặn fallback ClientTranscript giả mạo khi STT lỗi/trống")]
    public async Task B3_UploadAudioPractice_VoiceOnly_RejectsSpoofedClientTranscriptFallback()
    {
        await using var context = CreateDbContext();
        var (voiceOnlyCourse, student, questions, _) = await SeedLearningCourseAsync(
            context,
            transcriptBufferSeconds: 60,
            examInputMode: ExamInputMode.VoiceOnly);

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            StudentId = student.Id,
            CourseId = voiceOnlyCourse.Id,
            PracticeMode = "per_question",
            SelectedQuestionIdsJson = PracticeSession.SerializeQuestionIds([questions[0].Id]),
            Status = "in_progress",
            StartedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow
        };
        context.PracticeSessions.Add(session);
        await context.SaveChangesAsync();

        // STT gặp lỗi mạng tạm thời (không phải server-confirmed silence) nhưng Client gửi ClientTranscript giả mạo
        var failingStt = new Mock<ISpeechToTextService>();
        failingStt.Setup(s => s.TranscribeDetailedAsync(
                It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("Upstream STT timeout"));
        failingStt.Setup(s => s.NormalizeTranscript(It.IsAny<string>())).Returns<string>(t => t);

        var handler = new UploadAudioPracticeCommandHandler(failingStt.Object, context);
        var spoofedClientText = $"Câu trả lời giả mạo từ client {Guid.NewGuid():N}";
        using var wavStream = new MemoryStream(CreateValidWavBytes());
        var res = await handler.Handle(
            new UploadAudioPracticeCommand(wavStream, "fake.wav", "audio/wav", spoofedClientText, null, student.Id, session.Id),
            CancellationToken.None);

        res.IsSuccess.Should().BeFalse("VoiceOnly tuyệt đối không chấp nhận ClientTranscript chưa xác thực server");
        TranscriptHelper.IsVerifiedServerTranscript(spoofedClientText, student.Id).Should().BeFalse();

        // Đối chứng: khi môn học cho phép chỉnh sửa (VoiceWithTranscriptEdit) + header WAV thật + lỗi tạm thời -> fallback hoạt động
        voiceOnlyCourse.ExamInputMode = ExamInputMode.VoiceWithTranscriptEdit;
        await context.SaveChangesAsync();

        using var wavStream2 = new MemoryStream(CreateValidWavBytes());
        var editableFallbackRes = await handler.Handle(
            new UploadAudioPracticeCommand(wavStream2, "real.wav", "audio/wav", spoofedClientText, null, student.Id, session.Id),
            CancellationToken.None);
        editableFallbackRes.IsSuccess.Should().BeTrue(editableFallbackRes.Error);
        editableFallbackRes.Value.Transcript.Should().Be(spoofedClientText);
    }

    [Fact(DisplayName = "B3-MF02-SubmitAnswer: VoiceOnly chặn DirectTranscript-only và spoofed DirectTranscript khi STT lỗi, vẫn nhận audio STT thật; VoiceWithTranscriptEdit vẫn cho sửa thuật ngữ")]
    public async Task B3_MockExamSubmitAnswer_VoiceOnlyEnforcementAndEditableRegression()
    {
        const string initialVoiceText = "Dependency injection giúp giảm sự phụ thuộc giữa các lớp trong kiến trúc sạch";
        const string minorTermRevision = "Dependency Injection giúp giảm sự phụ thuộc giữa các lớp trong kiến trúc sạch";

        // A. VoiceOnly mode
        await using (var context = CreateDbContext())
        {
            var (course, student, questions, _) = await SeedLearningCourseAsync(
                context,
                transcriptBufferSeconds: 60,
                examInputMode: ExamInputMode.VoiceOnly);

            var session = new MockExamSession
            {
                Id = Guid.NewGuid(),
                StudentId = student.Id,
                CourseId = course.Id,
                HasFollowUp = false,
                Status = "in_progress",
                StartedAt = DateTime.UtcNow.AddMinutes(-2),
                ExpiresAt = DateTime.UtcNow.AddMinutes(25)
            };
            var answer = new MockExamAnswer
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                QuestionId = questions[0].Id,
                OrderIndex = 1,
                AnswerText = initialVoiceText,
                InitialVoiceTranscript = initialVoiceText,
                Status = "answered",
                AnsweredAt = DateTime.UtcNow.AddMinutes(-1),
                IsFollowUp = false
            };
            session.Answers.Add(answer);
            context.MockExamSessions.Add(session);
            await context.SaveChangesAsync();

            var sttMock = new Mock<ISpeechToTextService>();
            sttMock.Setup(s => s.NormalizeTranscript(It.IsAny<string>())).Returns<string>(t => t);

            var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

            // 1. Chặn DirectTranscript-only (dù là hiệu đính nhỏ trên câu đã có giọng nói) -> VOICE_ONLY_MODE
            var editOnlyRes = await handler.Handle(
                new SubmitMockExamAnswerCommand(
                    SessionId: session.Id,
                    StudentId: student.Id,
                    QuestionId: questions[0].Id,
                    AudioStream: null,
                    FileName: null,
                    ContentType: null,
                    TimeTakenSeconds: 12,
                    DirectTranscript: minorTermRevision,
                    AnswerId: answer.Id),
                CancellationToken.None);

            editOnlyRes.IsSuccess.Should().BeFalse();
            editOnlyRes.Error.Should().StartWith("VOICE_ONLY_MODE:");
            (await context.MockExamAnswers.AsNoTracking().SingleAsync(a => a.Id == answer.Id))
                .AnswerText.Should().Be(initialVoiceText);

            // 2. Chặn bypass gửi kèm audio + DirectTranscript giả mạo khi server STT gặp lỗi tạm thời
            sttMock.Setup(s => s.TranscribeDetailedAsync(
                    It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
                .ThrowsAsync(new HttpRequestException("Temporary STT outage"));
            var spoofedWithAudio = $"Văn bản giả gửi kèm file âm thanh {Guid.NewGuid():N}";
            using (var wavStream = new MemoryStream(CreateValidWavBytes()))
            {
                var spoofRes = await handler.Handle(
                    new SubmitMockExamAnswerCommand(
                        SessionId: session.Id,
                        StudentId: student.Id,
                        QuestionId: questions[0].Id,
                        AudioStream: wavStream,
                        FileName: "spoof.wav",
                        ContentType: "audio/wav",
                        TimeTakenSeconds: 15,
                        DirectTranscript: spoofedWithAudio,
                        AnswerId: answer.Id),
                    CancellationToken.None);

                spoofRes.IsSuccess.Should().BeFalse("VoiceOnly không được fallback về DirectTranscript chưa xác thực khi STT thất bại");
                (await context.MockExamAnswers.AsNoTracking().SingleAsync(a => a.Id == answer.Id))
                    .AnswerText.Should().Be(initialVoiceText);
            }

            // 3. Chấp nhận ghi âm thật qua Server STT trong chế độ VoiceOnly
            var realServerTranscript = $"Ghi âm lại bằng giọng nói thật qua Whisper STT {Guid.NewGuid():N}";
            sttMock.Setup(s => s.TranscribeDetailedAsync(
                    It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new SpeechTranscriptionResult(realServerTranscript, realServerTranscript, "CloudflareWhisper", false, null, 0.94));

            using (var wavStream = new MemoryStream(CreateValidWavBytes()))
            {
                var realAudioRes = await handler.Handle(
                    new SubmitMockExamAnswerCommand(
                        SessionId: session.Id,
                        StudentId: student.Id,
                        QuestionId: questions[0].Id,
                        AudioStream: wavStream,
                        FileName: "real.wav",
                        ContentType: "audio/wav",
                        TimeTakenSeconds: 20,
                        DirectTranscript: null,
                        AnswerId: answer.Id),
                    CancellationToken.None);

                realAudioRes.IsSuccess.Should().BeTrue(realAudioRes.Error);
                realAudioRes.Value.Transcript.Should().Be(realServerTranscript);
                var updated = await context.MockExamAnswers.AsNoTracking().SingleAsync(a => a.Id == answer.Id);
                updated.AnswerText.Should().Be(realServerTranscript);
                updated.InitialVoiceTranscript.Should().Be(realServerTranscript);
            }
        }

        // B. VoiceWithTranscriptEdit mode vẫn cho phép hiệu đính thuật ngữ nhẹ qua DirectTranscript
        await using (var context = CreateDbContext())
        {
            var (course, student, questions, _) = await SeedLearningCourseAsync(
                context,
                transcriptBufferSeconds: 60,
                examInputMode: ExamInputMode.VoiceWithTranscriptEdit);

            var session = new MockExamSession
            {
                Id = Guid.NewGuid(),
                StudentId = student.Id,
                CourseId = course.Id,
                HasFollowUp = false,
                Status = "in_progress",
                StartedAt = DateTime.UtcNow.AddMinutes(-2),
                ExpiresAt = DateTime.UtcNow.AddMinutes(25)
            };
            var answer = new MockExamAnswer
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                QuestionId = questions[0].Id,
                OrderIndex = 1,
                AnswerText = initialVoiceText,
                InitialVoiceTranscript = initialVoiceText,
                Status = "answered",
                AnsweredAt = DateTime.UtcNow.AddMinutes(-1),
                IsFollowUp = false
            };
            session.Answers.Add(answer);
            context.MockExamSessions.Add(session);
            await context.SaveChangesAsync();

            var sttMock = new Mock<ISpeechToTextService>();
            sttMock.Setup(s => s.NormalizeTranscript(It.IsAny<string>())).Returns<string>(t => t);

            var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);
            var revisionRes = await handler.Handle(
                new SubmitMockExamAnswerCommand(
                    SessionId: session.Id,
                    StudentId: student.Id,
                    QuestionId: questions[0].Id,
                    AudioStream: null,
                    FileName: null,
                    ContentType: null,
                    TimeTakenSeconds: 18,
                    DirectTranscript: minorTermRevision,
                    AnswerId: answer.Id),
                CancellationToken.None);

            revisionRes.IsSuccess.Should().BeTrue(revisionRes.Error);
            revisionRes.Value.Transcript.Should().Be(minorTermRevision);
        }
    }

    [Fact(DisplayName = "B3-Controllers-422: PracticeController (SubmitAnswer & SubmitBatch) và MockExamsController (SubmitAnswer) ánh xạ VOICE_ONLY_MODE sang HTTP 422 ProblemDetails")]
    public async Task B3_Controllers_MapVoiceOnlyModeToHttp422ProblemDetails()
    {
        var studentId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var questionId = Guid.NewGuid();
        const string voiceOnlyError = "VOICE_ONLY_MODE: Môn học chỉ cho phép trả lời bằng giọng nói.";

        // 1. PracticeController.SubmitAnswer -> 422 + errorCode = VOICE_ONLY_MODE
        var practiceSender = new Mock<ISender>();
        practiceSender.Setup(s => s.Send(It.IsAny<SubmitPracticeAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Guid>.Failure(voiceOnlyError));
        practiceSender.Setup(s => s.Send(It.IsAny<SubmitPracticeBatchCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Unit>.Failure(voiceOnlyError));

        var practiceController = new PracticeController(practiceSender.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = CreateStudentPrincipal(studentId) }
            }
        };

        var answerActionResult = await practiceController.SubmitAnswer(
            sessionId,
            new SubmitPracticeAnswerRequest(questionId, studentId, "Text tự nhập", false, null),
            CancellationToken.None);
        var answer422 = answerActionResult.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        answer422.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        var answerProblem = answer422.Value.Should().BeOfType<ProblemDetails>().Subject;
        answerProblem.Status.Should().Be(StatusCodes.Status422UnprocessableEntity);
        answerProblem.Extensions["errorCode"].Should().Be("VOICE_ONLY_MODE");
        answerProblem.Detail.Should().NotStartWith("VOICE_ONLY_MODE:");

        // 2. PracticeController.SubmitBatch -> 422 + errorCode = VOICE_ONLY_MODE
        var batchActionResult = await practiceController.SubmitBatch(
            sessionId,
            new SubmitPracticeBatchRequest(studentId, [new BatchAnswerDto(questionId, "Text tự nhập", false, null)]),
            CancellationToken.None);
        var batch422 = batchActionResult.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        batch422.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        var batchProblem = batch422.Value.Should().BeOfType<ProblemDetails>().Subject;
        batchProblem.Status.Should().Be(StatusCodes.Status422UnprocessableEntity);
        batchProblem.Extensions["errorCode"].Should().Be("VOICE_ONLY_MODE");
        batchProblem.Detail.Should().NotStartWith("VOICE_ONLY_MODE:");

        // 3. MockExamsController.SubmitAnswer -> 422 + errorCode = VOICE_ONLY_MODE
        var mockSender = new Mock<ISender>();
        mockSender.Setup(s => s.Send(It.IsAny<SubmitMockExamAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitMockExamAnswerResponse>.Failure(voiceOnlyError));

        var mockController = new MockExamsController(mockSender.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = CreateStudentPrincipal(studentId) }
            }
        };

        var mockActionResult = await mockController.SubmitAnswer(
            sessionId,
            new SubmitMockExamAnswerFormRequest
            {
                QuestionId = questionId,
                Transcript = "Văn bản hiệu đính tay",
                TimeTakenSeconds = 10
            },
            CancellationToken.None);
        var mock422 = mockActionResult.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        mock422.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        var mockProblem = mock422.Value.Should().BeOfType<ProblemDetails>().Subject;
        mockProblem.Status.Should().Be(StatusCodes.Status422UnprocessableEntity);
        mockProblem.Extensions["errorCode"].Should().Be("VOICE_ONLY_MODE");
        mockProblem.Detail.Should().NotStartWith("VOICE_ONLY_MODE:");
    }

    // ════════════════════════════════════════════════════════════════════════
    // B5: QuestionReviewRequestService.Decide — TBM Self-Approval Alignment
    // ════════════════════════════════════════════════════════════════════════

    [Fact(DisplayName = "B5-PracticeSelfApprove: TBM phụ trách môn ĐƯỢC phép tự duyệt câu hỏi practice của chính mình và không gửi self-notification")]
    public async Task B5_QuestionReviewRequestDecide_OwningDepartmentHead_CanSelfApprovePracticeItems_WithoutSelfNotification()
    {
        await using var context = CreateDbContext();
        var tbmId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var programId = Guid.NewGuid();

        var tbm = new User
        {
            Id = tbmId,
            Email = "tbm-b5@fpt.edu.vn",
            FullName = "Trưởng Bộ Môn SE",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var program = new AcademicProgram
        {
            Id = programId,
            Code = "SE",
            Name = "Software Engineering",
            DepartmentHeadUserId = tbmId,
            IsActive = true
        };
        var course = new Course
        {
            Id = courseId,
            Code = "PRN231",
            Name = "PRN231",
            AcademicProgramId = programId,
            DepartmentHeadUserId = tbmId,
            IsActive = true
        };
        var rubric = CreateValidRubric(courseId, out _, out _);
        var pq = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            RubricId = rubric.Id,
            Title = "Câu luyện tập do TBM soạn",
            Content = "Giải thích nguyên lý Clean Architecture trong .NET 8.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            SubmittedBy = tbmId,
            IsActive = false,
            IsDeleted = false
        };
        pq.Rubric = rubric;

        var request = new QuestionReviewRequest
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            SubmittedBy = tbmId,
            SubmittedAt = DateTime.UtcNow,
            Version = 1
        };
        var item = new QuestionReviewRequestItem
        {
            Id = Guid.NewGuid(),
            RequestId = request.Id,
            QuestionId = pq.Id,
            UsageScope = "practice",
            SnapshotJson = ReviewQuestionSnapshot.From(pq).ToJson(),
            Decision = "PENDING"
        };
        request.Items.Add(item);

        context.Users.Add(tbm);
        context.AcademicPrograms.Add(program);
        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.PracticeQuestions.Add(pq);
        context.QuestionReviewRequests.Add(request);
        await context.SaveChangesAsync();

        var service = new QuestionReviewRequestService(context);
        var result = await service.Decide(
            tbmId,
            request.Id,
            new ReviewRequestDecision([item.Id], ApprovalStatus.Approved, "Đạt chuẩn luyện tập", 1),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);

        var updatedQ = await context.PracticeQuestions.AsNoTracking().SingleAsync(q => q.Id == pq.Id);
        updatedQ.ApprovalStatus.Should().Be(ApprovalStatus.Approved);
        updatedQ.IsActive.Should().BeTrue();
        updatedQ.ApprovedBy.Should().Be(tbmId);
        updatedQ.ApprovedAt.Should().NotBeNull();

        var updatedItem = await context.QuestionReviewRequestItems.AsNoTracking().SingleAsync(i => i.Id == item.Id);
        updatedItem.Decision.Should().Be(ApprovalStatus.Approved);
        updatedItem.ReviewedBy.Should().Be(tbmId);

        var updatedReq = await context.QuestionReviewRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id);
        updatedReq.Version.Should().Be(2);

        (await context.Notifications.CountAsync()).Should().Be(0, "Không được tự gửi thông báo cho chính mình khi TBM tự duyệt câu hỏi practice");
    }

    [Fact(DisplayName = "B5-ExamSelfApproveBlocked: TBM KHÔNG được tự duyệt câu hỏi exam (kể cả khi người khác gửi request), và batch hỗn hợp bị chặn nguyên tử (0 duyệt dở dang)")]
    public async Task B5_QuestionReviewRequestDecide_BlocksExamSelfApprovalAndMixedBatchAtomically()
    {
        await using var context = CreateDbContext();
        var tbmId = Guid.NewGuid();
        var otherLecturerId = Guid.NewGuid();
        var courseId = Guid.NewGuid();

        var tbm = new User { Id = tbmId, Email = "tbm-exam@fpt.edu.vn", FullName = "TBM Exam", Role = UserRole.DepartmentHead, IsActive = true };
        var otherLecturer = new User { Id = otherLecturerId, Email = "lec-exam@fpt.edu.vn", FullName = "GV Khác", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = courseId, Code = "SWP391", Name = "SWP391", DepartmentHeadUserId = tbmId, IsActive = true };
        var rubric = CreateValidRubric(courseId, out _, out _);

        var tbmPracticeQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            RubricId = rubric.Id,
            Title = "Practice của TBM",
            Content = "Trình bày các tầng của kiến trúc sạch.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Remember,
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            SubmittedBy = tbmId,
            IsActive = false,
            IsDeleted = false
        };
        tbmPracticeQ.Rubric = rubric;

        var tbmExamQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            QuestionTypeId = Guid.NewGuid(),
            RubricId = rubric.Id,
            Title = "Exam của TBM",
            Content = "Thiết kế sơ đồ phân tầng cho hệ thống thi vấn đáp.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Analyze,
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            SubmittedBy = tbmId,
            IsActive = false,
            IsDeleted = false,
            IsPaperCopy = false
        };
        tbmExamQ.Rubric = rubric;

        // Request 1: Mixed batch (practice của TBM đặt trước + exam của TBM đặt sau)
        var mixedRequest = new QuestionReviewRequest
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            SubmittedBy = tbmId,
            SubmittedAt = DateTime.UtcNow,
            Version = 1
        };
        var mixedPracticeItem = new QuestionReviewRequestItem
        {
            Id = Guid.NewGuid(),
            RequestId = mixedRequest.Id,
            QuestionId = tbmPracticeQ.Id,
            UsageScope = "practice",
            SnapshotJson = ReviewQuestionSnapshot.From(tbmPracticeQ).ToJson(),
            Decision = "PENDING"
        };
        var mixedExamItem = new QuestionReviewRequestItem
        {
            Id = Guid.NewGuid(),
            RequestId = mixedRequest.Id,
            QuestionId = tbmExamQ.Id,
            UsageScope = "exam",
            SnapshotJson = ReviewQuestionSnapshot.From(tbmExamQ).ToJson(),
            Decision = "PENDING"
        };
        mixedRequest.Items.Add(mixedPracticeItem);
        mixedRequest.Items.Add(mixedExamItem);

        // Request 2: Chỉ có exam item của TBM, kể cả khi người tạo batch là lecturer khác (test anti-bypass via e.SubmittedBy)
        var examByOtherSubmitterRequest = new QuestionReviewRequest
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            SubmittedBy = otherLecturerId,
            SubmittedAt = DateTime.UtcNow,
            Version = 1
        };
        var examByTbmItem = new QuestionReviewRequestItem
        {
            Id = Guid.NewGuid(),
            RequestId = examByOtherSubmitterRequest.Id,
            QuestionId = tbmExamQ.Id,
            UsageScope = "exam",
            SnapshotJson = ReviewQuestionSnapshot.From(tbmExamQ).ToJson(),
            Decision = "PENDING"
        };
        examByOtherSubmitterRequest.Items.Add(examByTbmItem);

        // Request 3: Exam do giảng viên khác soạn -> TBM ĐƯỢC duyệt và gửi thông báo cho giảng viên đó
        var otherLecExamQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            QuestionTypeId = Guid.NewGuid(),
            RubricId = rubric.Id,
            Title = "Exam của GV khác",
            Content = "Phân tích kỹ thuật kiểm thử tích hợp PostgreSQL.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            SubmittedBy = otherLecturerId,
            IsActive = false,
            IsDeleted = false,
            IsPaperCopy = false
        };
        otherLecExamQ.Rubric = rubric;

        var otherLecRequest = new QuestionReviewRequest
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            SubmittedBy = otherLecturerId,
            SubmittedAt = DateTime.UtcNow,
            Version = 1
        };
        var otherLecExamItem = new QuestionReviewRequestItem
        {
            Id = Guid.NewGuid(),
            RequestId = otherLecRequest.Id,
            QuestionId = otherLecExamQ.Id,
            UsageScope = "exam",
            SnapshotJson = ReviewQuestionSnapshot.From(otherLecExamQ).ToJson(),
            Decision = "PENDING"
        };
        otherLecRequest.Items.Add(otherLecExamItem);

        context.Users.AddRange(tbm, otherLecturer);
        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.PracticeQuestions.Add(tbmPracticeQ);
        context.CourseQuestionTypes.AddRange(
            new CourseQuestionType { Id = tbmExamQ.QuestionTypeId, CourseId = courseId, Name = "Oral", CreatedBy = tbmId },
            new CourseQuestionType { Id = otherLecExamQ.QuestionTypeId, CourseId = courseId, Name = "Discussion", CreatedBy = tbmId });
        context.ExamQuestions.AddRange(tbmExamQ, otherLecExamQ);
        context.QuestionReviewRequests.AddRange(mixedRequest, examByOtherSubmitterRequest, otherLecRequest);
        await context.SaveChangesAsync();

        var service = new QuestionReviewRequestService(context);

        // 1. Duyệt riêng exam item của chính mình -> FORBIDDEN
        var singleExamRes = await service.Decide(
            tbmId,
            mixedRequest.Id,
            new ReviewRequestDecision([mixedExamItem.Id], ApprovalStatus.Approved, null, 1),
            CancellationToken.None);
        singleExamRes.IsSuccess.Should().BeFalse();
        singleExamRes.Error.Should().StartWith("FORBIDDEN:");

        // 2. Duyệt batch hỗn hợp [practice của TBM, exam của TBM] -> FORBIDDEN nguyên tử, KHÔNG duyệt dở dang practice item
        var mixedRes = await service.Decide(
            tbmId,
            mixedRequest.Id,
            new ReviewRequestDecision([mixedPracticeItem.Id, mixedExamItem.Id], ApprovalStatus.Approved, null, 1),
            CancellationToken.None);
        mixedRes.IsSuccess.Should().BeFalse();
        mixedRes.Error.Should().StartWith("FORBIDDEN:");

        var practiceAfterMixed = await context.PracticeQuestions.AsNoTracking().SingleAsync(q => q.Id == tbmPracticeQ.Id);
        practiceAfterMixed.ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview, "Batch hỗn hợp bị từ chối phải giữ nguyên trạng thái practice item");
        practiceAfterMixed.IsActive.Should().BeFalse();
        var examAfterMixed = await context.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == tbmExamQ.Id);
        examAfterMixed.ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);
        examAfterMixed.IsActive.Should().BeFalse();
        (await context.QuestionReviewRequestItems.AsNoTracking().Where(i => i.RequestId == mixedRequest.Id).ToListAsync())
            .Should().OnlyContain(i => i.Decision == "PENDING");
        (await context.QuestionReviewRequests.AsNoTracking().SingleAsync(r => r.Id == mixedRequest.Id))
            .Version.Should().Be(1);

        // 3. Chống lách luật khi giảng viên khác tạo request bọc câu exam do TBM soạn -> vẫn FORBIDDEN
        var proxyExamRes = await service.Decide(
            tbmId,
            examByOtherSubmitterRequest.Id,
            new ReviewRequestDecision([examByTbmItem.Id], ApprovalStatus.Approved, null, 1),
            CancellationToken.None);
        proxyExamRes.IsSuccess.Should().BeFalse();
        proxyExamRes.Error.Should().StartWith("FORBIDDEN:");

        // 4. Duyệt exam do giảng viên KHÁC soạn -> thành công và gửi 1 thông báo cho giảng viên đó
        var otherLecRes = await service.Decide(
            tbmId,
            otherLecRequest.Id,
            new ReviewRequestDecision([otherLecExamItem.Id], ApprovalStatus.Approved, "Câu thi đạt chuẩn", 1),
            CancellationToken.None);
        otherLecRes.IsSuccess.Should().BeTrue(otherLecRes.Error);
        (await context.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == otherLecExamQ.Id))
            .ApprovalStatus.Should().Be(ApprovalStatus.Approved);
        var notifications = await context.Notifications.AsNoTracking().ToListAsync();
        notifications.Should().ContainSingle(n => n.UserId == otherLecturerId);
    }

    [Fact(DisplayName = "B5-AuthGuard: TBM không phụ trách môn, TBM bị khóa và Lecturer vẫn bị chặn hoàn toàn khi gọi Decide")]
    public async Task B5_QuestionReviewRequestDecide_NonOwnerDepartmentHead_InactiveTbm_AndLecturer_StillBlocked()
    {
        await using var context = CreateDbContext();
        var ownerTbmId = Guid.NewGuid();
        var otherTbmId = Guid.NewGuid();
        var lecturerId = Guid.NewGuid();
        var courseId = Guid.NewGuid();

        var ownerTbm = new User { Id = ownerTbmId, Email = "owner@fpt.edu.vn", FullName = "Owner TBM", Role = UserRole.DepartmentHead, IsActive = true };
        var otherTbm = new User { Id = otherTbmId, Email = "other@fpt.edu.vn", FullName = "Other TBM", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = lecturerId, Email = "lec@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = courseId, Code = "PRJ301", Name = "PRJ301", DepartmentHeadUserId = ownerTbmId, IsActive = true };
        var rubric = CreateValidRubric(courseId, out _, out _);

        var pq = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            RubricId = rubric.Id,
            Title = "Practice guard test",
            Content = "Trình bày vòng đời Servlet trong Java Web.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Remember,
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            SubmittedBy = lecturerId,
            IsActive = false,
            IsDeleted = false
        };
        pq.Rubric = rubric;

        var request = new QuestionReviewRequest
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            SubmittedBy = lecturerId,
            SubmittedAt = DateTime.UtcNow,
            Version = 1
        };
        var item = new QuestionReviewRequestItem
        {
            Id = Guid.NewGuid(),
            RequestId = request.Id,
            QuestionId = pq.Id,
            UsageScope = "practice",
            SnapshotJson = ReviewQuestionSnapshot.From(pq).ToJson(),
            Decision = "PENDING"
        };
        request.Items.Add(item);

        context.Users.AddRange(ownerTbm, otherTbm, lecturer);
        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.PracticeQuestions.Add(pq);
        context.QuestionReviewRequests.Add(request);
        await context.SaveChangesAsync();

        var service = new QuestionReviewRequestService(context);
        var decision = new ReviewRequestDecision([item.Id], ApprovalStatus.Approved, null, 1);

        // 1. TBM không phụ trách môn -> NOT_FOUND
        var nonOwnerRes = await service.Decide(otherTbmId, request.Id, decision, CancellationToken.None);
        nonOwnerRes.IsSuccess.Should().BeFalse();
        nonOwnerRes.Error.Should().StartWith("NOT_FOUND:");

        // 2. Lecturer (người gửi) -> NOT_FOUND
        var lecturerRes = await service.Decide(lecturerId, request.Id, decision, CancellationToken.None);
        lecturerRes.IsSuccess.Should().BeFalse();
        lecturerRes.Error.Should().StartWith("NOT_FOUND:");

        // 3. TBM phụ trách nhưng tài khoản đã bị vô hiệu hóa -> NOT_FOUND
        ownerTbm.IsActive = false;
        await context.SaveChangesAsync();
        var inactiveOwnerRes = await service.Decide(ownerTbmId, request.Id, decision, CancellationToken.None);
        inactiveOwnerRes.IsSuccess.Should().BeFalse();
        inactiveOwnerRes.Error.Should().StartWith("NOT_FOUND:");

        // Dữ liệu DB không bị thay đổi sau mọi nỗ lực trái phép
        (await context.PracticeQuestions.AsNoTracking().SingleAsync(q => q.Id == pq.Id))
            .ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);
        (await context.QuestionReviewRequestItems.AsNoTracking().SingleAsync(i => i.Id == item.Id))
            .Decision.Should().Be("PENDING");
    }
}
