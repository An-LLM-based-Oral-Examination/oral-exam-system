using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace OralExamination.Application.Common;

public sealed record RubricBandDescriptorDto(string Band, string Descriptor);

public static class RubricBandDescriptorHelper
{
    public const int MaxBandsPerCriterion = 15;
    public const int MaxBandLabelLength = 20;
    public const int MaxDescriptorLength = 1500;

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static IReadOnlyList<RubricBandDescriptorDto>? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            var items = JsonSerializer.Deserialize<List<RubricBandDescriptorDto>>(json, JsonOptions);
            if (items is not { Count: > 0 })
            {
                return null;
            }

            var cleaned = items
                .Where(item => item is not null
                    && !string.IsNullOrWhiteSpace(item.Band)
                    && !string.IsNullOrWhiteSpace(item.Descriptor))
                .Select(item => new RubricBandDescriptorDto(item.Band.Trim(), item.Descriptor.Trim()))
                .ToList();

            return cleaned.Count > 0 ? cleaned : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static (string? Json, string? Error) ValidateAndNormalize(IReadOnlyList<RubricBandDescriptorDto>? items)
    {
        if (items is null || items.Count == 0)
        {
            return (null, null);
        }

        if (items.Count > MaxBandsPerCriterion)
        {
            return (null, $"Mỗi tiêu chí Rubric chỉ được tối đa {MaxBandsPerCriterion} mức Band.");
        }

        var seenBands = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var normalized = new List<RubricBandDescriptorDto>(items.Count);
        foreach (var item in items)
        {
            if (item is null)
            {
                return (null, "Danh sách mô tả mức Band không được chứa phần tử rỗng.");
            }

            var band = item.Band?.Trim() ?? string.Empty;
            var descriptor = item.Descriptor?.Trim() ?? string.Empty;
            if (string.IsNullOrWhiteSpace(band) || band.Length > MaxBandLabelLength)
            {
                return (null, $"Tên mức Band không được để trống và tối đa {MaxBandLabelLength} ký tự.");
            }

            if (!seenBands.Add(band))
            {
                return (null, $"Mức Band '{band}' bị trùng lặp trong cùng một tiêu chí.");
            }

            if (string.IsNullOrWhiteSpace(descriptor) || descriptor.Length > MaxDescriptorLength)
            {
                return (null, $"Mô tả mức Band '{band}' không được để trống và tối đa {MaxDescriptorLength} ký tự.");
            }

            normalized.Add(new RubricBandDescriptorDto(band, descriptor));
        }

        return (JsonSerializer.Serialize(normalized, JsonOptions), null);
    }

    public static (string? Json, string? Error) NormalizeRawJson(string? rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson))
        {
            return (null, null);
        }

        try
        {
            var items = JsonSerializer.Deserialize<List<RubricBandDescriptorDto>>(rawJson, JsonOptions);
            return ValidateAndNormalize(items);
        }
        catch (JsonException)
        {
            return (null, "Dữ liệu bandDescriptorsJson không phải mảng JSON hợp lệ.");
        }
    }
}
