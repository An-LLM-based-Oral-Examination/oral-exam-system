using System;
using System.Collections.Generic;
using System.Linq;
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

public sealed class AuditEvidenceTimelineBuilderTests
{
    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }

    [Fact(DisplayName = "1. Parse TimestampsWhisper hỗ trợ segments[], words[], object wrapper và WebVTT string")]
    public void ParseTimestampsWhisper_Should_Handle_All_Supported_Variants_And_Invalid_Inputs()
    {
        // A. Cloudflare Whisper segments[]
        var segmentsJson = """
            [
              {"start": 0.0, "end": 6.5, "text": "Dependency Inversion giúp giảm phụ thuộc trực tiếp.", "avg_logprob": -0.15, "no_speech_prob": 0.05},
              {"start": 16.0, "end": 25.0, "text": "Tầng Application định nghĩa interface IRepository."}
            ]
            """;
        var (segs, gaps) = AuditEvidenceTimelineBuilder.ParseTimestampsWhisper(segmentsJson);
        segs.Should().HaveCount(2);
        gaps.Should().HaveCount(2);
        segs[0].Confidence.Should().NotBeNull();
        segs[0].Confidence!.Value.Should().BeGreaterThan(0.75);

        // B. Cloudflare Whisper words[]
        var wordsJson = """
            [
              {"word": "Clean", "start": 0.5, "end": 0.9},
              {"word": "Architecture.", "start": 1.0, "end": 1.6},
              {"word": "Repository", "start": 11.2, "end": 11.8},
              {"word": "pattern", "start": 11.9, "end": 12.4}
            ]
            """;
        var (wordSegs, rawWords) = AuditEvidenceTimelineBuilder.ParseTimestampsWhisper(wordsJson);
        rawWords.Should().HaveCount(4);
        wordSegs.Should().HaveCount(2);
        wordSegs[0].Text.Should().Be("Clean Architecture.");
        wordSegs[1].Text.Should().Be("Repository pattern");

        // C. JSON-encoded WebVTT string
        var vttJson = "\"WEBVTT\\n\\n00:00:01.000 --> 00:00:05.500\\nGiới thiệu kiến trúc 4 tầng\\n\\n00:00:15.000 --> 00:00:22.000\\nTách biệt Domain và Infrastructure\"";
        var (vttSegs, _) = AuditEvidenceTimelineBuilder.ParseTimestampsWhisper(vttJson);
        vttSegs.Should().HaveCount(2);
        vttSegs[0].StartSec.Should().BeApproximately(1.0, 0.01);
        vttSegs[1].EndSec.Should().BeApproximately(22.0, 0.01);

        // D. WebVTT vượt trần MaxReasonableAudioDurationSeconds (14_400s) -> bị lọc bỏ / chặn trần
        var hugeVtt = "WEBVTT\n\n999:00:00.000 --> 999:05:00.000\nInvalid huge timestamp\n\n00:00:05.000 --> 09:00:00.000\nClamped end";
        var (clampedVttSegs, _) = AuditEvidenceTimelineBuilder.ParseTimestampsWhisper(hugeVtt);
        clampedVttSegs.Should().HaveCount(1);
        clampedVttSegs[0].StartSec.Should().Be(5.0);
        clampedVttSegs[0].EndSec.Should().Be(14_400.0);

        // E. Malformed / null / empty -> []
        AuditEvidenceTimelineBuilder.ParseTimestampsWhisper(null).Segments.Should().BeEmpty();
        AuditEvidenceTimelineBuilder.ParseTimestampsWhisper("").Segments.Should().BeEmpty();
        AuditEvidenceTimelineBuilder.ParseTimestampsWhisper("{invalid-json").Segments.Should().BeEmpty();
    }

    [Fact(DisplayName = "2. RUBRIC_MATCH ưu tiên EvidenceQuote và fallback mượt sang Comment/CriterionName")]
    public void BuildForSubmission_Should_Emit_RubricMatch_With_Quote_Priority_And_Keyword_Fallback()
    {
        var ticketId = Guid.NewGuid();
        var questionId = Guid.NewGuid();
        var subId = Guid.NewGuid();
        var critQuoteId = Guid.NewGuid();
        var critFallbackId = Guid.NewGuid();
        var critZeroId = Guid.NewGuid();

        var ticket = new StudentExamTicket
        {
            Id = ticketId,
            ExamStartedAt = new DateTime(2026, 12, 8, 8, 0, 0, DateTimeKind.Utc),
            SubmittedAt = new DateTime(2026, 12, 8, 8, 1, 0, DateTimeKind.Utc)
        };

        var submission = new ExamQuestionSubmission
        {
            Id = subId,
            TicketId = ticketId,
            ExamQuestionId = questionId,
            AudioR2Url = "https://r2.example.com/01_SE170001.webm",
            TimestampsWhisper = """
                [
                  {"start": 0.0, "end": 10.0, "text": "Trong Clean Architecture tầng Domain không phụ thuộc Entity Framework Core."},
                  {"start": 10.5, "end": 22.0, "text": "Để phòng chống mất dữ liệu ta dùng BoundedChannel 1000 slots và Polly Retry."}
                ]
                """,
            TimeSpentSeconds = 25,
            SubmittedAt = new DateTime(2026, 12, 8, 8, 0, 25, DateTimeKind.Utc)
        };

        var eval = new AiEvaluation
        {
            Id = Guid.NewGuid(),
            AnswerType = "exam",
            ExamSubmissionId = subId,
            TotalScore = 7.5m,
            ConfidenceScore = 0.91m,
            Details =
            [
                new AiEvaluationDetail
                {
                    CriterionId = critQuoteId,
                    Score = 4.0m,
                    Comment = "Đạt yêu cầu. [EVIDENCE]: \"tầng Domain không phụ thuộc Entity Framework Core\"",
                    Criterion = new RubricCriterion { Id = critQuoteId, CriterionName = "Tách tầng Clean Architecture", MaxScore = 5m }
                },
                new AiEvaluationDetail
                {
                    CriterionId = critFallbackId,
                    Score = 3.5m,
                    Comment = "Đã nêu đúng cơ chế BoundedChannel và Polly Retry xử lý bất đồng bộ.",
                    Criterion = new RubricCriterion { Id = critFallbackId, CriterionName = "Chịu tải và phòng thủ", MaxScore = 4m }
                },
                new AiEvaluationDetail
                {
                    CriterionId = critZeroId,
                    Score = 0m,
                    Comment = "Không đề cập đến SignalR Hub.",
                    Criterion = new RubricCriterion { Id = critZeroId, CriterionName = "Realtime SignalR", MaxScore = 1m }
                }
            ]
        };

        var markers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: submission,
                LatestEvaluation: eval,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null));

        var rubricMarkers = markers.Where(m => m.Kind == EvidenceTimelineMarkerKind.RubricMatch).ToList();
        rubricMarkers.Should().HaveCount(2);

        var quoteMarker = rubricMarkers.Single(m => m.CriterionId == critQuoteId);
        quoteMarker.StartSec.Should().Be(0.0);
        quoteMarker.EndSec.Should().Be(10.0);
        quoteMarker.Quote.Should().Contain("Domain không phụ thuộc Entity Framework Core");

        var fallbackMarker = rubricMarkers.Single(m => m.CriterionId == critFallbackId);
        fallbackMarker.StartSec.Should().Be(10.5);
        fallbackMarker.EndSec.Should().Be(22.0);
        fallbackMarker.CriterionName.Should().Be("Chịu tải và phòng thủ");

        rubricMarkers.Should().NotContain(m => m.CriterionId == critZeroId);
    }

    [Fact(DisplayName = "3. SILENCE_GAP phát hiện khoảng lặng >= 8s (đầu bài & giữa câu) và bỏ qua gap < 8s")]
    public void BuildForSubmission_Should_Detect_SilenceGaps_At_Or_Above_Eight_Seconds()
    {
        var ticket = new StudentExamTicket { Id = Guid.NewGuid() };
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/01_SE170001.webm",
            TimestampsWhisper = """
                [
                  {"start": 9.0, "end": 14.0, "text": "Đoạn trả lời đầu tiên."},
                  {"start": 21.5, "end": 26.0, "text": "Nghỉ 7.5 giây không bị đánh dấu."},
                  {"start": 42.0, "end": 50.0, "text": "Nghỉ 16 giây bị đánh dấu mức cao."}
                ]
                """,
            TimeSpentSeconds = 50
        };

        var markers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: submission,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null));

        var silenceMarkers = markers.Where(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap).ToList();
        silenceMarkers.Should().HaveCount(2);

        silenceMarkers[0].StartSec.Should().Be(0.0);
        silenceMarkers[0].EndSec.Should().Be(9.0);
        silenceMarkers[0].Severity.Should().Be(AntiCheatSeverity.Medium);

        silenceMarkers[1].StartSec.Should().Be(26.0);
        silenceMarkers[1].EndSec.Should().Be(42.0);
        silenceMarkers[1].Severity.Should().Be(AntiCheatSeverity.High);
        // Kiểm chứng chính xác biên 8.0s (medium) và 15.0s (high)
        var boundarySub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/01_SE170001_boundary.webm",
            TimestampsWhisper = """
                [
                  {"start": 0.0, "end": 5.0, "text": "Câu đầu."},
                  {"start": 13.0, "end": 15.0, "text": "Đúng 8.0s."},
                  {"start": 30.0, "end": 35.0, "text": "Đúng 15.0s."}
                ]
                """,
            TimeSpentSeconds = 35
        };

        var boundarySilence = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: boundarySub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap)
            .ToList();

        boundarySilence.Should().HaveCount(2);
        boundarySilence[0].StartSec.Should().Be(5.0);
        boundarySilence[0].EndSec.Should().Be(13.0);
        boundarySilence[0].Severity.Should().Be(AntiCheatSeverity.Medium);
        boundarySilence[1].StartSec.Should().Be(15.0);
        boundarySilence[1].EndSec.Should().Be(30.0);
        boundarySilence[1].Severity.Should().Be(AntiCheatSeverity.High);
    }

    [Fact(DisplayName = "4. SUSPICIOUS đánh dấu đoạn Whisper độ tin cậy thấp và fallback khi submission bị gắn cờ")]
    public void BuildForSubmission_Should_Emit_Suspicious_Markers_From_Whisper_Logprob_And_Submission_Flag()
    {
        var ticket = new StudentExamTicket { Id = Guid.NewGuid() };
        var subWithLogprob = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/02_SE170002.webm",
            IsSuspicious = true,
            TimestampsWhisper = """
                [
                  {"start": 0.0, "end": 6.0, "text": "Âm thanh rõ ràng.", "avg_logprob": -0.10, "no_speech_prob": 0.02},
                  {"start": 6.5, "end": 12.0, "text": "Đoạn nhiễu không rõ lời.", "avg_logprob": -1.20, "no_speech_prob": 0.30}
                ]
                """,
            TimeSpentSeconds = 12
        };

        var markers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: subWithLogprob,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null));

        var suspicious = markers.Where(m => m.Kind == EvidenceTimelineMarkerKind.Suspicious).ToList();
        suspicious.Should().HaveCount(1);
        suspicious[0].StartSec.Should().Be(6.5);
        suspicious[0].EndSec.Should().Be(12.0);
        suspicious[0].Severity.Should().Be(AntiCheatSeverity.High);
        suspicious[0].Quote.Should().Contain("Đoạn nhiễu");

        // Fallback khi không có logprob theo segment nhưng submission/evaluation độ tin cậy thấp
        var subNoLogprob = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/02_SE170003.webm",
            IsSuspicious = false,
            TimestampsWhisper = """[{"start": 1.0, "end": 8.0, "text": "Câu trả lời ngắn."}]""",
            TimeSpentSeconds = 8
        };
        var lowConfEval = new AiEvaluation { ConfidenceScore = 0.58m };

        var fallbackSuspicious = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: subNoLogprob,
                LatestEvaluation: lowConfEval,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.Suspicious)
            .ToList();

        fallbackSuspicious.Should().HaveCount(1);
        fallbackSuspicious[0].StartSec.Should().Be(1.0);
        fallbackSuspicious[0].EndSec.Should().Be(8.0);
        fallbackSuspicious[0].Severity.Should().Be(AntiCheatSeverity.Medium);
        fallbackSuspicious[0].Label.Should().Contain("58%");
    }

    [Fact(DisplayName = "5. ANTI_CHEAT quy đổi chuẩn và clamp chặt [0..duration] cho cả Master Audio và Per-Question Audio")]
    public void BuildForSubmission_Should_Map_And_Clamp_AntiCheat_Events_For_Master_And_PerQuestion_Audio()
    {
        var examStart = new DateTime(2026, 12, 8, 9, 0, 0, DateTimeKind.Utc);
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ExamStartedAt = examStart,
            CheckedInAt = examStart.AddMinutes(-2),
            SubmittedAt = examStart.AddSeconds(120),
            AudioObjectKey = "exams/shift-1/01_SE170001.webm"
        };

        var logs = new List<ExamAntiCheatLog>
        {
            new()
            {
                TicketId = ticket.Id,
                EventType = AntiCheatEventType.CameraUnavailableAtCheckIn,
                Severity = AntiCheatSeverity.Medium,
                OccurredAt = examStart.AddSeconds(-45),
                ViolationCount = 1
            },
            new()
            {
                TicketId = ticket.Id,
                EventType = AntiCheatEventType.WindowBlur,
                Severity = AntiCheatSeverity.High,
                OccurredAt = examStart.AddSeconds(25),
                ViolationCount = 1
            },
            new()
            {
                TicketId = ticket.Id,
                EventType = AntiCheatEventType.MultiMonitor,
                Severity = AntiCheatSeverity.Critical,
                OccurredAt = examStart.AddSeconds(88),
                ViolationCount = 2
            },
            new()
            {
                // Ngoài cửa sổ thi (sau 3 phút) -> phải bỏ qua, không sinh mốc vượt duration
                TicketId = ticket.Id,
                EventType = AntiCheatEventType.FullscreenExit,
                Severity = AntiCheatSeverity.High,
                OccurredAt = examStart.AddSeconds(300),
                ViolationCount = 3
            }
        };

        // Case A: Master Audio chung toàn vé (120s)
        var masterSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = ticket.AudioObjectKey,
            TimestampsWhisper = """[{"start": 0.0, "end": 120.0, "text": "Toàn bộ câu trả lời."}]""",
            TimeSpentSeconds = 120,
            SubmittedAt = examStart.AddSeconds(120)
        };

        var masterMarkers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: masterSub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: logs,
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: true,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.AntiCheat)
            .ToList();

        masterMarkers.Should().HaveCount(3);
        masterMarkers.Should().OnlyContain(m => m.StartSec >= 0.0 && m.EndSec <= 120.0 && m.EndSec >= m.StartSec);
        masterMarkers[0].StartSec.Should().Be(0.0);
        masterMarkers[0].EventType.Should().Be(AntiCheatEventType.CameraUnavailableAtCheckIn);
        masterMarkers[1].StartSec.Should().Be(25.0);
        masterMarkers[1].EventType.Should().Be(AntiCheatEventType.WindowBlur);
        masterMarkers[2].StartSec.Should().Be(88.0);
        masterMarkers[2].EventType.Should().Be(AntiCheatEventType.MultiMonitor);

        // Case B: Per-Question Audio (Câu 1: window 0..50s với audio 40s từ 10..50s; Câu 2: window 50..100s với audio 30s từ 70..100s)
        // Thêm log xảy ra ở t=52s (2 giây sau sub1.SubmittedAt -> nằm trong biên 5s cũ) để kiểm chứng KHÔNG bị nhân đôi vào sub1!
        var logsWithBoundary = new List<ExamAntiCheatLog>(logs)
        {
            new()
            {
                TicketId = ticket.Id,
                EventType = AntiCheatEventType.TabSwitch,
                Severity = AntiCheatSeverity.High,
                OccurredAt = examStart.AddSeconds(52),
                ViolationCount = 2
            }
        };

        var sub1 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/shift-1/01_SE170001_Q1.webm",
            TimestampsWhisper = """[{"start": 0.0, "end": 40.0, "text": "Câu 1."}]""",
            TimeSpentSeconds = 50,
            SubmittedAt = examStart.AddSeconds(50)
        };
        var sub2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/shift-1/01_SE170001_Q2.webm",
            TimestampsWhisper = """[{"start": 0.0, "end": 30.0, "text": "Câu 2."}]""",
            TimeSpentSeconds = 50,
            SubmittedAt = examStart.AddSeconds(100)
        };

        var sub1AntiCheat = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: sub1,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: logsWithBoundary,
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null,
                NextSubmissionSubmittedAtUtc: sub2.SubmittedAt))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.AntiCheat)
            .ToList();

        // Câu 1 (audio 40s từ 10s..50s) chỉ nhận CAMERA_UNAVAILABLE_AT_CHECKIN (0s) và WINDOW_BLUR ở t=25s -> offset = 15.0s; KHÔNG bị rò TAB_SWITCH ở t=52s!
        sub1AntiCheat.Should().HaveCount(2);
        sub1AntiCheat.Should().OnlyContain(m => m.StartSec >= 0.0 && m.EndSec <= 40.0);
        sub1AntiCheat.Should().ContainSingle(m =>
            m.EventType == AntiCheatEventType.WindowBlur && m.StartSec == 15.0 && m.EndSec == 17.0);
        sub1AntiCheat.Should().NotContain(m => m.EventType == AntiCheatEventType.TabSwitch);
        sub1AntiCheat.Should().NotContain(m => m.EventType == AntiCheatEventType.MultiMonitor);

        var sub2AntiCheat = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: sub2,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: logsWithBoundary,
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: false,
                PreviousSubmissionSubmittedAtUtc: sub1.SubmittedAt,
                NextSubmissionSubmittedAtUtc: null))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.AntiCheat)
            .ToList();

        // Câu 2 (window 50..100s, audio 30s từ 70..100s) nhận TAB_SWITCH ở t=52s ("Trước ghi âm · " clamp về 0.0s) và MULTI_MONITOR ở t=88s (offset = 18.0s)
        sub2AntiCheat.Should().HaveCount(2);
        sub2AntiCheat.Should().OnlyContain(m => m.StartSec >= 0.0 && m.EndSec <= 30.0);
        sub2AntiCheat.Should().ContainSingle(m =>
            m.EventType == AntiCheatEventType.TabSwitch && m.StartSec == 0.0 && m.Label.StartsWith("Trước ghi âm · "));
        sub2AntiCheat.Should().ContainSingle(m =>
            m.EventType == AntiCheatEventType.MultiMonitor && m.StartSec == 18.0 && m.EndSec == 20.0);
    }

    [Fact(DisplayName = "6. Fallback an toàn: TEXT_WRITING hoặc bài cũ không có TimestampsWhisper/duration trả [] sạch sẽ")]
    public void BuildForSubmission_Should_Return_Empty_For_TextWriting_And_Legacy_Without_Timestamps()
    {
        var ticket = new StudentExamTicket { Id = Guid.NewGuid() };
        var antiCheat = new List<ExamAntiCheatLog>
        {
            new()
            {
                TicketId = ticket.Id,
                EventType = AntiCheatEventType.WindowBlur,
                Severity = AntiCheatSeverity.High,
                OccurredAt = DateTime.UtcNow
            }
        };

        var writingSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            WrittenAnswerText = "Bài luận viết tay không có tệp âm thanh.",
            IsSuspicious = true,
            TimeSpentSeconds = 300
        };

        var writingMarkers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: writingSub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: antiCheat,
                HasAudio: false,
                IsTextWithoutAudio: true,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: false,
                PreviousSubmissionSubmittedAtUtc: null));

        writingMarkers.Should().BeEmpty();

        var legacySub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioR2Url = "https://r2.example.com/legacy.webm",
            TimestampsWhisper = null,
            TimeSpentSeconds = 0,
            IsSuspicious = true
        };

        var legacyMarkers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: legacySub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null));

        legacyMarkers.Should().BeEmpty();
    }

    [Fact(DisplayName = "7. End-to-End Query Handlers: GetAuditEvidence & GetAppealEvidence đều trả đủ timelineMarkers gồm cả ANTI_CHEAT")]
    public async Task Audit_And_Appeal_Evidence_Handlers_Should_Include_TimelineMarkers_Without_NPlusOne()
    {
        await using var context = CreateDbContext();

        var examStart = new DateTime(2026, 12, 8, 10, 0, 0, DateTimeKind.Utc);
        var officer = new User
        {
            Id = Guid.NewGuid(),
            Email = "eo.timeline@fpt.edu.vn",
            FullName = "Cán bộ Khảo thí",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv.timeline@fpt.edu.vn",
            FullName = "Nguyễn Timeline",
            StudentCode = "SE180123",
            Role = UserRole.Student,
            IsActive = true
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Timeline",
            RoomLab = "Lab 401",
            StartTime = examStart,
            EndTime = examStart.AddHours(1),
            Status = "completed"
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            ExamStartedAt = examStart,
            CheckedInAt = examStart.AddMinutes(-1),
            SubmittedAt = examStart.AddSeconds(45)
        };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            Name = "Rubric Timeline",
            TotalMaxScore = 10m
        };
        var criterion = new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubric.Id,
            CriterionName = "Nguyên lý SOLID",
            MaxScore = 10m,
            Weight = 1m,
            BloomLevel = "Understand",
            OrderIndex = 1
        };
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioR2Url = "https://r2.example.com/03_SE180123_Q1.webm",
            TimestampsWhisper = """
                [
                  {"start": 0.0, "end": 10.0, "text": "Nguyên lý SOLID giúp mã nguồn dễ bảo trì và mở rộng."},
                  {"start": 20.0, "end": 35.0, "text": "Dependency Inversion tách biệt giao diện với cài đặt."}
                ]
                """,
            TimeSpentSeconds = 40,
            SubmittedAt = examStart.AddSeconds(40),
            AiScore = 8.0m,
            FinalScore = 8.0m,
            GradingStatus = "ai_graded"
        };
        var eval = new AiEvaluation
        {
            Id = Guid.NewGuid(),
            AnswerType = "exam",
            ExamSubmissionId = sub.Id,
            TotalScore = 8.0m,
            ConfidenceScore = 0.88m,
            CotTrace = "Trả lời đủ ý SOLID."
        };
        var evalDetail = new AiEvaluationDetail
        {
            Id = Guid.NewGuid(),
            EvaluationId = eval.Id,
            CriterionId = criterion.Id,
            Score = 8.0m,
            Comment = "Đã nêu chính xác \"Nguyên lý SOLID giúp mã nguồn dễ bảo trì\""
        };
        var antiCheatLog = new ExamAntiCheatLog
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ShiftId = shift.Id,
            StudentId = student.Id,
            EventType = AntiCheatEventType.WindowBlur,
            Severity = AntiCheatSeverity.High,
            OccurredAt = examStart.AddSeconds(22),
            ViolationCount = 1
        };
        var appeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = student.Id,
            Reason = "Xin phúc khảo câu 1.",
            Status = AppealStatus.SubmittedToExamOffice
        };

        context.Users.AddRange(officer, student);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(criterion);
        context.ExamQuestionSubmissions.Add(sub);
        context.AiEvaluations.Add(eval);
        context.AiEvaluationDetails.Add(evalDetail);
        context.ExamAntiCheatLogs.Add(antiCheatLog);
        context.AppealRequests.Add(appeal);
        await context.SaveChangesAsync();

        var auditHandler = new GetAuditEvidenceQueryHandler(context);
        var auditResult = await auditHandler.Handle(new GetAuditEvidenceQuery(shift.Id, officer.Id), CancellationToken.None);
        auditResult.IsSuccess.Should().BeTrue();
        auditResult.Value.Should().HaveCount(1);

        var auditMarkers = auditResult.Value[0].MainSubmissions![0].TimelineMarkers;
        auditMarkers.Should().Contain(m => m.Kind == EvidenceTimelineMarkerKind.RubricMatch && m.CriterionId == criterion.Id);
        auditMarkers.Should().Contain(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap && m.StartSec == 10.0 && m.EndSec == 20.0);
        // Audio 35s kết thúc lúc 40s (recordingStart = 5s) -> log ở 22s => offset = 17.0s
        auditMarkers.Should().Contain(m => m.Kind == EvidenceTimelineMarkerKind.AntiCheat && m.EventType == AntiCheatEventType.WindowBlur && m.StartSec == 17.0);
        auditResult.Value[0].TimelineMarkers.Should().BeEquivalentTo(auditMarkers);

        var appealHandler = new GetAppealEvidenceQueryHandler(context);
        var appealResult = await appealHandler.Handle(new GetAppealEvidenceQuery(appeal.Id, officer.Id), CancellationToken.None);
        appealResult.IsSuccess.Should().BeTrue();
        appealResult.Value.MainSubmissions![0].TimelineMarkers.Should().HaveCount(3);
        appealResult.Value.MainSubmissions![0].TimelineMarkers
            .Should().Contain(m => m.Kind == EvidenceTimelineMarkerKind.AntiCheat && m.EventType == AntiCheatEventType.WindowBlur);
    }

    [Fact(DisplayName = "8. [BE-DEFECT-1] Master Audio fallback đa câu cũ và cô lập câu bỏ qua ở chế độ Per-Question")]
    public async Task AuditEvidenceItemBuilder_Should_Fallback_Legacy_MultiQuestion_MasterAudio_While_Isolating_Skipped_PerQuestion()
    {
        await using var context = CreateDbContext();
        var examStart = new DateTime(2026, 12, 8, 11, 0, 0, DateTimeKind.Utc);

        var officer = new User
        {
            Id = Guid.NewGuid(),
            Email = "eo.master@fpt.edu.vn",
            FullName = "EO Master",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };
        var s1 = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv1.master@fpt.edu.vn",
            FullName = "SV Legacy Master",
            StudentCode = "SE180201",
            Role = UserRole.Student,
            IsActive = true
        };
        var s2 = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv2.perq@fpt.edu.vn",
            FullName = "SV PerQuestion Skipped",
            StudentCode = "SE180202",
            Role = UserRole.Student,
            IsActive = true
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Master Fallback",
            RoomLab = "Lab 402",
            StartTime = examStart,
            EndTime = examStart.AddHours(1),
            Status = "completed"
        };

        // Ticket 1: Legacy multi-question Master Audio (2 main oral subs have AudioObjectKey == null, 1 follow-up has its own key)
        var legacyTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = s1.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Submitted,
            ExamStartedAt = examStart,
            SubmittedAt = examStart.AddSeconds(90),
            AudioObjectKey = "exams/s1/01_SE180201_master.webm",
            AudioHashSha256 = "sha-master-01"
        };
        var legacyQ1 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = legacyTicket.Id,
            ExamQuestionId = Guid.NewGuid(),
            TimestampsWhisper = """[{"start": 0.0, "end": 30.0, "text": "Trả lời câu 1."}]""",
            TimeSpentSeconds = 30,
            SubmittedAt = examStart.AddSeconds(35),
            GradingStatus = "ai_graded"
        };
        var legacyQ2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = legacyTicket.Id,
            ExamQuestionId = Guid.NewGuid(),
            TimestampsWhisper = """[{"start": 32.0, "end": 75.0, "text": "Trả lời câu 2."}]""",
            TimeSpentSeconds = 40,
            SubmittedAt = examStart.AddSeconds(90),
            GradingStatus = "ai_graded"
        };
        var legacyFu = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = legacyTicket.Id,
            ExamQuestionId = legacyQ1.ExamQuestionId,
            IsFollowUp = true,
            FollowUpIndex = 1,
            AudioObjectKey = "exams/s1/01_SE180201_FU1.webm",
            TimestampsWhisper = """[{"start": 0.0, "end": 10.0, "text": "Trả lời câu phụ."}]""",
            TimeSpentSeconds = 10,
            SubmittedAt = examStart.AddSeconds(45),
            GradingStatus = "ai_graded"
        };

        // Ticket 2: Per-question audio where Q1 has distinct key and Q2 was skipped without audio
        var perQTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = s2.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Submitted,
            ExamStartedAt = examStart,
            SubmittedAt = examStart.AddSeconds(60),
            AudioObjectKey = "exams/s1/02_SE180202_master.webm"
        };
        var perQ1 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = perQTicket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/02_SE180202_Q1.webm",
            TimestampsWhisper = """[{"start": 0.0, "end": 25.0, "text": "Câu 1 per-question."}]""",
            TimeSpentSeconds = 30,
            SubmittedAt = examStart.AddSeconds(30),
            GradingStatus = "ai_graded"
        };
        var perQ2Skipped = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = perQTicket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = null,
            TimestampsWhisper = null,
            TranscriptWhisper = null,
            TimeSpentSeconds = 5,
            SubmittedAt = examStart.AddSeconds(60),
            GradingStatus = "ai_graded"
        };

        context.Users.AddRange(officer, s1, s2);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.AddRange(legacyTicket, perQTicket);
        context.ExamQuestionSubmissions.AddRange(legacyQ1, legacyQ2, legacyFu, perQ1, perQ2Skipped);
        await context.SaveChangesAsync();

        var handler = new GetAuditEvidenceQueryHandler(context);
        var result = await handler.Handle(new GetAuditEvidenceQuery(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().HaveCount(2);

        var legacyEvidence = result.Value.Single(t => t.TicketId == legacyTicket.Id);
        legacyEvidence.MainSubmissions.Should().HaveCount(2);
        legacyEvidence.MainSubmissions![0].AudioR2Url.Should().Be("exams/s1/01_SE180201_master.webm");
        legacyEvidence.MainSubmissions[0].AudioHashSha256.Should().Be("sha-master-01");
        legacyEvidence.MainSubmissions[1].AudioR2Url.Should().Be("exams/s1/01_SE180201_master.webm");
        legacyEvidence.MainSubmissions[1].AudioHashSha256.Should().Be("sha-master-01");
        legacyEvidence.MainSubmissions[1].TimelineMarkers.Should().Contain(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap);

        var perQEvidence = result.Value.Single(t => t.TicketId == perQTicket.Id);
        perQEvidence.MainSubmissions.Should().HaveCount(2);
        perQEvidence.MainSubmissions![0].AudioR2Url.Should().Be("exams/s1/02_SE180202_Q1.webm");
        perQEvidence.MainSubmissions[1].AudioR2Url.Should().BeNull();
        perQEvidence.MainSubmissions[1].TimelineMarkers.Should().BeEmpty();
    }

    [Fact(DisplayName = "9. [BE-DEFECT-2] ExtractEvidenceQuote cắt đúng trích dẫn khi AI có nhận xét nối đuôi sau dấu ngoặc")]
    public void BuildForSubmission_Should_Extract_Clean_Quote_When_EvidencePrefix_Has_Trailing_Commentary()
    {
        var crit1 = Guid.NewGuid();
        var crit2 = Guid.NewGuid();
        var crit3 = Guid.NewGuid();
        var ticket = new StudentExamTicket { Id = Guid.NewGuid() };
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/01_quote.webm",
            TimestampsWhisper = """
                [
                  {"start": 0.0, "end": 8.0, "text": "Tầng Domain hoàn toàn không phụ thuộc vào Entity Framework Core."},
                  {"start": 9.0, "end": 18.0, "text": "Đây là student's Repository pattern giúp tách biệt tầng dữ liệu."},
                  {"start": 19.0, "end": 28.0, "text": "Nguyên lý Dependency Inversion giúp giảm phụ thuộc trực tiếp."}
                ]
                """,
            TimeSpentSeconds = 28
        };

        var eval = new AiEvaluation
        {
            Id = Guid.NewGuid(),
            Details =
            [
                new AiEvaluationDetail
                {
                    CriterionId = crit1,
                    Score = 4.0m,
                    Comment = "[EVIDENCE]: \"không phụ thuộc vào Entity Framework Core\" — đạt điểm tối đa theo rubric.",
                    Criterion = new RubricCriterion { Id = crit1, CriterionName = "Tách Domain", MaxScore = 4m }
                },
                new AiEvaluationDetail
                {
                    CriterionId = crit2,
                    Score = 3.0m,
                    Comment = "[EVIDENCE]: “student's Repository pattern giúp tách biệt” (giải thích mạch lạc)",
                    Criterion = new RubricCriterion { Id = crit2, CriterionName = "Repository", MaxScore = 3m }
                },
                new AiEvaluationDetail
                {
                    CriterionId = crit3,
                    Score = 3.0m,
                    Comment = "[EVIDENCE]: 'Dependency Inversion giúp giảm phụ thuộc' — trả lời đúng trọng tâm.",
                    Criterion = new RubricCriterion { Id = crit3, CriterionName = "SOLID DIP", MaxScore = 3m }
                }
            ]
        };

        var markers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: sub,
                LatestEvaluation: eval,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.RubricMatch)
            .ToList();

        markers.Should().HaveCount(3);

        var m1 = markers.Single(m => m.CriterionId == crit1);
        m1.StartSec.Should().Be(0.0);
        m1.Quote.Should().Be("không phụ thuộc vào Entity Framework Core");

        var m2 = markers.Single(m => m.CriterionId == crit2);
        m2.StartSec.Should().Be(9.0);
        m2.Quote.Should().Be("student's Repository pattern giúp tách biệt");

        var m3 = markers.Single(m => m.CriterionId == crit3);
        m3.StartSec.Should().Be(19.0);
        m3.Quote.Should().Be("Dependency Inversion giúp giảm phụ thuộc");
    }

    [Fact(DisplayName = "10. [BE-DEFECT-3] ANTI_CHEAT trailing drift không bị chặn bởi câu bỏ trống phía sau hoặc SubmittedAt trùng nhau")]
    public async Task AuditEvidence_Should_Preserve_Trailing_AntiCheat_Drift_Past_Empty_Placeholders_And_Equal_SubmittedAt()
    {
        await using var context = CreateDbContext();
        var examStart = new DateTime(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc);

        var officer = new User
        {
            Id = Guid.NewGuid(),
            Email = "eo.drift@fpt.edu.vn",
            FullName = "EO Drift",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv.drift@fpt.edu.vn",
            FullName = "SV Drift",
            StudentCode = "SE180301",
            Role = UserRole.Student,
            IsActive = true
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Drift",
            RoomLab = "Lab 403",
            StartTime = examStart,
            EndTime = examStart.AddHours(1),
            Status = "completed"
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Submitted,
            ExamStartedAt = examStart,
            SubmittedAt = examStart.AddSeconds(120)
        };
        var q1Answered = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/01_drift_Q1.webm",
            TimestampsWhisper = """[{"start": 0.0, "end": 40.0, "text": "Câu 1 trả lời đầy đủ."}]""",
            TimeSpentSeconds = 40,
            SubmittedAt = examStart.AddSeconds(40),
            GradingStatus = "ai_graded"
        };
        var q2EmptyPlaceholder = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AiScore = 0m,
            IsSuspicious = true,
            SuspiciousReason = "Sinh viên bỏ trống không trả lời câu hỏi này (0.0/10.0 điểm).",
            AudioObjectKey = null,
            WrittenAnswerText = null,
            TimestampsWhisper = null,
            TimeSpentSeconds = 0,
            SubmittedAt = examStart.AddSeconds(120),
            GradingStatus = "ai_graded"
        };
        var trailingBlur = new ExamAntiCheatLog
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ShiftId = shift.Id,
            StudentId = student.Id,
            EventType = AntiCheatEventType.WindowBlur,
            Severity = AntiCheatSeverity.High,
            OccurredAt = examStart.AddSeconds(43),
            ViolationCount = 1
        };

        context.Users.AddRange(officer, student);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        context.ExamQuestionSubmissions.AddRange(q1Answered, q2EmptyPlaceholder);
        context.ExamAntiCheatLogs.Add(trailingBlur);
        await context.SaveChangesAsync();

        var handler = new GetAuditEvidenceQueryHandler(context);
        var result = await handler.Handle(new GetAuditEvidenceQuery(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        var mainSubs = result.Value[0].MainSubmissions!;
        mainSubs[0].TimelineMarkers.Should().ContainSingle(m =>
            m.Kind == EvidenceTimelineMarkerKind.AntiCheat
            && m.EventType == AntiCheatEventType.WindowBlur
            && m.StartSec == 40.0);
        mainSubs[1].IsSuspicious.Should().BeFalse();
        mainSubs[1].SuspiciousReason.Should().BeNull();
        result.Value[0].IsSuspicious.Should().BeFalse();
        mainSubs[1].TimelineMarkers.Should().BeEmpty();

        // Direct boundary check: equal NextSubmissionSubmittedAtUtc == Submission.SubmittedAt does not suppress trailing drift
        var equalTimestampSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/01_equal.webm",
            TimestampsWhisper = """[{"start": 0.0, "end": 30.0, "text": "Câu cuối cùng."}]""",
            TimeSpentSeconds = 30,
            SubmittedAt = examStart.AddSeconds(120)
        };
        var equalLog = new ExamAntiCheatLog
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            EventType = AntiCheatEventType.TabSwitch,
            Severity = AntiCheatSeverity.High,
            OccurredAt = examStart.AddSeconds(123),
            ViolationCount = 1
        };

        var equalMarkers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: equalTimestampSub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [equalLog],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: false,
                PreviousSubmissionSubmittedAtUtc: examStart.AddSeconds(40),
                NextSubmissionSubmittedAtUtc: examStart.AddSeconds(120)));

        equalMarkers.Should().ContainSingle(m =>
            m.Kind == EvidenceTimelineMarkerKind.AntiCheat
            && m.EventType == AntiCheatEventType.TabSwitch
            && m.StartSec == 30.0);
    }

    [Fact(DisplayName = "11. [BE-DEFECT-4] SILENCE_GAP cuối bài chỉ phát sinh cho Master Audio cuối cùng, không phát sinh cho câu trung gian hoặc Per-Question")]
    public void BuildForSubmission_Should_Emit_Trailing_SilenceGap_Only_For_Final_MasterAudio()
    {
        var examStart = new DateTime(2026, 12, 8, 13, 0, 0, DateTimeKind.Utc);
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ExamStartedAt = examStart,
            SubmittedAt = examStart.AddSeconds(120),
            AudioObjectKey = "exams/s1/master_trailing.webm"
        };
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = ticket.AudioObjectKey,
            TimestampsWhisper = """[{"start": 0.0, "end": 80.0, "text": "Trả lời đến giây 80."}]""",
            TimeSpentSeconds = 80,
            SubmittedAt = examStart.AddSeconds(80)
        };

        // 1. Final Master Audio -> trailing silence [80.0 .. 120.0] (40s, High)
        var finalMasterSilence = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: sub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: true,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null,
                NextSubmissionSubmittedAtUtc: null))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap)
            .ToList();

        finalMasterSilence.Should().ContainSingle();
        finalMasterSilence[0].StartSec.Should().Be(80.0);
        finalMasterSilence[0].EndSec.Should().Be(120.0);
        finalMasterSilence[0].Severity.Should().Be(AntiCheatSeverity.High);
        finalMasterSilence[0].Label.Should().Be("Khoảng lặng cuối bài (40s)");

        // 2. Intermediate Master Audio (has NextSubmissionSubmittedAtUtc > SubmittedAt) -> NO false trailing silence
        var intermediateMasterSilence = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: sub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: true,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null,
                NextSubmissionSubmittedAtUtc: examStart.AddSeconds(120)))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap)
            .ToList();

        intermediateMasterSilence.Should().BeEmpty();

        // 3. Per-Question Audio -> NO trailing silence
        var perQuestionSilence = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: sub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null,
                NextSubmissionSubmittedAtUtc: null))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap)
            .ToList();

        perQuestionSilence.Should().BeEmpty();
    }

    [Fact(DisplayName = "12. [BE-DEFECT-5] SUSPICIOUS giữ nguyên SuspiciousReason kể cả khi có segment Whisper độ tin cậy thấp")]
    public void BuildForSubmission_Should_Emit_Explicit_SuspiciousReason_Alongside_LowConfidence_Segments()
    {
        var ticket = new StudentExamTicket { Id = Guid.NewGuid() };
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = "exams/s1/05_suspicious.webm",
            IsSuspicious = true,
            SuspiciousReason = "Phát hiện nghi vấn đọc tài liệu ([SYSTEM_FALLBACK])",
            TimestampsWhisper = """
                [
                  {"start": 1.0, "end": 2.0, "text": "Giới thiệu ngắn.", "avg_logprob": -0.10, "no_speech_prob": 0.01},
                  {"start": 6.0, "end": 11.0, "text": "Đoạn bị nhiễu nền.", "avg_logprob": -1.15, "no_speech_prob": 0.25}
                ]
                """,
            TimeSpentSeconds = 11
        };

        var suspiciousMarkers = AuditEvidenceTimelineBuilder.BuildForSubmission(
            new AuditEvidenceTimelineBuilder.SubmissionTimelineInput(
                Submission: sub,
                LatestEvaluation: null,
                Ticket: ticket,
                AntiCheatLogs: [],
                HasAudio: true,
                IsTextWithoutAudio: false,
                IsSharedMasterAudio: false,
                IsFirstOralSubmission: true,
                PreviousSubmissionSubmittedAtUtc: null))
            .Where(m => m.Kind == EvidenceTimelineMarkerKind.Suspicious)
            .ToList();

        suspiciousMarkers.Should().HaveCount(2);

        var reasonMarker = suspiciousMarkers.Single(m => m.Label == "Phát hiện nghi vấn đọc tài liệu ([SYSTEM_FALLBACK])");
        reasonMarker.StartSec.Should().Be(1.0);
        reasonMarker.EndSec.Should().Be(4.0); // min 3.0s span anchored on segments[0]
        reasonMarker.Severity.Should().Be(AntiCheatSeverity.High);
        reasonMarker.Quote.Should().Be("Giới thiệu ngắn.");

        var lowConfMarker = suspiciousMarkers.Single(m => m.Label.StartsWith("Độ tin cậy nhận dạng thấp"));
        lowConfMarker.StartSec.Should().Be(6.0);
        lowConfMarker.EndSec.Should().Be(11.0);
    }

    [Fact(DisplayName = "13. [BE-CHALLENGE-1] Master Audio nộp batch cùng SubmittedAt không phát sinh SILENCE_GAP cuối bài giả cho câu trung gian")]
    public async Task AuditEvidence_Should_Not_Emit_False_Trailing_Silence_On_Batch_MasterAudio_With_Equal_SubmittedAt()
    {
        await using var context = CreateDbContext();
        var examStart = new DateTime(2026, 12, 8, 14, 0, 0, DateTimeKind.Utc);
        var batchSubmittedAt = examStart.AddSeconds(120);

        var officer = new User
        {
            Id = Guid.NewGuid(),
            Email = "eo.batch@fpt.edu.vn",
            FullName = "EO Batch",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv.batch@fpt.edu.vn",
            FullName = "SV Batch",
            StudentCode = "SE180401",
            Role = UserRole.Student,
            IsActive = true
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Batch Master",
            RoomLab = "Lab 404",
            StartTime = examStart,
            EndTime = examStart.AddHours(1),
            Status = "completed"
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Submitted,
            ExamStartedAt = examStart,
            SubmittedAt = batchSubmittedAt,
            AudioObjectKey = "exams/s1/01_SE180401_batch_master.webm"
        };
        var q1 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = ticket.AudioObjectKey,
            TimestampsWhisper = """[{"start": 0.0, "end": 35.0, "text": "Trả lời câu 1 từ 0 đến 35 giây."}]""",
            TimeSpentSeconds = 35,
            SubmittedAt = batchSubmittedAt,
            GradingStatus = "ai_graded"
        };
        var q2 = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AudioObjectKey = ticket.AudioObjectKey,
            TimestampsWhisper = """[{"start": 40.0, "end": 105.0, "text": "Trả lời câu 2 từ 40 đến 105 giây."}]""",
            TimeSpentSeconds = 65,
            SubmittedAt = batchSubmittedAt,
            GradingStatus = "ai_graded"
        };

        context.Users.AddRange(officer, student);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        context.ExamQuestionSubmissions.AddRange(q1, q2);
        await context.SaveChangesAsync();

        var handler = new GetAuditEvidenceQueryHandler(context);
        var result = await handler.Handle(new GetAuditEvidenceQuery(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        var mainSubs = result.Value[0].MainSubmissions!;
        mainSubs.Should().HaveCount(2);

        // Q1 (intermediate active oral submission sharing identical batch SubmittedAt) must NOT emit trailing SILENCE_GAP [35..120s]
        mainSubs[0].TimelineMarkers.Where(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap).Should().BeEmpty();

        // Q2 (final active oral submission) DOES emit trailing SILENCE_GAP [105..120s] (15s)
        var q2Silence = mainSubs[1].TimelineMarkers.Where(m => m.Kind == EvidenceTimelineMarkerKind.SilenceGap).ToList();
        q2Silence.Should().Contain(m =>
            m.StartSec == 105.0
            && m.EndSec == 120.0
            && m.Severity == AntiCheatSeverity.High
            && m.Label == "Khoảng lặng cuối bài (15s)");
    }

    [Fact]
    public void ParseTimingSegments_HandlesCompactWebVtt_OpenEndedWhisperChunk_AndExtremeLogprobWithoutNaN()
    {
        const string compactVtt = """
            WEBVTT
            00:00:01.000 --> 00:00:04.000
            First cue text
            00:00:12.000 --> 00:00:16.000
            Second cue text
            """;

        var (vttSegments, _) = AuditEvidenceTimelineBuilder.ParseTimestampsWhisper(compactVtt);
        vttSegments.Should().HaveCount(2);
        vttSegments[0].StartSec.Should().BeApproximately(1.0, 0.01);
        vttSegments[0].EndSec.Should().BeApproximately(4.0, 0.01);
        vttSegments[0].Text.Should().Be("First cue text");
        vttSegments[1].StartSec.Should().BeApproximately(12.0, 0.01);
        vttSegments[1].EndSec.Should().BeApproximately(16.0, 0.01);
        vttSegments[1].Text.Should().Be("Second cue text");

        // Compact SRT with numeric index line before the next cue timestamp
        const string compactSrt = """
            1
            00:00:01,000 --> 00:00:03,000
            Alpha line
            2
            00:00:09,000 --> 00:00:11,000
            Beta line
            """;
        var (srtSegments, _) = AuditEvidenceTimelineBuilder.ParseTimestampsWhisper(compactSrt);
        srtSegments.Should().HaveCount(2);
        srtSegments[0].Text.Should().Be("Alpha line");
        srtSegments[1].Text.Should().Be("Beta line");

        // Open-ended Whisper/HF chunk [12.4, null] + extreme avg_logprob=1000 with no_speech_prob=1.0 must not drop chunk or produce NaN
        const string hfChunksJson = """
            [
              {"timestamp": [0.0, 2.0], "text": "intro", "avg_logprob": 1000.0, "no_speech_prob": 1.0},
              {"timestamp": [12.4, null], "text": "trailing answer"}
            ]
            """;

        var (chunkSegments, _) = AuditEvidenceTimelineBuilder.ParseTimestampsWhisper(hfChunksJson);
        chunkSegments.Should().HaveCount(2);
        chunkSegments[0].Confidence.Should().NotBeNull();
        double.IsFinite(chunkSegments[0].Confidence!.Value).Should().BeTrue();
        chunkSegments[0].Confidence!.Value.Should().BeInRange(0.0, 1.0);
        chunkSegments[1].StartSec.Should().BeApproximately(12.4, 0.01);
        chunkSegments[1].EndSec.Should().BeApproximately(12.4, 0.01);
        chunkSegments[1].Text.Should().Be("trailing answer");
    }
}
