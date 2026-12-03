using System;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace OralExamination.API.Configuration;

internal static partial class Mf03ProblemHelper
{
    [GeneratedRegex(@"^([A-Z][A-Z0-9_]{1,63}):\s*", RegexOptions.CultureInvariant)]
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

            lastCode = match.Groups[1].Value;
            current = current[match.Length..].TrimStart();
        }

        return (current, lastCode);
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
