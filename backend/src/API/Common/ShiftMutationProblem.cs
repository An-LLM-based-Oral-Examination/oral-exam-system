using System;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.OfficialExams;

namespace API.Common;

public static class ShiftMutationProblem
{
    private static readonly string[] InternalStatusPrefixes =
    [
        "CONFLICT:",
        "FORBIDDEN:",
        "NOT_FOUND:",
        "VALIDATION:",
        "UNPROCESSABLE:",
        "LOCKED:",
        "BAD_REQUEST:"
    ];

    public static ObjectResult Create(string error)
    {
        var stripped = StripInternalPrefix(error);
        var (parsedMachineCode, _, cleanDetail) = OfficialExamProblemHelper.ParseMachineCodeAndMetadata(stripped);
        var code = ShiftMutationErrors.Code(error);
        var status = code is not null || error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) ? 409
            : error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
                || error.StartsWith("LOCKED:", StringComparison.OrdinalIgnoreCase)
                || error == OfficialExamErrors.Forbidden || error == InClassShiftErrors.LecturerNotAuthorized ? 403
            : error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase)
                || error == OfficialExamErrors.ShiftNotFound || error == InClassShiftErrors.ShiftNotFound
                || error == OfficialExamErrors.SessionNotFound || error == InClassShiftErrors.ClassNotFound ? 404
            : error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase)
                || InClassShiftErrors.IsUnprocessablePoolError(error) ? 422 : 400;
        code ??= parsedMachineCode;
        code ??= status switch
        {
            403 => "SHIFT_FORBIDDEN",
            404 => "SHIFT_RESOURCE_NOT_FOUND",
            409 => "SHIFT_CONFLICT",
            422 => InClassShiftErrors.IsPoolSpecificError(error) ? "SHIFT_UNPROCESSABLE_POOL" : "SHIFT_UNPROCESSABLE",
            _ => "SHIFT_INVALID_INPUT"
        };
        var detail = parsedMachineCode is not null && !string.IsNullOrWhiteSpace(cleanDetail)
            ? cleanDetail
            : stripped;
        var problem = new ProblemDetails
        {
            Status = status,
            Title = detail,
            Detail = detail,
            Type = $"https://oralexam.fpt.edu.vn/errors/{code.ToLowerInvariant().Replace('_', '-')}"
        };
        problem.Extensions["code"] = code;
        problem.Extensions["errorCode"] = code;
        return new ObjectResult(problem) { StatusCode = status };
    }

    private static string StripInternalPrefix(string error)
    {
        if (string.IsNullOrWhiteSpace(error))
        {
            return error;
        }

        var trimmed = error.TrimStart();
        foreach (var prefix in InternalStatusPrefixes)
        {
            if (trimmed.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                var stripped = trimmed[prefix.Length..].Trim();
                return string.IsNullOrEmpty(stripped) ? trimmed : stripped;
            }
        }

        return error;
    }
}
