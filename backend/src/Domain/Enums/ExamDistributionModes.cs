namespace OralExamination.Domain.Enums;

public static class ExamDistributionModes
{
    public const string UniquePerStudent = "UNIQUE_PER_STUDENT";
    public const string SharedPerShift = "SHARED_PER_SHIFT";
    public const string Legacy = "LEGACY";

    public static string Resolve(string? programCode, string courseCode)
    {
        var code = (string.IsNullOrWhiteSpace(programCode) ? courseCode : programCode).Trim().ToUpperInvariant();
        return System.Text.RegularExpressions.Regex.IsMatch(code, @"^(ENT|PEN)[0-9]*$")
            ? SharedPerShift : UniquePerStudent;
    }
}
