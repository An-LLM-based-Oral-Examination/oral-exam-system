using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Analytics.AiCalibration;

internal sealed record AiCalibrationAccessContext(
    Guid ActorUserId,
    string ActorRole,
    string EffectiveScope,
    HashSet<Guid>? ManagedCourseIds);

internal static class AiCalibrationAccessHelper
{
    public const string ScopeAll = "all";
    public const string ScopeOfficial = "official";
    public const string ScopeInClass = "in_class";

    public static async Task<AiCalibrationAccessContext> ResolveAccessAsync(
        IApplicationDbContext context,
        Guid actorUserId,
        string? claimedActorRole,
        Guid? requestedCourseId,
        string? requestedScope,
        CancellationToken cancellationToken)
    {
        if (actorUserId == Guid.Empty)
        {
            throw new UnauthorizedAccessException("Không xác định được danh tính người dùng truy cập phân tích hiệu chuẩn AI.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == actorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null)
        {
            throw new UnauthorizedAccessException("Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.");
        }

        if (!string.IsNullOrWhiteSpace(claimedActorRole)
            && !string.Equals(claimedActorRole.Trim(), actor.Role, StringComparison.OrdinalIgnoreCase))
        {
            throw new UnauthorizedAccessException("Vai trò yêu cầu không khớp với quyền thực tế của tài khoản.");
        }

        if (actor.Role is not (UserRole.Admin or UserRole.DepartmentHead or UserRole.ExaminationOfficer))
        {
            throw new UnauthorizedAccessException("Chỉ Quản trị viên, Trưởng bộ môn hoặc Cán bộ Khảo thí mới được phép truy cập phân tích hiệu chuẩn AI.");
        }

        var normalizedScope = NormalizeRequestedScope(requestedScope);

        string effectiveScope;
        if (actor.Role == UserRole.ExaminationOfficer)
        {
            if (normalizedScope == ScopeInClass)
            {
                throw new UnauthorizedAccessException("Cán bộ Khảo thí không có quyền truy cập dữ liệu hiệu chuẩn ca thi trong lớp (MF-05).");
            }

            effectiveScope = ScopeOfficial;
        }
        else
        {
            effectiveScope = normalizedScope ?? ScopeAll;
        }

        HashSet<Guid>? managedCourseIds = null;
        if (actor.Role == UserRole.DepartmentHead)
        {
            var actorId = actor.Id;
            var ownedCourseIds = await context.Courses
                .AsNoTracking()
                .Where(c =>
                    (c.AcademicProgram != null && c.AcademicProgram.DepartmentHeadUserId == actorId)
                    || ((c.AcademicProgram == null
                            || c.AcademicProgram.DepartmentHeadUserId == null
                            || c.AcademicProgram.DepartmentHeadUserId == Guid.Empty)
                        && c.DepartmentHeadUserId == actorId))
                .Select(c => c.Id)
                .ToListAsync(cancellationToken);

            managedCourseIds = ownedCourseIds.ToHashSet();

            if (requestedCourseId.HasValue && !managedCourseIds.Contains(requestedCourseId.Value))
            {
                throw new UnauthorizedAccessException("Trưởng bộ môn chỉ được phép xem dữ liệu hiệu chuẩn của các môn học mình phụ trách.");
            }
        }

        return new AiCalibrationAccessContext(
            ActorUserId: actor.Id,
            ActorRole: actor.Role,
            EffectiveScope: effectiveScope,
            ManagedCourseIds: managedCourseIds);
    }

    private static string? NormalizeRequestedScope(string? requestedScope)
    {
        if (string.IsNullOrWhiteSpace(requestedScope))
        {
            return null;
        }

        var normalized = requestedScope.Trim().ToLowerInvariant();
        return normalized switch
        {
            ScopeAll => ScopeAll,
            ScopeOfficial => ScopeOfficial,
            ScopeInClass => ScopeInClass,
            _ => throw new ArgumentException($"Giá trị scope '{requestedScope}' không hợp lệ. Chỉ chấp nhận: official, in_class, all.")
        };
    }
}

internal static partial class AiCalibrationPiiRedactor
{
    private static readonly TimeSpan RegexTimeout = TimeSpan.FromMilliseconds(500);

    [GeneratedRegex(@"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 500)]
    private static partial Regex EmailPiiRegex();

    [GeneratedRegex(@"\b(?:SE|HE|QE|DE|GD|SS|HS|CE|CS|CA|SA|AI|DS|IB|MC)\d{6,10}\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 500)]
    private static partial Regex StudentCodePiiRegex();

    [GeneratedRegex(@"(?<!\d)(?:\+84|0)[\s.-]*(?:3|5|7|8|9)(?:[\s.-]*\d){8}(?!\d)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 500)]
    private static partial Regex PhonePiiRegex();

    [GeneratedRegex(@"(?<=\b(?:my\s+name\s+is|i\s+am|i'm|tôi\s+tên\s+là|em\s+tên\s+là|mình\s+tên\s+là|tên\s+tôi\s+là|tên\s+em\s+là|tên\s+mình\s+là|họ\s+và\s+tên\s+là|họ\s+tên\s+là)\s+)([\p{L}]+(?:\s+[\p{L}]+){0,3})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 500)]
    private static partial Regex NameIntroPiiRegex();

    [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 500)]
    private static partial Regex MultiWhitespaceRegex();

    public static string RedactInlinePii(
        string? text,
        string? studentFullName = null,
        string? studentCode = null,
        string? studentEmail = null,
        string? studentUsername = null)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var redacted = text;

        if (!string.IsNullOrWhiteSpace(studentEmail))
        {
            redacted = redacted.Replace(studentEmail.Trim(), "[EMAIL]", StringComparison.OrdinalIgnoreCase);
        }

        if (!string.IsNullOrWhiteSpace(studentCode))
        {
            redacted = redacted.Replace(studentCode.Trim(), "[MSSV]", StringComparison.OrdinalIgnoreCase);
        }

        if (!string.IsNullOrWhiteSpace(studentUsername))
        {
            var trimmedUsername = studentUsername.Trim();
            if (trimmedUsername.Length >= 3)
            {
                var usernamePattern = @"(?<!\p{L}|\d)" + Regex.Escape(trimmedUsername) + @"(?!\p{L}|\d)";
                redacted = Regex.Replace(redacted, usernamePattern, "[USERNAME]", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeout);
            }
        }

        if (!string.IsNullOrWhiteSpace(studentFullName))
        {
            redacted = RedactFullNameVariants(redacted, studentFullName);
        }

        redacted = EmailPiiRegex().Replace(redacted, "[EMAIL]");
        redacted = StudentCodePiiRegex().Replace(redacted, "[MSSV]");
        redacted = PhonePiiRegex().Replace(redacted, "[PHONE]");
        redacted = NameIntroPiiRegex().Replace(redacted, "[STUDENT]");
        return redacted;
    }

    private static string RedactFullNameVariants(string input, string studentFullName)
    {
        var trimmedName = studentFullName.Trim();
        if (trimmedName.Length < 3)
        {
            return input;
        }

        var result = input.Replace(trimmedName, "[STUDENT]", StringComparison.OrdinalIgnoreCase);

        var normalizedTarget = MultiWhitespaceRegex().Replace(StripVietnameseDiacritics(trimmedName), " ").Trim();
        if (normalizedTarget.Length < 3)
        {
            return result;
        }

        var tokens = normalizedTarget.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Length == 0)
        {
            return result;
        }

        var (strippedText, origStarts, origEnds) = BuildDiacriticStrippedMap(result);
        if (strippedText.Length == 0)
        {
            return result;
        }

        var pattern = @"(?<!\p{L})" + string.Join(@"\s+", tokens.Select(Regex.Escape)) + @"(?!\p{L})";
        var matches = Regex.Matches(strippedText, pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeout);
        if (matches.Count == 0)
        {
            return result;
        }

        var sb = new StringBuilder(result.Length);
        var cursor = 0;
        foreach (Match match in matches)
        {
            if (match.Length == 0)
            {
                continue;
            }

            var origStart = origStarts[match.Index];
            var origEnd = origEnds[match.Index + match.Length - 1];
            if (origStart < cursor)
            {
                continue;
            }

            sb.Append(result, cursor, origStart - cursor);
            sb.Append("[STUDENT]");
            cursor = origEnd;
        }

        sb.Append(result, cursor, result.Length - cursor);
        return sb.ToString();
    }

    private static string StripVietnameseDiacritics(string input)
    {
        var decomposed = input.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(decomposed.Length);
        foreach (var c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            sb.Append(c switch
            {
                'đ' => 'd',
                'Đ' => 'D',
                _ => c
            });
        }

        return sb.ToString().Normalize(NormalizationForm.FormC);
    }

    private static (string Stripped, List<int> OrigStarts, List<int> OrigEnds) BuildDiacriticStrippedMap(string input)
    {
        var sb = new StringBuilder(input.Length);
        var starts = new List<int>(input.Length);
        var ends = new List<int>(input.Length);

        for (int i = 0; i < input.Length; i++)
        {
            var c = input[i];
            if (char.IsHighSurrogate(c) && i + 1 < input.Length && char.IsLowSurrogate(input[i + 1]))
            {
                sb.Append(c);
                sb.Append(input[i + 1]);
                starts.Add(i);
                ends.Add(i + 2);
                starts.Add(i);
                ends.Add(i + 2);
                i++;
                continue;
            }

            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark)
            {
                if (ends.Count > 0)
                {
                    ends[^1] = i + 1;
                }
                continue;
            }

            var decomposed = c.ToString().Normalize(NormalizationForm.FormD);
            foreach (var dc in decomposed)
            {
                if (CharUnicodeInfo.GetUnicodeCategory(dc) == UnicodeCategory.NonSpacingMark)
                {
                    continue;
                }

                sb.Append(dc switch
                {
                    'đ' => 'd',
                    'Đ' => 'D',
                    _ => dc
                });
                starts.Add(i);
                ends.Add(i + 1);
            }
        }

        return (sb.ToString(), starts, ends);
    }
}
