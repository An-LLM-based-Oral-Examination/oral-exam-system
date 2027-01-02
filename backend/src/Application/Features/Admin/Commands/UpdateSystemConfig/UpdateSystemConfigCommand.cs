using System;
using System.Collections.Generic;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Admin.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Admin.Commands.UpdateSystemConfig;

public sealed record UpdateSystemConfigCommand(
    Guid ActorAdminId,
    string Key,
    string Value,
    string? Description = null) : IRequest<Result<SystemConfigItemDto>>;

public sealed class UpdateSystemConfigCommandHandler
    : IRequestHandler<UpdateSystemConfigCommand, Result<SystemConfigItemDto>>
{
    private const int MaxKeyLength = 100;
    private const int MaxValueLength = 500;

    private static readonly Dictionary<string, string> AllowedCanonicalKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        ["MaxPracticeQuestionsPerSession"] = "MaxPracticeQuestionsPerSession",
        ["MinMixedPracticeQuestions"] = "MinMixedPracticeQuestions",
        ["MaxMixedPracticeQuestions"] = "MaxMixedPracticeQuestions",
        ["TranscriptBufferSeconds"] = "TranscriptBufferSeconds",
        ["MaxPracticeFollowUpQuestions"] = "MaxPracticeFollowUpQuestions",
        ["SessionInactivityTimeoutMinutes"] = "SessionInactivityTimeoutMinutes",
        ["max_mock_exams_per_day"] = "max_mock_exams_per_day",
        ["MaxMockExamsPerDay"] = "max_mock_exams_per_day",
        ["Practice:LiveEnabled"] = "Practice:LiveEnabled",
        ["PracticeLiveEnabled"] = "Practice:LiveEnabled",
        ["Practice:LiveMaxSessionsPerCoursePerDay"] = "Practice:LiveMaxSessionsPerCoursePerDay",
        ["PracticeLiveMaxSessionsPerCoursePerDay"] = "Practice:LiveMaxSessionsPerCoursePerDay",
        ["Practice:LiveMaxDurationSeconds"] = "Practice:LiveMaxDurationSeconds",
        ["PracticeLiveMaxDurationSeconds"] = "Practice:LiveMaxDurationSeconds",
        ["Practice:LiveIdleTimeoutSeconds"] = "Practice:LiveIdleTimeoutSeconds",
        ["PracticeLiveIdleTimeoutSeconds"] = "Practice:LiveIdleTimeoutSeconds",
        ["Practice:LiveMaxOffTopicStrikes"] = "Practice:LiveMaxOffTopicStrikes",
        ["PracticeLiveMaxOffTopicStrikes"] = "Practice:LiveMaxOffTopicStrikes"
    };

    private readonly IApplicationDbContext _context;

    public UpdateSystemConfigCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<SystemConfigItemDto>> Handle(
        UpdateSystemConfigCommand request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Key) || string.IsNullOrWhiteSpace(request.Value))
        {
            return Result<SystemConfigItemDto>.Failure(
                "VALIDATION: Khóa cấu hình và giá trị cấu hình không được để trống.");
        }

        var rawKey = request.Key.Trim();
        var value = request.Value.Trim();

        if (rawKey.Length > MaxKeyLength)
        {
            return Result<SystemConfigItemDto>.Failure(
                $"VALIDATION: Khóa cấu hình không được vượt quá {MaxKeyLength} ký tự.");
        }

        if (value.Length > MaxValueLength)
        {
            return Result<SystemConfigItemDto>.Failure(
                $"VALIDATION: Giá trị cấu hình không được vượt quá {MaxValueLength} ký tự.");
        }

        if (!AllowedCanonicalKeys.TryGetValue(rawKey, out var key))
        {
            return Result<SystemConfigItemDto>.Failure(
                $"VALIDATION: Khóa cấu hình '{rawKey}' không nằm trong danh sách cấu hình được hỗ trợ.");
        }

        var validationError = ValidateConfigInvariant(key, value);
        if (validationError is not null)
        {
            return Result<SystemConfigItemDto>.Failure($"VALIDATION: {validationError}");
        }

        if (key == "Practice:LiveEnabled" && bool.TryParse(value, out var parsedLiveEnabled))
        {
            value = parsedLiveEnabled ? "true" : "false";
        }
        else if ((key == "Practice:LiveMaxSessionsPerCoursePerDay" ||
                  key == "Practice:LiveMaxDurationSeconds" ||
                  key == "Practice:LiveIdleTimeoutSeconds" ||
                  key == "Practice:LiveMaxOffTopicStrikes") &&
                 int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var parsedLiveInt))
        {
            value = parsedLiveInt.ToString(CultureInfo.InvariantCulture);
        }

        if (key == "MinMixedPracticeQuestions" &&
            int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var minQ))
        {
            var maxCfg = await _context.SystemConfigs
                .AsNoTracking()
                .FirstOrDefaultAsync(c => c.Key == "MaxMixedPracticeQuestions", cancellationToken);
            var maxExisting = maxCfg is not null &&
                int.TryParse(maxCfg.Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedMax)
                ? parsedMax
                : 10;
            if (minQ > maxExisting)
            {
                return Result<SystemConfigItemDto>.Failure(
                    $"VALIDATION: Số câu hỏi tối thiểu của chế độ luyện tập tổng hợp ({minQ}) không được lớn hơn số câu hỏi tối đa hiện tại ({maxExisting}).");
            }
        }
        else if (key == "MaxMixedPracticeQuestions" &&
            int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var maxQ))
        {
            var minCfg = await _context.SystemConfigs
                .AsNoTracking()
                .FirstOrDefaultAsync(c => c.Key == "MinMixedPracticeQuestions", cancellationToken);
            var minExisting = minCfg is not null &&
                int.TryParse(minCfg.Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedMin)
                ? parsedMin
                : 3;
            if (maxQ < minExisting)
            {
                return Result<SystemConfigItemDto>.Failure(
                    $"VALIDATION: Số câu hỏi tối đa của chế độ luyện tập tổng hợp ({maxQ}) không được nhỏ hơn số câu hỏi tối thiểu hiện tại ({minExisting}).");
            }
        }

        var config = await _context.SystemConfigs
            .FirstOrDefaultAsync(c => c.Key == key, cancellationToken);

        var now = DateTime.UtcNow;
        var oldValue = config?.Value;

        if (config is null)
        {
            config = new SystemConfig
            {
                Id = Guid.NewGuid(),
                Key = key,
                Value = value,
                Description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim(),
                UpdatedAt = now
            };
            _context.SystemConfigs.Add(config);
        }
        else
        {
            config.Value = value;
            if (request.Description is not null)
            {
                config.Description = string.IsNullOrWhiteSpace(request.Description)
                    ? null
                    : request.Description.Trim();
            }
            config.UpdatedAt = now;
        }

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorAdminId == Guid.Empty ? null : request.ActorAdminId,
            Action = "SYSTEM_CONFIG_UPDATED",
            EntityName = "system_configs",
            EntityId = config.Id,
            OldValues = oldValue is null ? null : $"{key}={oldValue}",
            NewValues = $"{key}={value}",
            CreatedAt = now
        });

        await _context.SaveChangesAsync(cancellationToken);

        return Result<SystemConfigItemDto>.Success(new SystemConfigItemDto
        {
            Id = config.Id,
            Key = config.Key,
            Value = config.Value,
            Description = config.Description,
            UpdatedAt = config.UpdatedAt
        });
    }

    private static string? ValidateConfigInvariant(string key, string value)
    {
        switch (key)
        {
            case "TranscriptBufferSeconds":
                if (!int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var bufferSec) ||
                    bufferSec < 10 || bufferSec > 300)
                {
                    return "Thời gian đệm chỉnh sửa câu trả lời phải là số nguyên từ 10 đến 300 giây.";
                }
                break;

            case "MaxPracticeFollowUpQuestions":
                if (!int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var maxFollowUp) ||
                    maxFollowUp < 1 || maxFollowUp > 5)
                {
                    return "Số câu hỏi phụ tối đa khi luyện tập phải là số nguyên từ 1 đến 5 câu.";
                }
                break;

            case "MinMixedPracticeQuestions":
            case "MaxMixedPracticeQuestions":
                if (!int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var mixedCount) ||
                    mixedCount < 3 || mixedCount > 50)
                {
                    var label = key == "MinMixedPracticeQuestions"
                        ? "Số câu hỏi tối thiểu của chế độ luyện tập tổng hợp"
                        : "Số câu hỏi tối đa của chế độ luyện tập tổng hợp";
                    return $"{label} phải là số nguyên từ 3 đến 50 câu.";
                }
                break;

            case "SessionInactivityTimeoutMinutes":
                if (!int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var timeoutMin) ||
                    timeoutMin < 1 || timeoutMin > 60)
                {
                    return "Thời gian tự đóng phiên luyện tập khi không tương tác phải là số nguyên từ 1 đến 60 phút.";
                }
                break;

            case "max_mock_exams_per_day":
            case "MaxMockExamsPerDay":
                if (!int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var quota) ||
                    quota < 1 || quota > 50)
                {
                    return "Hạn ngạch thi thử mỗi ngày phải là số nguyên từ 1 đến 50 lượt.";
                }
                break;

            case "MaxPracticeQuestionsPerSession":
                if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var maxPracticeQuestions) ||
                    maxPracticeQuestions < 1 || maxPracticeQuestions > 50)
                {
                    return "Số câu hỏi tối đa mỗi phiên luyện tập phải là số nguyên từ 1 đến 50 câu.";
                }
                break;

            case "Practice:LiveEnabled":
                if (!bool.TryParse(value, out _))
                {
                    return "Trạng thái bật/tắt luyện phỏng vấn trực tiếp chỉ chấp nhận giá trị bật hoặc tắt hợp lệ.";
                }
                break;

            case "Practice:LiveMaxSessionsPerCoursePerDay":
                if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var liveQuota) ||
                    liveQuota < 0 || liveQuota > 20)
                {
                    return "Số phiên luyện phỏng vấn trực tiếp tối đa mỗi ngày cho mỗi môn phải là số nguyên từ 0 đến 20 phiên.";
                }
                break;

            case "Practice:LiveMaxDurationSeconds":
                if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var liveDuration) ||
                    liveDuration < 60 || liveDuration > 600)
                {
                    return "Thời lượng tối đa mỗi phiên luyện phỏng vấn trực tiếp phải là số nguyên từ 60 đến 600 giây.";
                }
                break;

            case "Practice:LiveIdleTimeoutSeconds":
                if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var liveIdle) ||
                    liveIdle < 15 || liveIdle > 120)
                {
                    return "Thời gian tự ngắt khi không có phản hồi ở luyện phỏng vấn trực tiếp phải là số nguyên từ 15 đến 120 giây.";
                }
                break;

            case "Practice:LiveMaxOffTopicStrikes":
                if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var liveStrikes) ||
                    liveStrikes < 1 || liveStrikes > 5)
                {
                    return "Số lần cảnh báo lạc đề tối đa ở luyện phỏng vấn trực tiếp phải là số nguyên từ 1 đến 5 lần.";
                }
                break;
        }

        return null;
    }
}
