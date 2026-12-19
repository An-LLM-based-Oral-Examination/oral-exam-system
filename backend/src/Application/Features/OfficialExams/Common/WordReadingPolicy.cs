using System.Globalization;
using System.Text.RegularExpressions;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>Content only. The lecturer assesses pronunciation from the last take.</summary>
public sealed record WordReadingResult(decimal? ContentScore, string Feedback);

public static partial class WordReadingPolicy
{
    private static readonly string[] Units = ["zero", "one", "two", "three", "four", "five", "six", "seven",
        "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
        "seventeen", "eighteen", "nineteen"];
    private static readonly string[] Tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty",
        "seventy", "eighty", "ninety"];

    [GeneratedRegex(@"[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}]+)*", RegexOptions.CultureInvariant)]
    private static partial Regex Tokens();

    private static string[] Split(string value) => Tokens()
        .Matches(value.Normalize().Replace('’', '\'').ToLowerInvariant())
        .Select(m => m.Value).ToArray();

    public static WordReadingResult Evaluate(string word, int order, string? transcript, decimal? confidence)
    {
        var target = Split(word);
        if (target.Length == 0 || word.Trim().Any(char.IsWhiteSpace))
            return new(null, "Cần kiểm tra từ trong đề trước khi chấm.");
        if (string.IsNullOrWhiteSpace(transcript) || confidence is < 0.70m)
            return new(null, "Chưa đủ dữ liệu nhận dạng. Giảng viên cần nghe bản thu và xác nhận điểm.");

        var tokens = Split(transcript).Where(t => target.Contains(t) || t is not ("uh" or "um" or "uhm" or "erm" or "umm")).ToArray();
        if (tokens.Length == 0)
            return new(null, "Không nhận diện được từ. Giảng viên cần kiểm tra bản thu.");

        var start = 0;
        if (tokens.Length > target.Length && order > 0)
        {
            if (tokens[0] == order.ToString(CultureInfo.InvariantCulture))
                start = 1;
            else if (order < 20 && tokens[0] == Units[order])
                start = 1;
            else if (order is >= 20 and < 100 && tokens[0] == Tens[order / 10])
            {
                if (order % 10 == 0) start = 1;
                else if (tokens[1] == Units[order % 10]) start = 2;
            }
        }

        // "two" / "to" and a hesitation / "a" cannot reliably be distinguished from text alone.
        if (tokens.Length - start == target.Length + 1 && tokens.AsSpan(start + 1).SequenceEqual(target) &&
            (tokens[start] == "a" || (start == 0 && (order, tokens[0]) is (1, "won") or (2, "to" or "too") or (4, "for") or (8, "ate"))))
            return new(null, "Âm trước từ có thể là số thứ tự hoặc tiếng ngập ngừng. Giảng viên cần nghe lại.");

        // Only identical repetitions are permitted. Never pick a matching word out of a sentence.
        var remaining = tokens.AsSpan(start);
        if (remaining.IsEmpty || remaining.Length % target.Length != 0)
            return WrongFormat();
        var last = remaining[^target.Length..];
        for (var i = 0; i < remaining.Length - target.Length; i += target.Length)
            if (!remaining.Slice(i, target.Length).SequenceEqual(last)) return WrongFormat();

        return last.SequenceEqual(target)
            ? new(10m, "Đọc đúng từ. Điểm đề xuất chỉ xét nội dung. Giảng viên cần xác nhận phát âm.")
            : new(0m, "Từ nhận dạng khác từ yêu cầu. Giảng viên cần nghe lại trước khi xác nhận.");
    }

    private static WordReadingResult WrongFormat() =>
        new(0m, "Bản nhận dạng có thêm nội dung hoặc sai định dạng. Giảng viên cần nghe lại trước khi xác nhận.");
}
