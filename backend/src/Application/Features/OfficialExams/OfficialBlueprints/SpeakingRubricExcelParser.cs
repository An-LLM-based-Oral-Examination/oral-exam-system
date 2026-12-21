using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.OfficialExams.OfficialBlueprints;

public static partial class SpeakingRubricExcelParser
{
    public const int MaxFileSizeBytes = 2 * 1024 * 1024; // 2 MB
    private const long MaxDecompressedEntryBytes = 5 * 1024 * 1024; // 5 MB
    private const int MaxRowsToScan = 100;
    private const int MaxColumnsToScan = 30;

    private static readonly XNamespace MainNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static readonly XNamespace RelNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static readonly XNamespace PkgRelNs = "http://schemas.openxmlformats.org/package/2006/relationships";

    [GeneratedRegex(@"^([A-Z]+)(\d+)$", RegexOptions.CultureInvariant)]
    private static partial Regex CellRefRegex();

    [GeneratedRegex(@"\bBands?\s+6\s+and\s+8\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Bands6And8TypoRegex();

    public static Result<BlueprintRubricDto> Parse(byte[] xlsxBytes, string? fileName = null)
    {
        if (xlsxBytes is null || xlsxBytes.Length == 0)
        {
            return Result<BlueprintRubricDto>.Failure("UNPROCESSABLE: Tệp Excel Rubric bị rỗng.");
        }

        if (xlsxBytes.Length > MaxFileSizeBytes)
        {
            return Result<BlueprintRubricDto>.Failure("UNPROCESSABLE: Tệp Excel Rubric vượt quá giới hạn 2 MB.");
        }

        try
        {
            using var ms = new MemoryStream(xlsxBytes, writable: false);
            using var archive = new ZipArchive(ms, ZipArchiveMode.Read, leaveOpen: false);

            var sharedStrings = ReadSharedStrings(archive);
            var sheetPath = ResolveFirstWorksheetPath(archive);
            var sheetEntry = archive.GetEntry(sheetPath);
            if (sheetEntry is null)
            {
                return Result<BlueprintRubricDto>.Failure("UNPROCESSABLE: Không tìm thấy trang tính hợp lệ trong tệp .xlsx.");
            }

            var sheetDoc = ReadXmlSafe(sheetEntry);
            var cells = ReadCellGrid(sheetDoc, sharedStrings);
            if (cells.Count == 0)
            {
                return Result<BlueprintRubricDto>.Failure("UNPROCESSABLE: Tệp Excel không chứa dữ liệu bảng tiêu chí.");
            }

            ApplyMergedCells(sheetDoc, cells);

            var maxRow = Math.Min(cells.Keys.Max(k => k.Row), MaxRowsToScan);
            var maxCol = Math.Min(cells.Keys.Max(k => k.Col), MaxColumnsToScan);

            // Locate header row containing "Band" (or "Mức") with >= 2 criterion columns to its right.
            var headerRow = -1;
            var bandCol = -1;
            var criterionCols = new List<(int Col, string Name)>();

            for (var r = 1; r <= maxRow; r++)
            {
                var foundBandCol = -1;
                for (var c = 1; c <= maxCol; c++)
                {
                    if (!cells.TryGetValue((r, c), out var val))
                    {
                        continue;
                    }

                    var normalized = NormalizeCellText(val);
                    if (string.Equals(normalized, "Band", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(normalized, "Bands", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(normalized, "Mức Band", StringComparison.OrdinalIgnoreCase))
                    {
                        foundBandCol = c;
                        break;
                    }
                }

                if (foundBandCol < 0)
                {
                    continue;
                }

                var cols = new List<(int Col, string Name)>();
                var seenNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                int? oversizedHeaderCol = null;
                for (var c = foundBandCol + 1; c <= maxCol; c++)
                {
                    if (!cells.TryGetValue((r, c), out var headerText))
                    {
                        continue;
                    }

                    var cleanedHeader = NormalizeCellText(headerText);
                    if (string.IsNullOrWhiteSpace(cleanedHeader))
                    {
                        continue;
                    }

                    if (cleanedHeader.Length > 200)
                    {
                        oversizedHeaderCol ??= c;
                        continue;
                    }

                    if (seenNames.Add(cleanedHeader))
                    {
                        cols.Add((c, cleanedHeader));
                    }
                }

                if (oversizedHeaderCol.HasValue && cols.Count >= 1)
                {
                    return Result<BlueprintRubricDto>.Failure(
                        $"UNPROCESSABLE: Tên tiêu chí ở cột #{oversizedHeaderCol.Value} vượt quá giới hạn tối đa 200 ký tự.");
                }

                if (cols.Count >= 2)
                {
                    if (cols.Count > 10)
                    {
                        return Result<BlueprintRubricDto>.Failure(
                            $"UNPROCESSABLE: Bảng Rubric có {cols.Count} tiêu chí, vượt quá giới hạn tối đa 10 tiêu chí.");
                    }

                    headerRow = r;
                    bandCol = foundBandCol;
                    criterionCols = cols;
                    break;
                }
            }

            if (headerRow < 0 || criterionCols.Count < 2)
            {
                return Result<BlueprintRubricDto>.Failure(
                    "UNPROCESSABLE: Không nhận diện được bảng Rubric (cần cột 'Band' và ít nhất 2 cột tiêu chí).");
            }

            var bandsPerCriterion = criterionCols.ToDictionary(
                c => c.Col,
                _ => new List<RubricBandDescriptorDto>());
            var seenBandLabels = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            for (var r = headerRow + 1; r <= maxRow; r++)
            {
                if (!cells.TryGetValue((r, bandCol), out var rawBand))
                {
                    continue;
                }

                var bandLabel = NormalizeCellText(rawBand);
                if (string.IsNullOrWhiteSpace(bandLabel) || bandLabel.Length > RubricBandDescriptorHelper.MaxBandLabelLength)
                {
                    continue;
                }

                // Require at least one non-empty descriptor on this row
                var hasAnyDescriptor = criterionCols.Any(c =>
                    cells.TryGetValue((r, c.Col), out var d) && !string.IsNullOrWhiteSpace(d));
                if (!hasAnyDescriptor || seenBandLabels.Contains(bandLabel))
                {
                    continue;
                }

                if (seenBandLabels.Count >= RubricBandDescriptorHelper.MaxBandsPerCriterion)
                {
                    break;
                }

                seenBandLabels.Add(bandLabel);

                foreach (var (col, _) in criterionCols)
                {
                    if (!cells.TryGetValue((r, col), out var rawDesc))
                    {
                        continue;
                    }

                    var desc = CleanBandDescriptor(bandLabel, rawDesc);
                    if (!string.IsNullOrWhiteSpace(desc))
                    {
                        bandsPerCriterion[col].Add(new RubricBandDescriptorDto(bandLabel, desc));
                    }
                }
            }

            if (seenBandLabels.Count == 0)
            {
                return Result<BlueprintRubricDto>.Failure(
                    "UNPROCESSABLE: Không tìm thấy dòng mô tả mức Band nào dưới hàng tiêu đề.");
            }

            var count = criterionCols.Count;
            var baseScoreUnits = 1000 / count;
            var extraScoreCount = 1000 % count;
            var baseWeightUnits = 100 / count;
            var extraWeightCount = 100 % count;
            var criteria = new List<BlueprintRubricCriterionDto>(count);
            for (var i = 0; i < count; i++)
            {
                var (col, name) = criterionCols[i];
                var scoreUnits = baseScoreUnits + (i >= count - extraScoreCount ? 1 : 0);
                var maxScore = scoreUnits / 100m;
                var weightUnits = baseWeightUnits + (i >= count - extraWeightCount ? 1 : 0);
                var weight = Math.Clamp(weightUnits / 100m, 0.01m, 1.00m);
                var bands = bandsPerCriterion[col];
                var topDescriptor = bands.FirstOrDefault()?.Descriptor;
                var summaryDesc = !string.IsNullOrWhiteSpace(topDescriptor)
                    ? (topDescriptor.Length > 280 ? topDescriptor[..277] + "..." : topDescriptor)
                    : $"Đánh giá năng lực {name} theo thang Band.";

                criteria.Add(new BlueprintRubricCriterionDto(
                    Id: null,
                    CriterionName: name,
                    Description: summaryDesc,
                    MaxScore: maxScore,
                    Weight: weight,
                    BloomLevel: null,
                    OrderIndex: i + 1,
                    BandDescriptors: bands));
            }

            var baseName = string.IsNullOrWhiteSpace(fileName)
                ? "Speaking Rubric"
                : Path.GetFileNameWithoutExtension(fileName).Trim();
            if (string.IsNullOrWhiteSpace(baseName))
            {
                baseName = "Speaking Rubric";
            }
            if (baseName.Length > 200)
            {
                baseName = baseName[..200];
            }

            return Result<BlueprintRubricDto>.Success(new BlueprintRubricDto(
                Id: null,
                Name: baseName,
                Description: $"Nhập từ tệp Excel ({count} tiêu chí · {seenBandLabels.Count} mức Band).",
                TotalMaxScore: 10.00m,
                Criteria: criteria));
        }
        catch (InvalidDataException)
        {
            return Result<BlueprintRubricDto>.Failure("UNPROCESSABLE: Tệp tải lên không đúng định dạng .xlsx hợp lệ.");
        }
        catch (XmlException)
        {
            return Result<BlueprintRubricDto>.Failure("UNPROCESSABLE: Cấu trúc XML trong tệp .xlsx không hợp lệ.");
        }
        catch (InvalidOperationException ex)
        {
            return Result<BlueprintRubricDto>.Failure($"UNPROCESSABLE: {ex.Message}");
        }
    }

    private static string CleanBandDescriptor(string bandLabel, string rawDesc)
    {
        var normalized = NormalizeCellText(rawDesc);
        if (string.IsNullOrWhiteSpace(normalized))
        {
            return string.Empty;
        }

        // Fix known FPT Speaking rubric.xlsx copy-paste typos on Band 5 and Band 3
        if (string.Equals(bandLabel, "5", StringComparison.OrdinalIgnoreCase))
        {
            normalized = Bands6And8TypoRegex().Replace(normalized, "Bands 4 and 6");
        }
        else if (string.Equals(bandLabel, "3", StringComparison.OrdinalIgnoreCase))
        {
            normalized = Bands6And8TypoRegex().Replace(normalized, "Bands 2 and 4");
        }

        if (normalized.Length > RubricBandDescriptorHelper.MaxDescriptorLength)
        {
            normalized = normalized[..RubricBandDescriptorHelper.MaxDescriptorLength].TrimEnd();
        }

        return normalized;
    }

    private static string NormalizeCellText(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var lines = raw.Replace("\u00ad", string.Empty).Replace("\r\n", "\n").Replace('\r', '\n')
            .Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(line => Regex.Replace(line.Trim(), @"\s+", " "))
            .Where(line => line.Length > 0);
        return string.Join("\n", lines).Trim();
    }

    private static XDocument ReadXmlSafe(ZipArchiveEntry entry)
    {
        if (entry.Length > MaxDecompressedEntryBytes)
        {
            throw new InvalidOperationException("Nội dung XML trong tệp Excel quá lớn.");
        }

        using var stream = entry.Open();
        using var bounded = new MemoryStream();
        var buffer = new byte[16 * 1024];
        long total = 0;
        int read;
        while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
        {
            total += read;
            if (total > MaxDecompressedEntryBytes)
            {
                throw new InvalidOperationException("Nội dung giải nén của tệp Excel vượt quá giới hạn an toàn 5 MB.");
            }

            bounded.Write(buffer, 0, read);
        }

        bounded.Position = 0;
        var settings = new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            MaxCharactersFromEntities = 1024,
            MaxCharactersInDocument = MaxDecompressedEntryBytes
        };

        using var reader = XmlReader.Create(bounded, settings);
        return XDocument.Load(reader);
    }

    private static List<string> ReadSharedStrings(ZipArchive archive)
    {
        var entry = archive.GetEntry("xl/sharedStrings.xml");
        if (entry is null)
        {
            return [];
        }

        var doc = ReadXmlSafe(entry);
        var result = new List<string>();
        foreach (var si in doc.Descendants(MainNs + "si"))
        {
            var text = string.Concat(si.Descendants(MainNs + "t").Select(t => t.Value));
            result.Add(text);
        }

        return result;
    }

    private static string ResolveFirstWorksheetPath(ZipArchive archive)
    {
        var workbookEntry = archive.GetEntry("xl/workbook.xml");
        var relsEntry = archive.GetEntry("xl/_rels/workbook.xml.rels");
        if (workbookEntry is not null && relsEntry is not null)
        {
            var wbDoc = ReadXmlSafe(workbookEntry);
            var firstSheet = wbDoc.Descendants(MainNs + "sheet").FirstOrDefault();
            var relId = firstSheet?.Attribute(RelNs + "id")?.Value;
            if (!string.IsNullOrWhiteSpace(relId))
            {
                var relsDoc = ReadXmlSafe(relsEntry);
                var target = relsDoc.Descendants(PkgRelNs + "Relationship")
                    .FirstOrDefault(r => string.Equals(r.Attribute("Id")?.Value, relId, StringComparison.Ordinal))
                    ?.Attribute("Target")?.Value;
                if (!string.IsNullOrWhiteSpace(target))
                {
                    var normalizedTarget = target.TrimStart('/');
                    return normalizedTarget.StartsWith("xl/", StringComparison.OrdinalIgnoreCase)
                        ? normalizedTarget
                        : $"xl/{normalizedTarget}";
                }
            }
        }

        return "xl/worksheets/sheet1.xml";
    }

    private static Dictionary<(int Row, int Col), string> ReadCellGrid(XDocument sheetDoc, IReadOnlyList<string> sharedStrings)
    {
        var grid = new Dictionary<(int Row, int Col), string>();
        foreach (var cell in sheetDoc.Descendants(MainNs + "c"))
        {
            var cellRef = cell.Attribute("r")?.Value;
            if (string.IsNullOrWhiteSpace(cellRef) || !TryParseCellRef(cellRef, out var row, out var col))
            {
                continue;
            }

            if (row > MaxRowsToScan || col > MaxColumnsToScan)
            {
                continue;
            }

            var type = cell.Attribute("t")?.Value;
            string? value = null;
            if (string.Equals(type, "s", StringComparison.Ordinal))
            {
                var idxRaw = cell.Element(MainNs + "v")?.Value;
                if (int.TryParse(idxRaw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var idx)
                    && idx >= 0 && idx < sharedStrings.Count)
                {
                    value = sharedStrings[idx];
                }
            }
            else if (string.Equals(type, "inlineStr", StringComparison.Ordinal))
            {
                value = string.Concat(cell.Descendants(MainNs + "t").Select(t => t.Value));
            }
            else if (string.Equals(type, "str", StringComparison.Ordinal))
            {
                value = cell.Element(MainNs + "v")?.Value
                    ?? string.Concat(cell.Descendants(MainNs + "t").Select(t => t.Value));
            }
            else
            {
                value = cell.Element(MainNs + "v")?.Value;
            }

            if (!string.IsNullOrWhiteSpace(value))
            {
                grid[(row, col)] = value;
            }
        }

        return grid;
    }

    private static void ApplyMergedCells(XDocument sheetDoc, Dictionary<(int Row, int Col), string> grid)
    {
        foreach (var merge in sheetDoc.Descendants(MainNs + "mergeCell"))
        {
            var rangeRef = merge.Attribute("ref")?.Value;
            if (string.IsNullOrWhiteSpace(rangeRef))
            {
                continue;
            }

            var parts = rangeRef.Split(':');
            if (parts.Length != 2
                || !TryParseCellRef(parts[0], out var startRow, out var startCol)
                || !TryParseCellRef(parts[1], out var endRow, out var endCol))
            {
                continue;
            }

            if (!grid.TryGetValue((startRow, startCol), out var topLeftValue) || string.IsNullOrWhiteSpace(topLeftValue))
            {
                continue;
            }

            var cappedEndRow = Math.Min(endRow, MaxRowsToScan);
            var cappedEndCol = Math.Min(endCol, MaxColumnsToScan);
            for (var r = startRow; r <= cappedEndRow; r++)
            {
                for (var c = startCol; c <= cappedEndCol; c++)
                {
                    grid.TryAdd((r, c), topLeftValue);
                }
            }
        }
    }

    private static bool TryParseCellRef(string cellRef, out int row, out int col)
    {
        row = 0;
        col = 0;
        var match = CellRefRegex().Match(cellRef.Trim().ToUpperInvariant());
        if (!match.Success)
        {
            return false;
        }

        var letters = match.Groups[1].Value;
        if (letters.Length is 0 or > 3)
        {
            return false;
        }

        if (!int.TryParse(match.Groups[2].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var rowNum)
            || rowNum <= 0)
        {
            return false;
        }

        var colNum = 0;
        foreach (var ch in letters)
        {
            colNum = colNum * 26 + (ch - 'A' + 1);
        }

        if (colNum <= 0 || colNum > 16384)
        {
            return false;
        }

        row = rowNum;
        col = colNum;
        return true;
    }
}
