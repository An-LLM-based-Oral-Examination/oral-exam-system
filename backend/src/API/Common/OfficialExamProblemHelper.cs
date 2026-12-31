using System;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Features.OfficialExams;

namespace API.Common;

/// <summary>
/// Tiện ích dùng chung cho OfficialExamsController, OfficialExamKioskController và OfficialExamSubmissionsController
/// để tách mã lỗi máy (extensions["errorCode"]), metadata (extensions["currentDraftVersion"]), URI type chuẩn RFC 7807
/// và thông điệp detail tiếng Việt sạch (cắt sạch :, —, –, -, khoảng trắng thừa).
/// </summary>
public static class OfficialExamProblemHelper
{
    public static (string? ErrorCode, int? CurrentDraftVersion, string CleanDetail) ParseMachineCodeAndMetadata(string? rawDetail)
    {
        var trimmed = (rawDetail ?? string.Empty).Trim();
        if (trimmed.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase))
        {
            trimmed = trimmed["CONFLICT:".Length..].TrimStart();
        }

        if (trimmed.Length == 0)
        {
            return (null, null, string.Empty);
        }

        int? currentDraftVersion = null;
        const string marker = "[currentDraftVersion=";
        var markerIndex = trimmed.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
        if (markerIndex >= 0)
        {
            var valueStart = markerIndex + marker.Length;
            var closeBracket = trimmed.IndexOf(']', valueStart);
            if (closeBracket > valueStart)
            {
                var rawNumber = trimmed[valueStart..closeBracket].Trim();
                if (int.TryParse(rawNumber, out var parsedVersion))
                {
                    currentDraftVersion = parsedVersion;
                }

                var before = trimmed[..markerIndex].TrimEnd();
                var after = trimmed[(closeBracket + 1)..].TrimStart();
                trimmed = string.IsNullOrEmpty(before)
                    ? after
                    : (after.StartsWith(':') ? $"{before}{after}" : $"{before} {after}").Trim();
            }
        }

        var codeEnd = 0;
        while (codeEnd < trimmed.Length
            && (char.IsAsciiLetterUpper(trimmed[codeEnd])
                || char.IsAsciiDigit(trimmed[codeEnd])
                || trimmed[codeEnd] == '_'))
        {
            codeEnd++;
        }

        string? errorCode = null;
        var detail = trimmed;
        if (codeEnd >= 3)
        {
            var candidate = trimmed[..codeEnd];
            var validDelimiter = codeEnd == trimmed.Length
                || trimmed[codeEnd] is ':' or ' ' or '—' or '–' or '-' or '[';
            if (candidate.Contains('_')
                && char.IsAsciiLetterUpper(candidate[0])
                && validDelimiter
                && candidate is not ("NOT_FOUND" or "BAD_REQUEST"))
            {
                errorCode = candidate;
                detail = trimmed[codeEnd..].TrimStart(' ', ':', '—', '–', '-');
            }
        }

        errorCode ??= detail switch
        {
            OfficialExamErrors.SubmissionAlreadyExists => "SUBMISSION_ALREADY_EXISTS",
            OfficialExamErrors.AudioAlreadySealed => "AUDIO_ALREADY_SEALED",
            OfficialExamErrors.AudioNotSealed => "AUDIO_NOT_SEALED",
            OfficialExamErrors.AudioObjectInvalid => "AUDIO_OBJECT_INVALID",
            OfficialExamErrors.AudioHashMismatch => "AUDIO_HASH_MISMATCH",
            OfficialExamErrors.AudioObjectKeyMismatch => "AUDIO_OBJECT_KEY_MISMATCH",
            OfficialExamErrors.AudioObjectNotFound => "AUDIO_OBJECT_NOT_FOUND",
            OfficialExamErrors.SubmissionQuestionsMismatch => "SUBMISSION_QUESTIONS_MISMATCH",
            OfficialExamErrors.TicketNotScheduled => "TICKET_NOT_SCHEDULED",
            OfficialExamErrors.TicketNotInProgress => "TICKET_NOT_IN_PROGRESS",
            OfficialExamErrors.ShiftNotOpen => "SHIFT_NOT_OPEN",
            OfficialExamErrors.ShiftClosed => "SHIFT_CLOSED",
            OfficialExamErrors.ExamSetNotAssigned => "EXAM_SET_NOT_ASSIGNED",
            OfficialExamErrors.NoAvailableExamSet => "NO_AVAILABLE_EXAM_SET",
            OfficialExamErrors.AttendanceWindowNotOpen => "ATTENDANCE_WINDOW_NOT_OPEN",
            OfficialExamErrors.AttendanceWindowClosed => "ATTENDANCE_WINDOW_CLOSED",
            OfficialExamErrors.CannotRevokeAttendanceAfterExamStart => "CANNOT_REVOKE_ATTENDANCE_AFTER_EXAM_START",
            OfficialExamErrors.ShiftAlreadyEndedForDeviceSwitch => "SHIFT_ALREADY_ENDED_FOR_DEVICE_SWITCH",
            OfficialExamErrors.Unresolved05AReconciliation => "UNRESOLVED_05A_RECONCILIATION",
            OfficialExamErrors.NoPending05AReconciliation => "NO_PENDING_05A_RECONCILIATION",
            _ => null
        };

        return (errorCode, currentDraftVersion, detail);
    }

    public static string BuildErrorTypeUri(string? machineCode, string fallbackTypeUri) =>
        machineCode is not null
            ? $"https://oralexam.fpt.edu.vn/errors/{machineCode.ToLowerInvariant().Replace('_', '-')}"
            : fallbackTypeUri;

    public static void ApplyExtensions(ProblemDetails problem, string? machineCode, int? currentDraftVersion)
    {
        if (machineCode is not null)
        {
            problem.Extensions["errorCode"] = machineCode;
        }

        if (currentDraftVersion.HasValue)
        {
            problem.Extensions["currentDraftVersion"] = currentDraftVersion.Value;
        }
    }

    public static ProblemDetails CreateRecoveryProblemDetails(
        string? rawError,
        int statusCode,
        string? instancePath = null,
        string? explicitErrorCode = null,
        string? explicitDetail = null)
    {
        var raw = rawError ?? string.Empty;
        var (parsedCode, currentDraftVersion, _) = ParseMachineCodeAndMetadata(raw);
        var machineCode = explicitErrorCode ?? parsedCode ?? ResolveBareRecoveryErrorCode(raw, statusCode);

        var title = statusCode switch
        {
            StatusCodes.Status400BadRequest => "Yêu cầu không hợp lệ",
            StatusCodes.Status403Forbidden => "Không đủ quyền truy cập",
            StatusCodes.Status404NotFound => "Không tìm thấy tài nguyên",
            StatusCodes.Status422UnprocessableEntity => "Vi phạm quy tắc nghiệp vụ",
            _ => "Xung đột trạng thái phiên thi"
        };

        var problem = new ProblemDetails
        {
            Type = BuildErrorTypeUri(machineCode, $"https://httpstatuses.io/{statusCode}"),
            Title = title,
            Status = statusCode,
            Detail = explicitDetail ?? raw,
            Instance = instancePath
        };
        ApplyExtensions(problem, machineCode, currentDraftVersion);
        return problem;
    }

    public static ProblemDetails CreateConflictProblemDetails(
        string? rawError,
        string? instancePath = null,
        string? explicitErrorCode = null,
        string? explicitDetail = null)
    {
        var raw = rawError ?? string.Empty;
        var (parsedCode, currentDraftVersion, cleanDetail) = ParseMachineCodeAndMetadata(raw);
        var machineCode = explicitErrorCode ?? parsedCode ?? ResolveBareRecoveryErrorCode(raw, StatusCodes.Status409Conflict);
        var detail = explicitDetail ?? (string.IsNullOrWhiteSpace(cleanDetail) ? raw : cleanDetail);

        var problem = new ProblemDetails
        {
            Type = BuildErrorTypeUri(machineCode, "https://oralexam.fpt.edu.vn/errors/official-exam-workflow-409"),
            Title = "Xung đột dữ liệu hoặc trạng thái tài nguyên.",
            Status = StatusCodes.Status409Conflict,
            Detail = detail,
            Instance = instancePath
        };
        ApplyExtensions(problem, machineCode, currentDraftVersion);
        return problem;
    }

    private static string? ResolveBareRecoveryErrorCode(string raw, int statusCode)
    {
        var trimmed = raw.Trim();
        if (trimmed.Length == 0)
        {
            return null;
        }

        if (trimmed.StartsWith("FORBIDDEN", StringComparison.Ordinal))
        {
            return "FORBIDDEN";
        }

        if (trimmed.StartsWith("NOT_FOUND", StringComparison.Ordinal))
        {
            return "NOT_FOUND";
        }

        if (trimmed.StartsWith("UNPROCESSABLE:", StringComparison.Ordinal))
        {
            return "UNPROCESSABLE_ENTITY";
        }

        if (trimmed.StartsWith("VALIDATION:", StringComparison.Ordinal))
        {
            return "VALIDATION_ERROR";
        }

        if (trimmed.StartsWith("CONFLICT:", StringComparison.Ordinal))
        {
            var suffix = trimmed["CONFLICT:".Length..].Trim();
            var (suffixCode, _, _) = ParseMachineCodeAndMetadata(suffix);
            if (suffixCode is not null)
            {
                return suffixCode;
            }
        }

        var colonIndex = trimmed.IndexOf(':');
        var token = (colonIndex >= 0 ? trimmed[..colonIndex] : trimmed).Trim();
        if (token.Length >= 3
            && char.IsAsciiLetterUpper(token[0])
            && IsUppercaseErrorToken(token))
        {
            return token;
        }

        return statusCode switch
        {
            StatusCodes.Status400BadRequest => "BAD_REQUEST",
            StatusCodes.Status403Forbidden => "FORBIDDEN",
            StatusCodes.Status404NotFound => "NOT_FOUND",
            StatusCodes.Status422UnprocessableEntity => "UNPROCESSABLE_ENTITY",
            _ => "CONFLICT"
        };
    }

    private static bool IsUppercaseErrorToken(string token)
    {
        foreach (var ch in token)
        {
            if (!char.IsAsciiLetterUpper(ch) && !char.IsAsciiDigit(ch) && ch != '_')
            {
                return false;
            }
        }

        return true;
    }
}
