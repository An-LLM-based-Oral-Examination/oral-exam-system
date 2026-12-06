using System.Globalization;
using System.Text;
using OfficeOpenXml;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Infrastructure.Services;

public sealed class ExamRosterFileParser : IExamRosterFileParser
{
    private static readonly object LicenseLock = new();
    private static bool _licenseConfigured;
    private static readonly byte[] ZipMagicBytes = [0x50, 0x4B, 0x03, 0x04];
    private static readonly string[] RequiredHeaders = ["studentCode", "seatNumber", "ipAddress"];

    public async Task<ExamRosterParseResult> ParseAsync(Stream stream, string? fileName,
        CancellationToken cancellationToken = default)
    {
        if (stream is null)
            return new ExamRosterParseResult([], ["Tệp danh sách không được để trống."]);

        var extension = Path.GetExtension(fileName ?? string.Empty);
        var isCsv = string.Equals(extension, ".csv", StringComparison.OrdinalIgnoreCase);
        var isXlsx = string.Equals(extension, ".xlsx", StringComparison.OrdinalIgnoreCase);
        if (!isCsv && !isXlsx)
            return new ExamRosterParseResult([], ["Chỉ hỗ trợ tệp .csv hoặc .xlsx."]);

        var (bytes, exceededLimit) = await ReadBoundedBytesAsync(
            stream,
            OfficialExamRules.MaxCandidateRosterBytes,
            cancellationToken);
        if (exceededLimit)
            return new ExamRosterParseResult([], [$"Kích thước tệp vượt quá giới hạn tối đa {OfficialExamRules.MaxCandidateRosterBytes / (1024 * 1024)} MB."]);
        if (bytes.Length == 0)
            return new ExamRosterParseResult([], ["Tệp không có dòng dữ liệu."]);

        if (isXlsx)
        {
            if (!HasZipMagicBytes(bytes))
                return new ExamRosterParseResult([], ["Tệp .xlsx không hợp lệ (sai chữ ký nhị phân Magic Bytes 50 4B 03 04)."]);
            return ParseXlsx(bytes);
        }

        if (LooksLikeBinaryPayload(bytes))
            return new ExamRosterParseResult([], ["Tệp .csv chứa dữ liệu nhị phân không hợp lệ."]);

        return ParseCsv(bytes);
    }

    public CandidateRosterTemplateFile GenerateTemplate(string format)
    {
        var normalizedFormat = string.IsNullOrWhiteSpace(format)
            ? "xlsx"
            : format.Trim().ToLowerInvariant();

        if (normalizedFormat == "csv")
        {
            var csvContent = "studentCode,seatNumber,ipAddress\r\nSE170001,1,192.168.10.101\r\nSE170002,2,192.168.10.102\r\n";
            var utf8WithBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: true);
            var preamble = utf8WithBom.GetPreamble();
            var body = utf8WithBom.GetBytes(csvContent);
            var payload = new byte[preamble.Length + body.Length];
            Buffer.BlockCopy(preamble, 0, payload, 0, preamble.Length);
            Buffer.BlockCopy(body, 0, payload, preamble.Length, body.Length);

            return new CandidateRosterTemplateFile(
                payload,
                "text/csv; charset=utf-8",
                "official-exam-tickets-roster-template.csv");
        }

        ConfigureLicense();
        using var package = new ExcelPackage();
        var worksheet = package.Workbook.Worksheets.Add("TicketRoster");
        worksheet.Cells[1, 1].Value = "studentCode";
        worksheet.Cells[1, 2].Value = "seatNumber";
        worksheet.Cells[1, 3].Value = "ipAddress";
        worksheet.Cells[1, 1, 1, 3].Style.Font.Bold = true;

        worksheet.Cells[2, 1].Value = "SE170001";
        worksheet.Cells[2, 2].Value = 1;
        worksheet.Cells[2, 3].Value = "192.168.10.101";

        worksheet.Cells[3, 1].Value = "SE170002";
        worksheet.Cells[3, 2].Value = 2;
        worksheet.Cells[3, 3].Value = "192.168.10.102";

        worksheet.Column(1).Width = 18;
        worksheet.Column(2).Width = 14;
        worksheet.Column(3).Width = 22;

        return new CandidateRosterTemplateFile(
            package.GetAsByteArray(),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "official-exam-tickets-roster-template.xlsx");
    }

    private static async Task<(byte[] Bytes, bool ExceededLimit)> ReadBoundedBytesAsync(
        Stream stream,
        long maxBytes,
        CancellationToken cancellationToken)
    {
        using var memory = new MemoryStream();
        var buffer = new byte[81920];
        long totalRead = 0;

        while (true)
        {
            var bytesRead = await stream.ReadAsync(buffer.AsMemory(0, buffer.Length), cancellationToken);
            if (bytesRead == 0)
            {
                break;
            }

            totalRead += bytesRead;
            if (totalRead > maxBytes)
            {
                return (Array.Empty<byte>(), true);
            }

            memory.Write(buffer, 0, bytesRead);
        }

        return (memory.ToArray(), false);
    }

    private static bool HasZipMagicBytes(byte[] bytes) =>
        bytes.Length >= ZipMagicBytes.Length
        && bytes[0] == ZipMagicBytes[0]
        && bytes[1] == ZipMagicBytes[1]
        && bytes[2] == ZipMagicBytes[2]
        && bytes[3] == ZipMagicBytes[3];

    private static bool LooksLikeBinaryPayload(byte[] bytes)
    {
        if (HasZipMagicBytes(bytes))
        {
            return true;
        }

        if (bytes.Length >= 4
            && ((bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46) // %PDF
                || (bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47) // PNG
                || (bytes[0] == 0x7F && bytes[1] == 0x45 && bytes[2] == 0x4C && bytes[3] == 0x46))) // ELF
        {
            return true;
        }

        if (bytes.Length >= 2
            && ((bytes[0] == 0x4D && bytes[1] == 0x5A) // MZ (PE/EXE)
                || (bytes[0] == 0xFF && bytes[1] == 0xD8))) // JPEG
        {
            return true;
        }

        var sampleLength = Math.Min(bytes.Length, 4096);
        for (var i = 0; i < sampleLength; i++)
        {
            if (bytes[i] == 0x00)
            {
                return true;
            }
        }

        return false;
    }

    private static ExamRosterParseResult ParseCsv(byte[] bytes)
    {
        using var memory = new MemoryStream(bytes, writable: false);
        using var reader = new StreamReader(memory, Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
        var lines = new List<(int Number, IReadOnlyList<string> Values)>();
        var number = 0;
        var delimiter = ',';
        var delimiterDetected = false;
        string? line;
        while ((line = reader.ReadLine()) is not null)
        {
            number++;
            if (string.IsNullOrWhiteSpace(line))
            {
                continue;
            }

            if (!delimiterDetected)
            {
                delimiter = DetectCsvDelimiter(line);
                delimiterDetected = true;
            }

            lines.Add((number, ParseCsvLine(line, delimiter)));
        }

        return BuildRows(lines);
    }

    private static ExamRosterParseResult ParseXlsx(byte[] bytes)
    {
        try
        {
            ConfigureLicense();
            using var memory = new MemoryStream(bytes, writable: false);
            using var package = new ExcelPackage(memory);
            var sheet = package.Workbook.Worksheets.FirstOrDefault();
            if (sheet?.Dimension is null)
                return new ExamRosterParseResult([], ["Tệp Excel không có dữ liệu."]);

            var lines = new List<(int Number, IReadOnlyList<string> Values)>();
            for (var row = sheet.Dimension.Start.Row; row <= sheet.Dimension.End.Row; row++)
            {
                var values = Enumerable.Range(sheet.Dimension.Start.Column, sheet.Dimension.End.Column - sheet.Dimension.Start.Column + 1)
                    .Select(column => sheet.Cells[row, column].Text?.Trim() ?? string.Empty).ToList();
                if (values.Any(value => !string.IsNullOrWhiteSpace(value))) lines.Add((row, values));
            }
            return BuildRows(lines);
        }
        catch (Exception)
        {
            return new ExamRosterParseResult([], ["Không thể đọc nội dung tệp .xlsx. Vui lòng kiểm tra tệp Excel không bị hỏng."]);
        }
    }

    private static ExamRosterParseResult BuildRows(IReadOnlyList<(int Number, IReadOnlyList<string> Values)> lines)
    {
        if (lines.Count == 0) return new ExamRosterParseResult([], ["Tệp không có dòng dữ liệu."]);
        var headers = lines[0].Values.Select(value => value.Trim().TrimStart('\uFEFF')).ToList();
        var indexes = RequiredHeaders.Select(header => headers.FindIndex(value =>
            string.Equals(value, header, StringComparison.OrdinalIgnoreCase))).ToArray();
        if (indexes.Any(index => index < 0))
            return new ExamRosterParseResult([], ["Header bắt buộc: studentCode, seatNumber, ipAddress."]);

        var rows = new List<BulkExamTicketImportRow>();
        var errors = new List<string>();
        foreach (var line in lines.Skip(1))
        {
            string Cell(int index) => index < line.Values.Count ? line.Values[index].Trim() : string.Empty;
            var seatText = Cell(indexes[1]);
            if (!int.TryParse(seatText, NumberStyles.Integer, CultureInfo.InvariantCulture, out var seat))
            {
                errors.Add($"Dòng {line.Number}: seatNumber phải là số nguyên.");
                continue;
            }
            rows.Add(new BulkExamTicketImportRow(line.Number, Cell(indexes[0]), seat, Cell(indexes[2])));
        }
        return new ExamRosterParseResult(rows, errors);
    }

    private static char DetectCsvDelimiter(string headerLine)
    {
        var quoted = false;
        var hasComma = false;
        var hasSemicolon = false;
        for (var index = 0; index < headerLine.Length; index++)
        {
            var current = headerLine[index];
            if (current == '"')
            {
                if (quoted && index + 1 < headerLine.Length && headerLine[index + 1] == '"')
                {
                    index++;
                }
                else
                {
                    quoted = !quoted;
                }
            }
            else if (!quoted)
            {
                if (current == ',')
                {
                    hasComma = true;
                }
                else if (current == ';')
                {
                    hasSemicolon = true;
                }
            }
        }

        return !hasComma && hasSemicolon ? ';' : ',';
    }

    private static IReadOnlyList<string> ParseCsvLine(string line, char delimiter = ',')
    {
        var values = new List<string>();
        var value = new StringBuilder();
        var quoted = false;
        for (var index = 0; index < line.Length; index++)
        {
            var current = line[index];
            if (current == '"')
            {
                if (quoted && index + 1 < line.Length && line[index + 1] == '"')
                {
                    value.Append('"');
                    index++;
                }
                else quoted = !quoted;
            }
            else if (current == delimiter && !quoted)
            {
                values.Add(value.ToString());
                value.Clear();
            }
            else value.Append(current);
        }
        values.Add(value.ToString());
        return values;
    }

    private static void ConfigureLicense()
    {
        lock (LicenseLock)
        {
            if (_licenseConfigured) return;
            ExcelPackage.License.SetNonCommercialOrganization("FPT University Oral Examination Project");
            _licenseConfigured = true;
        }
    }
}
