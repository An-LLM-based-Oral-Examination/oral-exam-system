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
}
