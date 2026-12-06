using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Mã đề công khai được cấp theo từng vé: mã môn-kỳ-ca-loại thi-6 chữ số khác nhau.
/// ShiftName được chuẩn hóa rồi chụp vào vé tại thời điểm cấp; đổi tên ca sau đó không đổi mã đã cấp.
/// </summary>
public static class ExamTicketCodeAllocator
{
    private const string UniqueIndexName = "uq_student_exam_tickets_exam_code";
    private const string DefaultShiftSegment = "CA";
    private const int MaxCodeAttempts = 128;
    private const int MaxSaveAttempts = 5;

    public static string BuildPrefix(string courseCode, string semesterCode, string shiftName, string examAttemptType)
    {
        if (!OfficialExamAttemptType.IsValid(examAttemptType))
            throw new ArgumentException("Loại kỳ thi phải là FE hoặc RE.", nameof(examAttemptType));

        return string.Join('-',
            NormalizeSegment(courseCode, 16, nameof(courseCode)),
            NormalizeSegment(semesterCode, 12, nameof(semesterCode)),
            NormalizeSegmentOrFallback(shiftName, 16, DefaultShiftSegment),
            examAttemptType);
    }

    public static bool TryBuildPrefix(
        string? courseCode,
        string? semesterCode,
        string? shiftName,
        string? examAttemptType,
        out string prefix)
    {
        prefix = string.Empty;
        if (string.IsNullOrWhiteSpace(courseCode)
            || string.IsNullOrWhiteSpace(semesterCode)
            || !OfficialExamAttemptType.IsValid(examAttemptType))
        {
            return false;
        }

        var normalizedCourse = TryNormalizeSegment(courseCode, 16);
        var normalizedSemester = TryNormalizeSegment(semesterCode, 12);
        if (normalizedCourse is null || normalizedSemester is null)
        {
            return false;
        }

        var normalizedShift = TryNormalizeSegment(shiftName, 16) ?? DefaultShiftSegment;
        prefix = string.Join('-', normalizedCourse, normalizedSemester, normalizedShift, examAttemptType);
        return true;
    }

    public static string GenerateCode(string prefix, IOfficialExamRandomGenerator? randomGenerator = null)
    {
        if (string.IsNullOrWhiteSpace(prefix))
            throw new ArgumentException("Tiền tố mã đề thi không được để trống.", nameof(prefix));

        var random = randomGenerator ?? CryptoOfficialExamRandomGenerator.Instance;
        Span<char> digits = stackalloc char[] { '0', '1', '2', '3', '4', '5', '6', '7', '8', '9' };
        for (var index = 0; index < 6; index++)
        {
            var selected = index + random.NextInt32(digits.Length - index);
            (digits[index], digits[selected]) = (digits[selected], digits[index]);
        }

        return $"{prefix}-{new string(digits[..6])}";
    }

    public static async Task AllocateCodesAsync(
        IApplicationDbContext context,
        IReadOnlyList<(StudentExamTicket Ticket, string Prefix)> allocations,
        CancellationToken cancellationToken,
        IOfficialExamRandomGenerator? randomGenerator = null)
    {
        foreach (var group in allocations.GroupBy(item => item.Prefix, StringComparer.Ordinal))
        {
            var codeStart = group.Key + "-";
            var usedCodes = (await context.StudentExamTickets.AsNoTracking()
                .Where(ticket => ticket.ExamCode != null && ticket.ExamCode.StartsWith(codeStart))
                .Select(ticket => ticket.ExamCode!)
                .ToListAsync(cancellationToken))
                .ToHashSet(StringComparer.Ordinal);

            foreach (var allocation in group)
            {
                string? uniqueCode = null;
                for (var attempt = 0; attempt < MaxCodeAttempts; attempt++)
                {
                    var candidate = GenerateCode(group.Key, randomGenerator);
                    if (usedCodes.Add(candidate))
                    {
                        uniqueCode = candidate;
                        break;
                    }
                }

                if (uniqueCode is null)
                    throw new InvalidOperationException("Không thể cấp mã đề thi duy nhất sau nhiều lần thử.");

                if (allocation.Ticket.ExamCode is null)
                    allocation.Ticket.AssignExamCode(uniqueCode);
                else
                    allocation.Ticket.ReplaceExamCodeBeforePersisting(uniqueCode);
            }
        }
    }

    public static async Task SaveWithCollisionRetryAsync(
        IApplicationDbContext context,
        IReadOnlyList<(StudentExamTicket Ticket, string Prefix)> allocations,
        CancellationToken cancellationToken,
        IOfficialExamRandomGenerator? randomGenerator = null,
        Action? onCodesReallocated = null)
    {
        var currentTransaction = context is DbContext dbContext
            ? dbContext.Database.CurrentTransaction
            : null;
        var useSavepoints = currentTransaction is { SupportsSavepoints: true };

        for (var attempt = 0; attempt < MaxSaveAttempts; attempt++)
        {
            string? savepointName = null;
            if (useSavepoints)
            {
                savepointName = $"exam_code_alloc_{attempt}";
                await currentTransaction!.CreateSavepointAsync(savepointName, cancellationToken);
            }

            try
            {
                await context.SaveChangesAsync(cancellationToken);
                if (savepointName is not null)
                {
                    await currentTransaction!.ReleaseSavepointAsync(savepointName, cancellationToken);
                }

                return;
            }
            catch (DbUpdateException exception)
            {
                if (savepointName is not null)
                {
                    await currentTransaction!.RollbackToSavepointAsync(savepointName, cancellationToken);
                }

                if (IsExamCodeUniqueViolation(exception) && attempt < MaxSaveAttempts - 1)
                {
                    await AllocateCodesAsync(context, allocations, cancellationToken, randomGenerator);
                    onCodesReallocated?.Invoke();
                    continue;
                }

                throw;
            }
        }
    }

    private static bool IsExamCodeUniqueViolation(DbUpdateException exception)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            var type = current.GetType();
            var sqlState = type.GetProperty("SqlState")?.GetValue(current) as string;
            var constraintName = type.GetProperty("ConstraintName")?.GetValue(current) as string;
            if (sqlState == "23505" && constraintName == UniqueIndexName)
                return true;
        }

        return false;
    }

    private static string NormalizeSegment(string rawValue, int maximumLength, string parameterName)
    {
        if (string.IsNullOrWhiteSpace(rawValue))
            throw new ArgumentException("Thành phần mã đề thi không được để trống.", parameterName);

        var normalized = TryNormalizeSegment(rawValue, maximumLength);
        if (normalized is null)
            throw new ArgumentException("Thành phần mã đề thi phải có chữ hoặc số.", parameterName);

        return normalized;
    }

    private static string NormalizeSegmentOrFallback(string? rawValue, int maximumLength, string fallback) =>
        TryNormalizeSegment(rawValue, maximumLength) ?? fallback;

    private static string? TryNormalizeSegment(string? rawValue, int maximumLength)
    {
        if (string.IsNullOrWhiteSpace(rawValue))
            return null;

        var normalized = rawValue.Trim().Replace('đ', 'd').Replace('Đ', 'D')
            .Normalize(NormalizationForm.FormD);
        var result = new StringBuilder(maximumLength);
        foreach (var character in normalized)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(character) == UnicodeCategory.NonSpacingMark)
                continue;

            if (character is >= 'a' and <= 'z' or >= 'A' and <= 'Z' or >= '0' and <= '9')
            {
                result.Append(char.ToUpperInvariant(character));
                if (result.Length == maximumLength)
                    break;
            }
        }

        return result.Length == 0 ? null : result.ToString();
    }
}
