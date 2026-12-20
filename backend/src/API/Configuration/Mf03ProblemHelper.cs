using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using API.Common;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace OralExamination.API.Configuration;

internal static partial class Mf03ProblemHelper
{
    private static readonly HashSet<string> GenericRoutingCodes = new(StringComparer.OrdinalIgnoreCase)
    {
        "FORBIDDEN",
        "NOT_FOUND",
        "CONFLICT",
        "VALIDATION",
        "UNPROCESSABLE",
        "BAD_REQUEST",
        "INVARIANT",
        "UNAUTHORIZED",
        "GONE",
        "LOCKED",
        "RATE_LIMITED",
        "UNPROCESSABLE_ENTITY"
    };

    [GeneratedRegex(@"^([A-Z][A-Z0-9]*_[A-Z0-9_]+(?=\s*[:\-–—])|[A-Z][A-Z0-9]{1,63}(?=:\s*|\s+[:\-–—]\s+))\s*[:\-–—]\s*", RegexOptions.CultureInvariant)]
    private static partial Regex LeadingMachineCodeRegex();

    public static (string CleanDetail, string? ErrorCode) ParseError(string? rawError)
    {
        var current = (rawError ?? string.Empty).Trim();
        string? lastCode = null;

        while (current.Length > 0)
        {
            var match = LeadingMachineCodeRegex().Match(current);
            if (!match.Success)
            {
                break;
            }

            var next = current[match.Length..].TrimStart(' ', ':', '—', '–', '-');
            if (next.Length == 0)
            {
                break;
            }

            lastCode = match.Groups[1].Value;
            current = next;
        }

        return (current, lastCode);
    }

    public static string? ExtractSpecificErrorCode(string? rawError)
    {
        var (extractedCode, _) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(rawError);
        var candidate = !string.IsNullOrWhiteSpace(extractedCode)
            ? extractedCode
            : ParseError(rawError).ErrorCode;

        if (string.IsNullOrWhiteSpace(candidate) || GenericRoutingCodes.Contains(candidate))
        {
            return null;
        }

        return candidate;
    }

    public static ProblemDetails WithSpecificErrorCode(ProblemDetails problem, string? rawError)
    {
        var specificCode = ExtractSpecificErrorCode(rawError);
        if (!string.IsNullOrWhiteSpace(specificCode))
        {
            problem.Extensions["errorCode"] = specificCode;
        }

        return problem;
    }

    public static IActionResult CreateProblemResult(
        HttpContext? httpContext,
        int statusCode,
        string title,
        string? rawError)
    {
        var (cleanDetail, parsedCode) = ParseError(rawError);
        var effectiveDetail = string.IsNullOrWhiteSpace(cleanDetail)
            ? (string.IsNullOrWhiteSpace(rawError) ? title : rawError.Trim())
            : cleanDetail;
        var effectiveCode = parsedCode ?? ApiProblems.DefaultCode(statusCode);
        var errorType = parsedCode is not null
            && parsedCode is not ("FORBIDDEN" or "NOT_FOUND" or "CONFLICT" or "VALIDATION" or "UNPROCESSABLE" or "BAD_REQUEST" or "INVARIANT")
            ? $"https://oralexam.fpt.edu.vn/errors/{parsedCode.ToLowerInvariant().Replace('_', '-')}"
            : null;
        var problem = ApiProblems.CreateForController(
            httpContext,
            statusCode,
            effectiveDetail,
            effectiveCode,
            title,
            errorType);
        return new ObjectResult(problem) { StatusCode = statusCode };
    }
}
