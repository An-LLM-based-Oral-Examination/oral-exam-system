using System;
using System.Text.RegularExpressions;

namespace OralExamination.Domain.Enums;

public static class ExamDistributionModes
{
    public const string UniquePerStudent = "UNIQUE_PER_STUDENT";
    public const string SharedPerShift = "SHARED_PER_SHIFT";
    public const string Legacy = "LEGACY";

    private static readonly Regex EnglishDistributionCodeRegex = new(
        @"^(ENT|PEN|ENG)[0-9]*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));

    public static bool IsEnglishDistributionCode(string? code)
    {
        if (string.IsNullOrWhiteSpace(code))
        {
            return false;
        }

        var trimmed = code.Trim();
        if (trimmed.Length > 64)
        {
            return false;
        }

        try
        {
            return EnglishDistributionCodeRegex.IsMatch(trimmed);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    private static readonly Regex EnglishCourseCodeRegex = new(
        @"^(?:ENT|PEN|ENG)(?:$|[_-]|[0-9]{3}(?![0-9]))",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));

    public static bool IsEnglishCourseCode(string? code) =>
        code?.Trim() is { Length: > 0 and <= 64 } trimmed && EnglishCourseCodeRegex.IsMatch(trimmed);

    public static bool IsEnglishCourse(string? programCode, string? courseCode) =>
        IsEnglishDistributionCode(programCode) || IsEnglishCourseCode(courseCode);

    public static string Resolve(string? programCode, string? courseCode) =>
        IsEnglishCourse(programCode, courseCode) ? SharedPerShift : UniquePerStudent;
}
