using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Courses;

internal static class CourseCloDependencies
{
    // Inventory: PracticeQuestion.CloId, ExamQuestion.CloId, ExamStructureSlot.CloId, InClassExamShift.SelectedCloIdsJson.
    public static Task<bool> HasSlotReferenceAsync(
        IApplicationDbContext context,
        CourseClo clo,
        CancellationToken cancellationToken,
        bool activeOfficialOnly = true)
    {
        var query = context.ExamStructureSlots.AsNoTracking()
            .Where(s => s.CloId == clo.Id);

        if (activeOfficialOnly)
        {
            query = query.Where(s =>
                s.Structure != null
                && s.Structure.IsActive
                && s.Structure.StructureKind == ExamStructureKind.Official);
        }

        return query.AnyAsync(cancellationToken);
    }

    public static async Task<bool> HasInClassShiftReferenceAsync(
        IApplicationDbContext context,
        CourseClo clo,
        CancellationToken cancellationToken)
    {
        var classIds = await context.Classes
            .AsNoTracking()
            .Where(c => c.CourseId == clo.CourseId)
            .Select(c => c.Id)
            .ToListAsync(cancellationToken);

        if (classIds.Count == 0)
        {
            return false;
        }

        // Lọc trên DB theo lớp thuộc môn học hiện tại (tránh gọi strpos/LIKE trên cột jsonb của PostgreSQL 16
        // và không quét nhầm ca thi của môn học khác), rồi xác minh chính xác từng Guid bằng JSON parse.
        var selectedCloJsonRows = await context.InClassExamShifts
            .AsNoTracking()
            .Where(s => classIds.Contains(s.ClassId))
            .Select(s => s.SelectedCloIdsJson)
            .ToListAsync(cancellationToken);

        foreach (var rawJson in selectedCloJsonRows)
        {
            if (string.IsNullOrWhiteSpace(rawJson) || rawJson.Trim() == "[]")
            {
                continue;
            }

            try
            {
                using var document = JsonDocument.Parse(rawJson);
                if (Matches(document.RootElement, null, clo.Id))
                {
                    return true;
                }
            }
            catch (JsonException)
            {
                // Malformed legacy JSON cannot prove that the CLO is unused.
                if (rawJson.Contains(clo.Id.ToString(), StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static bool Matches(JsonElement value, string? code, Guid? id) => value.ValueKind switch
    {
        JsonValueKind.Array => value.EnumerateArray().Any(child => Matches(child, code, id)),
        JsonValueKind.String => id.HasValue
            ? Guid.TryParse(value.GetString(), out var parsed) && parsed == id.Value
            : string.Equals(value.GetString()?.Trim(), code?.Trim(), StringComparison.OrdinalIgnoreCase),
        _ => false,
    };
}
