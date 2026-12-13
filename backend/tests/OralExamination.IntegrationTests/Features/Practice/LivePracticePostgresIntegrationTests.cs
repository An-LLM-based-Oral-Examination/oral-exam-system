using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Commands.AbortLivePracticeSession;
using OralExamination.Application.Features.Practice.Commands.CompleteLivePracticeSession;
using OralExamination.Application.Features.Practice.Commands.CreateLivePracticeToken;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Application.Features.Practice.Queries.GetPracticeSession;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Features.Practice;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class LivePracticePostgresIntegrationTests(PostgresFixture fixture)
{
    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public DateTimeOffset Current { get; set; } = utcNow;
        public override DateTimeOffset GetUtcNow() => Current;
    }

    private sealed class StubLiveTokenService(DateTime utcNow) : IGeminiLiveTokenService
    {
        public Task<Result<GeminiLiveTokenResult>> CreateEphemeralTokenAsync(
            GeminiLiveTokenRequest request,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(Result<GeminiLiveTokenResult>.Success(new GeminiLiveTokenResult(
                EphemeralToken: $"auth_tokens/pg-test-{Guid.NewGuid():N}",
                Model: "gemini-3.8-live",
                ExpiresAtUtc: utcNow.AddSeconds(request.MaxDurationSeconds + 60),
                NewSessionExpiresAtUtc: utcNow.AddSeconds(60))));
    }

    private sealed class StubSummaryService : ILivePracticeSummaryService
    {
        public int CallCount { get; private set; }

        public Task<string> GenerateStudySummaryAsync(LivePracticeSummaryRequest request, CancellationToken cancellationToken = default)
        {
            CallCount++;
            return Task.FromResult(
                $"1. Chủ đề đã trao đổi: {request.CourseCode} — PostgreSQL advisory locks.\n" +
                "2. Điểm nắm vững: Nắm cơ chế khóa tuần tự giao dịch.\n" +
                "3. Kiến thức cần củng cố: Phân biệt session-level và transaction-level lock.\n" +
                "4. Gợi ý chủ đề tiếp theo: Tìm hiểu thêm về Isolation Levels.");
        }
    }

    private sealed class StubSttService : ISpeechToTextService
    {
        public Task<string> TranscribeAudioAsync(Stream audioStream, string fileName, CancellationToken cancellationToken = default)
            => Task.FromResult(string.Empty);
    }

    private static async Task<(AcademicData Academic, PracticeQuestion Question)> SeedPracticeCourseAsync(
        TestDatabase database,
        int? maxLivePerDay = null)
    {
        await using var ctx = database.CreateContext();
        var academic = await TestData.AcademicAsync(ctx);
        academic.Course.MaxLivePracticePerDay = maxLivePerDay;

        var crit = new RubricCriterion
        {
            RubricId = academic.Rubric.Id,
            CriterionName = "Core",
            Description = "Core concept",
            MaxScore = 10.0m,
            Weight = 1.0m,
            OrderIndex = 1
        };
        var question = new PracticeQuestion
        {
            CourseId = academic.Course.Id,
            CloId = academic.Clo.Id,
            RubricId = academic.Rubric.Id,
            Title = "Transactions in PG16",
            Content = "Explain advisory locks in PostgreSQL.",
            SampleAnswer = "SECRET_PG_SAMPLE_ANSWER",
            Difficulty = "medium",
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            IsDeleted = false
        };
        var cls = new Class
        {
            CourseId = academic.Course.Id,
            SemesterId = academic.Course.SemesterId,
            LecturerId = academic.Lecturer.Id,
            Code = $"LV{Guid.NewGuid():N}"[..10],
            Name = "Live Integration Class",
            IsActive = true
        };
        var enrollment = new ClassEnrollment
        {
            Class = cls,
            StudentId = academic.Student.Id,
            Status = "enrolled"
        };
        ctx.AddRange(crit, question, cls, enrollment);
        await ctx.SaveChangesAsync();
        return (academic, question);
    }

    [Fact(DisplayName = "PG-LIVE-01: CHECK constraints chặn ô nhiễm cột Live trên phiên thường và chặn giá trị quota ngoài [0..20]")]
    public async Task LivePracticeSchemaConstraints_Enforce3NfIntegrityOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (academic, _) = await SeedPracticeCourseAsync(database);

        // 1. Không cho phép ghi live_persona trên phiên per_question (ck_practice_sessions_live_fields)
        var badSessionWrite = async () => await database.ExecuteAsync($"""
            INSERT INTO practice_sessions (id, student_id, course_id, practice_mode, status, live_persona)
            VALUES (gen_random_uuid(), '{academic.Student.Id}', '{academic.Course.Id}', 'per_question', 'in_progress', 'se_tech_lead');
            """);
        (await badSessionWrite.Should().ThrowAsync<PostgresException>()).Which.SqlState
            .Should().Be(PostgresErrorCodes.CheckViolation);

        // 2. Không cho phép max_live_practice_per_day = -1 hoặc 21 (ck_courses_max_live_practice_per_day)
        var badCourseNeg = async () => await database.ExecuteAsync(
            $"UPDATE courses SET max_live_practice_per_day = -1 WHERE id = '{academic.Course.Id}'");
        (await badCourseNeg.Should().ThrowAsync<PostgresException>()).Which.SqlState
            .Should().Be(PostgresErrorCodes.CheckViolation);

        var badCourseHigh = async () => await database.ExecuteAsync(
            $"UPDATE courses SET max_live_practice_per_day = 21 WHERE id = '{academic.Course.Id}'");
        (await badCourseHigh.Should().ThrowAsync<PostgresException>()).Which.SqlState
            .Should().Be(PostgresErrorCodes.CheckViolation);
    }

    [Fact(DisplayName = "PG-LIVE-02: 2 request CreateLivePracticeToken đồng thời tuần tự hóa qua pg_advisory_xact_lock -> chỉ 1 thành công, 1 trả 409")]
    public async Task CreateLiveToken_ConcurrentRequests_SerializeViaPostgresAdvisoryLock()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (academic, _) = await SeedPracticeCourseAsync(database, maxLivePerDay: 3);
        var now = new DateTimeOffset(2026, 12, 9, 9, 0, 0, TimeSpan.Zero);

        async Task<Result<CreateLivePracticeTokenResponse>> CallOnceAsync()
        {
            await using var ctx = database.CreateContext();
            var handler = new CreateLivePracticeTokenCommandHandler(
                ctx,
                new StubLiveTokenService(now.UtcDateTime),
                clock: new FixedTimeProvider(now));
            return await handler.Handle(new CreateLivePracticeTokenCommand(academic.Student.Id, academic.Course.Id), CancellationToken.None);
        }

        var results = await Task.WhenAll(CallOnceAsync(), CallOnceAsync());

        results.Count(r => r.IsSuccess).Should().Be(1);
        results.Count(r => !r.IsSuccess && r.Error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase)).Should().Be(1);

        await using var verifyCtx = database.CreateContext();
        (await verifyCtx.PracticeSessions.CountAsync(s =>
            s.StudentId == academic.Student.Id && s.PracticeMode == "live_voice" && s.Status == "in_progress"))
            .Should().Be(1);
    }

    [Fact(DisplayName = "PG-LIVE-03: Auto-reap phiên live_voice quá hạn (> maxDuration + 120s), Abort refund/non-refund và Complete idempotent trên PostgreSQL 16")]
    public async Task LivePracticeLifecycle_AutoReap_AbortRefund_AndIdempotentComplete_OnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (academic, question) = await SeedPracticeCourseAsync(database, maxLivePerDay: 2);
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 12, 9, 9, 0, 0, TimeSpan.Zero));

        // 1. Tạo phiên treo quá 420s (300 + 120) -> gọi /token phải auto-reap sang timed_out và cấp phiên mới
        await using (var seedCtx = database.CreateContext())
        {
            seedCtx.PracticeSessions.Add(new PracticeSession
            {
                Id = Guid.NewGuid(),
                StudentId = academic.Student.Id,
                CourseId = academic.Course.Id,
                PracticeMode = "live_voice",
                Status = "in_progress",
                StartedAt = clock.Current.UtcDateTime.AddSeconds(-430),
                LastActivityAt = clock.Current.UtcDateTime.AddSeconds(-430),
                SelectedQuestionIdsJson = PracticeSession.SerializeQuestionIds([question.Id]),
                LivePersona = "se_tech_lead"
            });
            await seedCtx.SaveChangesAsync();
        }

        Guid newSessionId;
        await using (var ctx = database.CreateContext())
        {
            var tokenHandler = new CreateLivePracticeTokenCommandHandler(ctx, new StubLiveTokenService(clock.Current.UtcDateTime), clock: clock);
            var created = await tokenHandler.Handle(new CreateLivePracticeTokenCommand(academic.Student.Id, academic.Course.Id), CancellationToken.None);
            created.IsSuccess.Should().BeTrue();
            newSessionId = created.Value!.SessionId;
            created.Value.RemainingSessionsTodayForCourse.Should().Be(0); // 1 reaped + 1 active = 2/2
        }

        // 2. Abort trong <= 15s và chưa có lượt nói -> hoàn lượt (remaining quay về 1)
        clock.Current = clock.Current.AddSeconds(5);
        await using (var ctx = database.CreateContext())
        {
            var abortHandler = new AbortLivePracticeSessionCommandHandler(ctx, clock);
            var aborted = await abortHandler.Handle(new AbortLivePracticeSessionCommand(newSessionId, academic.Student.Id, "ws_fail", false), CancellationToken.None);
            aborted.IsSuccess.Should().BeTrue();
            aborted.Value!.QuotaRefunded.Should().BeTrue();
            aborted.Value.RemainingSessionsTodayForCourse.Should().Be(1);
        }

        // 3. Mở phiên mới và hoàn tất idempotent
        Guid finalSessionId;
        await using (var ctx = database.CreateContext())
        {
            var tokenHandler = new CreateLivePracticeTokenCommandHandler(ctx, new StubLiveTokenService(clock.Current.UtcDateTime), clock: clock);
            var created = await tokenHandler.Handle(new CreateLivePracticeTokenCommand(academic.Student.Id, academic.Course.Id), CancellationToken.None);
            created.IsSuccess.Should().BeTrue();
            finalSessionId = created.Value!.SessionId;
        }

        clock.Current = clock.Current.AddSeconds(35);
        var summaryService = new StubSummaryService();
        var turns = new List<LivePracticeTurnDto>
        {
            new("examiner", "Chào em, hôm nay mình ôn chủ đề nào nhỉ?", 0),
            new("student", "pg_advisory_xact_lock serializes concurrent transactions without requiring an existing row.", 12000)
        };

        CompleteLivePracticeSessionResponse firstComplete;
        await using (var ctx = database.CreateContext())
        {
            var completeHandler = new CompleteLivePracticeSessionCommandHandler(ctx, summaryService, new StubSttService(), clock: clock);
            var res = await completeHandler.Handle(
                new CompleteLivePracticeSessionCommand(finalSessionId, academic.Student.Id, turns, 35, 0, "completed_by_student"),
                CancellationToken.None);
            res.IsSuccess.Should().BeTrue();
            firstComplete = res.Value!;
            firstComplete.Score.Should().BeNull();
            firstComplete.AnswerId.Should().BeNull();
            firstComplete.SummaryText.Should().Contain("1. Chủ đề đã trao đổi:");
        }

        await using (var ctx = database.CreateContext())
        {
            var completeHandler = new CompleteLivePracticeSessionCommandHandler(ctx, summaryService, new StubSttService(), clock: clock);
            var second = await completeHandler.Handle(
                new CompleteLivePracticeSessionCommand(finalSessionId, academic.Student.Id, turns, 35, 0, "completed_by_student"),
                CancellationToken.None);
            second.IsSuccess.Should().BeTrue();
            second.Value!.SummaryText.Should().Be(firstComplete.SummaryText);
            second.Value.Score.Should().BeNull();
            summaryService.CallCount.Should().Be(1);
        }

        await using (var verifyCtx = database.CreateContext())
        {
            var persisted = await verifyCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == finalSessionId);
            persisted.Status.Should().Be("completed");
            persisted.TotalScore.Should().BeNull();
            persisted.LiveSummaryText.Should().Be(firstComplete.SummaryText);
            persisted.LiveTranscriptJson.Should().Contain("pg_advisory_xact_lock");
            (await verifyCtx.PracticeAnswers.CountAsync(a => a.SessionId == finalSessionId)).Should().Be(0);

            // Reap nguyên tử sau khi đã completed tuyệt đối không được ghi đè trạng thái completed -> timed_out
            var reapedAfterComplete = await verifyCtx.TryReapLiveSessionAtomicAsync(finalSessionId, 300, clock.Current.UtcDateTime.AddHours(2));
            reapedAfterComplete.Should().BeFalse();
            (await verifyCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == finalSessionId)).Status.Should().Be("completed");
        }
    }

    [Fact(DisplayName = "PG-LIVE-04: TryReapLiveSessionAtomicAsync (Unspecified/Local Kind) khớp DB với GetPracticeSession; ReapExpiredLiveSessionsAtomicAsync cô lập các mode/status khác")]
    public async Task AtomicReapMethods_NormalizeDateTimeKinds_MatchQueryTimestamps_AndIsolateOtherModesAndStatuses()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (academic, question) = await SeedPracticeCourseAsync(database, maxLivePerDay: 5);
        var baseUtc = new DateTime(2026, 12, 9, 10, 0, 0, DateTimeKind.Utc);
        var startedUtc = baseUtc.AddSeconds(-450);

        var expiredLiveId = Guid.NewGuid();
        var perQuestionId = Guid.NewGuid();
        var fullSessionId = Guid.NewGuid();
        var completedLiveId = Guid.NewGuid();
        var abandonedLiveId = Guid.NewGuid();

        await using (var seedCtx = database.CreateContext())
        {
            seedCtx.PracticeSessions.AddRange(
                new PracticeSession
                {
                    Id = expiredLiveId,
                    StudentId = academic.Student.Id,
                    CourseId = academic.Course.Id,
                    PracticeMode = "live_voice",
                    Status = "in_progress",
                    StartedAt = startedUtc,
                    LastActivityAt = startedUtc,
                    SelectedQuestionIdsJson = PracticeSession.SerializeQuestionIds([question.Id]),
                    LivePersona = "se_tech_lead"
                },
                new PracticeSession
                {
                    Id = perQuestionId,
                    StudentId = academic.Student.Id,
                    CourseId = academic.Course.Id,
                    PracticeMode = "per_question",
                    Status = "in_progress",
                    StartedAt = startedUtc,
                    LastActivityAt = startedUtc
                },
                new PracticeSession
                {
                    Id = fullSessionId,
                    StudentId = academic.Student.Id,
                    CourseId = academic.Course.Id,
                    PracticeMode = "full_session",
                    Status = "in_progress",
                    StartedAt = startedUtc,
                    LastActivityAt = startedUtc
                },
                new PracticeSession
                {
                    Id = completedLiveId,
                    StudentId = academic.Student.Id,
                    CourseId = academic.Course.Id,
                    PracticeMode = "live_voice",
                    Status = "completed",
                    StartedAt = startedUtc,
                    CompletedAt = startedUtc.AddSeconds(30),
                    LastActivityAt = startedUtc.AddSeconds(30),
                    LivePersona = "se_tech_lead"
                },
                new PracticeSession
                {
                    Id = abandonedLiveId,
                    StudentId = academic.Student.Id,
                    CourseId = academic.Course.Id,
                    PracticeMode = "live_voice",
                    Status = "abandoned",
                    StartedAt = startedUtc,
                    CompletedAt = startedUtc.AddSeconds(10),
                    LastActivityAt = startedUtc.AddSeconds(10),
                    LivePersona = "se_tech_lead",
                    LiveTerminationReason = "aborted"
                });
            await seedCtx.SaveChangesAsync();
        }

        // 1. TryReapLiveSessionAtomicAsync với DateTimeKind.Unspecified & Local -> chuẩn hóa UTC không ném ArgumentException từ Npgsql
        var unspecifiedNow = DateTime.SpecifyKind(baseUtc, DateTimeKind.Unspecified);
        await using (var ctx = database.CreateContext())
        {
            var reaped = await ctx.TryReapLiveSessionAtomicAsync(expiredLiveId, 300, unspecifiedNow);
            reaped.Should().BeTrue();
        }

        // Kiểm tra CompletedAt / LastActivityAt trong DB khớp GetPracticeSessionQueryHandler
        await using (var verifyCtx = database.CreateContext())
        {
            var dbRow = await verifyCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == expiredLiveId);
            dbRow.Status.Should().Be("timed_out");
            dbRow.CompletedAt.Should().Be(baseUtc);
            dbRow.LastActivityAt.Should().Be(baseUtc);

            var detail = await new GetPracticeSessionQueryHandler(verifyCtx, clock: new FixedTimeProvider(new DateTimeOffset(baseUtc, TimeSpan.Zero)))
                .Handle(new GetPracticeSessionQuery(expiredLiveId, academic.Student.Id, false), CancellationToken.None);
            detail.IsSuccess.Should().BeTrue();
            detail.Value!.EndedAt.Should().Be(dbRow.CompletedAt);
        }

        // 2. ReapExpiredLiveSessionsAtomicAsync với DateTimeKind.Local -> chỉ reap đúng dòng live_voice in_progress quá hạn, cô lập per_question/full_session/completed/abandoned
        var secondExpiredId = Guid.NewGuid();
        await using (var seedCtx2 = database.CreateContext())
        {
            seedCtx2.PracticeSessions.Add(new PracticeSession
            {
                Id = secondExpiredId,
                StudentId = academic.Student.Id,
                CourseId = academic.Course.Id,
                PracticeMode = "live_voice",
                Status = "in_progress",
                StartedAt = startedUtc,
                LastActivityAt = startedUtc,
                LivePersona = "se_tech_lead"
            });
            await seedCtx2.SaveChangesAsync();
        }

        var localNow = baseUtc.ToLocalTime();
        await using (var reapCtx = database.CreateContext())
        {
            var reapedCount = await reapCtx.ReapExpiredLiveSessionsAtomicAsync(academic.Student.Id, 300, localNow);
            reapedCount.Should().Be(1);
        }

        await using (var checkCtx = database.CreateContext())
        {
            (await checkCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == secondExpiredId)).Status.Should().Be("timed_out");
            (await checkCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == perQuestionId)).Status.Should().Be("in_progress");
            (await checkCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == fullSessionId)).Status.Should().Be("in_progress");
            (await checkCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == completedLiveId)).Status.Should().Be("completed");
            (await checkCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == abandonedLiveId)).Status.Should().Be("abandoned");
        }
    }

    [Fact(DisplayName = "PG-LIVE-05: CHECK constraints chặn sai persona/termination/duration/strikes/live_quota_refunded và round-trip jsonb live_transcript_json")]
    public async Task LivePracticeCheckConstraints_AndJsonbRoundTrip_EnforcedOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (academic, _) = await SeedPracticeCourseAsync(database);

        var invalidInserts = new string[]
        {
            // ck_practice_sessions_live_persona
            $"INSERT INTO practice_sessions (id, student_id, course_id, practice_mode, status, live_persona) VALUES (gen_random_uuid(), '{academic.Student.Id}', '{academic.Course.Id}', 'live_voice', 'in_progress', 'bad_persona');",
            // ck_practice_sessions_live_termination
            $"INSERT INTO practice_sessions (id, student_id, course_id, practice_mode, status, live_termination_reason) VALUES (gen_random_uuid(), '{academic.Student.Id}', '{academic.Course.Id}', 'live_voice', 'completed', 'bad_reason');",
            // ck_practice_sessions_live_duration
            $"INSERT INTO practice_sessions (id, student_id, course_id, practice_mode, status, live_duration_seconds) VALUES (gen_random_uuid(), '{academic.Student.Id}', '{academic.Course.Id}', 'live_voice', 'completed', -1);",
            // ck_practice_sessions_live_strikes
            $"INSERT INTO practice_sessions (id, student_id, course_id, practice_mode, status, live_off_topic_strikes) VALUES (gen_random_uuid(), '{academic.Student.Id}', '{academic.Course.Id}', 'live_voice', 'completed', -1);",
            // ck_practice_sessions_live_fields: live_quota_refunded = true trên per_question bị từ chối
            $"INSERT INTO practice_sessions (id, student_id, course_id, practice_mode, status, live_quota_refunded) VALUES (gen_random_uuid(), '{academic.Student.Id}', '{academic.Course.Id}', 'per_question', 'in_progress', true);",
            // ck_practice_sessions_live_fields: live_summary_text != null trên per_question bị từ chối
            $"INSERT INTO practice_sessions (id, student_id, course_id, practice_mode, status, live_summary_text) VALUES (gen_random_uuid(), '{academic.Student.Id}', '{academic.Course.Id}', 'per_question', 'completed', 'Leaked summary');"
        };

        foreach (var sql in invalidInserts)
        {
            var act = async () => await database.ExecuteAsync(sql);
            (await act.Should().ThrowAsync<PostgresException>()).Which.SqlState
                .Should().Be(PostgresErrorCodes.CheckViolation, $"SQL phải vi phạm CHECK constraint: {sql}");
        }

        // Jsonb round-trip với nội dung Tiếng Việt & ký tự đặc biệt
        var jsonSessionId = Guid.NewGuid();
        var transcriptPayload = JsonSerializer.Serialize(new[]
        {
            new { role = "examiner", text = "Giải thích nguyên lý Clean Architecture & DIP?", timestampMs = 0L },
            new { role = "student", text = "Application giữ interface, Infrastructure triển khai chi tiết EF Core.", timestampMs = 8500L }
        });

        await using (var writeCtx = database.CreateContext())
        {
            writeCtx.PracticeSessions.Add(new PracticeSession
            {
                Id = jsonSessionId,
                StudentId = academic.Student.Id,
                CourseId = academic.Course.Id,
                PracticeMode = "live_voice",
                Status = "completed",
                LivePersona = "se_tech_lead",
                LiveDurationSeconds = 40,
                LiveTerminationReason = "completed_by_student",
                LiveTranscriptJson = transcriptPayload
            });
            await writeCtx.SaveChangesAsync();
        }

        await using (var readCtx = database.CreateContext())
        {
            var reloaded = await readCtx.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == jsonSessionId);
            reloaded.LiveTranscriptJson.Should().NotBeNullOrWhiteSpace();
            using var doc = JsonDocument.Parse(reloaded.LiveTranscriptJson!);
            doc.RootElement.GetArrayLength().Should().Be(2);
            doc.RootElement[0].GetProperty("text").GetString().Should().Contain("Clean Architecture & DIP");
            doc.RootElement[1].GetProperty("text").GetString().Should().Contain("Infrastructure");
        }
    }

    [Fact(DisplayName = "PG-LIVE-06: Rollover ngày GMT+7 (16:59:59Z vs 17:00:00Z) và tách bạch trần client /abort (3) khỏi server 503 (LiveDurationSeconds = null)")]
    public async Task Gmt7DayRollover_AndClientAbortVsServer503QuotaAccounting_OnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (academic, _) = await SeedPracticeCourseAsync(database, maxLivePerDay: 10);

        await using (var seedCtx = database.CreateContext())
        {
            // 16:59:59Z ngày 09/12/2026 = 23:59:59 GMT+7 ngày 09/12/2026
            seedCtx.PracticeSessions.Add(new PracticeSession
            {
                Id = Guid.NewGuid(),
                StudentId = academic.Student.Id,
                CourseId = academic.Course.Id,
                PracticeMode = "live_voice",
                Status = "completed",
                StartedAt = new DateTime(2026, 12, 9, 16, 59, 59, DateTimeKind.Utc),
                LastActivityAt = new DateTime(2026, 12, 9, 16, 59, 59, DateTimeKind.Utc),
                CompletedAt = new DateTime(2026, 12, 9, 16, 59, 59, DateTimeKind.Utc),
                LivePersona = "se_tech_lead",
                LiveDurationSeconds = 30,
                LiveTerminationReason = "completed_by_student",
                LiveQuotaRefunded = false
            });

            // 17:00:00Z ngày 09/12/2026 = 00:00:00 GMT+7 ngày 10/12/2026
            seedCtx.PracticeSessions.Add(new PracticeSession
            {
                Id = Guid.NewGuid(),
                StudentId = academic.Student.Id,
                CourseId = academic.Course.Id,
                PracticeMode = "live_voice",
                Status = "completed",
                StartedAt = new DateTime(2026, 12, 9, 17, 0, 0, DateTimeKind.Utc),
                LastActivityAt = new DateTime(2026, 12, 9, 17, 0, 0, DateTimeKind.Utc),
                CompletedAt = new DateTime(2026, 12, 9, 17, 0, 0, DateTimeKind.Utc),
                LivePersona = "se_tech_lead",
                LiveDurationSeconds = 30,
                LiveTerminationReason = "completed_by_student",
                LiveQuotaRefunded = false
            });

            // 2 phiên server 503 refund (LiveDurationSeconds = null) + 3 phiên client /abort refund (LiveDurationSeconds != null) trong ngày 10/12 GMT+7
            for (var i = 0; i < 2; i++)
            {
                seedCtx.PracticeSessions.Add(new PracticeSession
                {
                    Id = Guid.NewGuid(),
                    StudentId = academic.Student.Id,
                    CourseId = academic.Course.Id,
                    PracticeMode = "live_voice",
                    Status = "abandoned",
                    StartedAt = new DateTime(2026, 12, 9, 18, i, 0, DateTimeKind.Utc),
                    LastActivityAt = new DateTime(2026, 12, 9, 18, i, 0, DateTimeKind.Utc),
                    CompletedAt = new DateTime(2026, 12, 9, 18, i, 0, DateTimeKind.Utc),
                    LivePersona = "se_tech_lead",
                    LiveDurationSeconds = null,
                    LiveTerminationReason = "aborted",
                    LiveQuotaRefunded = true
                });
            }

            for (var i = 0; i < 3; i++)
            {
                seedCtx.PracticeSessions.Add(new PracticeSession
                {
                    Id = Guid.NewGuid(),
                    StudentId = academic.Student.Id,
                    CourseId = academic.Course.Id,
                    PracticeMode = "live_voice",
                    Status = "abandoned",
                    StartedAt = new DateTime(2026, 12, 9, 19, i, 0, DateTimeKind.Utc),
                    LastActivityAt = new DateTime(2026, 12, 9, 19, i, 0, DateTimeKind.Utc),
                    CompletedAt = new DateTime(2026, 12, 9, 19, i, 0, DateTimeKind.Utc),
                    LivePersona = "se_tech_lead",
                    LiveDurationSeconds = 5,
                    LiveTerminationReason = "aborted",
                    LiveQuotaRefunded = true
                });
            }

            await seedCtx.SaveChangesAsync();
        }

        await using var ctx = database.CreateContext();
        var usedDec9Vn = await LivePracticeConfigHelper.CountUsedLiveSessionsTodayAsync(
            ctx, academic.Student.Id, academic.Course.Id, new DateTime(2026, 12, 9, 16, 59, 59, DateTimeKind.Utc), CancellationToken.None);
        usedDec9Vn.Should().Be(1);

        var usedDec10Vn = await LivePracticeConfigHelper.CountUsedLiveSessionsTodayAsync(
            ctx, academic.Student.Id, academic.Course.Id, new DateTime(2026, 12, 9, 17, 0, 0, DateTimeKind.Utc), CancellationToken.None);
        usedDec10Vn.Should().Be(1);

        // CountClientAbortRefundsTodayAsync chỉ đếm đúng 3 client abort (bỏ qua 2 server 503 release có LiveDurationSeconds = null)
        var clientRefundsDec10Vn = await LivePracticeConfigHelper.CountClientAbortRefundsTodayAsync(
            ctx, academic.Student.Id, new DateTime(2026, 12, 9, 20, 0, 0, DateTimeKind.Utc), CancellationToken.None);
        clientRefundsDec10Vn.Should().Be(LivePracticeConfigHelper.MaxClientAbortRefundsPerDay);
    }

    [Fact(DisplayName = "PG-LIVE-07: PostgresSchemaReconciler.VerifyPracticeLiveVoiceSchemaInvariantsAsync đạt trên DB đã migrate và fail-closed khi drop/sai thứ tự index")]
    public async Task VerifyPracticeLiveVoiceSchemaInvariants_PassesOnMigratedDb_AndFailsClosedOnMissingOrWrongOrderIndex()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        await using (var okCtx = database.CreateContext())
        {
            await PostgresSchemaReconciler.VerifyPracticeLiveVoiceSchemaInvariantsAsync(okCtx);
        }

        // 1. Drop index -> phải fail closed
        await database.ExecuteAsync("DROP INDEX ix_practice_sessions_student_course_mode_started;");
        await using (var missingCtx = database.CreateContext())
        {
            var actMissing = async () => await PostgresSchemaReconciler.VerifyPracticeLiveVoiceSchemaInvariantsAsync(missingCtx);
            (await actMissing.Should().ThrowAsync<InvalidOperationException>())
                .Which.Message.Should().Contain("ix_practice_sessions_student_course_mode_started");
        }

        // 2. Tạo lại index với sai thứ tự cột -> vẫn phải fail closed
        await database.ExecuteAsync(
            "CREATE INDEX ix_practice_sessions_student_course_mode_started ON practice_sessions (course_id, student_id, practice_mode, started_at);");
        await using (var wrongOrderCtx = database.CreateContext())
        {
            var actWrongOrder = async () => await PostgresSchemaReconciler.VerifyPracticeLiveVoiceSchemaInvariantsAsync(wrongOrderCtx);
            (await actWrongOrder.Should().ThrowAsync<InvalidOperationException>())
                .Which.Message.Should().Contain("sai thứ tự hoặc danh sách cột");
        }
    }
}
