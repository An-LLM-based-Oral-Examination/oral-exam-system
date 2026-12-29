using System;
using System.Globalization;
using System.Text.RegularExpressions;
using OralExamination.Application.Common.Models;

namespace OralExamination.Infrastructure.Services;

/// <summary>
/// Bộ chuẩn hóa thuật ngữ chuyên ngành Kỹ thuật Phần mềm (SE Code-Switching Normalizer)
/// cho đầu ra Speech-to-Text và tiền xử lý văn bản đầu vào cho Text-to-Speech.
/// </summary>
public static class SeTerminologyNormalizer
{
    /// <summary>
    /// Chuỗi gợi ý từ vựng chuyên ngành Kỹ thuật Phần mềm (SE Vocabulary Hint) cho Whisper / Gemini STT.
    /// </summary>
    public const string DefaultSeWhisperPrompt =
        "Thuật ngữ Kỹ thuật phần mềm: Clean Architecture, Dependency Inversion, SOLID, Single Responsibility, Open-Closed, Liskov Substitution, Interface Segregation, Dependency Injection, CQRS, MediatR, FluentValidation, Entity Framework Core, DbContext, AsNoTracking, BoundedChannel, BackgroundService, IHostedService, Polly Retry, Circuit Breaker, Dead-Letter Queue, Microservices, API Gateway, Saga Pattern, CAP Theorem, Use Case, User Story, SRS, Non-Functional Requirements, SHA-256, Cloudflare R2, JWT, OAuth 2.0, PKCE, SignalR, WebSocket.";

    /// <summary>
    /// Danh sách từ vựng chuyên ngành Kỹ thuật Phần mềm chuẩn hóa dùng cho customVocabulary của gemini-3.5-transcribe (tối ưu <= 100 từ khóa).
    /// </summary>
    public static readonly System.Collections.Generic.IReadOnlyList<string> DefaultSeCustomVocabulary =
    [
        "Clean Architecture",
        "Dependency Inversion",
        "Dependency Injection",
        "SOLID",
        "Single Responsibility",
        "Open-Closed",
        "Liskov Substitution",
        "Interface Segregation",
        "CQRS",
        "MediatR",
        "FluentValidation",
        "Entity Framework Core",
        "DbContext",
        "AsNoTracking",
        "BoundedChannel",
        "BackgroundService",
        "IHostedService",
        "Polly Retry",
        "Circuit Breaker",
        "Dead-Letter Queue",
        "Microservices",
        "API Gateway",
        "Saga Pattern",
        "CAP Theorem",
        "Repository Pattern",
        "Unit of Work",
        "Domain-Driven Design",
        "Idempotent",
        "Idempotency",
        "OneWayLockInterceptor",
        "GradingQueueWorker",
        "OAuth 2.0",
        "PKCE",
        "JWT",
        "Refresh Token",
        "Access Token",
        "SignalR",
        "WebSocket",
        "PostgreSQL",
        "Cloudflare R2",
        "SHA-256",
        "Middleware",
        "Controller",
        "Migration",
        "Transaction",
        "Caching",
        "In-Memory",
        "ORM",
        "async/await",
        "Encapsulation",
        "Inheritance",
        "Polymorphism",
        "Abstraction",
        "Deadlock",
        "Race Condition",
        "Indexing",
        "Primary Key",
        "Foreign Key",
        "RESTful API",
        "GraphQL",
        "gRPC",
        "Docker",
        "Kubernetes",
        "CI/CD",
        "Unit Test",
        "Integration Test",
        ".NET",
        "C#"
    ];

    /// <summary>
    /// Xây dựng danh sách từ vựng chuyên ngành (customVocabulary) kết hợp động giữa từ khóa trích xuất từ câu hỏi hiện tại
    /// và bộ từ điển SE cốt lõi, giới hạn tối đa theo khuyến nghị của Google Gemini 3.5 Transcribe (mặc định 100 từ).
    /// </summary>
    private static readonly Regex EnglishSubjectCodeRegex = new(
        @"\b(?:ENT|PEN|ENG)\d{3}\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));

    private static readonly Regex EnglishProgramCodeExactRegex = new(
        @"^(?:ENT|PEN|ENG)(?:\d{3})?$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));

    public static bool IsEnglishCourseHint(string? vocabularyHint)
    {
        if (string.IsNullOrWhiteSpace(vocabularyHint))
        {
            return false;
        }

        var trimmed = vocabularyHint.Trim();
        if (string.Equals(trimmed, SpeechCourseLanguage.EnglishHint, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        try
        {
            return EnglishSubjectCodeRegex.IsMatch(trimmed)
                || (trimmed.Length <= 64 && EnglishProgramCodeExactRegex.IsMatch(trimmed));
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    public static bool IsEnglishCourseHint(string? courseCode, string? academicProgramCode)
    {
        if (IsEnglishCourseHint(courseCode))
        {
            return true;
        }

        if (string.IsNullOrWhiteSpace(academicProgramCode))
        {
            return false;
        }

        var trimmedProgram = academicProgramCode.Trim();
        if (trimmedProgram.Length > 64)
        {
            return false;
        }

        try
        {
            return EnglishProgramCodeExactRegex.IsMatch(trimmedProgram);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    public static System.Collections.Generic.IReadOnlyList<string> BuildCustomVocabularyList(string? vocabularyHint, int maxTerms = 100)
    {
        if (string.IsNullOrWhiteSpace(vocabularyHint) ||
            IsEnglishCourseHint(vocabularyHint))
        {
            return Array.Empty<string>();
        }

        var limit = Math.Clamp(maxTerms, 1, 1000);
        var result = new System.Collections.Generic.List<string>(Math.Min(limit, 100));
        var seen = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);

        if (!string.IsNullOrWhiteSpace(vocabularyHint))
        {
            var matches = TechnicalContextTokenRegex.Matches(vocabularyHint);
            foreach (Match match in matches)
            {
                var token = match.Value.Trim();
                if (token.Length >= 2 && seen.Add(token))
                {
                    result.Add(token);
                    if (result.Count >= limit)
                    {
                        return result;
                    }
                }
            }
        }

        foreach (var term in DefaultSeCustomVocabulary)
        {
            if (seen.Add(term))
            {
                result.Add(term);
                if (result.Count >= limit)
                {
                    break;
                }
            }
        }

        return result;
    }

    private static readonly (Regex Pattern, string Replacement)[] NormalizationRules =
    [
        (CreatePhraseRegex(@"cờ\s*lin\s*a\s*ki\s*téc\s*chơ|clean\s*a\s*ki\s*téc\s*chơ|linh\s*a\s*ki\s*téc(\s*trở)?|linh\s+akitek(\s+trở)?|clean\s+architecture"), "Clean Architecture"),
        (CreatePhraseRegex(@"đì\s*pen\s*đần\s*xi\s*in\s*vơ\s*sần|dependency\s*in\s*vơ\s*sần|dependency\s+inversion"), "Dependency Inversion"),
        (CreatePhraseRegex(@"đì\s*pen\s*đần\s*xi\s*in\s*giéc\s*sần|dependency\s*in\s*giéc\s*sần|dependency\s+injection"), "Dependency Injection"),
        (CreatePhraseRegex(@"si\s*quy\s*a\s*ét|si\s*quy\s*ai\s*ét|cờ\s*quy\s*a\s*ét|c\s*q\s*r\s*s|cqis|cqrs"), "CQRS"),
        (CreatePhraseRegex(@"mê\s*đi\s*a\s*tờ|mê\s*đi\s*át\s*rờ|mê\s*đi\s*a\s*trơ|media\s+trơ|mediatr"), "MediatR"),
        (CreatePhraseRegex(@"flu\s*ần\s*va\s*li\s*đây\s*sần|fluent\s+validation|fluentvalidation"), "FluentValidation"),
        (CreatePhraseRegex(@"bao\s*đựt\s*chan\s*nồ|bounded\s+channel|boundedchannel"), "BoundedChannel"),
        (CreatePhraseRegex(@"bách\s*grao\s*sơ\s*vít|background\s+service|backgroundservice"), "BackgroundService"),
        (CreatePhraseRegex(@"ai\s*hốt\s*tựt\s*sơ\s*vít|i\s+hosted\s+service|ihostedservice"), "IHostedService"),
        (CreatePhraseRegex(@"đốt\s*nét|dot\s+net"), ".NET"),
        (CreatePhraseRegex(@"si\s*sáp|c\s+sharp"), "C#"),
        (CreatePhraseRegex(@"pô\s*li\s*rì\s*trai|pô\s*li\s+retry|polly\s+retry"), "Polly Retry"),
        (CreatePhraseRegex(@"sơ\s*kít\s*bờ\s*rếch\s*cơ|circuit\s+breaker"), "Circuit Breaker"),
        (CreatePhraseRegex(@"đét\s*lét\s*tơ\s*kiu|dead\s+letter\s+queue|dead-letter\s+queue"), "Dead-Letter Queue"),
        (CreatePhraseRegex(@"mai\s*crô\s*sơ\s*vít|micro\s+services|microservices"), "Microservices"),
        (CreatePhraseRegex(@"en\s*ti\s*ti\s*phờ\s*rêm\s*guốc(\s*co)?|entity\s+framework\s+core"), "Entity Framework Core"),
        (CreatePhraseRegex(@"đi\s*bi\s*con\s*tếch|db\s+context|dbcontext"), "DbContext"),
        (CreatePhraseRegex(@"ác\s*nô\s*trắc\s*kinh|as\s+no\s+tracking|asnotracking"), "AsNoTracking"),
        (CreatePhraseRegex(@"xích\s*nồ\s*a|signal\s+r|signalr"), "SignalR"),
        (CreatePhraseRegex(@"uép\s*xóc\s*két|web\s+socket|websocket"), "WebSocket"),
        (CreatePhraseRegex(@"ây\s*pi\s*ai"), "API"),
        (CreatePhraseRegex(@"giây\s*đắp\s*bồ\s*iu\s*ti"), "JWT"),
        (CreatePhraseRegex(@"rê\s*pô\s*xi\s*tô\s*ri(\s*pát\s*tần)?|ri\s*pô\s*si\s*tô\s*ri(\s*pát\s*tần)?|repository\s+pattern"), "Repository Pattern"),
        (CreatePhraseRegex(@"iu\s*nít\s*óp\s*guốc|unit\s+of\s+work"), "Unit of Work"),
        (CreatePhraseRegex(@"ô\s*oắt\s*hai(\s*chấm\s*không)?|oauth\s*2(\.0)?"), "OAuth 2.0"),
        (CreatePhraseRegex(@"pi\s*cây\s*si\s*i|p\s*k\s*c\s*e|pkce"), "PKCE"),
        (CreatePhraseRegex(@"in\s*mê\s*mô\s*ri|in\s+memory|in-memory"), "In-Memory"),
        (CreatePhraseRegex(@"o\s*r\s*m|orm"), "ORM"),
        (CreatePhraseRegex(@"ây\s*xích(\s*ờ\s*uây)?|async\s+await|async/await"), "async/await"),
        (CreatePhraseRegex(@"đô\s*mên\s*đờ\s*rai\s*vần\s*đì\s*zai|domain\s+driven\s+design|domain-driven\s+design"), "Domain-Driven Design"),
        (CreatePhraseRegex(@"ai\s*đờm\s*pô\s*tần|idempotent"), "Idempotent"),
        (CreatePhraseRegex(@"cáp\s*thê\s*ô\s*rầm|cap\s+theorem"), "CAP Theorem"),
        (CreatePhraseRegex(@"sa\s*ga\s*pát\s*tần|saga\s+pattern"), "Saga Pattern"),



        (CreatePhraseRegex(@"xô\s*lít|sô\s*lít"), "SOLID"),
        (CreatePhraseRegex(@"xin\s*gồ\s*rì\s*xờ\s*pon\s*xi\s*bi\s*li\s*ti|single\s+responsibility"), "Single Responsibility"),
        (CreatePhraseRegex(@"ô\s*phần\s*cờ\s*lâu|open\s+closed|open-closed"), "Open-Closed"),
        (CreatePhraseRegex(@"lít\s*cốp(\s*sắp\s*ti\s*tiu\s*sần)?|liskov\s+substitution"), "Liskov Substitution"),
        (CreatePhraseRegex(@"in\s*tơ\s*phây\s*xê\s*gờ\s*rê\s*gây\s*sần|interface\s+segregation"), "Interface Segregation"),

        (CreatePhraseRegex(@"mít\s*đồ\s*que|mít\s*đồ\s*uê|middleware"), "Middleware"),
        (CreatePhraseRegex(@"con\s*trô\s*lơ|controller"), "Controller"),
        (CreatePhraseRegex(@"mây\s*gờ\s*rây\s*sần|mai\s*gờ\s*rây\s*sần|migration"), "Migration"),
        (CreatePhraseRegex(@"trần\s*sắc\s*sần|tran\s*xắc\s*sần|transaction"), "Transaction"),
        (CreatePhraseRegex(@"rì\s*phờ\s*rét\s*tô\s*cần|refresh\s+token"), "Refresh Token"),
        (CreatePhraseRegex(@"ác\s*xét\s*tô\s*cần|access\s+token"), "Access Token"),
        (CreatePhraseRegex(@"két\s*sinh|caching"), "Caching"),
        (CreatePhraseRegex(@"pốt\s*gờ\s*re(\s*ét\s*quy\s*eo)?|postgres(\s*ql)?|postgresql"), "PostgreSQL"),
        (CreatePhraseRegex(@"cờ\s*lao\s*phờ\s*le|cloudflare"), "Cloudflare"),
        (CreatePhraseRegex(@"in\s*cáp\s*su\s*lây\s*sần|en\s*cáp\s*su\s*lây\s*sần|encapsulation"), "Encapsulation"),
        (CreatePhraseRegex(@"in\s*he\s*ri\s*tần|in\s*hê\s*ri\s*tần|inheritance"), "Inheritance"),
        (CreatePhraseRegex(@"pô\s*li\s*mo\s*phi\s*dầm|po\s*ly\s*mor\s*phism|polymorphism"), "Polymorphism"),
        (CreatePhraseRegex(@"áp\s*trắc\s*sần|ab\s*strac\s*tion|abstraction"), "Abstraction"),
        (CreatePhraseRegex(@"đét\s*lóc|dead\s+lock|deadlock"), "Deadlock"),
        (CreatePhraseRegex(@"rây\s*con\s*đi\s*sần|race\s+condition"), "Race Condition"),
        (CreatePhraseRegex(@"in\s*đếch\s*xinh|indexing"), "Indexing"),
        (CreatePhraseRegex(@"pờ\s*rai\s*mơ\s*ri\s*ki|primary\s+key"), "Primary Key"),
        (CreatePhraseRegex(@"pho\s*rần\s*ki|foreign\s+key"), "Foreign Key"),
        (CreatePhraseRegex(@"rét\s*phun\s*ây\s*pi\s*ai|restful\s+api"), "RESTful API"),
        (CreatePhraseRegex(@"gờ\s*ráp\s*quy\s*eo|graph\s*ql|graphql"), "GraphQL"),
        (CreatePhraseRegex(@"gi\s*a\s*pi\s*xi|g\s*r\s*p\s*c|grpc"), "gRPC"),
        (CreatePhraseRegex(@"đốc\s*cơ|docker"), "Docker"),
        (CreatePhraseRegex(@"ku\s*bơ\s*nê\s*tít|k8s|kubernetes"), "Kubernetes"),
        (CreatePhraseRegex(@"xi\s*ai\s*xi\s*đi|ci\s+cd|ci/cd"), "CI/CD"),
        (CreatePhraseRegex(@"iu\s*nít\s*tét|unit\s+test"), "Unit Test"),
        (CreatePhraseRegex(@"in\s*tơ\s*gờ\s*rây\s*sần\s*tét|integration\s+test"), "Integration Test"),
        (CreatePhraseRegex(@"kiến\s+chúc"), "kiến trúc"),
        (CreatePhraseRegex(@"chấm\s+thị\s+vấn\s+đáp|chấm\s+thi\s+v\?n\s+dạp"), "chấm thi vấn đáp")
    ];

    /// <summary>
    /// Các mẫu câu ảo giác điển hình của Whisper khi thu phải tiếng ồn nền hoặc khoảng lặng.
    /// </summary>
    private static readonly Regex NoiseHallucinationPhraseRegex = new(
        @"^(?:thank\s+you(?:\s+very\s+much|\s+so\s+much|\s+for\s+watching|\s+for\s+listening)?|thanks(?:\s+for\s+watching|\s+for\s+listening)?|subtitles?\s+(?:by|created\s+by).*|captions?\s+by.*|amara\.org.*|please\s+subscribe.*|like\s+and\s+subscribe.*|don't\s+forget\s+to\s+subscribe.*|(?:(?:các\s+bạn|mọi\s+người|quý\s+vị(?:\s+và\s+các\s+bạn)?)\s*,?\s*)?(?:hãy\s+|nhớ\s+|đừng\s+quên\s+|nhấn\s+|bấm\s+|vui\s+lòng\s+)?(?:subscribe|đăng\s+k[ýíy]|theo\s+dõi|like\s+và\s+(?:subscribe|đăng\s+k[ýíy]))(?:\s+cho)?(?:\s+kênh)?.*|bấm\s+chuông.*|ghiền\s*mì\s*gõ.*|la\s*la\s*school.*|fap\s*tv.*|kem\s*xôi\s*tv.*|trắng\s*tv.*|để\s+không\s+bỏ\s+lỡ\s+những\s+video.*|(?:cảm\s+ơn|cám\s+ơn)\s+(?:các\s+bạn|mọi\s+người|quý\s+vị(?:\s+và\s+các\s+bạn)?)\s+đã\s+(?:theo\s+dõi|xem|lắng\s+nghe|đón\s+xem).*|hẹn\s+gặp\s+lại\s+(?:các\s+bạn|mọi\s+người|quý\s+vị).*|(?:phụ\s+đề|biên\s+tập\s+phụ\s+đề|dịch\s+phụ\s+đề)\s*(?:bởi|được\s+thực\s+hiện)?.*|dạ\s+thưa\s+thầy\s+cô\s*,?\s*em\s+xin\s+trả\s+lời\s+câu\s+hỏi\s+thi\s+vấn\s+đáp(?:\s+bằng\s+tiếng\s+việt\s+kết\s+hợp\s+thuật\s+ngữ\s+tiếng\s+anh\s+tại\s+đại\s+học\s+fpt)?\s*[:.,]?|you(?:\s+you)*|bye(?:\s+bye)*|mbc\s+news.*)$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));

    /// <summary>
    /// Nhận diện các câu/mẫu ảo giác miêu tả tranh tự sinh của Whisper khi initial_prompt bị nhiễm câu hỏi gợi ý ENT001.
    /// </summary>
    private static readonly Regex PictureHallucinationContentRegex = new(
        @"(?:looking\s+at\s+the\s+picture\s*,?\s*i\s+see\s+a\s+family|they\s+are\s+in\s+the\s+kitchen(?:\s+room)?|demonstrate\s+the\s+wearing\s+t-?shirt\s+and\s+jeans|in\s+(?:the|this)\s+picture\s*,?\s*i\s+see\s+a\s+family|they\s+are\s+wearing\s+t-?shirt\s+and\s+jeans)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));

    private static readonly Regex PictureHallucinationPhraseRegex = new(
        @"^(?:(?:looking\s+at\s+the\s+picture|look\s+at\s+the\s+picture|in\s+(?:this|the)\s+picture)\s*,?\s*)?(?:i\s+(?:can\s+)?see\s+a\s+family|they\s+are\s+in\s+the\s+kitchen(?:\s+room)?|demonstrate\s+the\s+wearing\s+t-?shirt\s+and\s+jeans|they\s+are\s+wearing\s+t-?shirt\s+and\s+jeans)(?:.*(?:kitchen|laundry|t-?shirt|jeans|family|room))?$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));

    private static readonly Regex RepeatedPhraseRegex = new(
        @"\b(\w+(?:\s+\w+){1,16})(?:[\s,.!?]+\1){1,}\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex RepeatedWordLoopRegex = new(
        @"\b(\w+)(?:[\s,.!?]+\1){3,}\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex SentenceSplitRegex = new(
        @"(?<=[.!?。])\s+|[\r\n]+|(?<=[\p{Ll}][.!?。])(?=[\p{Lu}])",
        RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex PunctuationTrimRegex = new(
        @"^[\s\p{P}]+|[\s\p{P}]+$",
        RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex MultiWhitespaceRegex = new(
        @"\s+",
        RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));
    private static readonly CultureInfo VietnameseCulture = CultureInfo.GetCultureInfo("vi-VN");
    private const string ShortPausePlaceholder = "\uE001SHORTPAUSE\uE001";
    private static readonly Regex ExpressiveBoldRegex = new(
        @"(?<!\*)\*\*([^\s*](?:[^*]{0,200}?[^\s*])?)\*\*(?!\*)",
        RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex ExpressivePauseTagRegex = new(
        @"<\s*short\s+pause\s*>",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex ExpressiveDoublePipeRegex = new(
        @"\|\|",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex HtmlXmlTagRegex = new(
        @"</?[a-zA-Z][^>]{0,120}>",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex ConsecutiveShortPauseRegex = new(
        @"(?:<short pause>\s*){2,}",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex MarkdownSymbolsRegex = new(
        @"[*_`#~]+",
        RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex RequirementMarkerRegex = new(
        @"(?<![\p{L}\p{N}_])\(\s*Y\d+(?:\s*[,;/&\u2013\u2014-]\s*Y\d+)*\s*\)\s*:?",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex TechnicalContextTokenRegex = new(
        @"\b(?:[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+|[A-Z]{2,}[0-9]*(?:-[A-Za-z0-9]+)?|\.[A-Za-z0-9]+)\b",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex QuestionMarkAndClauseRegex = new(
        @"[^.!?;\r\n]*\?",
        RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex NumberedQuestionListRegex = new(
        @"(?:\b\d+[\.\)]|\(\d+\))\s*",
        RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(500));
    private static readonly Regex ImperativeInstructionRegex = new(
        @"\b(?:look\s+at\s+(?:the\s+)?(?:picture|image)(?:\s+and)?|describe\s+what\s+you\s+see(?:\s+using(?:\s+the\s+following(?:\s+guide\s+questions)?)?)?|using\s+the\s+following(?:\s+guide\s+questions)?|following\s+guide\s+questions|guide\s+questions|answer\s+the\s+questions?|please\s+(?:describe|explain|answer)|describe\s+the\s+(?:picture|image))\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));

    /// <summary>
    /// Thu gọn các chuỗi lặp lại do ảo giác STT: các cụm từ lặp (2-7 từ) và các từ đơn lặp liên tiếp từ 3 lần trở lên.
    /// Bảo vệ an toàn trước RegexMatchTimeoutException khi bóc băng câu trả lời dài (> 2-5 phút).
    /// </summary>
    public static string CollapseRepetitions(string text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var collapsed = text;
        try
        {
            collapsed = RepeatedWordLoopRegex.Replace(collapsed, "$1");
        }
        catch (RegexMatchTimeoutException)
        {
            // Giữ nguyên khi chuỗi quá dài vượt ngưỡng timeout của regex
        }

        try
        {
            if (collapsed.Length <= 2_500)
            {
                collapsed = RepeatedPhraseRegex.Replace(collapsed, "$1");
            }
        }
        catch (RegexMatchTimeoutException)
        {
            // Giữ nguyên khi chuỗi quá dài vượt ngưỡng timeout của regex
        }

        return collapsed;
    }

    private static bool SafeIsNoiseHallucinationMatch(string input)
    {
        if (string.IsNullOrWhiteSpace(input) || input.Length > 600)
        {
            return false;
        }

        try
        {
            return NoiseHallucinationPhraseRegex.IsMatch(input)
                || PictureHallucinationPhraseRegex.IsMatch(input)
                || PictureHallucinationContentRegex.IsMatch(input);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    /// <summary>
    /// Tạo chuỗi initial_prompt an toàn cho Whisper (< 224 tokens), loại bỏ hoàn toàn câu hỏi, dấu hỏi chấm (?)
    /// và các chỉ dẫn mệnh lệnh đề bài để ngăn ngừa triệt để ảo giác tiếp diễn tự sinh (autoregressive continuation).
    /// </summary>
    public static string BuildContextualWhisperPrompt(string? vocabularyHint)
    {
        if (string.IsNullOrWhiteSpace(vocabularyHint))
        {
            return string.Empty;
        }

        var trimmed = vocabularyHint.Trim();
        if (string.Equals(trimmed, SpeechCourseLanguage.EnglishHint, StringComparison.OrdinalIgnoreCase))
        {
            return string.Empty;
        }

        // Đánh giá mã môn Tiếng Anh trên chuỗi gốc trước khi xóa mệnh đề '?' hoặc cắt 360 ký tự để luôn đồng bộ với DetectLanguage.
        var isEnglishCourse = IsEnglishCourseHint(trimmed);

        // 1. Loại bỏ các câu/mệnh đề kết thúc bằng dấu hỏi chấm (?)
        var noQuestions = QuestionMarkAndClauseRegex.Replace(trimmed, " ");

        // 2. Loại bỏ các ký tự số thứ tự danh sách câu hỏi (1., 2., (1)...) và nhãn yêu cầu (Y1), (Y2), (Y3)
        var noNumberedLists = NumberedQuestionListRegex.Replace(noQuestions, " ");
        noNumberedLists = RequirementMarkerRegex.Replace(noNumberedLists, " ");

        // 3. Loại bỏ các câu lệnh/chỉ dẫn mệnh lệnh đề bài
        var noInstructions = ImperativeInstructionRegex.Replace(noNumberedLists, " ");

        // 4. Loại bỏ các dấu hỏi còn sót lại nếu có
        var cleaned = noInstructions.Replace("?", " ");

        // 5. Chuẩn hóa khoảng trắng và dấu phân cách đầu cuối (tuyến tính O(N), tránh ReDoS backtracking)
        cleaned = MultiWhitespaceRegex.Replace(cleaned, " ").Trim();
        cleaned = cleaned.Trim(',', ' ', '-', ':', ';', '\t', '\r', '\n', '\v', '\f');

        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return string.Empty;
        }

        if (cleaned.Length > 360)
        {
            cleaned = cleaned[..360].Trim();
        }

        if (isEnglishCourse)
        {
            return $"English speaking exam vocabulary: {cleaned}";
        }

        return $"{DefaultSeWhisperPrompt} Câu hỏi hiện tại: {cleaned}";
    }

    /// <summary>
    /// Kiểm tra xem văn bản bóc băng có phải là ảo giác tiếng ồn (Whisper Hallucination Loop) hay không.
    /// </summary>
    public static bool IsHallucinationOrNoise(string? rawTranscript)
    {
        if (string.IsNullOrWhiteSpace(rawTranscript))
        {
            return true;
        }

        var sanitized = SanitizeHallucinations(rawTranscript);
        return string.IsNullOrWhiteSpace(sanitized);
    }

    /// <summary>
    /// Lọc bỏ các câu ảo giác do tiếng ồn nền (ví dụ: "Thank you very much. Thank you very much...")
    /// và khử các vòng lặp câu liên tiếp của Whisper.
    /// </summary>
    public static string SanitizeHallucinations(string? rawTranscript)
    {
        if (string.IsNullOrWhiteSpace(rawTranscript))
        {
            return string.Empty;
        }

        // Khử nhanh mẫu ảo giác miêu tả tranh tự sinh của Whisper từ đề bài ENT001
        if (PictureHallucinationContentRegex.IsMatch(rawTranscript))
        {
            rawTranscript = PictureHallucinationContentRegex.Replace(rawTranscript, " ").Trim();
            if (string.IsNullOrWhiteSpace(rawTranscript))
            {
                return string.Empty;
            }
        }

        var trimmed = Regex.Replace(
            rawTranscript,
            @"(?:(?:các\s+bạn|mọi\s+người|quý\s+vị(?:\s+và\s+các\s+bạn)?)\s*,?\s*)?(?:hãy\s+|nhớ\s+|đừng\s+quên\s+|nhấn\s+|bấm\s+|vui\s+lòng\s+)(?:subscribe|đăng\s+k[ýíy])(?:\s+cho)?(?:\s+kênh)?(?:\s+(?:ghiền\s*mì\s*gõ|la\s*la\s*school|fap\s*tv|kem\s*xôi\s*tv|trắng\s*tv))?(?:\s+và\s+bấm\s+chuông(?:\s+theo\s+dõi)?)?(?:\s+để\s+không\s+bỏ\s+lỡ\s+những\s+video(?:\s+hấp\s+dẫn|\s+mới\s+nhất)?)?|để\s+không\s+bỏ\s+lỡ\s+những\s+video(?:\s+hấp\s+dẫn|\s+mới\s+nhất)?|kênh\s+(?:ghiền\s*mì\s*gõ|la\s*la\s*school|fap\s*tv|kem\s*xôi\s*tv|trắng\s*tv)|ghiền\s*mì\s*gõ|la\s*la\s*school|fap\s*tv|kem\s*xôi\s*tv|trắng\s*tv|subtitles\s+by\s+the\s+amara\.org\s+community|amara\.org|dạ\s+thưa\s+thầy\s+cô\s*,?\s*em\s+xin\s+trả\s+lời\s+câu\s+hỏi\s+thi\s+vấn\s+đáp\s+bằng\s+tiếng\s+việt\s+kết\s+hợp\s+thuật\s+ngữ\s+tiếng\s+anh\s+tại\s+đại\s+học\s+fpt\s*:?",
            " ",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant).Trim();

        // 1. Kiểm tra nhanh khi cả văn bản sau khi khử lặp trùng khớp với mẫu ảo giác tiếng ồn
        var collapsedAll = CollapseRepetitions(trimmed);
        var coreAll = PunctuationTrimRegex.Replace(collapsedAll, string.Empty);
        coreAll = MultiWhitespaceRegex.Replace(coreAll, " ").Trim();
        if (string.IsNullOrWhiteSpace(coreAll) || SafeIsNoiseHallucinationMatch(coreAll))
        {
            return string.Empty;
        }

        // 2. Tách thành các câu đơn để kiểm tra từng câu
        string[] rawSentences;
        try
        {
            rawSentences = SentenceSplitRegex.Split(trimmed);
        }
        catch (RegexMatchTimeoutException)
        {
            rawSentences = [trimmed];
        }
        var keptSentences = new System.Collections.Generic.List<string>(rawSentences.Length);
        string? lastCoreSentence = null;
        int consecutiveDuplicateCount = 0;

        foreach (var sentence in rawSentences)
        {
            var candidate = sentence.Trim();
            if (string.IsNullOrWhiteSpace(candidate))
            {
                continue;
            }

            var collapsedCandidate = CollapseRepetitions(candidate);
            var core = PunctuationTrimRegex.Replace(collapsedCandidate, string.Empty);
            core = MultiWhitespaceRegex.Replace(core, " ").Trim();
            if (string.IsNullOrWhiteSpace(core))
            {
                continue;
            }

            // Bỏ qua ngay nếu câu nằm trong danh sách ảo giác tiếng ồn của Whisper
            if (SafeIsNoiseHallucinationMatch(core))
            {
                continue;
            }

            // Khử lặp câu liên tiếp (Whisper loop)
            if (lastCoreSentence != null &&
                string.Equals(core, lastCoreSentence, StringComparison.OrdinalIgnoreCase))
            {
                consecutiveDuplicateCount++;
                continue;
            }

            lastCoreSentence = core;
            consecutiveDuplicateCount = 0;
            keptSentences.Add(collapsedCandidate);
        }

        if (keptSentences.Count == 0)
        {
            return string.Empty;
        }

        var joined = string.Join(" ", keptSentences);
        joined = CollapseRepetitions(joined);
        joined = MultiWhitespaceRegex.Replace(joined, " ").Trim();

        var finalCore = PunctuationTrimRegex.Replace(joined, string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(finalCore) || SafeIsNoiseHallucinationMatch(finalCore))
        {
            return string.Empty;
        }

        return joined;
    }

    /// <summary>
    /// Chuẩn hóa văn bản bóc băng giọng nói, tự động lọc ảo giác tiếng ồn và sửa các cụm từ tiếng Việt phiên âm sai
    /// sang thuật ngữ chuẩn Kỹ thuật Phần mềm (Code-Switching).
    /// </summary>
    public static string Normalize(string? rawTranscript)
    {
        return NormalizeWithContext(rawTranscript, null);
    }

    /// <summary>
    /// Chuẩn hóa văn bản bóc băng kết hợp ngữ cảnh câu hỏi hiện tại (vocabularyHint) để tự động khớp
    /// và viết hoa chuẩn xác các thuật ngữ chuyên ngành xuất hiện trong đề bài.
    /// </summary>
    public static string NormalizeWithContext(string? rawTranscript, string? vocabularyHint)
    {
        var sanitized = SanitizeHallucinations(rawTranscript);
        if (string.IsNullOrWhiteSpace(sanitized))
        {
            return string.Empty;
        }

        var normalized = sanitized;

        foreach (var (pattern, replacement) in NormalizationRules)
        {
            normalized = pattern.Replace(normalized, replacement);
        }

        if (!string.IsNullOrWhiteSpace(vocabularyHint))
        {
            var matches = TechnicalContextTokenRegex.Matches(vocabularyHint);
            var seenTokens = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (Match match in matches)
            {
                var token = match.Value;
                if (token.Length >= 3 && seenTokens.Add(token))
                {
                    var escaped = Regex.Escape(token);
                    try
                    {
                        normalized = Regex.Replace(
                            normalized,
                            $@"(?<![\p{{L}}\p{{N}}]){escaped}(?![\p{{L}}\p{{N}}])",
                            token,
                            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,
                            TimeSpan.FromMilliseconds(200));
                    }
                    catch (RegexMatchTimeoutException)
                    {
                        // Bỏ qua token quá phức tạp khi quá thời hạn để chống ReDoS.
                    }
                }
            }
        }

        normalized = MultiWhitespaceRegex.Replace(normalized, " ").Trim();
        return normalized;
    }

    /// <summary>
    /// Kiểm tra xem văn bản có chứa đánh dấu nhấn giọng hoặc ngắt nghỉ biểu cảm (`**từ khóa**`, `||`, `&lt;short pause&gt;`).
    /// </summary>
    public static bool ContainsExpressiveTtsMarkup(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return false;
        }

        try
        {
            return ExpressiveBoldRegex.IsMatch(text)
                || ExpressivePauseTagRegex.IsMatch(text)
                || ExpressiveDoublePipeRegex.IsMatch(text);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    /// <summary>
    /// Làm sạch ký hiệu Markdown và chuyển đổi các ký hiệu kỹ thuật sang dạng phát âm tự nhiên cho bộ đọc TTS.
    /// </summary>
    public static string PrepareTextForTts(string? text) =>
        PrepareTextForTts(text, preserveEmphasisForGemini: false);

    /// <summary>
    /// Tiền xử lý văn bản cho TTS; khi <paramref name="preserveEmphasisForGemini"/> = true sẽ chuyển `**từ khóa**`
    /// sang chữ HOA nhấn mạnh và `||` sang `&lt;short pause&gt;` cho Gemini 3.8 TTS, đồng thời lọc bỏ thẻ HTML/XML khác.
    /// Khi false sẽ loại bỏ hoàn toàn `||`, `&lt;short pause&gt;` và ký hiệu Markdown để fallback (Edge/Google) không đọc thành chữ.
    /// </summary>
    private static string SafeReplace(
        Regex regex,
        string input,
        string replacement,
        Func<string, string>? onTimeout = null)
    {
        try
        {
            return regex.Replace(input, replacement);
        }
        catch (RegexMatchTimeoutException)
        {
            return onTimeout is not null ? onTimeout(input) : input;
        }
    }

    public static string PrepareTextForTts(string? text, bool preserveEmphasisForGemini)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var cleaned = text.Trim();

        if (preserveEmphasisForGemini)
        {
            // 1. Bảo toàn <short pause> và chuyển || sang placeholder trước khi lọc thẻ HTML/XML và Markdown
            cleaned = SafeReplace(ExpressivePauseTagRegex, cleaned, $" {ShortPausePlaceholder} ");
            cleaned = SafeReplace(ExpressiveDoublePipeRegex, cleaned, $" {ShortPausePlaceholder} ");

            // 2. Chuyển **từ khóa** sang CHỮ HOA nhấn trọng âm (hỗ trợ đầy đủ dấu tiếng Việt)
            try
            {
                cleaned = ExpressiveBoldRegex.Replace(
                    cleaned,
                    match => match.Groups[1].Value.ToUpper(VietnameseCulture));
            }
            catch (RegexMatchTimeoutException)
            {
                // Bỏ qua bước nhấn mạnh nếu chuỗi vượt giới hạn timeout regex
            }
        }
        else
        {
            // Fallback (Edge Neural / Google Translate / SAPI): xóa sạch <short pause>, || và bóc **keyword** gọn không tạo khoảng trắng thừa trước dấu câu
            cleaned = SafeReplace(ExpressivePauseTagRegex, cleaned, " ");
            cleaned = SafeReplace(ExpressiveDoublePipeRegex, cleaned, " ");
            try
            {
                cleaned = ExpressiveBoldRegex.Replace(cleaned, "$1");
            }
            catch (RegexMatchTimeoutException)
            {
                // Bỏ qua nếu chuỗi vượt giới hạn timeout regex; MarkdownSymbolsRegex phía dưới vẫn dọn sạch ký tự '*'
            }
        }

        // Chuyển đổi C# và .NET trước khi xóa ký hiệu '#' của Markdown
        cleaned = Regex.Replace(cleaned, @"(?i)(?<![\p{L}\p{N}_#])C#(?!#)", " C sharp ");
        cleaned = Regex.Replace(cleaned, @"(?i)\.NET\b", " dot NET ");

        // Chuyển đổi ký hiệu toán học & tiền tệ/điểm số
        var hasVietnameseDiacritics = ContainsVietnameseDiacritics(cleaned);
        cleaned = (hasVietnameseDiacritics
            ? Regex.Replace(Regex.Replace(cleaned, @"(?<![<=-])>=(?![>=-])", " lớn hơn hoặc bằng "), @"(?<![<=-])<=(?![>=-])", " nhỏ hơn hoặc bằng ")
            : Regex.Replace(Regex.Replace(cleaned, @"(?<![<=-])>=(?![>=-])", " greater than or equal to "), @"(?<![<=-])<=(?![>=-])", " less than or equal to "))
            .Replace("10.0đ", "10 điểm", StringComparison.OrdinalIgnoreCase)
            .Replace("10đ", "10 điểm", StringComparison.OrdinalIgnoreCase);

        // Loại bỏ mọi thẻ HTML/XML/SSML (như <b>, <script>) ở cả hai nhánh sau khi đã chuyển >= / <= và bảo toàn <short pause> qua placeholder
        cleaned = SafeReplace(
            HtmlXmlTagRegex,
            cleaned,
            " ",
            fallback => fallback.Replace("<", " ", StringComparison.Ordinal).Replace(">", " ", StringComparison.Ordinal));

        // Loại bỏ các ký hiệu định dạng Markdown (**, *, `, #, ~)
        cleaned = SafeReplace(MarkdownSymbolsRegex, cleaned, " ");

        // Loại bỏ nhãn yêu cầu đề bài như (Y1), (Y2), (Y3), (Y1, Y2): khi TTS đọc câu hỏi
        cleaned = SafeReplace(RequirementMarkerRegex, cleaned, " ");

        cleaned = SafeReplace(MultiWhitespaceRegex, cleaned, " ").Trim();

        if (preserveEmphasisForGemini)
        {
            cleaned = cleaned.Replace(ShortPausePlaceholder, "<short pause>", StringComparison.Ordinal);
            cleaned = SafeReplace(ConsecutiveShortPauseRegex, cleaned, "<short pause> ");
            cleaned = SafeReplace(MultiWhitespaceRegex, cleaned, " ").Trim();
        }

        return cleaned;
    }

    private static bool ContainsVietnameseDiacritics(string text)
    {
        const string vietnameseChars = "ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵĂÂĐÊÔƠƯÁÀẢÃẠẤẦẨẪẬẮẰẲẴẶÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ";
        foreach (var ch in text)
        {
            if (vietnameseChars.IndexOf(ch) >= 0)
            {
                return true;
            }
        }

        return false;
    }

    private static Regex CreatePhraseRegex(string phrasePattern)
    {
        return new Regex(
            $@"(?<![\p{{L}}\p{{N}}])(?:{phrasePattern})(?![\p{{L}}\p{{N}}])",
            RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant);
    }
}
