using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;

namespace OralExamination.Application.Features.Practice.Queries.GetPracticeRuntimeConfig;

public sealed record PracticeRuntimeConfigDto(
    int MinMixedPracticeQuestions,
    int MaxMixedPracticeQuestions,
    int MaxPracticeQuestionsPerSession,
    int MaxPracticeFollowUpQuestions,
    int SessionInactivityTimeoutMinutes,
    int TranscriptBufferSeconds,
    Guid? CourseId = null,
    bool LiveEnabled = true,
    int LiveMaxSessionsPerCoursePerDay = 3,
    int? LiveRemainingSessionsTodayForCourse = null,
    int LiveMaxDurationSeconds = 300,
    int LiveIdleTimeoutSeconds = 45,
    int LiveMaxOffTopicStrikes = 2,
    string ExamInputMode = "VoiceWithTranscriptEdit");

public sealed record GetPracticeRuntimeConfigQuery(Guid? CourseId = null, Guid? StudentId = null)
    : IRequest<Result<PracticeRuntimeConfigDto>>;

public sealed class GetPracticeRuntimeConfigQueryHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<GetPracticeRuntimeConfigQuery, Result<PracticeRuntimeConfigDto>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    private static readonly string[] ConfigKeys =
    [
        "MinMixedPracticeQuestions",
        "MaxMixedPracticeQuestions",
        "MaxPracticeQuestionsPerSession",
        "MaxPracticeFollowUpQuestions",
        "SessionInactivityTimeoutMinutes",
        "TranscriptBufferSeconds",
        "Practice:LiveEnabled",
        "PracticeLiveEnabled",
        "Practice:LiveMaxSessionsPerCoursePerDay",
        "PracticeLiveMaxSessionsPerCoursePerDay",
        "Practice:LiveMaxDurationSeconds",
        "PracticeLiveMaxDurationSeconds",
        "Practice:LiveIdleTimeoutSeconds",
        "PracticeLiveIdleTimeoutSeconds",
        "Practice:LiveMaxOffTopicStrikes",
        "PracticeLiveMaxOffTopicStrikes"
    ];

    public async Task<Result<PracticeRuntimeConfigDto>> Handle(
        GetPracticeRuntimeConfigQuery request,
        CancellationToken cancellationToken)
    {
        var configs = await context.SystemConfigs
            .AsNoTracking()
            .Where(c => ConfigKeys.Contains(c.Key))
            .ToDictionaryAsync(c => c.Key, c => c.Value, StringComparer.OrdinalIgnoreCase, cancellationToken);

        var minMixed = ReadInt(configs, "MinMixedPracticeQuestions", defaultValue: 3, min: 3, max: 50);
        var maxMixed = ReadInt(configs, "MaxMixedPracticeQuestions", defaultValue: 10, min: minMixed, max: 50);
        var maxPerSession = ReadInt(configs, "MaxPracticeQuestionsPerSession", defaultValue: 10, min: 1, max: 50);
        var maxFollowUps = ReadInt(configs, "MaxPracticeFollowUpQuestions", defaultValue: 2, min: 1, max: 5);
        var timeoutMinutes = ReadInt(configs, "SessionInactivityTimeoutMinutes", defaultValue: 5, min: 1, max: 60);

        Guid? effectiveCourseId = request.CourseId is { } cid && cid != Guid.Empty ? cid : null;
        int? courseBuffer = null;
        int? courseLiveMaxOverride = null;
        string? courseExamInputMode = null;
        var courseExists = false;

        if (effectiveCourseId.HasValue)
        {
            var courseInfo = await context.Courses
                .AsNoTracking()
                .Where(c => c.Id == effectiveCourseId.Value && c.IsActive)
                .Select(c => new { c.TranscriptBufferSeconds, c.MaxLivePracticePerDay, c.ExamInputMode })
                .FirstOrDefaultAsync(cancellationToken);

            if (courseInfo is not null)
            {
                courseExists = true;
                courseBuffer = courseInfo.TranscriptBufferSeconds;
                courseLiveMaxOverride = courseInfo.MaxLivePracticePerDay;
                courseExamInputMode = courseInfo.ExamInputMode;
            }
        }

        configs.TryGetValue("TranscriptBufferSeconds", out var rawBuffer);
        var bufferSeconds = CourseLearningPolicyHelper.ResolveTranscriptBufferSeconds(courseBuffer, rawBuffer);
        var examInputMode = CourseLearningPolicyHelper.NormalizeExamInputMode(courseExamInputMode);

        var liveSettings = LivePracticeConfigHelper.ParseSettings(configs, courseLiveMaxOverride);
        int? remainingToday = null;
        if (effectiveCourseId.HasValue && courseExists && request.StudentId.HasValue && request.StudentId.Value != Guid.Empty)
        {
            var usedToday = await LivePracticeConfigHelper.CountUsedLiveSessionsTodayAsync(
                context,
                request.StudentId.Value,
                effectiveCourseId.Value,
                _clock.GetUtcNow().UtcDateTime,
                cancellationToken);
            remainingToday = Math.Max(0, liveSettings.EffectiveMaxSessionsPerCoursePerDay - usedToday);
        }

        return Result<PracticeRuntimeConfigDto>.Success(new PracticeRuntimeConfigDto(
            minMixed,
            maxMixed,
            maxPerSession,
            maxFollowUps,
            timeoutMinutes,
            bufferSeconds,
            effectiveCourseId,
            LiveEnabled: liveSettings.LiveEnabled,
            LiveMaxSessionsPerCoursePerDay: liveSettings.EffectiveMaxSessionsPerCoursePerDay,
            LiveRemainingSessionsTodayForCourse: remainingToday,
            LiveMaxDurationSeconds: liveSettings.MaxDurationSeconds,
            LiveIdleTimeoutSeconds: liveSettings.IdleTimeoutSeconds,
            LiveMaxOffTopicStrikes: liveSettings.MaxOffTopicStrikes,
            ExamInputMode: examInputMode));
    }

    private static int ReadInt(
        System.Collections.Generic.IReadOnlyDictionary<string, string> configs,
        string key,
        int defaultValue,
        int min,
        int max)
    {
        if (configs.TryGetValue(key, out var raw) && int.TryParse(raw, out var parsed))
        {
            return Math.Clamp(parsed, min, max);
        }

        return Math.Clamp(defaultValue, min, max);
    }
}
