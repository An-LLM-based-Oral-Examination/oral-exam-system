using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.Speech.Commands.TranscribeSpeech;
using OralExamination.Domain.Entities;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.MockExams;

public class SubmitMockExamAnswerCommandHandlerTests
{
    private OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;

        return new OralExamDbContext(options);
    }

    /// <summary>
    /// Handler Include(Course) — quan hệ bắt buộc dùng INNER JOIN; thiếu Course thì session bị lọc mất.
    /// </summary>
    private static void SeedCourse(OralExamDbContext context, Guid courseId)
    {
        context.Courses.Add(new Course
        {
            Id = courseId,
            Code = "PRN231",
            Name = "Mock Exam Test Course",
            Credits = 3,
            SemesterId = Guid.NewGuid(),
            MaxFollowUpQuestions = 2,
            IsActive = true,
        });
    }

    [Fact(DisplayName = "1. Nộp câu trả lời Voice-First thành công: stream Whisper bóc băng, lưu transcript và Zero R2")]
    public async Task Handle_Should_Transcribe_And_Save_Answer_Without_R2_Upload()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0,
            AnswerText = null
        };

        SeedCourse(context, courseId);
        session.Answers.Add(answer);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeAudioAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync("Kiến trúc Clean Architecture gồm 4 tầng độc lập.");

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("fake-audio-bytes"));
        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "answer.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 45
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.AnswerId.Should().Be(answer.Id);
        result.Value.QuestionId.Should().Be(questionId);
        result.Value.Transcript.Should().Be("Kiến trúc Clean Architecture gồm 4 tầng độc lập.");
        result.Value.Status.Should().Be("answered");

        var updatedAnswer = await context.MockExamAnswers.FindAsync(answer.Id);
        updatedAnswer.Should().NotBeNull();
        updatedAnswer!.AnswerText.Should().Be("Kiến trúc Clean Architecture gồm 4 tầng độc lập.");
        updatedAnswer.TimeTakenSeconds.Should().Be(45);
        updatedAnswer.Status.Should().Be("answered");
    }

    [Fact(DisplayName = "2. Hỗ trợ ghi đè câu trả lời khi sinh viên nói lại trước khi hết giờ ca thi")]
    public async Task Handle_Should_Overwrite_Previous_Answer_When_ReAnswered()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-10),
            ExpiresAt = DateTime.UtcNow.AddMinutes(20),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "answered",
            TimeTakenSeconds = 30,
            AnswerText = "Bản nói ban đầu chưa đầy đủ."
        };

        session.Answers.Add(answer);
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: null,
            FileName: null,
            ContentType: null,
            TimeTakenSeconds: 50,
            DirectTranscript: "Bản nói hiệu đính lần 2 đầy đủ và chính xác hơn."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Transcript.Should().Be("Bản nói hiệu đính lần 2 đầy đủ và chính xác hơn.");

        var updatedAnswer = await context.MockExamAnswers.FindAsync(answer.Id);
        updatedAnswer!.AnswerText.Should().Be("Bản nói hiệu đính lần 2 đầy đủ và chính xác hơn.");
        updatedAnswer.TimeTakenSeconds.Should().Be(50);
    }

    [Fact]
    public async Task Handle_Should_Reject_Main_Revision_After_FollowUp_Answered()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-10),
            ExpiresAt = DateTime.UtcNow.AddMinutes(20),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "answered",
            TimeTakenSeconds = 30,
            AnswerText = "Bản nói ban đầu chưa đầy đủ."
        };

        session.Answers.Add(answer);
        session.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(), SessionId = session.Id, IsFollowUp = true, ParentAnswerId = answer.Id,
            QuestionId = questionId, Status = "answered", AnswerText = "Follow-up answer"
        });
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: null,
            FileName: null,
            ContentType: null,
            TimeTakenSeconds: 50,
            DirectTranscript: "Bản nói hiệu đính lần 2 đầy đủ và chính xác hơn."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("CONFLICT");
        answer.TimeTakenSeconds.Should().Be(30);
    }

    [Fact(DisplayName = "3. Chặn nộp bài khi ca thi đã hết thời gian làm bài (quá Master Timer + 10s grace period)")]
    public async Task Handle_Should_Fail_When_Session_Is_Overdue()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = Guid.NewGuid(),
            StartedAt = DateTime.UtcNow.AddMinutes(-40),
            ExpiresAt = DateTime.UtcNow.AddMinutes(-5), // Đã hết giờ 5 phút trước
            Status = "in_progress"
        };
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: Guid.NewGuid(),
            AudioStream: null,
            FileName: null,
            ContentType: null,
            TimeTakenSeconds: 10,
            DirectTranscript: "Trả lời muộn"
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("hết thời gian");
    }

    [Fact(DisplayName = "4. Chặn nộp câu trả lời khi ca thi đã nộp hoặc đã chấm điểm")]
    public async Task Handle_Should_Fail_When_Session_Already_Submitted_Or_Graded()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = Guid.NewGuid(),
            StartedAt = DateTime.UtcNow.AddMinutes(-20),
            ExpiresAt = DateTime.UtcNow.AddMinutes(10),
            Status = "graded"
        };
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: Guid.NewGuid(),
            AudioStream: null,
            FileName: null,
            ContentType: null,
            TimeTakenSeconds: 10,
            DirectTranscript: "Nộp thêm"
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("không thể ghi nhận thêm");
    }

    [Fact(DisplayName = "5. Chặn nộp câu hỏi không thuộc danh sách câu hỏi của ca thi")]
    public async Task Handle_Should_Fail_When_Question_Not_In_Session()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = Guid.NewGuid(),
            StartedAt = DateTime.UtcNow.AddMinutes(-10),
            ExpiresAt = DateTime.UtcNow.AddMinutes(20),
            Status = "in_progress"
        };
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: Guid.NewGuid(), // QuestionId lạ không có trong Answers
            AudioStream: null,
            FileName: null,
            ContentType: null,
            TimeTakenSeconds: 10,
            DirectTranscript: "Câu hỏi ngoài đề"
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Câu hỏi không thuộc đề thi này");
    }

    [Fact(DisplayName = "6. SubmitMockExamAnswerCommandValidator báo lỗi khi thiếu tham số bắt buộc")]
    public void Validator_Should_Enforce_Required_Parameters()
    {
        var validator = new SubmitMockExamAnswerCommandValidator();

        var invalidCommand = new SubmitMockExamAnswerCommand(
            SessionId: Guid.Empty,
            StudentId: Guid.Empty,
            QuestionId: Guid.Empty,
            AudioStream: null,
            FileName: null,
            ContentType: null,
            TimeTakenSeconds: -5,
            DirectTranscript: null
        );

        var result = validator.Validate(invalidCommand);

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(e => e.PropertyName == nameof(SubmitMockExamAnswerCommand.SessionId));
        result.Errors.Should().Contain(e => e.PropertyName == nameof(SubmitMockExamAnswerCommand.StudentId));
        result.Errors.Should().Contain(e => e.PropertyName == nameof(SubmitMockExamAnswerCommand.QuestionId));
        result.Errors.Should().Contain(e => e.PropertyName == nameof(SubmitMockExamAnswerCommand.TimeTakenSeconds));
    }

    [Fact(DisplayName = "7. Nộp câu trả lời âm thanh im lặng/nhiễu: trả về Failure với thông báo tiếng Việt chuẩn và không gọi lại TranscribeAudioAsync")]
    public async Task Handle_WithSilenceAudio_ReturnsFailure_AndDoesNotCallTranscribeAudioAsync()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0,
            AnswerText = null
        };

        session.Answers.Add(answer);
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new OralExamination.Application.Common.Models.SpeechTranscriptionResult(
                Text: string.Empty,
                RawText: string.Empty,
                Provider: "CloudflareWhisper",
                UsedFallback: false,
                ConfidenceScore: 0.0));

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("silence-audio-bytes"));
        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "silence.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 30,
            DirectTranscript: null
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be("Không nhận diện được giọng nói rõ ràng (hoặc chỉ có tiếng ồn nền). Vui lòng nói gần microphone hơn và thử lại.");

        // Tuyệt đối không được gọi lại TranscribeAudioAsync khi đã xác định âm thanh im lặng
        sttMock.Verify(x => x.TranscribeAudioAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);

        // Bản ghi câu trả lời không được đánh dấu answered với text rỗng
        var dbAnswer = await context.MockExamAnswers.FindAsync(answer.Id);
        dbAnswer!.Status.Should().Be("pending");
        dbAnswer.AnswerText.Should().BeNull();
    }

    [Fact(DisplayName = "8. Chặn bypass VOICE_FIRST_GATE khi gửi byte giả im lặng kèm DirectTranscript: từ chối nộp và không gọi TranscribeAudioAsync")]
    public async Task Handle_WithSilenceAudioAndDirectTranscript_BlocksVoiceFirstBypass_WithoutCallingTranscribeAudioAsync()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0,
            AnswerText = null
        };

        session.Answers.Add(answer);
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new OralExamination.Application.Common.Models.SpeechTranscriptionResult(
                Text: string.Empty,
                RawText: string.Empty,
                Provider: "CloudflareWhisper",
                UsedFallback: false,
                ConfidenceScore: 0.0));
        sttMock.Setup(x => x.NormalizeTranscript(It.IsAny<string>()))
            .Returns<string>(s => s);

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("noisy-audio-bytes"));
        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "noisy.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 35,
            DirectTranscript: "Em giải thích về nguyên lý Dependency Inversion"
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Không nhận diện được giọng nói rõ ràng");
        sttMock.Verify(x => x.TranscribeAudioAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);

        var dbAnswer = await context.MockExamAnswers.FindAsync(answer.Id);
        dbAnswer!.Status.Should().Be("pending");
        dbAnswer.AnswerText.Should().BeNull();
    }

    [Fact(DisplayName = "9. Cấu hình loose Moq (detailed is null): kích hoạt fallback sang TranscribeAudioAsync mượt mà không crash")]
    public async Task Handle_WithLooseMoq_DetailedNull_FallsBackToTranscribeAudioAsync_Successfully()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0,
            AnswerText = null
        };

        session.Answers.Add(answer);
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        // TranscribeDetailedAsync returns null (loose mock default behavior)
        sttMock.Setup(x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((OralExamination.Application.Common.Models.SpeechTranscriptionResult)null!);

        sttMock.Setup(x => x.TranscribeAudioAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync("Kết quả fallback từ TranscribeAudioAsync qua loose Moq");

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("voice-stream-data"));
        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "loose_moq.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 40
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Transcript.Should().Be("Kết quả fallback từ TranscribeAudioAsync qua loose Moq");
        sttMock.Verify(
            x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), "loose_moq.webm", "PRN231 - Mock Exam Test Course", It.IsAny<CancellationToken>()),
            Times.Once);
        sttMock.Verify(x => x.TranscribeAudioAsync(It.IsAny<Stream>(), "loose_moq.webm", It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact(DisplayName = "10. Chỉ truyền mã môn + tên môn (tối đa 160 ký tự) làm vocabularyHint, tuyệt đối không truyền Title/Content đề bài")]
    public async Task Handle_DoesNotPassQuestionContentAsVocabularyHint()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var practiceQuestion = new PracticeQuestion
        {
            Id = questionId,
            CourseId = courseId,
            RubricId = Guid.NewGuid(),
            Title = "Nguyên lý Single Responsibility",
            Content = "Giải thích tại sao một class chỉ nên có một lý do để thay đổi.",
            Difficulty = "easy",
            BloomLevel = "Understand",
            IsActive = true
        };
        context.PracticeQuestions.Add(practiceQuestion);

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0,
            AnswerText = null
        };

        session.Answers.Add(answer);
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        string? capturedHint = "sentinel";
        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .Callback<Stream, string, string?, CancellationToken>((s, fn, hint, ct) => capturedHint = hint)
            .ReturnsAsync(new OralExamination.Application.Common.Models.SpeechTranscriptionResult(
                Text: "Mỗi class chỉ nên đảm nhiệm một trách nhiệm duy nhất.",
                RawText: "Mỗi class chỉ nên đảm nhiệm một trách nhiệm duy nhất.",
                Provider: "CloudflareWhisper",
                UsedFallback: false,
                ConfidenceScore: 0.95));

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("voice-stream-data"));
        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "srp.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 30
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        capturedHint.Should().Be("PRN231 - Mock Exam Test Course");
        capturedHint.Should().NotContain(practiceQuestion.Title);
        capturedHint.Should().NotContain("một lý do để thay đổi");
        sttMock.Verify(x => x.TranscribeAudioAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact(DisplayName = "11. Stress test: nộp câu trả lời liên tục 10 lần với course vocabulary hint và audio stream độc lập không bị memory leak hay lỗi vị trí stream")]
    public async Task Handle_StressTest_RepeatedSubmissionsWithCourseHint_AllSucceed()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        var questionIds = Enumerable.Range(0, 10).Select(_ => Guid.NewGuid()).ToList();
        foreach (var qId in questionIds)
        {
            session.Answers.Add(new MockExamAnswer
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                QuestionId = qId,
                Status = "pending",
                TimeTakenSeconds = 0,
                AnswerText = null
            });
        }

        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                "PRN231 - Mock Exam Test Course",
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((Stream s, string fn, string? h, CancellationToken ct) =>
                new OralExamination.Application.Common.Models.SpeechTranscriptionResult(
                    Text: $"Bóc băng câu hỏi tại vị trí {s.Position}",
                    RawText: $"Bóc băng câu hỏi tại vị trí {s.Position}",
                    Provider: "CloudflareWhisper",
                    UsedFallback: false,
                    ConfidenceScore: 0.92));

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        for (int i = 0; i < questionIds.Count; i++)
        {
            using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes($"audio-payload-{i}"));
            var command = new SubmitMockExamAnswerCommand(
                SessionId: session.Id,
                StudentId: studentId,
                QuestionId: questionIds[i],
                AudioStream: audioStream,
                FileName: $"answer_{i}.webm",
                ContentType: "audio/webm",
                TimeTakenSeconds: 20 + i
            );

            var result = await handler.Handle(command, CancellationToken.None);
            result.IsSuccess.Should().BeTrue();
            result.Value.Transcript.Should().Be("Bóc băng câu hỏi tại vị trí 0");
        }

        sttMock.Verify(
            x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), "PRN231 - Mock Exam Test Course", It.IsAny<CancellationToken>()),
            Times.Exactly(10));
        sttMock.Verify(x => x.TranscribeAudioAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);

        var updatedAnswers = await context.MockExamAnswers.Where(a => a.SessionId == session.Id).ToListAsync();
        updatedAnswers.Should().HaveCount(10);
        updatedAnswers.Should().OnlyContain(a => a.Status == "answered" && a.AnswerText != null);
    }

    [Fact(DisplayName = "12. Chặn lỗ hổng Compound Baseline Drift: sửa văn bản cộng dồn nhiều lần qua API không thể vượt chốt VOICE_FIRST_GATE")]
    public async Task Handle_MultiStepDirectTranscriptEdits_BlocksCompoundBaselineDrift()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0,
            AnswerText = null
        };

        session.Answers.Add(answer);
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        // Bản thu âm gốc có 10 từ: "mot hai ba bon nam sau bay tam chin muoi"
        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new OralExamination.Application.Common.Models.SpeechTranscriptionResult(
                Text: "mot hai ba bon nam sau bay tam chin muoi",
                RawText: "mot hai ba bon nam sau bay tam chin muoi",
                Provider: "CloudflareWhisper",
                UsedFallback: false,
                ConfidenceScore: 0.95));

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("voice-stream-data"));
        var voiceResult = await handler.Handle(new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "voice.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 20), CancellationToken.None);
        voiceResult.IsSuccess.Should().BeTrue();

        // Lần sửa 1: giữ 5/10 từ gốc (50% >= 45%) -> Hợp lệ
        var edit1Result = await handler.Handle(new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: null,
            FileName: string.Empty,
            ContentType: string.Empty,
            TimeTakenSeconds: 20,
            DirectTranscript: "mot hai ba bon nam alpha beta gamma delta epsilon"), CancellationToken.None);
        edit1Result.IsSuccess.Should().BeTrue();

        // Lần sửa 2: giữ 5 từ của bản sửa 1 ("alpha beta gamma delta epsilon") nhưng chỉ còn 1/10 từ của bản thu âm gốc (10% < 45%)
        // Nếu bị lỗi Compound Baseline Drift thì sẽ lọt qua, nhưng hệ thống khóa mốc gốc nên BẮT BUỘC bị chặn bởi VOICE_FIRST_GATE!
        var edit2Result = await handler.Handle(new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: null,
            FileName: string.Empty,
            ContentType: string.Empty,
            TimeTakenSeconds: 20,
            DirectTranscript: "mot alpha beta gamma delta epsilon zeta eta theta iota"), CancellationToken.None);

        edit2Result.IsSuccess.Should().BeFalse();
        edit2Result.Error.Should().Contain("VOICE_FIRST_GATE");
    }

    [Fact(DisplayName = "13. Chặn lỗ hổng bypass VOICE_FIRST_GATE khi gửi file WebM container thật im lặng kèm DirectTranscript giả mạo")]
    public async Task Handle_WithRealWebmSilenceContainerAndUnverifiedDirectTranscript_BlocksBypass()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        var answer = new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0,
            AnswerText = null
        };

        session.Answers.Add(answer);
        SeedCourse(context, session.CourseId);
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new OralExamination.Application.Common.Models.SpeechTranscriptionResult(
                Text: string.Empty,
                RawText: string.Empty,
                Provider: "CloudflareWhisper",
                UsedFallback: false,
                ConfidenceScore: 0.0));
        sttMock.Setup(x => x.NormalizeTranscript(It.IsAny<string>()))
            .Returns<string>(s => s);

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);

        // Tạo payload >= 256 bytes có EBML WebM magic bytes (1A 45 DF A3) mô phỏng container thu âm im lặng thật
        var webmSilenceBytes = new byte[300];
        webmSilenceBytes[0] = 0x1A;
        webmSilenceBytes[1] = 0x45;
        webmSilenceBytes[2] = 0xDF;
        webmSilenceBytes[3] = 0xA3;

        using var audioStream = new MemoryStream(webmSilenceBytes);
        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "silent_attack.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 15,
            DirectTranscript: "Văn bản gian lận chèn qua API không hề nói vào microphone"
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Không nhận diện được giọng nói rõ ràng");
    }

    [Theory]
    [InlineData("ENT", "SPK101", "lang:en")]
    [InlineData("SE", "ENT104", "lang:en")]
    [InlineData("ENG", "PEN401", "lang:en")]
    [InlineData("SE", "SWD392", "SWD392 - English 1")]
    public async Task Handle_UsesAcademicProgramToSetEnglishTranscriptionHint(
        string programCode, string courseCode, string? expectedHint)
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        var program = new AcademicProgram { Code = programCode, Name = programCode };
        context.AcademicPrograms.Add(program);
        context.Courses.Add(new Course
        {
            Id = courseId,
            Code = courseCode,
            AcademicProgramId = program.Id,
            Name = "English 1",
            IsActive = true
        });

        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = questionId,
            CourseId = courseId,
            RubricId = Guid.NewGuid(),
            Title = "Daily Routine Speaking",
            Content = "Describe your typical weekday morning routine.",
            Difficulty = "easy",
            BloomLevel = "Understand",
            IsActive = true
        });

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };

        session.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0
        });
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        string? capturedHint = "sentinel";
        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .Callback<Stream, string, string?, CancellationToken>((_, _, hint, _) => capturedHint = hint)
            .ReturnsAsync(new OralExamination.Application.Common.Models.SpeechTranscriptionResult(
                Text: "I wake up at six and have breakfast before going to university.",
                RawText: "I wake up at six and have breakfast before going to university.",
                Provider: "CloudflareWhisper",
                UsedFallback: false,
                ConfidenceScore: 0.96));

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);
        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("english-voice-bytes"));
        var command = new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "ent104.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 20);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        capturedHint.Should().Be(expectedHint);
    }

    [Fact(DisplayName = "16. Ghép transcript nhiều đoạn 20s bị cắt giữa câu vẫn vượt xác thực server, không bóc băng đè mất phần đầu")]
    public async Task Handle_MultiSegment20sMidSentenceSplit_ReusesVerifiedTranscript_WithoutOverwritingWithTail()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        SeedCourse(context, courseId);
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };
        session.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0
        });
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var tag = Guid.NewGuid().ToString("N")[..8];
        var seg0 = $"Nguyên lý Dependency Inversion {tag} giúp các module cấp cao";
        var tail = $"không phụ thuộc trực tiếp vào chi tiết cài đặt mà phụ thuộc vào abstraction {tag}.";
        var joined = $"{seg0} {tail}";

        var segSttMock = new Mock<ISpeechToTextService>();
        segSttMock.SetupSequence(x => x.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(seg0, seg0, "GeminiDedicatedTranscribe", false, null, 0.96))
            .ReturnsAsync(new SpeechTranscriptionResult(tail, tail, "GeminiDedicatedTranscribe", false, null, 0.95));
        segSttMock.Setup(x => x.NormalizeTranscript(It.IsAny<string>())).Returns<string>(s => s);

        var transcribeHandler = new TranscribeSpeechCommandHandler(segSttMock.Object);
        var validWebm = new byte[300];
        validWebm[0] = 0x1A;
        validWebm[1] = 0x45;
        validWebm[2] = 0xDF;
        validWebm[3] = 0xA3;

        using (var s0 = new MemoryStream(validWebm))
        {
            var r0 = await transcribeHandler.Handle(new TranscribeSpeechCommand(s0, "seg0.webm", "PRN231 - Mock Exam Test Course", null, studentId), CancellationToken.None);
            r0.IsSuccess.Should().BeTrue();
        }
        using (var s1 = new MemoryStream(validWebm))
        {
            var r1 = await transcribeHandler.Handle(new TranscribeSpeechCommand(s1, "tail.webm", "PRN231 - Mock Exam Test Course", null, studentId), CancellationToken.None);
            r1.IsSuccess.Should().BeTrue();
        }

        // Mock STT cho SubmitMockExamAnswer nếu bị gọi lại sẽ chỉ trả về phần đuôi — xác minh handler KHÔNG gọi lại!
        var submitSttMock = new Mock<ISpeechToTextService>();
        submitSttMock.Setup(x => x.NormalizeTranscript(It.IsAny<string>())).Returns<string>(s => s);
        submitSttMock.Setup(x => x.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(tail, tail, "CloudflareWhisper", false, null, 0.9));

        var handler = new SubmitMockExamAnswerCommandHandler(context, submitSttMock.Object);
        using var uploadStream = new MemoryStream(validWebm);
        var result = await handler.Handle(new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: uploadStream,
            FileName: "answer.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 32,
            DirectTranscript: joined), CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value!.Transcript.Should().Be(joined);
        submitSttMock.Verify(
            x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact(DisplayName = "17. Khi tên môn chứa từ khóa bị bộ lọc từ chối (vd: Operating System), BE vẫn fallback an toàn về mã môn OSG202")]
    public async Task Handle_WhenCourseNameMatchesInjectionKeyword_FallsBackToSafeCourseCode()
    {
        using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        context.Courses.Add(new Course
        {
            Id = courseId,
            Code = "osg202",
            Name = "Operating System",
            Credits = 3,
            SemesterId = Guid.NewGuid(),
            IsActive = true
        });
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };
        session.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            Status = "pending",
            TimeTakenSeconds = 0
        });
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        string? capturedHint = "sentinel";
        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .Callback<Stream, string, string?, CancellationToken>((_, _, hint, _) => capturedHint = hint)
            .ReturnsAsync(new SpeechTranscriptionResult(
                "Deadlock xảy ra khi bốn điều kiện Coffman cùng thỏa mãn.",
                "Deadlock xảy ra khi bốn điều kiện Coffman cùng thỏa mãn.",
                "CloudflareWhisper",
                false,
                null,
                0.95));

        var handler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);
        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("osg-voice-bytes"));
        var result = await handler.Handle(new SubmitMockExamAnswerCommand(
            SessionId: session.Id,
            StudentId: studentId,
            QuestionId: questionId,
            AudioStream: audioStream,
            FileName: "osg202.webm",
            ContentType: "audio/webm",
            TimeTakenSeconds: 20), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        capturedHint.Should().Be("OSG202");
    }
}
