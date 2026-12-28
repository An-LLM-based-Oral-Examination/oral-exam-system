using System;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams.Common;

public sealed class DualModelGradingTraceParserTests
{
    [Fact]
    public void GeminiVerificationPreservesFirstScoreAndRecordsBothModels()
    {
        var result = DualModelGradingTraceParser.TryParse(
            "Feedback\n[GEMINI_PASS] Model=gemini-first Score=5.50\n[DUAL_PASS] Lượt 1: 5.50, Lượt 2: 6.00, Δ=0.50. Model=gemini-check")!;
        result.StatusCode.Should().Be("DUAL_PASS");
        result.JudgeAModel.Should().Be("gemini-first");
        result.JudgeBModel.Should().Be("gemini-check");
        result.Round1Delta.Should().Be(0.5m);
        result.FinalScore.Should().Be(5.5m);
    }

    [Fact]
    public void LegacyVerificationDoesNotInventModels()
    {
        var result = DualModelGradingTraceParser.TryParse("Feedback\r\n[DUAL_PASS] Lượt 1: 5,50, Lượt 2: 5,50, Δ=0,00.")!;
        result.JudgeAModel.Should().BeNull();
        result.JudgeBModel.Should().BeNull();
        result.JudgeBFinalScore.Should().Be(5.5m);
    }

    [Fact]
    public void TryParse_Round1Agreement_ExtractsModelsScoresWeightsAndReasonings()
    {
        const string trace =
            "[COUNCIL_R1_AGREEMENT] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | " +
            "R1(A=7.50, B=8.00, Δ1=0.50) | Weights(0.55/0.45), FinalScore=7.73, Confidence=0.92, IsSuspicious=False\n" +
            "[JudgeA] Sinh viên trình bày đủ tính đóng gói và đa hình.\n" +
            "Có ví dụ thực tế rõ ràng.\n" +
            "[JudgeB] Câu trả lời bám sát tiêu chí, thiếu nhẹ trường hợp ngoại lệ.\n" +
            "[FOLLOW_UP_PROMPT]: Hãy nêu thêm ví dụ về interface trong C#?";

        var summary = DualModelGradingTraceParser.TryParse(trace);

        summary.Should().NotBeNull();
        summary!.StatusCode.Should().Be("COUNCIL_R1_AGREEMENT");
        summary.JudgeAModel.Should().Be("gemini-3.8-flash");
        summary.JudgeBModel.Should().Be("gpt-5-mini");
        summary.JudgeARound1Score.Should().Be(7.50m);
        summary.JudgeBRound1Score.Should().Be(8.00m);
        summary.Round1Delta.Should().Be(0.50m);
        summary.HasRound2.Should().BeFalse();
        summary.JudgeAFinalScore.Should().Be(7.50m);
        summary.JudgeBFinalScore.Should().Be(8.00m);
        summary.JudgeAWeight.Should().Be(0.55m);
        summary.JudgeBWeight.Should().Be(0.45m);
        summary.FinalScore.Should().Be(7.73m);
        summary.ConfidenceScore.Should().Be(0.92m);
        summary.IsDegradedSingleModel.Should().BeFalse();
        summary.JudgeAReasoning.Should().Be("Sinh viên trình bày đủ tính đóng gói và đa hình.\nCó ví dụ thực tế rõ ràng.");
        summary.JudgeBReasoning.Should().Be("Câu trả lời bám sát tiêu chí, thiếu nhẹ trường hợp ngoại lệ.");
    }

    [Theory]
    [InlineData("COUNCIL_R2_CONVERGED")]
    [InlineData("COUNCIL_R2_DIVERGED")]
    public void TryParse_Round2Tags_ExtractsBothRoundsShiftsAndFinalScores(string statusCode)
    {
        var trace =
            $"[{statusCode}] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | " +
            "R1(A=6.00, B=7.50, Δ1=1.50) | R2(A=6.75, B=7.00, Δ2=0.25, ShiftA=0.75, ShiftB=-0.50) | " +
            "Weights(0.50/0.50), FinalScore=6.88, Confidence=0.86, IsSuspicious=False\n" +
            "[JudgeA] Điều chỉnh sau khi đối chiếu dẫn chứng.\n" +
            "[JudgeB] Giảm nhẹ ở tiêu chí ví dụ thực tế.";

        var summary = DualModelGradingTraceParser.TryParse(trace);

        summary.Should().NotBeNull();
        summary!.StatusCode.Should().Be(statusCode);
        summary.HasRound2.Should().BeTrue();
        summary.JudgeARound1Score.Should().Be(6.00m);
        summary.JudgeBRound1Score.Should().Be(7.50m);
        summary.Round1Delta.Should().Be(1.50m);
        summary.JudgeARound2Score.Should().Be(6.75m);
        summary.JudgeBRound2Score.Should().Be(7.00m);
        summary.Round2Delta.Should().Be(0.25m);
        summary.JudgeAShift.Should().Be(0.75m);
        summary.JudgeBShift.Should().Be(-0.50m);
        summary.JudgeAFinalScore.Should().Be(6.75m);
        summary.JudgeBFinalScore.Should().Be(7.00m);
    }

    [Theory]
    [InlineData("COUNCIL_ESCALATED")]
    [InlineData("ROUND2_PARTIAL_FAILURE")]
    public void TryParse_EscalatedAndRound2PartialFailure_PreservesRound1Scores(string statusCode)
    {
        var trace =
            $"[{statusCode}] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | " +
            "R1(A=4.25, B=7.00, Δ1=2.75) | Weights(0.50/0.50), FinalScore=5.63, Confidence=0.58, IsSuspicious=True\n" +
            "[JudgeA] Trả lời thiếu trọng tâm.\n" +
            "[JudgeB] Trả lời có ý đúng chính.";

        var summary = DualModelGradingTraceParser.TryParse(trace);

        summary.Should().NotBeNull();
        summary!.StatusCode.Should().Be(statusCode);
        summary.HasRound2.Should().BeFalse();
        summary.JudgeAFinalScore.Should().Be(4.25m);
        summary.JudgeBFinalScore.Should().Be(7.00m);
        summary.Round1Delta.Should().Be(2.75m);
        summary.IsDegradedSingleModel.Should().BeFalse();
    }

    [Fact]
    public void TryParse_DegradedOpenAiDown_MarksSingleModelWithGeminiSurviving()
    {
        const string trace =
            "[DUAL_MODEL_DEGRADED] JudgeA=gemini-3.8-flash, JudgeB=UNAVAILABLE | " +
            "R1(A=8.25, B=N/A) | Weights(1.00/0.00), FinalScore=8.25, Confidence=0.68, IsSuspicious=True\n" +
            "Gemini lập luận độc lập khi OpenAI gián đoạn.";

        var summary = DualModelGradingTraceParser.TryParse(trace);

        summary.Should().NotBeNull();
        summary!.StatusCode.Should().Be("DUAL_MODEL_DEGRADED");
        summary.IsDegradedSingleModel.Should().BeTrue();
        summary.JudgeAModel.Should().Be("gemini-3.8-flash");
        summary.JudgeBModel.Should().BeNull();
        summary.JudgeAFinalScore.Should().Be(8.25m);
        summary.JudgeBFinalScore.Should().BeNull();
        summary.JudgeAWeight.Should().Be(1.00m);
        summary.JudgeBWeight.Should().Be(0.00m);
        summary.JudgeAReasoning.Should().Be("Gemini lập luận độc lập khi OpenAI gián đoạn.");
        summary.JudgeBReasoning.Should().BeNull();
    }

    [Theory]
    [InlineData("Weights(0.00/1.00)")]
    [InlineData("Weights(1.00/0.00)")]
    public void TryParse_DegradedGeminiDown_NormalizesSurvivingOpenAiWeightsForBothNewAndLegacyFormats(string weightsSegment)
    {
        var trace =
            "[DUAL_MODEL_DEGRADED_GEMINI_DOWN] JudgeA=UNAVAILABLE, JudgeB=gpt-5-mini | " +
            $"R1(A=N/A, B=7.50) | {weightsSegment}, FinalScore=7.50, Confidence=0.68, IsSuspicious=True\n" +
            "OpenAI lập luận độc lập khi Gemini gián đoạn.";

        var summary = DualModelGradingTraceParser.TryParse(trace);

        summary.Should().NotBeNull();
        summary!.StatusCode.Should().Be("DUAL_MODEL_DEGRADED_GEMINI_DOWN");
        summary.IsDegradedSingleModel.Should().BeTrue();
        summary.JudgeAModel.Should().BeNull();
        summary.JudgeBModel.Should().Be("gpt-5-mini");
        summary.JudgeAFinalScore.Should().BeNull();
        summary.JudgeBFinalScore.Should().Be(7.50m);
        summary.JudgeAWeight.Should().Be(0.00m);
        summary.JudgeBWeight.Should().Be(1.00m);
        summary.JudgeAReasoning.Should().BeNull();
        summary.JudgeBReasoning.Should().Be("OpenAI lập luận độc lập khi Gemini gián đoạn.");
    }

    [Fact]
    public void TryParse_CommaDecimalLocaleTrace_ParsesAllNumbersSafely()
    {
        const string trace =
            "[COUNCIL_R1_AGREEMENT] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | " +
            "R1(A=7,50, B=8,00, Δ1=0,50) | Weights(0,55/0,45), FinalScore=7,73, Confidence=0,92, IsSuspicious=False";

        var summary = DualModelGradingTraceParser.TryParse(trace);

        summary.Should().NotBeNull();
        summary!.JudgeAFinalScore.Should().Be(7.50m);
        summary.JudgeBFinalScore.Should().Be(8.00m);
        summary.Round1Delta.Should().Be(0.50m);
        summary.JudgeAWeight.Should().Be(0.55m);
        summary.JudgeBWeight.Should().Be(0.45m);
        summary.FinalScore.Should().Be(7.73m);
        summary.ConfidenceScore.Should().Be(0.92m);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("[SYSTEM_FALLBACK] Chấm dự phòng không có 2 model.")]
    [InlineData("[PRECHECK_ZERO] Thí sinh không trả lời.")]
    [InlineData("[CoT Grading] Đáp án đúng 8/10.")]
    [InlineData("[UNKNOWN_TAG] JudgeA=gemini, JudgeB=gpt | R1(A=5.00, B=5.00)")]
    public void TryParse_NonCouncilOrMalformedTraces_ReturnsNull(string? cotTrace)
    {
        DualModelGradingTraceParser.TryParse(cotTrace).Should().BeNull();
    }

    [Fact]
    public async Task GetAuditAndAppealEvidenceHandlers_PopulateDualModelGradingOnMainFollowUpAndTopLevel()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        await using var context = new OralExamDbContext(options);

        var semesterId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        var questionId = Guid.NewGuid();
        var mainSubId = Guid.NewGuid();
        var followUpSubId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var appealId = Guid.NewGuid();

        var examiner = new User
        {
            Id = Guid.NewGuid(),
            Email = "examiner.dual@fe.edu.vn",
            FullName = "Giám khảo Đối chiếu",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var appealLecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "appeal.dual@fe.edu.vn",
            FullName = "Giảng viên Phúc khảo",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.dual@fpt.edu.vn",
            StudentCode = "SE180001",
            FullName = "Nguyen Van An",
            Role = UserRole.Student,
            IsActive = true
        };

        var mainTrace =
            "[COUNCIL_R1_AGREEMENT] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | " +
            "R1(A=8.00, B=8.50, Δ1=0.50) | Weights(0.50/0.50), FinalScore=8.25, Confidence=0.91, IsSuspicious=False\n" +
            "[JudgeA] Đủ ý chính.\n[JudgeB] Giải thích mạch lạc.";
        var followUpTrace =
            "[COUNCIL_R2_CONVERGED] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | " +
            "R1(A=6.00, B=7.50, Δ1=1.50) | R2(A=7.00, B=7.20, Δ2=0.20, ShiftA=1.00, ShiftB=-0.30) | " +
            "Weights(0.50/0.50), FinalScore=7.10, Confidence=0.84, IsSuspicious=False";

        context.Users.AddRange(examiner, appealLecturer, student);
        context.Semesters.Add(new Semester
        {
            Id = semesterId,
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(-1)),
            EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(2)),
            IsActive = true
        });
        context.Courses.Add(new Course
        {
            Id = courseId,
            Code = "SWD392",
            Name = "Software Architecture",
            IsActive = true
        });
        context.OfficialExamSessions.Add(new OfficialExamSession
        {
            Id = sessionId,
            SemesterId = semesterId,
            CourseId = courseId,
            Title = "SWD392 FE",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow),
            Status = "in_progress"
        });
        context.RealExamSessionShifts.Add(new RealExamSessionShift
        {
            Id = shiftId,
            SessionId = sessionId,
            ShiftName = "Ca 1 Dual",
            RoomLab = "P101",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddHours(-1),
            ExaminerUserId = examiner.Id,
            Status = "completed",
            IsExamPublished = true
        });
        context.ExamQuestions.Add(new ExamQuestion
        {
            Id = questionId,
            CourseId = courseId,
            Title = "OOP Pillars",
            Content = "Explain OOP.",
            SampleAnswer = "Encapsulation, inheritance, polymorphism, and abstraction in object-oriented design.",
            BloomLevel = "understand",
            Difficulty = "medium",
            IsActive = true
        });
        context.StudentExamTickets.Add(new StudentExamTicket
        {
            Id = ticketId,
            ShiftId = shiftId,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = "AI_GRADED"
        });
        context.ExamQuestionSubmissions.AddRange(
            new ExamQuestionSubmission
            {
                Id = mainSubId,
                TicketId = ticketId,
                ExamQuestionId = questionId,
                IsFollowUp = false,
                FollowUpIndex = 0,
                GradingStatus = "ai_graded",
                TranscriptWhisper = "Encapsulation and polymorphism.",
                AiScore = 8.25m,
                FinalScore = 8.25m,
                SubmittedAt = DateTime.UtcNow.AddMinutes(-2)
            },
            new ExamQuestionSubmission
            {
                Id = followUpSubId,
                TicketId = ticketId,
                ParentSubmissionId = mainSubId,
                ExamQuestionId = questionId,
                IsFollowUp = true,
                FollowUpIndex = 1,
                FollowUpPrompt = "Give an example.",
                GradingStatus = "ai_graded",
                TranscriptWhisper = "Using virtual and override.",
                AiScore = 7.10m,
                FinalScore = 7.10m,
                SubmittedAt = DateTime.UtcNow.AddMinutes(-1)
            });
        context.AiEvaluations.AddRange(
            new AiEvaluation
            {
                AnswerType = "exam",
                StudentId = student.Id,
                ExamSubmissionId = mainSubId,
                TotalScore = 8.25m,
                ConfidenceScore = 0.91m,
                CotTrace = mainTrace,
                EvaluatedAt = DateTime.UtcNow.AddMinutes(-1)
            },
            new AiEvaluation
            {
                AnswerType = "exam",
                StudentId = student.Id,
                ExamSubmissionId = followUpSubId,
                TotalScore = 7.10m,
                ConfidenceScore = 0.84m,
                CotTrace = followUpTrace,
                EvaluatedAt = DateTime.UtcNow
            });
        context.AppealRequests.Add(new AppealRequest
        {
            Id = appealId,
            TicketId = ticketId,
            StudentId = student.Id,
            Reason = "Đề nghị xem lại điểm chi tiết câu 1.",
            Status = AppealStatus.AssignedToLecturer,
            AssignedTo = appealLecturer.Id
        });
        await context.SaveChangesAsync();

        var auditHandler = new GetAuditEvidenceQueryHandler(context);
        var auditResult = await auditHandler.Handle(new GetAuditEvidenceQuery(shiftId, examiner.Id), CancellationToken.None);
        auditResult.IsSuccess.Should().BeTrue();
        var dto = auditResult.Value.Should().ContainSingle().Subject;

        dto.DualModelGrading.Should().NotBeNull();
        dto.DualModelGrading!.JudgeAModel.Should().Be("gemini-3.8-flash");
        dto.DualModelGrading.JudgeBModel.Should().Be("gpt-5-mini");
        dto.DualModelGrading.JudgeAFinalScore.Should().Be(8.00m);
        dto.DualModelGrading.JudgeBFinalScore.Should().Be(8.50m);

        dto.MainSubmissions.Should().ContainSingle();
        dto.MainSubmissions![0].DualModelGrading.Should().NotBeNull();
        dto.MainSubmissions[0].DualModelGrading!.Round1Delta.Should().Be(0.50m);

        dto.FollowUpItems.Should().ContainSingle();
        dto.FollowUpItems![0].DualModelGrading.Should().NotBeNull();
        dto.FollowUpItems[0].DualModelGrading!.HasRound2.Should().BeTrue();
        dto.FollowUpItems[0].DualModelGrading!.JudgeAFinalScore.Should().Be(7.00m);
        dto.FollowUpItems[0].DualModelGrading!.JudgeBFinalScore.Should().Be(7.20m);

        var appealHandler = new GetAppealEvidenceQueryHandler(context);
        var appealResult = await appealHandler.Handle(new GetAppealEvidenceQuery(appealId, appealLecturer.Id), CancellationToken.None);
        appealResult.IsSuccess.Should().BeTrue();
        appealResult.Value.MainSubmissions![0].DualModelGrading.Should().NotBeNull();
        appealResult.Value.MainSubmissions[0].DualModelGrading!.JudgeBModel.Should().Be("gpt-5-mini");
    }
}
