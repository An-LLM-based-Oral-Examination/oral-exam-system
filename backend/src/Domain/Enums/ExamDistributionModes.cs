using System;
using System.Text.RegularExpressions;

namespace OralExamination.Domain.Enums;

public static class ExamDistributionModes
{
    public const string UniquePerStudent = "UNIQUE_PER_STUDENT";
    public const string SharedPerShift = "SHARED_PER_SHIFT";
    public const string Legacy = "LEGACY";

    private static readonly Regex EnglishDistributionCodeRegex = new(
        @"^(ENT|PEN)[0-9]*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(100));

    public static bool IsEnglishDistributionCode(string? code) =>
        !string.IsNullOrWhiteSpace(code) && EnglishDistributionCodeRegex.IsMatch(code.Trim());

    public static bool IsEnglishCourse(string? programCode, string? courseCode) =>
        IsEnglishDistributionCode(programCode) || IsEnglishDistributionCode(courseCode);

    public static string Resolve(string? programCode, string? courseCode) =>
        IsEnglishCourse(programCode, courseCode) ? SharedPerShift : UniquePerStudent;
}
