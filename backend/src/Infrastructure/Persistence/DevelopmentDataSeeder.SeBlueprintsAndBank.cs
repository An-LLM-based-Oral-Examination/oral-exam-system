using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Infrastructure.Persistence;

public static partial class DevelopmentDataSeeder
{
    public static readonly Guid StructurePrn231SeV3Id = Guid.Parse("00000000-0000-0000-0009-000000000001");
    public static readonly Guid StructureSwd392SeV1Id = Guid.Parse("00000000-0000-0000-0009-000000000002");
    public static readonly Guid StructureSwr302SeV1Id = Guid.Parse("00000000-0000-0000-0009-000000000003");
    public static readonly Guid StructureSwt301SeV1Id = Guid.Parse("00000000-0000-0000-0009-000000000004");

    private sealed record SeQuestionTypeSeed(string Code, string Name, string Description, int DisplayOrder, string ArchetypeCode);

    private sealed record SeExamQuestionSeed(
        int Sequence,
        string TypeCode,
        int CloIndex,
        string Difficulty,
        string BloomLevel,
        string Title,
        string Content,
        string SampleAnswer,
        string[] KeyPoints,
        bool IsWriting = false);

    private sealed record SeCourseSeedSpec(
        int CourseNumber,
        string CourseCode,
        Guid OfficialBlueprintId,
        string BlueprintName,
        string Section1Title,
        string Section1Description,
        string Section2Title,
        string Section2Description,
        SeQuestionTypeSeed[] QuestionTypes,
        SeExamQuestionSeed[] Questions);

    private static Guid MakeSeGuid(int category, int courseNumber, int index) =>
        Guid.Parse($"00000000-0000-0000-0009-{category:D4}{courseNumber:D2}{index:D6}");

    internal static async Task EnsureSeBlueprintsAndOfficialExamBankAsync(
        OralExamDbContext context,
        CancellationToken cancellationToken)
    {
        var specs = BuildSeCourseSpecs();
        var targetCodes = specs.Select(s => s.CourseCode).ToArray();

        var courses = await context.Courses
            .Where(c => targetCodes.Contains(c.Code))
            .ToListAsync(cancellationToken);
        if (courses.Count == 0)
        {
            return;
        }

        var courseByCode = courses.ToDictionary(c => c.Code, StringComparer.OrdinalIgnoreCase);
        var courseIds = courses.Select(c => c.Id).ToArray();

        var existingQuestionTypes = await context.CourseQuestionTypes
            .Where(qt => courseIds.Contains(qt.CourseId))
            .ToListAsync(cancellationToken);
        var existingClos = await context.CourseClos
            .Where(cl => courseIds.Contains(cl.CourseId) && cl.IsActive)
            .OrderBy(cl => cl.OrderIndex)
            .ToListAsync(cancellationToken);
        var existingRubrics = await context.Rubrics
            .Where(r => r.Name.StartsWith("Rubric thi thật SE — "))
            .ToListAsync(cancellationToken);
        var existingStructures = await context.ExamStructures
            .Where(s => courseIds.Contains(s.CourseId) && s.StructureKind == ExamStructureKind.Official)
            .ToListAsync(cancellationToken);
        var existingExamQuestions = await context.ExamQuestions
            .Where(q => courseIds.Contains(q.CourseId))
            .ToListAsync(cancellationToken);

        foreach (var spec in specs)
        {
            if (!courseByCode.TryGetValue(spec.CourseCode, out var course))
            {
                continue;
            }

            // 1. Đảm bảo đủ 5 Loại câu hỏi SE (idempotent theo CourseId + Code)
            var qtByCode = new Dictionary<string, CourseQuestionType>(StringComparer.OrdinalIgnoreCase);
            foreach (var qtSeed in spec.QuestionTypes)
            {
                var qt = existingQuestionTypes.FirstOrDefault(x =>
                    x.CourseId == course.Id &&
                    string.Equals(x.Code, qtSeed.Code, StringComparison.OrdinalIgnoreCase));
                if (qt == null)
                {
                    qt = new CourseQuestionType
                    {
                        Id = MakeSeGuid(1, spec.CourseNumber, qtSeed.DisplayOrder),
                        CourseId = course.Id,
                        Code = qtSeed.Code,
                        Name = qtSeed.Name,
                        Description = qtSeed.Description,
                        DisplayOrder = qtSeed.DisplayOrder,
                        ArchetypeCode = qtSeed.ArchetypeCode,
                        IsActive = true,
                        CreatedBy = DepartmentHeadUserId,
                        CreatedAt = SeedTimestampUtc,
                        UpdatedAt = SeedTimestampUtc
                    };
                    context.CourseQuestionTypes.Add(qt);
                    existingQuestionTypes.Add(qt);
                }
                else
                {
                    if (!qt.IsActive)
                    {
                        qt.IsActive = true;
                        qt.UpdatedAt = SeedTimestampUtc;
                    }

                    if (string.Equals(spec.CourseCode, "PRN231", StringComparison.OrdinalIgnoreCase)
                        && string.Equals(qt.Code, "CASE_MULTI_ORAL", StringComparison.OrdinalIgnoreCase)
                        && string.Equals(qt.Name.Trim(), "Ngữ liệu Audio & Đa câu hỏi vấn đáp", StringComparison.OrdinalIgnoreCase))
                    {
                        qt.Name = qtSeed.Name;
                        qt.Description = qtSeed.Description;
                        qt.UpdatedAt = SeedTimestampUtc;
                    }
                }

                qtByCode[qtSeed.Code] = qt;
            }

            // 2. Đảm bảo 2 Rubric chuẩn (Vấn đáp & Tự luận, mỗi Rubric ∑ = 10.00)
            var oralRubricId = MakeSeGuid(2, spec.CourseNumber, 1);
            var writingRubricId = MakeSeGuid(2, spec.CourseNumber, 2);

            await EnsureSeRubricAsync(
                context,
                existingRubrics,
                oralRubricId,
                course.Id,
                $"Rubric thi thật SE — {spec.CourseCode} (Vấn đáp)",
                $"Barem chấm thi vấn đáp chính thức môn {spec.CourseCode} (thang 10.0).",
                [
                    ("Độ chính xác kiến thức chuyên môn", "Trình bày chính xác khái niệm, cơ chế hoạt động và thuật ngữ chuẩn ngành SE.", 4.00m, 0.40m, BloomLevel.Understand),
                    ("Phân tích nguyên nhân và đánh đổi kỹ thuật", "Chỉ rõ nguyên nhân gốc, trade-off kiến trúc và biện luận chặt chẽ khi phản biện.", 3.50m, 0.35m, BloomLevel.Analyze),
                    ("Áp dụng thực tế và trình bày mạch lạc", "Đưa ra ví dụ triển khai cụ thể, giải pháp khả thi và diễn đạt rõ ràng đúng trọng tâm.", 2.50m, 0.25m, BloomLevel.Apply)
                ],
                cancellationToken);

            await EnsureSeRubricAsync(
                context,
                existingRubrics,
                writingRubricId,
                course.Id,
                $"Rubric thi thật SE — {spec.CourseCode} (Tự luận kỹ thuật)",
                $"Barem chấm bài tự luận kỹ thuật chính thức môn {spec.CourseCode} (thang 10.0).",
                [
                    ("Đầy đủ yêu cầu chuyên môn và tiêu chuẩn kỹ thuật", "Đáp ứng đủ các yêu cầu đề bài, dùng đúng chuẩn mô hình và thuật ngữ chuyên ngành.", 4.00m, 0.40m, BloomLevel.Apply),
                    ("Chiều sâu phân tích, so sánh và giải pháp", "Lập luận logic, chỉ rõ ưu/nhược điểm và lý do lựa chọn phương án phù hợp bối cảnh.", 3.50m, 0.35m, BloomLevel.Evaluate),
                    ("Trình bày rõ ràng, súc tích và đúng phạm vi", "Bố cục mạch lạc, dễ kiểm chứng và tuân thủ giới hạn độ dài bài viết.", 2.50m, 0.25m, BloomLevel.Understand)
                ],
                cancellationToken);

            // 3. Đảm bảo Khung đề thi thật chuẩn 2 Phần · 4 Slot · 20 phút · 10.00 đ
            var courseOfficialStructures = existingStructures.Where(s => s.CourseId == course.Id).ToList();
            var isPrn = string.Equals(spec.CourseCode, "PRN231", StringComparison.OrdinalIgnoreCase);
            var shouldSeedBlueprint = isPrn
                ? !courseOfficialStructures.Any(s => s.Id == spec.OfficialBlueprintId || s.Version >= 3)
                : courseOfficialStructures.Count == 0;

            if (shouldSeedBlueprint
                && qtByCode.TryGetValue("THEORY", out var theoryType)
                && qtByCode.TryGetValue("SCENARIO", out var scenarioType)
                && qtByCode.TryGetValue("TEXT_WRITING", out var writingType))
            {
                Guid? parentId = null;
                var version = 1;
                var groupId = spec.OfficialBlueprintId;
                if (isPrn)
                {
                    var latestPrn = courseOfficialStructures
                        .OrderByDescending(s => s.Version)
                        .FirstOrDefault();
                    if (latestPrn != null)
                    {
                        parentId = latestPrn.Id;
                        groupId = latestPrn.BlueprintGroupId;
                        version = latestPrn.Version + 1;
                        // Tắt bản active cũ và thêm phiên bản kế tiếp trong cùng một SaveChangesAsync để thỏa isAuthorizedVersionSupersede của ExamPaperProtection.
                        foreach (var oldStruct in courseOfficialStructures.Where(s => s.IsActive))
                        {
                            oldStruct.IsActive = false;
                        }
                    }
                }

                var structure = new ExamStructure
                {
                    Id = spec.OfficialBlueprintId,
                    BlueprintGroupId = groupId,
                    CourseId = course.Id,
                    CreatedBy = DepartmentHeadUserId,
                    Name = spec.BlueprintName,
                    StructureKind = ExamStructureKind.Official,
                    Version = version,
                    ParentStructureId = parentId,
                    TotalQuestions = 4,
                    EasyCount = 1,
                    MediumCount = 2,
                    HardCount = 1,
                    BloomDistribution = "{\"Understand\":1,\"Apply\":1,\"Analyze\":1,\"Evaluate\":1}",
                    DurationMinutes = 20,
                    RequiredSetCount = 4,
                    IsActive = true,
                    CreatedAt = SeedTimestampUtc.AddHours(1)
                };
                context.ExamStructures.Add(structure);
                existingStructures.Add(structure);

                var sec1Id = MakeSeGuid(3, spec.CourseNumber, 1);
                var sec2Id = MakeSeGuid(3, spec.CourseNumber, 2);

                context.ExamStructureSections.AddRange(
                    new ExamStructureSection
                    {
                        Id = sec1Id,
                        StructureId = structure.Id,
                        OrderIndex = 1,
                        Title = spec.Section1Title,
                        Description = spec.Section1Description,
                        ScoringRuleNotes = SeSection1ScoringRuleNotes,
                        AuthoringGuidelineNotes = SeSection1AuthoringGuidelineNotes,
                        DurationMinutes = 8,
                        HasStrictSlotTimers = false,
                        AllowSlotCarryOver = false
                    },
                    new ExamStructureSection
                    {
                        Id = sec2Id,
                        StructureId = structure.Id,
                        OrderIndex = 2,
                        Title = spec.Section2Title,
                        Description = spec.Section2Description,
                        ScoringRuleNotes = SeSection2ScoringRuleNotes,
                        AuthoringGuidelineNotes = SeSection2AuthoringGuidelineNotes,
                        DurationMinutes = 12,
                        HasStrictSlotTimers = false,
                        AllowSlotCarryOver = false
                    });

                context.ExamStructureSlots.AddRange(
                    new ExamStructureSlot
                    {
                        Id = MakeSeGuid(4, spec.CourseNumber, 1),
                        SectionId = sec1Id,
                        StructureId = structure.Id,
                        SlotOrderInSection = 1,
                        GlobalOrderIndex = 1,
                        QuestionTypeId = theoryType.Id,
                        CloId = null,
                        Difficulty = QuestionDifficulty.Easy,
                        BloomLevel = BloomLevel.Understand,
                        MaxPoints = 2.00m,
                        InputMode = ExamInputMode.VoiceOnly,
                        TranscriptBufferSeconds = null,
                        HasFollowUp = false,
                        MaxFollowUpQuestions = 0,
                        MinSubItems = 0,
                        MaxSubItems = 0,
                        GradingMode = SlotGradingMode.TranscriptRubric,
                        KeepStimulusVisible = true,
                        ScoringRuleNotes = SeSlot1ScoringRuleNotes,
                        AuthoringGuidelineNotes = SeSlot1AuthoringGuidelineNotes
                    },
                    new ExamStructureSlot
                    {
                        Id = MakeSeGuid(4, spec.CourseNumber, 2),
                        SectionId = sec1Id,
                        StructureId = structure.Id,
                        SlotOrderInSection = 2,
                        GlobalOrderIndex = 2,
                        QuestionTypeId = theoryType.Id,
                        CloId = null,
                        Difficulty = QuestionDifficulty.Medium,
                        BloomLevel = BloomLevel.Apply,
                        MaxPoints = 2.00m,
                        InputMode = ExamInputMode.VoiceOnly,
                        TranscriptBufferSeconds = null,
                        HasFollowUp = false,
                        MaxFollowUpQuestions = 0,
                        MinSubItems = 0,
                        MaxSubItems = 0,
                        GradingMode = SlotGradingMode.TranscriptRubric,
                        KeepStimulusVisible = true,
                        ScoringRuleNotes = SeSlot2ScoringRuleNotes,
                        AuthoringGuidelineNotes = SeSlot2AuthoringGuidelineNotes
                    },
                    new ExamStructureSlot
                    {
                        Id = MakeSeGuid(4, spec.CourseNumber, 3),
                        SectionId = sec2Id,
                        StructureId = structure.Id,
                        SlotOrderInSection = 1,
                        GlobalOrderIndex = 3,
                        QuestionTypeId = scenarioType.Id,
                        CloId = null,
                        Difficulty = QuestionDifficulty.Hard,
                        BloomLevel = BloomLevel.Analyze,
                        MaxPoints = 3.00m,
                        InputMode = ExamInputMode.VoiceOnly,
                        TranscriptBufferSeconds = null,
                        HasFollowUp = true,
                        MaxFollowUpQuestions = 2,
                        MinSubItems = 0,
                        MaxSubItems = 0,
                        GradingMode = SlotGradingMode.TranscriptRubric,
                        KeepStimulusVisible = true,
                        ScoringRuleNotes = SeSlot3ScoringRuleNotes,
                        AuthoringGuidelineNotes = SeSlot3AuthoringGuidelineNotes
                    },
                    new ExamStructureSlot
                    {
                        Id = MakeSeGuid(4, spec.CourseNumber, 4),
                        SectionId = sec2Id,
                        StructureId = structure.Id,
                        SlotOrderInSection = 2,
                        GlobalOrderIndex = 4,
                        QuestionTypeId = writingType.Id,
                        CloId = null,
                        Difficulty = QuestionDifficulty.Medium,
                        BloomLevel = BloomLevel.Evaluate,
                        MaxPoints = 3.00m,
                        InputMode = ExamInputMode.VoiceOnly,
                        TranscriptBufferSeconds = null,
                        HasFollowUp = false,
                        MaxFollowUpQuestions = 0,
                        MinSubItems = 0,
                        MaxSubItems = 0,
                        GradingMode = SlotGradingMode.TextRubric,
                        KeepStimulusVisible = true,
                        ScoringRuleNotes = SeSlot4ScoringRuleNotes,
                        AuthoringGuidelineNotes = SeSlot4AuthoringGuidelineNotes
                    });
            }

            // 4. Đảm bảo đủ 16 câu Ngân hàng thi thật APPROVED / môn (đủ 4 bộ đề không trùng cho mọi Slot)
            var courseClos = existingClos.Where(cl => cl.CourseId == course.Id).OrderBy(cl => cl.OrderIndex).ToList();
            foreach (var qSeed in spec.Questions)
            {
                var qId = MakeSeGuid(5, spec.CourseNumber, qSeed.Sequence);
                if (existingExamQuestions.Any(eq => eq.Id == qId))
                {
                    continue;
                }

                if (!qtByCode.TryGetValue(qSeed.TypeCode, out var qType))
                {
                    continue;
                }

                var resolvedCloId = courseClos.Count > 0
                    ? courseClos[qSeed.CloIndex % courseClos.Count].Id
                    : (Guid?)null;

                var question = new ExamQuestion
                {
                    Id = qId,
                    CourseId = course.Id,
                    CloId = resolvedCloId,
                    QuestionTypeId = qType.Id,
                    RubricId = qSeed.IsWriting ? writingRubricId : oralRubricId,
                    Title = qSeed.Title,
                    Content = qSeed.Content,
                    SampleAnswer = qSeed.SampleAnswer,
                    KeyPoints = JsonSerializer.Serialize(qSeed.KeyPoints),
                    Difficulty = qSeed.Difficulty,
                    BloomLevel = qSeed.BloomLevel,
                    ApprovedBy = DepartmentHeadUserId,
                    ApprovedAt = SeedTimestampUtc,
                    SubmittedBy = LecturerUserId,
                    Source = QuestionSource.Manual,
                    ApprovalStatus = ApprovalStatus.Approved,
                    BankCurationStatus = BankCurationStatus.BankReady,
                    AuthoringConfigJson = qSeed.IsWriting ? "{\"minWords\":150,\"maxWords\":300}" : null,
                    IsPaperCopy = false,
                    IsActive = true,
                    IsDeleted = false,
                    CreatedAt = SeedTimestampUtc.AddMinutes(spec.CourseNumber * 30 + qSeed.Sequence)
                };

                context.ExamQuestions.Add(question);
                existingExamQuestions.Add(question);
            }
        }

        await context.SaveChangesAsync(cancellationToken);
    }

    private static async Task EnsureSeRubricAsync(
        OralExamDbContext context,
        List<Rubric> existingRubrics,
        Guid rubricId,
        Guid courseId,
        string name,
        string description,
        (string Name, string Description, decimal MaxScore, decimal Weight, string BloomLevel)[] criteria,
        CancellationToken cancellationToken)
    {
        var rubric = existingRubrics.FirstOrDefault(r => r.Id == rubricId)
            ?? await context.Rubrics.FirstOrDefaultAsync(r => r.Id == rubricId, cancellationToken);
        if (rubric != null)
        {
            if (!rubric.IsActive)
            {
                rubric.IsActive = true;
            }
            return;
        }

        rubric = new Rubric
        {
            Id = rubricId,
            CourseId = courseId,
            Name = name,
            Description = description,
            TotalMaxScore = 10.00m,
            IsActive = true,
            CreatedAt = SeedTimestampUtc
        };
        context.Rubrics.Add(rubric);
        existingRubrics.Add(rubric);

        for (var i = 0; i < criteria.Length; i++)
        {
            var c = criteria[i];
            context.RubricCriteria.Add(new RubricCriterion
            {
                Id = Guid.NewGuid(),
                RubricId = rubricId,
                CriterionName = c.Name,
                Description = c.Description,
                MaxScore = c.MaxScore,
                Weight = c.Weight,
                BloomLevel = c.BloomLevel,
                OrderIndex = i + 1
            });
        }
    }

    private static SeCourseSeedSpec[] BuildSeCourseSpecs() =>
    [
        new(
            CourseNumber: 1,
            CourseCode: "PRN231",
            OfficialBlueprintId: StructurePrn231SeV3Id,
            BlueprintName: "Khung đề thi vấn đáp chính thức PRN231 (Chuẩn SE — 2 Phần · 4 Câu)",
            Section1Title: "Lý thuyết nền tảng ASP.NET Core & EF Core",
            Section1Description: "Sinh viên trình bày ngắn gọn, chính xác các khái niệm cốt lõi về Web API, Middleware, DI, RESTful và Entity Framework Core.",
            Section2Title: "Phân tích tình huống hệ thống & Tự luận kỹ thuật",
            Section2Description: "Sinh viên giải quyết sự cố kiến trúc/hiệu năng backend thực tế (có câu hỏi phụ phản biện) và viết phân tích kỹ thuật.",
            QuestionTypes:
            [
                new("STANDARD", "Vấn đáp chuẩn", "Câu hỏi vấn đáp chuẩn mặc định của môn học.", 1, QuestionArchetype.OralStandard),
                new("THEORY", "Lý thuyết kiến trúc .NET", "Kiểm tra kiến thức ASP.NET Core, DI, EF Core, RESTful API và bảo mật.", 2, QuestionArchetype.OralStandard),
                new("SCENARIO", "Phân tích tình huống hệ thống", "Xử lý sự cố hiệu năng, concurrency, deadlock và kiến trúc backend thực tế.", 3, QuestionArchetype.OralStandard),
                new("CASE_MULTI_ORAL", "Tình huống hệ thống & Đa câu hỏi vấn đáp", "Đọc mô tả tình huống hệ thống thực tế và trả lời chuỗi câu hỏi vấn đáp.", 4, QuestionArchetype.StimulusMultiOral),
                new("TEXT_WRITING", "Bài luận kỹ thuật tự luận", "Viết phân tích kiến trúc, so sánh giải pháp hoặc đề xuất thiết kế API.", 5, QuestionArchetype.TextWriting)
            ],
            Questions:
            [
                // 4 THEORY Easy (Understand) — Slot 1
                new(1, "THEORY", 0, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Vòng đời Dependency Injection: Transient, Scoped và Singleton trong ASP.NET Core",
                    "Phân biệt 3 vòng đời dịch vụ Transient, Scoped và Singleton trong container Dependency Injection của ASP.NET Core và nêu ví dụ dịch vụ phù hợp cho từng loại.",
                    "Transient tạo instance mới mỗi lần được yêu cầu, phù hợp cho dịch vụ nhẹ không giữ trạng thái. Scoped tạo một instance duy nhất trong suốt một HTTP request, chuẩn cho DbContext và Unit of Work. Singleton tạo một instance duy nhất cho toàn bộ vòng đời ứng dụng, dùng cho cấu hình, cache in-memory hoặc HttpClientFactory.",
                    ["Phân biệt đúng phạm vi khởi tạo Transient/Scoped/Singleton", "Nêu được DbContext bắt buộc đăng ký Scoped", "Cảnh báo lỗi Captive Dependency khi inject Scoped vào Singleton"]),
                new(2, "THEORY", 0, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Thứ tự Middleware Pipeline chuẩn trong ASP.NET Core Web API",
                    "Giải thích cách Request Delegate hoạt động trong Middleware Pipeline và tại sao thứ tự UseExceptionHandler, UseCors, UseAuthentication, UseAuthorization lại mang tính bắt buộc.",
                    "Middleware xử lý HTTP request theo mô hình ống dẫn hai chiều (Request đi xuống, Response đi ngược lên qua next()). UseExceptionHandler phải đặt đầu chuỗi để bắt mọi ngoại lệ bên dưới; UseCors đặt trước UseStaticFiles/Auth để trả header CORS cả khi lỗi; UseAuthentication luôn đứng trước UseAuthorization để nạp ClaimsPrincipal trước khi kiểm tra quyền.",
                    ["Cơ chế gọi next() hai chiều của pipeline", "UseExceptionHandler đứng đầu và UseCors trước Auth/StaticFiles", "UseAuthentication bắt buộc chạy trước UseAuthorization"]),
                new(3, "THEORY", 1, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Chuẩn hóa lỗi REST API bằng ProblemDetails (RFC 7807)",
                    "Trình bày mục đích và các trường tiêu chuẩn của ProblemDetails theo RFC 7807 trong ASP.NET Core Web API, đồng thời phân biệt mã trạng thái 400, 401, 403, 409 và 422.",
                    "RFC 7807 chuẩn hóa cấu trúc JSON báo lỗi gồm type, title, status, detail và instance giúp client xử lý nhất quán mà không làm lộ stack trace nội bộ. Mã 400 cho cú pháp sai, 401 khi chưa xác thực, 403 khi đã đăng nhập nhưng thiếu quyền, 409 khi xung đột trạng thái/unique key, và 422 khi dữ liệu đúng định dạng nhưng vi phạm quy tắc nghiệp vụ.",
                    ["Nêu đủ các trường chuẩn RFC 7807 (type, title, status, detail)", "Không làm lộ exception/stack trace ra production", "Phân biệt chuẩn 401 vs 403 và 409 vs 422"]),
                new(4, "THEORY", 2, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "So sánh AsNoTracking() và Tracking mặc định trong Entity Framework Core",
                    "Giải thích cơ chế Change Tracker của Entity Framework Core và cho biết khi nào nên dùng AsNoTracking() cũng như tác động của nó lên hiệu năng truy vấn đọc.",
                    "Mặc định EF Core theo dõi mọi entity truy vấn về trong Change Tracker để phát hiện thay đổi khi gọi SaveChanges(), tốn thêm CPU và bộ nhớ RAM cho snapshot. Khi xử lý truy vấn chỉ đọc (GET danh sách, báo cáo, DTO projection), dùng AsNoTracking() giúp bỏ qua bước tạo snapshot và fix-up navigation, giảm đáng kể bộ nhớ và thời gian phản hồi.",
                    ["Cơ chế snapshot của EF Core Change Tracker", "Dùng AsNoTracking() cho toàn bộ truy vấn chỉ đọc", "Không dùng AsNoTracking() nếu cần cập nhật trực tiếp entity đó"]),

                // 4 THEORY Medium (Apply) — Slot 2
                new(5, "THEORY", 1, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Triển khai DTO tách biệt Entity và Validation bằng FluentValidation trong Clean Architecture",
                    "Tại sao không nên bind trực tiếp Entity của EF Core vào Controller Action? Trình bày cách tổ chức Request/Response DTO kết hợp FluentValidation trong MediatR Pipeline Behavior.",
                    "Nhận trực tiếp Entity từ HTTP request gây lỗ hổng Mass Assignment (over-posting), rò rỉ dữ liệu nhạy cảm như PasswordHash và tạo phụ thuộc chặt giữa API contract với lược đồ DB. Giải pháp chuẩn là tạo Command/Request DTO riêng, viết AbstractValidator kiểm tra đầu vào trong MediatR IPipelineBehavior trước khi vào Handler và trả 400/422 theo RFC 7807.",
                    ["Ngăn Mass Assignment và rò rỉ cột nhạy cảm khi tách DTO", "Tách validation khỏi Controller bằng MediatR Pipeline Behavior", "Ánh xạ lỗi FluentValidation sang RFC 7807 nhất quán"]),
                new(6, "THEORY", 2, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Phát hiện và xử lý lỗi truy vấn N+1 cùng Cartesian Explosion trong EF Core 8",
                    "Trình bày cách nhận biết lỗi truy vấn N+1 và Cartesian Explosion khi dùng Include() nhiều bảng con trong EF Core 8, kèm giải pháp khắc phục chuẩn xác.",
                    "Lỗi N+1 xảy ra khi tải N bản ghi cha rồi duyệt vòng lặp thực hiện thêm N câu SELECT cho bảng con, gây quá tải kết nối DB. Khắc phục bằng Projection Select() sang DTO chỉ lấy cột cần thiết hoặc Include() có kiểm soát; khi Include từ hai collection song song trở lên, dùng AsSplitQuery() để tránh Cartesian Explosion nhân chéo số dòng dữ liệu truyền về.",
                    ["Nhận diện triệu chứng N+1 qua SQL logging/profiler", "Ưu tiên Select() projection để giảm tải payload", "Áp dụng AsSplitQuery() khi Include nhiều collection song song"]),
                new(7, "THEORY", 3, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Thiết kế cơ chế Refresh Token Rotation và thu hồi phiên tức thì bằng auth_version",
                    "Trình bày quy trình xoay vòng Refresh Token lưu trong HttpOnly Cookie và cách sử dụng cột users.auth_version để thu hồi tức thì toàn bộ Access Token khi tài khoản bị khóa hoặc đổi mật khẩu.",
                    "Access Token JWT ngắn hạn (15 phút) đi kèm Refresh Token dài hạn lưu trong cookie HttpOnly, Secure, SameSite để chống XSS đọc trộm. Mỗi lần làm mới sẽ thu hồi token cũ và phát token mới trong transaction chống race condition; nếu phát hiện tái sử dụng token đã hủy thì thu hồi cả chuỗi phiên. Kết hợp đối chiếu claim auth_version với DB giúp vô hiệu hóa ngay mọi JWT còn hạn khi Admin khóa tài khoản.",
                    ["Lưu Refresh Token trong HttpOnly Cookie và xoay vòng mỗi lần refresh", "Chống reuse token và race condition khi refresh song song", "Tăng auth_version để thu hồi tức thì JWT chưa hết hạn"]),
                new(8, "THEORY", 1, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Áp dụng MediatR CQRS tách luồng Command và Query trong .NET 8 Clean Architecture",
                    "Giải thích cách phân tách Command và Query với MediatR trong kiến trúc 4 tầng Domain – Application – Infrastructure – API và lợi ích khi kiểm thử độc lập.",
                    "CQRS tách biệt rõ các thao tác ghi thay đổi trạng thái (Command có transaction, validation, audit log) với các thao tác đọc (Query dùng AsNoTracking, projection nhẹ). Tầng Application chỉ phụ thuộc Interface như IApplicationDbContext mà không tham chiếu Infrastructure hay API, giúp viết unit test Handler nhanh, kiểm soát ranh giới tầng bằng NetArchTest và tối ưu đọc/ghi độc lập.",
                    ["Tách bạch đường đọc (AsNoTracking/Projection) và đường ghi (Transaction/Validation)", "Application chỉ phụ thuộc Abstraction theo Dependency Inversion", "Dễ bảo trì, mở rộng và khóa ranh giới tầng tự động"]),

                // 4 SCENARIO Hard (Analyze) — Slot 3
                new(9, "SCENARIO", 2, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Xử lý tranh chấp đồng thời khi 200 sinh viên cùng bấm Tham gia lớp học chỉ còn 1 chỗ trống",
                    "Một lớp học giới hạn MaxStudents = 40 đang có 39 sinh viên; đúng thời điểm mở đăng ký có 200 request POST /classes/join gửi lên đồng thời. Phân tích nguyên nhân vượt sĩ số nếu chỉ check CountAsync() và đề xuất giải pháp khóa an toàn trong PostgreSQL 16.",
                    "Nếu chỉ kiểm tra CountAsync() < MaxStudents rồi Insert trong mức cô lập Read Committed mặc định, hàng chục transaction sẽ cùng đọc ra 39 và đồng loạt chèn vượt quá 40 sinh viên (Phantom/Write Skew). Giải pháp triệt để là dùng pg_advisory_xact_lock theo hash của classId trong cùng transaction (hoặc khóa dòng SELECT ... FOR UPDATE trên bản ghi classes) trước khi đếm và chèn, kết hợp unique index (class_id, student_id) để đảm bảo idempotency.",
                    ["Giải thích đúng race condition ở mức Read Committed", "Dùng pg_advisory_xact_lock hoặc FOR UPDATE theo classId", "Kết hợp unique index chống đăng ký trùng và bọc ExecutionStrategy"]),
                new(10, "SCENARIO", 0, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Khắc phục nghẽn cổ chai API khi tích hợp AI/STT độ trễ cao vào luồng nộp bài thi",
                    "Khi 120 sinh viên kết thúc ca thi vấn đáp đồng thời và nộp audio, nếu Controller gọi trực tiếp Whisper + Gemini trong HTTP request sẽ xảy ra timeout 504 và cạn ThreadPool. Phân tích kiến trúc Persist-First + Background Queue + Polly + Dead-Letter Queue để đảm bảo nộp bài dưới 100ms và không mất bài.",
                    "Áp dụng mẫu Persist-First: API chỉ kiểm tra hợp lệ, lưu bản ghi bài nộp trạng thái SUBMITTED cùng object key R2 xuống PostgreSQL và đẩy job vào hàng đợi (hoặc bảng grading_jobs) rồi trả 202/200 trong dưới 100ms. Background Worker dùng BoundedChannel và truy vấn SELECT ... FOR UPDATE SKIP LOCKED xử lý song song có giới hạn (MaxDegreeOfParallelism), bọc Polly Retry exponential backoff + Circuit Breaker; job lỗi sau số lần thử tối đa được đẩy sang Dead-Letter Queue để Khảo thí replay.",
                    ["Persist-First lưu đĩa và trả phản hồi < 100ms tách biệt khỏi AI", "FOR UPDATE SKIP LOCKED + giới hạn concurrency bảo vệ DB và quota LLM", "Polly Retry/Circuit Breaker kết hợp Dead-Letter Queue chống mất bài"]),
                new(11, "SCENARIO", 3, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Phòng chống gian lận nâng quyền IDOR và thao túng điểm sau khi đã công bố (One-Way Lock)",
                    "Giả sử kẻ tấn công dùng JWT hợp lệ của một sinh viên hoặc giảng viên gửi request xem bài thi của thí sinh khác (IDOR) hoặc cố gọi API sửa điểm sau khi Khảo thí đã công bố điểm. Phân tích cách thiết kế phòng thủ nhiều lớp trong ASP.NET Core và EF Core.",
                    "Phòng chống IDOR bằng cách luôn lấy actorId và role trực tiếp từ ClaimsPrincipal đã xác thực (cấm tin userId từ body/route) và ép điều kiện sở hữu ngay trong truy vấn DB (Ownership/Scope Authorization). Với bất biến điểm sau công bố, không chỉ kiểm tra ở Application Handler mà phải đặt EF Core SaveChangesInterceptor (OneWayLockInterceptor) chặn mọi lệnh UPDATE/DELETE lên bản ghi có is_locked = true trừ khi đi qua ngoại lệ phúc khảo hợp lệ có AuditLog.",
                    ["Lấy danh tính từ JWT Claims và kiểm tra quyền sở hữu ở tầng dữ liệu", "Phòng thủ nhiều lớp kết hợp Policy Authorization và EF Interceptor", "OneWayLockInterceptor chặn sửa đổi ngầm và ghi nhận AuditLog"]),
                new(12, "SCENARIO", 2, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Xử lý lỗi xung đột EF Core NpgsqlRetryingExecutionStrategy khi dùng Transaction tường minh",
                    "Hệ thống bật EnableRetryOnFailure() trên Npgsql nhưng khi chạy nghiệp vụ reset dữ liệu dùng BeginTransactionAsync(IsolationLevel.Serializable) thì API ném InvalidOperationException HTTP 500. Giải thích nguyên nhân gốc và cách sửa an toàn khi retry xảy ra.",
                    "NpgsqlRetryingExecutionStrategy không cho phép mở user-initiated transaction trực tiếp vì nếu lỗi mạng tạm thời xảy ra giữa chừng, EF Core không thể tự động chạy lại một phần giao dịch. Cách sửa chuẩn là bọc toàn bộ khối giao dịch trong db.Database.CreateExecutionStrategy().ExecuteAsync(async () => { ... }), đồng thời gọi ChangeTracker.Clear() đầu mỗi lần thử để tránh thực thể bẩn từ lần thất bại trước và ánh xạ lỗi serialization 40001/40P01 sang HTTP 409.",
                    ["Hiểu lý do RetryingExecutionStrategy cấm BeginTransactionAsync trần", "Bọc toàn bộ transaction trong CreateExecutionStrategy().ExecuteAsync", "Gọi ChangeTracker.Clear() và xử lý mã lỗi PG 40001/40P01"]),

                // 4 TEXT_WRITING Medium (Evaluate) — Slot 4
                new(13, "TEXT_WRITING", 2, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kỹ thuật: Đánh giá chiến lược Indexing PostgreSQL 16 (ESR Rule & Partial Index)",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá nguyên tắc ESR (Equality – Sort – Range) khi thiết kế composite B-Tree index và vai trò của Partial Unique Index trong PostgreSQL 16 cho hệ thống quản lý thi cử.",
                    "Trong PostgreSQL 16, nguyên tắc ESR giúp tối ưu thứ tự cột của composite B-Tree index: đặt các cột so sánh bằng (=) lên đầu để thu hẹp nhanh tập ứng viên, tiếp đến cột sắp xếp (ORDER BY) để loại bỏ bước Sort trong bộ nhớ, và cuối cùng là cột lọc theo khoảng (BETWEEN, >=). Partial Unique Index (có mệnh đề WHERE) cho phép áp đặt tính duy nhất có điều kiện như chỉ một khung đề active cho mỗi môn học hoặc chống trùng vé thi đang hoạt động, vừa giảm kích thước index vừa giữ nguyên lịch sử bản ghi cũ mà không cần logic kiểm tra phức tạp ở tầng ứng dụng.",
                    ["Giải thích đúng thứ tự Equality – Sort – Range", "Nêu rõ lợi ích của Partial Unique Index về kích thước và nghiệp vụ", "Đưa ví dụ thực tế gắn với hệ thống thi cử"],
                    IsWriting: true),
                new(14, "TEXT_WRITING", 0, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kỹ thuật: So sánh Monolith Modular Clean Architecture và Microservices cho hệ thống 120–1.000 thí sinh",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá trade-off giữa Modular Monolith theo Clean Architecture và kiến trúc Microservices cho một hệ thống thi vấn đáp đại học chạy trên 1 VPS 4 vCPU / 6GB RAM.",
                    "Với quy mô 120–1.000 sinh viên đồng thời trên hạ tầng 1 VPS 4 vCPU / 6GB RAM, Modular Monolith theo Clean Architecture vượt trội hơn Microservices về độ tin cậy, chi phí vận hành và tốc độ phát triển. Monolith tránh được độ trễ mạng liên dịch vụ, giao dịch phân tán phức tạp (Saga/2PC) và overhead bộ nhớ của nhiều container/broker; mọi nghiệp vụ quan trọng như phân bổ ca thi, khóa điểm một chiều đều hưởng ACID trực tiếp trên PostgreSQL. Chỉ nên tách tác vụ nặng I/O như chấm AI/STT qua Background Worker trong cùng tiến trình hoặc hàng đợi nhẹ, giữ ranh giới module rõ ràng để sẵn sàng tách sau khi quy mô thực sự đòi hỏi.",
                    ["So sánh rõ chi phí vận hành, độ trễ và tính nhất quán ACID", "Khẳng định Modular Monolith phù hợp với hạ tầng VPS và quy mô", "Đề xuất tách bất đồng bộ phần AI/STT qua Worker thay vì chia nhỏ sớm"],
                    IsWriting: true),
                new(15, "TEXT_WRITING", 3, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kỹ thuật: Đánh giá bảo mật lưu trữ file âm thanh thi thật bằng Cloudflare R2 Private & Presigned URL",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá rủi ro khi lưu đường dẫn public URL cho tệp âm thanh đề thi/bài làm và phân tích ưu điểm của kiến trúc Private Object Key kết hợp Presigned GET URL thời hạn ngắn và mã băm SHA-256.",
                    "Lưu public URL trực tiếp trong cơ sở dữ liệu khiến đề thi nghe và bản ghi âm bài làm của thí sinh dễ bị lộ vĩnh viễn nếu đường dẫn rò rỉ hoặc bị quét tự động. Kiến trúc an toàn chỉ lưu private object key (ví dụ exam-media/...) trong DB và phát sinh Presigned GET URL có thời hạn ngắn (5 phút) sau khi Backend xác thực quyền RBAC của người gọi. Kết hợp tính toán và đối chiếu mã băm SHA-256 khi tải lên giúp bảo đảm tính toàn vẹn bằng chứng âm thanh phục vụ hậu kiểm và phúc khảo, chống đánh tráo tệp.",
                    ["Chỉ ra rủi ro rò rỉ vĩnh viễn của public URL", "Ưu điểm của private object key + Presigned URL TTL ngắn có kiểm soát RBAC", "Vai trò của SHA-256 trong bảo toàn bằng chứng hậu kiểm/phúc khảo"],
                    IsWriting: true),
                new(16, "TEXT_WRITING", 1, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kỹ thuật: So sánh SignalR WebSocket và HTTP Polling cho màn hình giám sát ca thi thời gian thực",
                    "Viết bài luận kỹ thuật (150–300 từ) so sánh SignalR (WebSocket) và HTTP Short Polling trong việc cập nhật trạng thái điểm danh, cảnh báo vi phạm phòng thi và tiến độ chấm bài thời gian thực cho Giám thị và Khảo thí.",
                    "HTTP Short Polling tạo ra lưu lượng request lặp lại liên tục ngay cả khi không có sự kiện mới, gây lãng phí băng thông, CPU và kết nối cơ sở dữ liệu khi hàng chục giám thị cùng mở màn hình theo dõi. SignalR duy trì kết nối WebSocket hai chiều bền vững và phân nhóm theo shiftId, giúp đẩy tức thì cảnh báo mất tiêu điểm hoặc tiến độ chấm bài với độ trễ dưới một giây. Tuy nhiên SignalR cần xử lý tốt cơ chế tự kết nối lại (automatic reconnect), đồng bộ lại trạng thái qua REST GET sau khi rớt mạng và xác thực JWT an toàn cho từng group.",
                    ["So sánh băng thông, tải server và độ trễ giữa Polling và SignalR", "Phân nhóm theo shiftId để cô lập sự kiện phòng thi", "Nêu giải pháp reconnect và đồng bộ lại trạng thái sau mất mạng"],
                    IsWriting: true)
            ]),

        new(
            CourseNumber: 2,
            CourseCode: "SWD392",
            OfficialBlueprintId: StructureSwd392SeV1Id,
            BlueprintName: "Khung đề thi vấn đáp chính thức SWD392 (Chuẩn SE — 2 Phần · 4 Câu)",
            Section1Title: "Lý thuyết nền tảng Thiết kế & Kiến trúc phần mềm",
            Section1Description: "Sinh viên trình bày rõ các nguyên lý thiết kế hướng đối tượng, UML/COMET và các mẫu thiết kế (Design Patterns) phổ biến.",
            Section2Title: "Phân tích tình huống kiến trúc & Đề xuất giải pháp",
            Section2Description: "Sinh viên xử lý bài toán thiết kế kiến trúc hệ thống thực tế (có phản biện chuyên sâu) và viết đánh giá giải pháp.",
            QuestionTypes:
            [
                new("STANDARD", "Vấn đáp chuẩn", "Câu hỏi vấn đáp chuẩn mặc định của môn học.", 1, QuestionArchetype.OralStandard),
                new("THEORY", "Lý thuyết kiến trúc & Design Patterns", "Kiểm tra nguyên lý SOLID, kiến trúc phân tầng, UML và Design Patterns.", 2, QuestionArchetype.OralStandard),
                new("SCENARIO", "Phân tích tình huống thiết kế hệ thống", "Đánh giá trade-off kiến trúc, chọn pattern và tái cấu trúc hệ thống thực tế.", 3, QuestionArchetype.OralStandard),
                new("CASE_MULTI_ORAL", "Ngữ liệu kiến trúc & Đa câu hỏi vấn đáp", "Đọc đặc tả kiến trúc/sơ đồ hệ thống và trả lời chuỗi câu hỏi vấn đáp.", 4, QuestionArchetype.StimulusMultiOral),
                new("TEXT_WRITING", "Phân tích & Đề xuất giải pháp kiến trúc (Tự luận)", "Viết bài phân tích đánh đổi kiến trúc, mô tả pattern hoặc thiết kế module.", 5, QuestionArchetype.TextWriting)
            ],
            Questions:
            [
                // 4 THEORY Easy (Understand) — Slot 1
                new(1, "THEORY", 0, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Phân biệt Cohesion (độ gắn kết) và Coupling (độ phụ thuộc) trong thiết kế phần mềm",
                    "Giải thích khái niệm High Cohesion và Low Coupling trong thiết kế hướng đối tượng, và phân tích tác động của chúng tới khả năng bảo trì và kiểm thử hệ thống.",
                    "Cohesion đo mức độ các thành phần bên trong một module cùng phục vụ một trách nhiệm thống nhất; High Cohesion giúp class gọn gàng, dễ đọc và dễ tái sử dụng. Coupling đo mức độ phụ thuộc lẫn nhau giữa các module; Low Coupling thông qua abstraction/interface giúp thay đổi một module mà không gây hiệu ứng domino làm hỏng các phần khác và dễ viết unit test độc lập.",
                    ["Định nghĩa chính xác High Cohesion và Low Coupling", "Giải thích mối liên hệ với khả năng bảo trì và unit test", "Nêu cách giảm Coupling bằng Interface/Dependency Injection"]),
                new(2, "THEORY", 1, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Vai trò của Class Diagram và Sequence Diagram trong quy trình thiết kế COMET/UML",
                    "Phân biệt mục đích sử dụng giữa biểu đồ lớp (Class Diagram) và biểu đồ tuần tự (Sequence Diagram) trong mô hình hóa phần mềm theo phương pháp COMET/UML.",
                    "Class Diagram mô tả cấu trúc tĩnh của hệ thống gồm các lớp, thuộc tính, phương thức và mối quan hệ (Association, Aggregation, Composition, Inheritance) cùng bội số multiplicity. Ngược lại, Sequence Diagram mô tả hành vi động theo trục thời gian, thể hiện chính xác thứ tự thông điệp trao đổi giữa các đối tượng để hoàn thành một kịch bản Use Case cụ thể.",
                    ["Phân biệt góc nhìn cấu trúc tĩnh và hành vi động", "Nêu đúng các quan hệ UML và multiplicity trên Class Diagram", "Giải thích cách Sequence Diagram cụ thể hóa luồng tương tác của Use Case"]),
                new(3, "THEORY", 5, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Phân loại 3 nhóm Design Patterns của Gang of Four (Creational, Structural, Behavioral)",
                    "Trình bày mục đích cốt lõi của 3 nhóm mẫu thiết kế Creational, Structural và Behavioral theo Gang of Four và nêu ít nhất 2 ví dụ chuẩn cho mỗi nhóm.",
                    "Creational Patterns tập trung vào cơ chế khởi tạo đối tượng linh hoạt, tách biệt việc tạo mới khỏi mã sử dụng (Factory Method, Abstract Factory, Builder, Singleton). Structural Patterns giải quyết cách lắp ghép lớp và đối tượng thành cấu trúc lớn hơn mà vẫn linh hoạt (Adapter, Decorator, Facade, Proxy). Behavioral Patterns định nghĩa cách phân bổ trách nhiệm và giao tiếp giữa các đối tượng (Strategy, Observer, Command, State).",
                    ["Nêu đúng mục đích của từng nhóm Creational, Structural, Behavioral", "Kể đúng tối thiểu 2 mẫu thiết kế cho mỗi nhóm", "Tránh nhầm lẫn giữa mẫu khởi tạo và mẫu cấu trúc/hành vi"]),
                new(4, "THEORY", 3, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Ý nghĩa của 5 nguyên lý SOLID trong thiết kế hướng đối tượng",
                    "Giải thích ngắn gọn nội dung của 5 nguyên lý SOLID (SRP, OCP, LSP, ISP, DIP) và chỉ ra nguyên lý nào trực tiếp hỗ trợ mở rộng tính năng mà không sửa mã lõi cũ.",
                    "SRP yêu cầu mỗi lớp chỉ có một lý do duy nhất để thay đổi. OCP quy định thực thể phần mềm nên mở để mở rộng nhưng đóng với việc sửa đổi mã nguồn cũ. LSP bảo đảm lớp con có thể thay thế hoàn toàn lớp cha mà không làm sai hành vi. ISP khuyên tách interface lớn thành các interface nhỏ chuyên biệt. DIP yêu cầu module cấp cao phụ thuộc vào abstraction thay vì chi tiết triển khai cụ thể.",
                    ["Trình bày đúng cả 5 nguyên lý S-O-L-I-D", "Chỉ rõ OCP là nguyên lý mở rộng không sửa mã cũ", "Liên hệ DIP với giảm phụ thuộc giữa các tầng"]),

                // 4 THEORY Medium (Apply) — Slot 2
                new(5, "THEORY", 5, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Áp dụng Strategy Pattern và Factory Method để loại bỏ chuỗi if-else phức tạp",
                    "Khi hệ thống hỗ trợ nhiều phương thức tính phí/chấm điểm khác nhau (theo rubric văn bản, theo audio, theo đối chiếu chéo), hãy trình bày cách kết hợp Strategy Pattern và Factory để loại bỏ khối if-else dài và tuân thủ OCP.",
                    "Định nghĩa một interface chung (ví dụ IGradingStrategy) chứa phương thức thực thi thống nhất và tạo các lớp triển khai riêng cho từng chiến lược chấm điểm. Kết hợp một Factory hoặc Dictionary ánh xạ theo mã chế độ chấm để chọn đúng strategy tại runtime. Khi bổ sung phương thức chấm mới, chỉ cần thêm lớp triển khai mới và đăng ký vào Factory/DI mà không sửa mã luồng điều phối chính, tuân thủ chặt chẽ SRP và OCP.",
                    ["Tách từng nhánh thuật toán thành lớp triển khai chung interface Strategy", "Dùng Factory/DI giải quyết việc chọn chiến lược tại runtime", "Chứng minh cách tuân thủ OCP khi thêm chiến lược mới"]),
                new(6, "THEORY", 3, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Phân biệt kiến trúc Layered truyền thống và Clean Architecture (Onion/Hexagonal)",
                    "So sánh chiều phụ thuộc (Dependency Direction) giữa kiến trúc 3 tầng truyền thống (UI → BLL → DAL) và Clean Architecture, đồng thời giải thích lợi ích của Dependency Inversion.",
                    "Trong kiến trúc 3 tầng truyền thống, tầng nghiệp vụ (BLL) phụ thuộc trực tiếp vào tầng truy cập dữ liệu (DAL) và cơ sở dữ liệu, khiến logic nghiệp vụ khó kiểm thử và khó đổi công nghệ lưu trữ. Clean Architecture đảo ngược mũi tên phụ thuộc hướng vào lõi Domain/Application: tầng lõi định nghĩa các Interface (Repository, External Gateway) còn Infrastructure triển khai các Interface đó, giúp lõi nghiệp vụ độc lập với framework, UI và CSDL.",
                    ["So sánh rõ chiều phụ thuộc hướng xuống DB vs hướng vào Domain", "Giải thích cơ chế Dependency Inversion qua Interface ở Application", "Nêu lợi ích thực tế về testability và khả năng thay thế công nghệ"]),
                new(7, "THEORY", 4, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Chuyển đổi từ Domain Class Diagram sang mô hình cơ sở dữ liệu quan hệ 3NF",
                    "Trình bày các quy tắc ánh xạ quan hệ 1–N, N–N, và kế thừa (Inheritance) từ Domain Class Diagram sang bảng quan hệ đạt chuẩn 3NF trong PostgreSQL.",
                    "Quan hệ 1–N ánh xạ bằng cách đặt khóa ngoại (Foreign Key) bên phía bảng nhiều kèm chỉ mục hỗ trợ JOIN. Quan hệ N–N bắt buộc tách thành bảng trung gian (Junction Table) với khóa chính ghép hoặc unique constraint. Với kế thừa, tùy nhu cầu truy vấn có thể chọn Table-Per-Hierarchy (1 bảng có cột discriminator), Table-Per-Type (mỗi lớp con 1 bảng chia sẻ PK/FK) hoặc Table-Per-Concrete-Class, đồng thời loại bỏ phụ thuộc bắc cầu để bảo đảm chuẩn 3NF.",
                    ["Ánh xạ chính xác quan hệ 1–N và bảng trung gian cho N–N", "Phân biệt các chiến lược ánh xạ kế thừa (TPH vs TPT)", "Đảm bảo không lặp dữ liệu và không có phụ thuộc bắc cầu (3NF)"]),
                new(8, "THEORY", 5, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "So sánh Decorator Pattern và Adapter Pattern trong tích hợp dịch vụ bên ngoài",
                    "Phân biệt mục đích và cấu trúc giữa Adapter Pattern và Decorator Pattern; nêu một tình huống cụ thể trong dự án SE cần dùng từng mẫu.",
                    "Adapter Pattern dùng để chuyển đổi giao diện không tương thích của một thư viện hoặc API bên ngoài (ví dụ SDK thanh toán, nhà cung cấp STT) sang giao diện chuẩn mà hệ thống đang dùng. Ngược lại, Decorator Pattern giữ nguyên giao diện gốc nhưng bọc thêm hành vi bổ sung linh hoạt tại runtime như ghi log, caching Redis hoặc retry cho dịch vụ mà không cần tạo quá nhiều lớp con kế thừa.",
                    ["Adapter đổi interface không tương thích sang interface đích", "Decorator giữ nguyên interface và cộng thêm hành vi linh hoạt", "Đưa ví dụ thực tế đúng vai trò cho cả hai mẫu"]),

                // 4 SCENARIO Hard (Analyze) — Slot 3
                new(9, "SCENARIO", 3, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Tái cấu trúc God Service 2.500 dòng quản lý toàn bộ vòng đời kỳ thi thành các module tách biệt",
                    "Một lớp ExamService hiện dài 2.500 dòng, đảm nhiệm từ tạo kỳ thi, import sinh viên, phân phòng, phát đề, chấm AI đến xuất báo cáo Excel khiến mỗi lần sửa 1 chức năng đều gây lỗi chéo. Hãy phân tích nguyên nhân kiến trúc và đề xuất lộ trình tái cấu trúc an toàn.",
                    "Lớp ExamService vi phạm nghiêm trọng SRP, có High Coupling và Low Cohesion khiến mọi thay đổi đều tiềm ẩn regression và không thể unit test độc lập. Lộ trình tái cấu trúc an toàn gồm: (1) viết characterization/integration test khóa hành vi hiện tại; (2) nhóm nghiệp vụ theo Bounded Context/Feature (ExamSessions, Shifts, RosterImport, Grading, Reports); (3) tách dần từng lệnh thành MediatR Command/Query Handler nhỏ gọn với Strangler Fig pattern; (4) dùng architecture test khóa ranh giới phụ thuộc giữa các module.",
                    ["Chẩn đoán đúng vi phạm SRP/High Coupling của God Class", "Khóa an toàn bằng test trước khi tách dần theo Feature/CQRS", "Áp dụng ranh giới module rõ ràng ngăn tái phình to"]),
                new(10, "SCENARIO", 3, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Thiết kế kiến trúc chịu lỗi cho hệ thống tích hợp nhà cung cấp AI/LLM hay bị quá tải hoặc lỗi mạng",
                    "Hệ thống chấm thi phụ thuộc vào API LLM bên ngoài thường xuyên trả 429 Too Many Requests hoặc timeout 30s vào giờ cao điểm. Phân tích các rủi ro lan truyền lỗi (Cascading Failure) và thiết kế kiến trúc chống chịu bằng các pattern phù hợp.",
                    "Gọi đồng bộ API ngoài không giới hạn sẽ làm cạn kiệt worker thread, kéo sập cả phần giao diện không liên quan tới AI. Cần kết hợp đồng bộ các pattern: Adapter trừu tượng hóa nhà cung cấp AI để dễ chuyển fallback model; Bulkhead/Queue tách biệt luồng xử lý chấm điểm; Retry có exponential backoff + jitter cho lỗi nhất thời; Circuit Breaker ngắt mạch nhanh khi nhà cung cấp sập hẳn; và Dead-Letter Queue lưu lại job lỗi để phục hồi tự động mà không mất bài thí sinh.",
                    ["Phân tích nguy cơ Cascading Failure khi gọi đồng bộ", "Kết hợp Adapter + Queue/Bulkhead + Retry Backoff + Circuit Breaker", "Bảo toàn dữ liệu với Dead-Letter Queue và fallback model"]),
                new(11, "SCENARIO", 5, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Thiết kế State Machine bảo vệ vòng đời trạng thái Vé thi (SCHEDULED → LOCKED)",
                    "Vé thi chính thức đi qua 7 trạng thái nghiêm ngặt (SCHEDULED, IN_PROGRESS, SUBMITTED, AI_GRADED, AUDITED, PUBLISHED, LOCKED). Nếu dùng các chuỗi if/else rời rạc ở nhiều nơi rất dễ xảy ra chuyển trạng thái nhảy cóc hoặc sửa điểm sau LOCKED. Đề xuất thiết kế State Pattern / Domain Guard chặt chẽ.",
                    "Đóng gói toàn bộ quy tắc chuyển trạng thái hợp lệ ngay trong Domain Entity (Rich Domain Model) hoặc State Transition Table trung tâm, không cho setter public gán trực tiếp chuỗi Status từ bên ngoài. Mọi chuyển đổi phải đi qua các phương thức nghiệp vụ có điều kiện tiền đề rõ ràng (ví dụ Start(), Submit(), Publish(), Lock()) và ném lỗi domain/409 nếu chuyển sai thứ tự. Kết hợp EF Core Interceptor khóa một chiều ở tầng lưu trữ để ngăn tuyệt đối sửa đổi dữ liệu sau trạng thái LOCKED.",
                    ["Đóng gói quy tắc chuyển trạng thái trong Domain Model thay vì if/else rải rác", "Chặn gán trạng thái tự do và trả lỗi 409 khi vi phạm luồng", "Kết hợp Interceptor/DB check constraint bảo vệ tính bất biến tại LOCKED"]),
                new(12, "SCENARIO", 4, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Đánh đổi giữa Event-Driven Architecture và Synchronous REST trong hệ thống thông báo & audit",
                    "Khi Khảo thí công bố điểm cho 500 sinh viên trong một kỳ thi, hệ thống cần cập nhật trạng thái khóa điểm, ghi audit log, gửi thông báo trong app và gửi email. Phân tích tác vụ nào cần chạy đồng bộ trong transaction và tác vụ nào nên chuyển sang bất đồng bộ/event-driven.",
                    "Các thao tác mang tính toàn vẹn nghiệp vụ cốt lõi như chuyển trạng thái vé thi sang LOCKED và ghi AuditLog bắt buộc nằm chung một database transaction đồng bộ để bảo đảm tính nguyên tử (all-or-nothing). Ngược lại, gửi email và đẩy thông báo hàng loạt là tác vụ phụ có độ trễ cao, nên tách qua mẫu Transactional Outbox kết hợp Background Worker hoặc Message Broker để xử lý bất đồng bộ có retry, giúp API công bố điểm phản hồi nhanh và không bị lỗi SMTP làm rollback việc khóa điểm.",
                    ["Phân tách rõ core transaction (khóa điểm + AuditLog) và side-effects (email/push)", "Áp dụng mẫu Transactional Outbox tránh mất sự kiện khi crash", "Đảm bảo lỗi kênh gửi thông báo không làm hỏng nghiệp vụ công bố điểm"]),

                // 4 TEXT_WRITING Medium (Evaluate) — Slot 4
                new(13, "TEXT_WRITING", 3, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kiến trúc: Đánh giá đánh đổi giữa các Quality Attributes (Performance, Security, Maintainability)",
                    "Viết bài luận kỹ thuật (150–300 từ) phân tích mối quan hệ đánh đổi (trade-off) giữa Hiệu năng (Performance), Bảo mật (Security) và Khả năng bảo trì (Maintainability) trong một hệ thống thi trực tuyến, kèm ví dụ quyết định kiến trúc cụ thể.",
                    "Trong thiết kế kiến trúc phần mềm, không thể tối ưu cực đại đồng thời mọi thuộc tính chất lượng mà luôn phải cân bằng theo mục tiêu nghiệp vụ. Trong hệ thống thi trực tuyến, việc áp dụng mã hóa đầu cuối, kiểm tra JWT auth_version, ghi AuditLog và khóa giao dịch chặt (Security & Integrity) làm tăng độ trễ xử lý so với truy vấn không kiểm tra. Tương tự, phân tách Clean Architecture nhiều tầng và DTO tăng Maintainability nhưng tạo thêm chi phí ánh xạ bộ nhớ. Quyết định kiến trúc hợp lý là ưu tiên tuyệt đối Security/Integrity ở luồng thi thật và khóa điểm, đồng thời bù đắp Performance bằng indexing chuẩn, AsNoTracking và hàng đợi xử lý bất đồng bộ.",
                    ["Phân tích đúng bản chất đánh đổi giữa các Quality Attributes", "Đưa ví dụ cụ thể từ bài toán thi trực tuyến", "Nêu cách cân bằng bằng chiến lược kiến trúc rõ ràng"],
                    IsWriting: true),
                new(14, "TEXT_WRITING", 5, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kiến trúc: So sánh Composition over Inheritance trong thiết kế hệ thống mở rộng nhiều kiểu bài thi",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá nguyên lý 'Ưu tiên Composition hơn Inheritance' khi thiết kế mô hình 7 kiểu bài thi (vấn đáp đơn, chùm ngữ liệu có audio, tự luận, đóng vai AI...).",
                    "Sử dụng kế thừa sâu (Inheritance) để biểu diễn các tổ hợp tính năng như có/không audio, có/không câu hỏi phụ, có/không notepad sẽ dẫn tới bùng nổ số lượng lớp con (Combinatorial Explosion) và kết dính chặt với lớp cha (Fragile Base Class). Áp dụng Composition bằng cách tách từng năng lực thành các thành phần độc lập (AudioPolicy, TimerPolicy, GradingStrategy, SubItemCorridor) rồi lắp ghép linh hoạt theo Archetype giúp hệ thống dễ mở rộng kiểu bài mới mà không phá vỡ cấu trúc cũ, dễ kiểm thử từng chính sách riêng lẻ và giảm đáng kể mã trùng lặp.",
                    ["Chỉ ra nhược điểm bùng nổ lớp con và Fragile Base Class của kế thừa sâu", "Minh họa cách tách chính sách độc lập theo Composition", "Đánh giá lợi ích khi mở rộng kiểu bài thi mới"],
                    IsWriting: true),
                new(15, "TEXT_WRITING", 2, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kiến trúc: Đánh giá vai trò của Architecture Decision Record (ADR) trong dự án nhóm 4 kỹ sư",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá tầm quan trọng của việc duy trì hồ sơ quyết định kiến trúc (ADR) theo chuẩn MADR và phân tích hậu quả khi đội ngũ bỏ qua bước ghi nhận lý do kiến trúc.",
                    "Architecture Decision Record (ADR) ghi lại bối cảnh, các phương án đã cân nhắc, quyết định cuối cùng và hệ quả đánh đổi của từng lựa chọn kiến trúc quan trọng (như chọn PostgreSQL 16, Desktop Kiosk BYOD hay cơ chế One-Way Lock). Nếu bỏ qua ADR, tri thức kiến trúc chỉ nằm trong đầu từng thành viên; khi dự án kéo dài hoặc đổi người bảo trì, nhóm rất dễ lặp lại tranh luận cũ hoặc vô tình phá vỡ các bất biến an toàn. Duy trì ADR ngắn gọn trong kho mã giúp đồng bộ tư duy toàn nhóm, hỗ trợ review kỹ thuật minh bạch và phục vụ tốt cho việc bảo vệ đồ án.",
                    ["Nêu đúng cấu trúc ADR (Context, Options, Decision, Consequences)", "Phân tích rủi ro mất ngữ cảnh kiến trúc khi làm việc nhóm", "Khẳng định giá trị dài hạn trong bảo trì và bảo vệ kỹ thuật"],
                    IsWriting: true),
                new(16, "TEXT_WRITING", 6, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kiến trúc: Đánh giá hiệu quả và rủi ro khi dùng công cụ AI hỗ trợ thiết kế UML và review kiến trúc",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá cả lợi ích lẫn rủi ro khi kỹ sư phần mềm sử dụng công cụ AI (LLM, PlantUML) để sinh sơ đồ thiết kế và rà soát kiến trúc, đồng thời đề xuất quy trình kiểm soát chất lượng.",
                    "Công cụ AI hỗ trợ tăng tốc đáng kể việc phác thảo sơ đồ PlantUML, đề xuất mẫu thiết kế và phát hiện nhanh một số mùi mã (code smell) lặp lại. Tuy nhiên AI dễ sinh thiết kế thừa thãi (over-engineering), bỏ sót ràng buộc nghiệp vụ ngầm định hoặc bịa đặt mối quan hệ không khớp lược đồ cơ sở dữ liệu thực tế. Do đó kỹ sư phần mềm bắt buộc giữ vai trò quyết định cuối cùng: cung cấp ngữ cảnh/ràng buộc chuẩn xác, đối chiếu chéo sơ đồ AI sinh ra với yêu cầu SRS và khóa ranh giới kiến trúc bằng bài kiểm thử tự động như NetArchTest.",
                    ["Cân bằng phân tích lợi ích tăng tốc và rủi ro hallucination/over-engineering", "Khẳng định vai trò kiểm định của kỹ sư phần mềm", "Đề xuất biện pháp kiểm chứng đối chiếu với SRS và architecture test"],
                    IsWriting: true)
            ]),

        new(
            CourseNumber: 3,
            CourseCode: "SWR302",
            OfficialBlueprintId: StructureSwr302SeV1Id,
            BlueprintName: "Khung đề thi vấn đáp chính thức SWR302 (Chuẩn SE — 2 Phần · 4 Câu)",
            Section1Title: "Lý thuyết nền tảng Kỹ nghệ Yêu cầu (Requirements Engineering)",
            Section1Description: "Sinh viên trình bày các khái niệm cốt lõi về phân loại yêu cầu, kỹ thuật khai thác, mô hình hóa và kiểm định SRS.",
            Section2Title: "Phân tích tình huống nghiệp vụ & Viết đặc tả yêu cầu",
            Section2Description: "Sinh viên xử lý mâu thuẫn yêu cầu, quản lý thay đổi (có phản biện) và viết đặc tả User Story / Acceptance Criteria chuẩn.",
            QuestionTypes:
            [
                new("STANDARD", "Vấn đáp chuẩn", "Câu hỏi vấn đáp chuẩn mặc định của môn học.", 1, QuestionArchetype.OralStandard),
                new("THEORY", "Lý thuyết đặc tả yêu cầu (SRS & Use Case)", "Kiểm tra phân loại yêu cầu FR/NFR, elicitation, validation và SRS IEEE 830/29148.", 2, QuestionArchetype.OralStandard),
                new("SCENARIO", "Phân tích tình huống & Khai thác yêu cầu", "Giải quyết mâu thuẫn stakeholder, quản lý thay đổi và truy vết yêu cầu thực tế.", 3, QuestionArchetype.OralStandard),
                new("CASE_MULTI_ORAL", "Hồ sơ nghiệp vụ & Đa câu hỏi vấn đáp", "Đọc hồ sơ nghiệp vụ/đặc tả khách hàng và trả lời chuỗi câu hỏi vấn đáp.", 4, QuestionArchetype.StimulusMultiOral),
                new("TEXT_WRITING", "Viết đặc tả yêu cầu & User Story (Tự luận)", "Viết User Story, Acceptance Criteria, Business Rules hoặc đánh giá tài liệu SRS.", 5, QuestionArchetype.TextWriting)
            ],
            Questions:
            [
                // 4 THEORY Easy (Understand) — Slot 1
                new(1, "THEORY", 0, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Phân biệt Functional Requirements (FR) và Non-Functional Requirements (NFR)",
                    "Trình bày sự khác biệt giữa Yêu cầu chức năng (FR) và Yêu cầu phi chức năng (NFR), đồng thời nêu 2 ví dụ đo lường được cho NFR trong hệ thống thi vấn đáp.",
                    "Yêu cầu chức năng (FR) mô tả hành vi cụ thể hệ thống phải làm (như sinh viên nộp bài ghi âm, giảng viên duyệt câu hỏi). Yêu cầu phi chức năng (NFR) quy định thuộc tính chất lượng và ràng buộc vận hành của hệ thống như hiệu năng, bảo mật, độ sẵn sàng, khả năng sử dụng. Ví dụ NFR đo lường được: API nộp bài phản hồi p95 dưới 100ms khi 120 thí sinh nộp đồng thời; toàn bộ tệp âm thanh thi thật lưu private với Presigned URL hết hạn sau 5 phút.",
                    ["Phân biệt chính xác FR (làm gì) và NFR (tốt như thế nào/ràng buộc)", "Nêu được ít nhất 2 ví dụ NFR có chỉ số định lượng rõ ràng", "Tránh viết NFR mơ hồ kiểu 'hệ thống chạy nhanh, bảo mật tốt'"]),
                new(2, "THEORY", 1, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "So sánh 4 kỹ thuật khai thác yêu cầu (Interview, Workshop, Observation, Prototyping)",
                    "Trình bày ưu điểm và tình huống áp dụng phù hợp cho 4 kỹ thuật khai thác yêu cầu: Phỏng vấn (Interview), Hội thảo (Workshop), Quan sát thực địa (Observation) và Nguyên mẫu (Prototyping).",
                    "Interview phù hợp để đào sâu nhu cầu cá nhân của stakeholder chủ chốt như Trưởng bộ môn hoặc Khảo thí. Workshop hiệu quả khi cần nhiều bên liên quan cùng thống nhất quy trình và giải quyết xung đột nhanh. Observation giúp phát hiện các thao tác ngầm (tacit knowledge) mà người dùng hay quên kể khi phỏng vấn. Prototyping đặc biệt hữu ích khi yêu cầu giao diện còn mơ hồ, giúp khách hàng nhìn thấy và phản hồi sớm trước khi lập trình.",
                    ["Nêu rõ điểm mạnh và bối cảnh dùng của cả 4 kỹ thuật", "Nhấn mạnh Observation phát hiện tri thức ngầm", "Nêu vai trò giảm rủi ro hiểu nhầm của Prototyping"]),
                new(3, "THEORY", 3, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Tiêu chí đánh giá chất lượng một yêu cầu phần mềm tốt theo chuẩn IEEE 29148",
                    "Trình bày các đặc tính quan trọng của một yêu cầu tốt (Unambiguous, Complete, Verifiable, Consistent, Traceable) và giải thích tại sao tính Verifiable lại tối quan trọng.",
                    "Một yêu cầu tốt phải không mơ hồ (mọi người đọc hiểu đúng một nghĩa), đầy đủ điều kiện biên, nhất quán không mâu thuẫn với yêu cầu khác, có thể truy vết hai chiều (Traceable) và có thể kiểm chứng được (Verifiable). Tính Verifiable là tối quan trọng vì nếu không có tiêu chí định lượng rõ ràng thì đội QA không thể viết test case xác định sản phẩm đã đạt chuẩn bàn giao hay chưa.",
                    ["Liệt kê và giải thích đúng các tiêu chí chất lượng yêu cầu", "Làm rõ ý nghĩa thực tiễn của tính Verifiable đối với QA", "Nêu ví dụ chuyển câu mơ hồ thành yêu cầu kiểm chứng được"]),
                new(4, "THEORY", 4, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Cấu trúc chuẩn của một Use Case Specification và phân biệt <<include>> với <<extend>>",
                    "Trình bày các thành phần cốt lõi của một bản đặc tả Use Case và phân biệt chính xác quan hệ <<include>> với <<extend>> trong Use Case Diagram.",
                    "Một bản đặc tả Use Case gồm Actor, Preconditions, Postconditions, Trigger, Main Success Scenario (luồng chính), Alternative/Exception Flows (luồng phụ/ngoại lệ) và Business Rules liên quan. Quan hệ <<include>> biểu diễn hành vi bắt buộc luôn được thực thi như một phần tái sử dụng của Use Case gốc (mũi tên hướng từ gốc sang bị bao gồm), còn <<extend>> biểu diễn hành vi tùy chọn chỉ xảy ra tại điểm mở rộng khi thỏa điều kiện (mũi tên hướng từ phần mở rộng ngược về gốc).",
                    ["Nêu đủ thành phần chính của Use Case Specification", "Phân biệt đúng tính bắt buộc của <<include>> và tùy chọn của <<extend>>", "Chỉ đúng chiều mũi tên của hai quan hệ"]),

                // 4 THEORY Medium (Apply) — Slot 2
                new(5, "THEORY", 2, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Phân biệt Requirements Verification và Requirements Validation kèm kỹ thuật áp dụng",
                    "Phân biệt Requirements Verification và Requirements Validation; trình bày cách tổ chức một buổi Requirements Review/Inspection hiệu quả để phát hiện lỗi ngay từ giai đoạn đặc tả.",
                    "Verification kiểm tra tài liệu yêu cầu có tuân thủ chuẩn viết, đầy đủ cấu trúc và nhất quán nội bộ hay không ('build the spec right'), còn Validation xác nhận yêu cầu đó có thực sự giải quyết đúng bài toán kinh doanh và kỳ vọng của khách hàng hay không ('build the right spec'). Khi tổ chức Inspection, cần có checklist chuẩn, phân vai rõ (Moderator, Author, Reviewer đại diện BA/Dev/QA/Stakeholder), gửi tài liệu đọc trước và ghi nhận lỗi để xử lý dứt điểm thay vì tranh luận giải pháp code.",
                    ["Phân biệt chính xác Verification và Validation", "Nêu rõ vai trò các bên trong buổi Inspection/Walkthrough", "Áp dụng checklist phát hiện thiếu sót, mơ hồ và mâu thuẫn"]),
                new(6, "THEORY", 8, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Xây dựng Requirements Traceability Matrix (RTM) và ứng dụng trong phân tích tác động thay đổi",
                    "Giải thích cấu trúc Ma trận truy vết yêu cầu (RTM — Forward & Backward Traceability) và cách dùng RTM để đánh giá tác động (Impact Analysis) khi khách hàng đổi một Business Rule.",
                    "RTM liên kết mã định danh duy nhất của từng yêu cầu (ví dụ BR-04, FR-12) theo hai chiều: truy vết ngược về nguồn gốc mục tiêu nghiệp vụ/stakeholder (Backward) và truy vết xuôi tới thiết kế kiến trúc, bảng CSDL, module mã nguồn và bộ Test Case (Forward). Khi một Business Rule thay đổi, BA và Tech Lead tra RTM để liệt kê đầy đủ màn hình, API, bảng DB và test case bị ảnh hưởng, từ đó ước lượng chính xác effort và rủi ro trước khi phê duyệt thay đổi.",
                    ["Giải thích đúng Forward và Backward Traceability", "Chỉ rõ các liên kết từ BR/FR tới Design, Code và Test Case", "Minh họa cách dùng RTM cho Change Impact Analysis"]),
                new(7, "THEORY", 7, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Phân biệt Throwaway Prototyping và Evolutionary Prototyping trong quản lý rủi ro yêu cầu",
                    "So sánh mô hình Nguyên mẫu bỏ đi (Throwaway Prototype) và Nguyên mẫu tiến hóa (Evolutionary Prototype), nêu rủi ro phổ biến khi nhầm lẫn mục đích giữa hai loại.",
                    "Throwaway Prototype được dựng rất nhanh (wireframe/mockup tương tác) chỉ nhằm làm rõ yêu cầu mơ hồ và xác thực UX với khách hàng rồi bỏ đi để thiết kế mã sản phẩm chuẩn chỉnh. Evolutionary Prototype được xây dựng từng bước trên kiến trúc thật để phát triển dần thành hệ thống bàn giao cuối cùng. Rủi ro lớn nhất là khách hàng thấy Throwaway Prototype chạy đẹp liền ép đội dự án lấy mã nháp đó đưa lên production, gây nợ kỹ thuật nghiêm trọng và lỗ hổng bảo mật.",
                    ["So sánh đúng mục đích và vòng đời của hai loại Prototype", "Chỉ rõ rủi ro ép dùng mã nháp Throwaway lên production", "Nêu cách truyền thông kỳ vọng rõ với khách hàng trước khi demo"]),
                new(8, "THEORY", 4, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Phối hợp Context Diagram, Activity Diagram và State Transition Diagram khi phân tích nghiệp vụ",
                    "Khi phân tích một hệ thống thi vấn đáp có 6 vai trò người dùng, làm thế nào kết hợp Context Diagram, Activity Diagram và State Diagram để đặc tả đầy đủ mà không trùng lặp?",
                    "Context Diagram đặt ở mức cao nhất để khóa ranh giới hệ thống (System Boundary), xác định toàn bộ 6 tác nhân ngoài cùng các luồng dữ liệu vào/ra cốt lõi. Activity Diagram dùng để mô tả quy trình nghiệp vụ đa vai trò theo làn bơi (Swimlane), như quy trình 5 bước từ Khảo thí tạo kỳ thi đến TBM bàn giao đề và mở ca thi. State Transition Diagram tập trung mô tả vòng đời trạng thái và điều kiện chuyển đổi của một thực thể trọng yếu như Vé thi hoặc Đơn phúc khảo.",
                    ["Context Diagram khóa ranh giới hệ thống và luồng vào/ra", "Activity Diagram (Swimlane) mô tả phối hợp đa vai trò", "State Diagram khóa vòng đời trạng thái và điều kiện chuyển"]),

                // 4 SCENARIO Hard (Analyze) — Slot 3
                new(9, "SCENARIO", 2, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Giải quyết xung đột yêu cầu gay gắt giữa Phòng Khảo thí và Trưởng Bộ môn",
                    "Trong buổi họp yêu cầu, Phòng Khảo thí muốn tự chỉnh cấu hình câu hỏi phụ (Follow-up) và bỏ bước Trưởng Bộ môn duyệt đề cho nhanh, nhưng Trưởng Bộ môn phản đối vì vi phạm chuẩn học thuật. Với vai trò BA, bạn phân tích và tháo gỡ xung đột này như thế nào?",
                    "Cần tách biệt mục tiêu thật (underlying goal) khỏi lập trường bề mặt: Khảo thí cần tốc độ chuẩn bị ca thi đúng tiến độ, còn TBM cần đảm bảo chất lượng học thuật và tính công bằng đề thi. BA lập ma trận phân tách trách nhiệm (RACI) rõ ràng: TBM sở hữu toàn quyền học thuật (Khung đề, Follow-up, duyệt đề vào Ngân hàng Bộ Đề tái sử dụng đa kỳ), còn Khảo thí chỉ vận hành 5 bước tổ chức thi và chọn nhanh bộ đề đã bàn giao từ kho sẵn có. Nhờ có kho bộ đề chuẩn bị trước, Khảo thí vẫn nhanh mà không phải cắt bỏ bước kiểm định học thuật.",
                    ["Khai thác đúng mục tiêu gốc của cả hai stakeholder", "Phân tách rạch ròi quyền học thuật (TBM) và quyền vận hành (Khảo thí)", "Đề xuất giải pháp win-win bằng Ngân hàng Bộ Đề chuẩn bị trước"]),
                new(10, "SCENARIO", 8, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Xử lý Scope Creep khi khách hàng đột ngột yêu cầu thêm tính năng lớn sát ngày bàn giao",
                    "Chỉ còn 2 tuần trước khi nghiệm thu giai đoạn 1, khách hàng gửi email yêu cầu bổ sung tính năng AI Roleplay hội thoại nhiều lượt vào luôn đợt bàn giao này mà không đổi deadline. Hãy trình bày quy trình quản lý thay đổi (Change Control Process) chuyên nghiệp.",
                    "Không tự ý nhận lời cũng không từ chối cảm tính; BA tiếp nhận yêu cầu vào Change Request (CR) chính thức, dùng RTM và phối hợp Tech Lead/QA thực hiện Impact Analysis (ảnh hưởng kiến trúc, CSDL, chi phí LLM, thời gian phát triển và kiểm thử hồi quy). Sau đó trình Change Control Board / khách hàng các phương án rõ ràng theo tam giác Phạm vi – Thời gian – Chất lượng: (1) Đưa AI Roleplay sang Wave/Release kế tiếp giữ nguyên deadline đợt 1; (2) Dời deadline nếu bắt buộc đưa vào đợt 1; hoặc (3) Cắt giảm một tính năng ưu tiên thấp hơn tương đương effort.",
                    ["Lập Change Request chính thức và thực hiện Impact Analysis định lượng", "Trình các phương án đánh đổi rõ ràng theo Phạm vi – Thời gian – Chất lượng", "Bảo vệ chất lượng kiểm thử và tránh Scope Creep làm vỡ release"]),
                new(11, "SCENARIO", 3, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Phát hiện và sửa lỗi một đoạn đặc tả SRS mơ hồ về chống gian lận phòng thi",
                    "Tài liệu SRS ghi: 'Hệ thống phải phát hiện sinh viên gian lận ngay lập tức và tự động hủy bài thi một cách thông minh.' Hãy chỉ ra các lỗi chất lượng yêu cầu trong câu trên và viết lại thành bộ yêu cầu chuẩn xác, kiểm chứng được.",
                    "Câu đặc tả vi phạm đồng thời các tiêu chí Unambiguous, Verifiable và Complete: không định nghĩa thế nào là 'gian lận', không có ngưỡng kích hoạt cụ thể, 'ngay lập tức' thiếu SLA định lượng, và 'tự động hủy bài' tiềm ẩn rủi ro khóa nhầm oan thí sinh khi gặp lỗi mạng/hệ điều hành. Cần viết lại thành các yêu cầu nguyên tử có ngưỡng rõ ràng: ví dụ khi ứng dụng Desktop Kiosk mất tiêu điểm (blur) vượt quá 3 lần trong ca thi, hệ thống ghi log kèm thời điểm vào exam_anti_cheat_logs trong <= 2 giây, chuyển trạng thái khóa tạm thời và gửi cảnh báo thời gian thực tới Giám thị/Khảo thí để xác minh.",
                    ["Chỉ ra đủ các từ mơ hồ không kiểm chứng được", "Phân tích rủi ro nghiệp vụ của việc tự động hủy bài không có kiểm duyệt", "Viết lại thành yêu cầu nguyên tử có ngưỡng số liệu và quy trình xử lý rõ"]),
                new(12, "SCENARIO", 1, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Ưu tiên hóa Backlog yêu cầu bằng kỹ thuật MoSCoW kết hợp Value vs Risk",
                    "Dự án có 25 tính năng từ 6 nhóm người dùng nhưng thời gian học kỳ chỉ đủ triển khai 14 tính năng ở phiên bản MVP. Trình bày cách áp dụng kỹ thuật MoSCoW và ma trận Value–Risk để chốt phạm vi MVP thuyết phục được mọi bên.",
                    "Tổ chức buổi ưu tiên hóa cùng đại diện các bên liên quan, phân nhóm toàn bộ 25 tính năng vào Must-have (xương sống bắt buộc để quy trình thi vận hành end-to-end không thể thiếu), Should-have (quan trọng nhưng có cách thay thế tạm), Could-have (tối ưu trải nghiệm nếu dư thời gian) và Won't-have this time (để đợt sau). Kết hợp đánh giá Value–Risk: ưu tiên làm sớm các hạng mục High Value & High Risk (như khóa 1 thiết bị Kiosk, Persist-First chấm bài, One-Way Lock) để triệt tiêu rủi ro kỹ thuật ngay từ đầu dự án.",
                    ["Áp dụng đúng 4 mức phân loại MoSCoW có tiêu chí rõ ràng", "Kết hợp ma trận Value–Risk để xử lý rủi ro kỹ thuật sớm", "Ghi nhận minh bạch phần Won't-have tránh hiểu nhầm phạm vi"]),

                // 4 TEXT_WRITING Medium (Evaluate) — Slot 4
                new(13, "TEXT_WRITING", 3, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận đặc tả: Viết User Story chuẩn INVEST kèm Acceptance Criteria (Given–When–Then) cho chức năng Phúc khảo điểm",
                    "Viết đặc tả ngắn (150–300 từ) gồm 1 User Story đạt chuẩn INVEST và tối thiểu 3 Acceptance Criteria theo cấu trúc Given–When–Then (gồm cả happy path và edge case) cho chức năng Sinh viên nộp đơn phúc khảo điểm thi thật.",
                    "User Story: Là một Sinh viên đã có điểm thi chính thức được công bố, tôi muốn gửi đơn phúc khảo trong thời hạn quy định kèm lý do cụ thể, để Phòng Khảo thí phân công giảng viên độc lập chấm lại và đảm bảo quyền lợi đánh giá công bằng. Tiêu chí chấp nhận: (1) Given điểm kỳ thi đã ở trạng thái PUBLISHED và còn trong hạn 3 ngày kể từ thời điểm công bố, When sinh viên nhập lý do hợp lệ (>= 20 ký tự) và bấm gửi phúc khảo, Then hệ thống tạo bản ghi AppealRequest trạng thái SUBMITTED_TO_EXAM_OFFICE và gửi thông báo tới Khảo thí cùng Trưởng Bộ môn. (2) Given đã quá 3 ngày kể từ khi công bố điểm, When sinh viên mở màn hình kết quả, Then nút nộp phúc khảo bị vô hiệu hóa và API trả HTTP 409/422. (3) Given sinh viên đã nộp đơn phúc khảo cho vé thi đó, When gửi yêu cầu trùng lặp, Then hệ thống từ chối bằng HTTP 409.",
                    ["User Story đúng chuẩn Role – Goal – Benefit và đạt INVEST", "Có đủ Given–When–Then cho cả luồng chính và ca biên quá hạn/trùng lặp", "Rõ ràng, kiểm chứng được trực tiếp thành test case"],
                    IsWriting: true),
                new(14, "TEXT_WRITING", 6, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận đặc tả: Đánh giá nguyên tắc viết Business Rules tách biệt khỏi quy trình giao diện UI",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá lợi ích của việc quản lý tập trung Danh mục Quy tắc nghiệp vụ (Business Rules Catalog) tách biệt khỏi mô tả màn hình UI trong tài liệu SRS.",
                    "Quy tắc nghiệp vụ (Business Rules) như 'tổng điểm rubric phải bằng chính xác 10.0', 'giảng viên chấm lại phúc khảo phải khác giám khảo chấm lần đầu' hay 'chặn xóa CLO đang được câu hỏi tham chiếu' thường được tái sử dụng ở nhiều màn hình và API khác nhau. Nếu nhúng rải rác quy tắc vào mô tả từng nút bấm giao diện, khi chính sách nhà trường thay đổi sẽ rất dễ sửa sót gây mâu thuẫn giữa các luồng. Quản lý tập trung thành Business Rules Catalog có mã định danh riêng (BR-01, BR-02...) và chỉ tham chiếu mã đó từ Use Case giúp tài liệu ngắn gọn, nhất quán, dễ kiểm tra phủ test và hỗ trợ lập trình viên hiện thực đúng ở tầng Domain/Backend thay vì chỉ chặn sơ sài trên UI.",
                    ["Chỉ rõ tác hại khi nhúng rải rác Business Rules vào mô tả UI", "Nêu lợi ích tái sử dụng, đồng bộ và dễ cập nhật của BR Catalog", "Liên hệ việc thực thi BR nhất quán ở Backend và kiểm thử"],
                    IsWriting: true),
                new(15, "TEXT_WRITING", 5, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận đặc tả: So sánh đặc tả truyền thống (SRS/Use Case) và đặc tả Agile (User Story/BDD)",
                    "Viết bài luận kỹ thuật (150–300 từ) so sánh ưu/nhược điểm giữa đặc tả truyền thống bằng SRS/Use Case chi tiết và đặc tả Agile bằng User Story/BDD, từ đó đề xuất cách kết hợp thực dụng cho đồ án SEP490.",
                    "Đặc tả truyền thống bằng SRS và Use Case cung cấp cái nhìn toàn cảnh, khóa chặt ràng buộc dữ liệu, phân quyền và yêu cầu phi chức năng nên rất phù hợp cho các hệ thống có tính pháp lý cao như khảo thí đại học; tuy nhiên tài liệu dài dễ bị lỗi thời nếu không cập nhật thường xuyên. Ngược lại, User Story kèm kịch bản BDD (Given–When–Then) nhẹ gọn, thúc đẩy giao tiếp liên tục và chuyển thẳng thành bài test tự động nhưng dễ thiếu góc nhìn tổng thể về kiến trúc và tích hợp. Với đồ án SEP490, cách kết hợp tối ưu là dùng SRS gọn nhẹ khóa rõ Actors, Business Rules, ERD 3NF và API Contract, kết hợp Acceptance Criteria dạng Given–When–Then cho từng Sprint để Dev và QA nghiệm thu chính xác.",
                    ["So sánh khách quan ưu/nhược điểm của cả hai phương pháp", "Nhấn mạnh tính phù hợp với bài toán khảo thí có ràng buộc chặt", "Đề xuất phương pháp lai thực dụng cho dự án SEP490"],
                    IsWriting: true),
                new(16, "TEXT_WRITING", 2, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận đặc tả: Đánh giá tầm quan trọng của đặc tả NFR bảo mật & hiệu năng ngay từ pha Phân tích",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá hệ quả nếu đội dự án chỉ tập trung viết Yêu cầu chức năng (FR) mà bỏ sót Yêu cầu phi chức năng (NFR) cho đến sát ngày triển khai production.",
                    "Bỏ sót Yêu cầu phi chức năng (NFR) trong pha phân tích là nguyên nhân hàng đầu khiến phần mềm chạy đúng chức năng trên máy cá nhân nhưng sập khi triển khai thực tế. Các quyết định kiến trúc lõi như cơ chế khóa đồng thời cho 120 thí sinh, giới hạn dung lượng tệp audio, chính sách cô lập quyền 6 vai trò RBAC hay lưu trữ private R2 đều bắt nguồn trực tiếp từ NFR và cực kỳ tốn kém nếu phải đập đi xây lại ở cuối dự án. Do đó BA cần lượng hóa NFR ngay từ đầu (độ trễ p95, số người dùng đồng thời, chuẩn bảo mật RFC 7807, RPO/RTO sao lưu) để kiến trúc sư thiết kế đúng ngay từ Sprint 1 và QA đưa vào tiêu chí nghiệm thu.",
                    ["Phân tích hệ quả tốn kém khi phát hiện thiếu NFR muộn", "Khẳng định NFR là đầu vào trực tiếp dẫn dắt kiến trúc hệ thống", "Nêu các chỉ số NFR định lượng cần khóa ngay từ đầu"],
                    IsWriting: true)
            ]),

        new(
            CourseNumber: 4,
            CourseCode: "SWT301",
            OfficialBlueprintId: StructureSwt301SeV1Id,
            BlueprintName: "Khung đề thi vấn đáp chính thức SWT301 (Chuẩn SE — 2 Phần · 4 Câu)",
            Section1Title: "Lý thuyết nền tảng Kiểm thử phần mềm (ISTQB & Kỹ thuật thiết kế)",
            Section1Description: "Sinh viên trình bày chuẩn xác các cấp độ kiểm thử, kiểm thử tĩnh/động và kỹ thuật hộp đen/hộp trắng.",
            Section2Title: "Phân tích chiến lược kiểm thử & Thiết kế Test Case / Báo cáo lỗi",
            Section2Description: "Sinh viên xử lý bài toán rủi ro chất lượng, chiến lược test thực tế (có phản biện) và thiết kế bộ test case chuẩn.",
            QuestionTypes:
            [
                new("STANDARD", "Vấn đáp chuẩn", "Câu hỏi vấn đáp chuẩn mặc định của môn học.", 1, QuestionArchetype.OralStandard),
                new("THEORY", "Lý thuyết kiểm thử phần mềm", "Kiểm tra các cấp độ kiểm thử, kỹ thuật hộp đen/hộp trắng và quy trình QA.", 2, QuestionArchetype.OralStandard),
                new("SCENARIO", "Phân tích lỗi & Chiến lược kiểm thử", "Đánh giá rủi ro, lập chiến lược kiểm thử và phân tích nguyên nhân gốc lỗi thực tế.", 3, QuestionArchetype.OralStandard),
                new("CASE_MULTI_ORAL", "Tình huống kiểm thử & Đa câu hỏi vấn đáp", "Đọc mô tả tính năng/log lỗi và trả lời chuỗi câu hỏi kiểm thử vấn đáp.", 4, QuestionArchetype.StimulusMultiOral),
                new("TEXT_WRITING", "Thiết kế Test Case & Báo cáo lỗi (Tự luận)", "Viết bộ Test Case biên, Decision Table hoặc Bug Report chuẩn.", 5, QuestionArchetype.TextWriting)
            ],
            Questions:
            [
                // 4 THEORY Easy (Understand) — Slot 1
                new(1, "THEORY", 0, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Phân biệt Error (Mistake), Defect (Fault/Bug) và Failure theo chuẩn ISTQB",
                    "Giải thích chuỗi nhân quả giữa Error, Defect và Failure theo chuẩn ISTQB, kèm một ví dụ cụ thể trong hệ thống chấm điểm thi vấn đáp.",
                    "Error (Mistake) là hành động sai sót của con người trong quá trình phân tích hoặc lập trình (ví dụ lập trình viên dùng kiểu float thay vì decimal khi cộng điểm). Error tạo ra Defect (Fault/Bug) nằm trong mã nguồn hoặc tài liệu. Khi hệ thống thực thi đi qua đoạn mã chứa Defect đó và cho ra kết quả sai lệch so với đặc tả (ví dụ tổng điểm 3 câu đúng hết lại hiện 9.99 thay vì 10.00), hiện tượng quan sát được đó gọi là Failure.",
                    ["Phân biệt chính xác Error (con người), Defect (trong mã/tài liệu), Failure (khi chạy)", "Giải thích đúng mối quan hệ nhân quả", "Đưa ra ví dụ thực tế rõ ràng và chuẩn xác"]),
                new(2, "THEORY", 1, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Phân biệt 4 cấp độ kiểm thử: Unit, Integration, System và Acceptance Testing",
                    "Trình bày mục tiêu, đối tượng kiểm thử và người chịu trách nhiệm chính của 4 cấp độ kiểm thử: Unit Testing, Integration Testing, System Testing và Acceptance Testing (UAT).",
                    "Unit Testing kiểm tra từng hàm/lớp độc lập ở mức nhỏ nhất, thường do lập trình viên viết bằng xUnit/Vitest với tốc độ rất nhanh. Integration Testing kiểm tra giao tiếp giữa các module hoặc với cơ sở dữ liệu/API thật (như PostgreSQL 16). System Testing kiểm tra toàn bộ hệ thống end-to-end đối chiếu với SRS cả FR và NFR, do đội QA thực hiện. Acceptance Testing (UAT) xác nhận hệ thống sẵn sàng vận hành trong môi trường nghiệp vụ thật, do khách hàng hoặc đại diện người dùng thực hiện.",
                    ["Phân biệt rõ mục tiêu và phạm vi của cả 4 cấp độ", "Chỉ đúng vai trò chịu trách nhiệm chính từng cấp", "Liên hệ được vị trí trong kim tự tháp kiểm thử"]),
                new(3, "THEORY", 2, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Phân biệt Kiểm thử tĩnh (Static Testing) và Kiểm thử động (Dynamic Testing)",
                    "So sánh Static Testing và Dynamic Testing về thời điểm thực hiện, cơ chế phát hiện lỗi và giải thích vì sao Static Testing giúp tiết kiệm chi phí dự án.",
                    "Static Testing kiểm tra sản phẩm công việc (SRS, thiết kế, mã nguồn) mà không cần chạy chương trình, thông qua review/inspection và công cụ phân tích tĩnh như ESLint, TypeScript compiler hay SonarQube — giúp phát hiện trực tiếp Defect ngay từ sớm. Dynamic Testing yêu cầu thực thi phần mềm với dữ liệu đầu vào để quan sát Failure. Áp dụng Static Testing sớm giảm chi phí sửa lỗi gấp nhiều lần vì ngăn lỗi lan từ đặc tả sang mã nguồn và production.",
                    ["Static Testing không chạy code (review + static analysis) và tìm trực tiếp Defect", "Dynamic Testing chạy code và quan sát Failure", "Giải thích hiệu quả tiết kiệm chi phí khi phát hiện lỗi sớm"]),
                new(4, "THEORY", 0, QuestionDifficulty.Easy, BloomLevel.Understand,
                    "Ý nghĩa của 7 nguyên lý kiểm thử phần mềm theo ISTQB (nhấn mạnh Exhaustive Testing & Pesticide Paradox)",
                    "Giải thích 2 nguyên lý quan trọng trong 7 nguyên lý ISTQB: 'Exhaustive testing is impossible' và 'Pesticide paradox', kèm cách ứng dụng thực tế vào kế hoạch kiểm thử.",
                    "'Exhaustive testing is impossible' khẳng định không thể kiểm thử mọi tổ hợp đầu vào và điều kiện có thể (trừ trường hợp cực nhỏ), nên đội QA phải dùng phân tích rủi ro và kỹ thuật phân vùng tương đương/giá trị biên để tập trung nguồn lực tối ưu. 'Pesticide paradox' chỉ ra rằng nếu chạy đi chạy lại mãi một bộ test case cũ thì về sau sẽ không phát hiện được lỗi mới; do đó cần thường xuyên rà soát, cập nhật test case và kết hợp kiểm thử khám phá (Exploratory Testing).",
                    ["Giải thích đúng ý nghĩa Exhaustive testing và cách xử lý bằng Risk-based/EP/BVA", "Giải thích đúng Pesticide paradox và nhu cầu cập nhật bộ test", "Nêu cách áp dụng thực tiễn vào quy trình kiểm thử dự án"]),

                // 4 THEORY Medium (Apply) — Slot 2
                new(5, "THEORY", 3, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Áp dụng Phân vùng tương đương (EP) và Phân tích giá trị biên (BVA) cho ô Thời lượng Phần thi (1–180 phút)",
                    "Áp dụng kỹ thuật Equivalence Partitioning (EP) và 2-value Boundary Value Analysis (BVA) để thiết kế tập dữ liệu đầu vào kiểm thử ô 'Thời lượng Phần thi' nhận số nguyên hợp lệ từ 1 đến 180 phút.",
                    "Theo Phân vùng tương đương (EP), ta chia thành 3 phân vùng: không hợp lệ nhỏ hơn biên (< 1), hợp lệ [1..180], và không hợp lệ lớn hơn biên (> 180), bổ sung thêm phân vùng sai kiểu dữ liệu (rỗng, số thập phân 10.5, chữ cái). Theo phân tích giá trị biên 2 giá trị (2-value BVA), các giá trị bắt buộc kiểm thử là: 0 (ngay dưới biên dưới), 1 (biên dưới hợp lệ), 180 (biên trên hợp lệ), và 181 (ngay trên biên trên), giúp bắt triệt để lỗi off-by-one (< thay vì <=).",
                    ["Xác định đúng 1 phân vùng hợp lệ và 2+ phân vùng không hợp lệ", "Liệt kê đúng 4 giá trị biên 2-value BVA: 0, 1, 180, 181", "Bổ sung ca biên kiểu dữ liệu (rỗng, thập phân, ký tự)"]),
                new(6, "THEORY", 3, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Phân biệt Statement Coverage và Branch (Decision) Coverage trong kiểm thử hộp trắng",
                    "So sánh độ phủ câu lệnh (Statement Coverage) và độ phủ nhánh (Branch/Decision Coverage); chứng minh bằng ví dụ ngắn tại sao 100% Statement Coverage chưa đảm bảo 100% Branch Coverage.",
                    "Statement Coverage đo tỷ lệ câu lệnh thực thi được chạy ít nhất một lần, còn Branch Coverage đo tỷ lệ các kết quả Đúng/Sai của mọi biểu thức điều kiện rẽ nhánh. Xét đoạn mã 'if (score >= 5) status = Pass;' không có nhánh else: chỉ cần 1 test case score = 6 là đạt 100% Statement Coverage, nhưng nhánh điều kiện Sai (score < 5) hoàn toàn chưa được kiểm thử nên Branch Coverage mới đạt 50%. Vì vậy 100% Branch Coverage bao hàm 100% Statement Coverage và phát hiện lỗi thiếu nhánh tốt hơn.",
                    ["Định nghĩa chuẩn Statement Coverage và Branch Coverage", "Đưa ví dụ if không có else chứng minh 100% Statement ≠ 100% Branch", "Khẳng định 100% Branch Coverage mạnh hơn và bao hàm Statement Coverage"]),
                new(7, "THEORY", 3, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Áp dụng Decision Table Testing cho quy tắc sinh viên vào thi ca thi thật Kiosk",
                    "Sinh viên chỉ được bắt đầu thi trên Desktop Kiosk khi thỏa đồng thời 3 điều kiện: (1) Ca thi đã mở (IN_PROGRESS & published), (2) Vé thi chưa bị khóa, (3) Phiên bản Kiosk đạt chuẩn (không bị 426). Trình bày cách xây dựng Decision Table gọn và đầy đủ.",
                    "Với 3 điều kiện nhị phân (True/False), bảng quyết định đầy đủ có 2^3 = 8 cột quy tắc, trong đó chỉ duy nhất 1 cột (T, T, T) cho kết quả cho phép vào thi (HTTP 200). 7 cột còn lại trả về lỗi tương ứng theo thứ tự ưu tiên kiểm tra (ví dụ Kiosk bản cũ trả 426 trước, vé khóa trả 403/409, ca chưa mở trả 403/409). Có thể rút gọn (collapsed decision table) bằng ký hiệu '-' (don't care) cho các nhánh đã bị chặn sớm ở điều kiện ưu tiên cao hơn, đảm bảo vừa phủ đủ tổ hợp logic vừa tránh test case dư thừa.",
                    ["Xác định đúng 3 điều kiện và số tổ hợp 2^3 = 8", "Chỉ rõ duy nhất 1 nhánh hợp lệ và các mã lỗi cho nhánh từ chối", "Biết cách rút gọn Decision Table hợp lý bằng don't care"]),
                new(8, "THEORY", 1, QuestionDifficulty.Medium, BloomLevel.Apply,
                    "Phân biệt Confirmation Testing (Re-testing) và Regression Testing sau khi sửa bug",
                    "Sau khi lập trình viên sửa lỗi không trừ lượt nghe Audio trên Kiosk, đội QA cần thực hiện Confirmation Testing và Regression Testing khác nhau như thế nào và làm sao tối ưu thời gian chạy Regression?",
                    "Confirmation Testing (Re-testing) là chạy lại đúng các test case đã thất bại trước đó để xác nhận lỗi trừ lượt nghe Audio đã thực sự được khắc phục. Regression Testing là kiểm thử lại các khu vực lân cận hoặc toàn bộ chức năng cốt lõi (như nộp bài, đồng hồ 2 tầng, lưu nháp bài viết) để bảo đảm bản vá không vô tình gây hỏng tính năng đang chạy đúng. Để tối ưu Regression, nên tự động hóa các bộ kiểm thử lõi bằng xUnit/Vitest/Playwright trên CI và chọn phạm vi kiểm thử theo phân tích tác động (Impact Analysis).",
                    ["Phân biệt chính xác mục tiêu Re-testing và Regression Testing", "Nêu rõ lý do cần chạy cả hai sau khi sửa bug", "Đề xuất tự động hóa Regression trên CI và lọc theo Impact Analysis"]),

                // 4 SCENARIO Hard (Analyze) — Slot 3
                new(9, "SCENARIO", 5, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Lập chiến lược Risk-Based Testing khi chỉ còn 48 giờ trước ngày thi thật 120 sinh viên",
                    "Hệ thống thi vấn đáp chuẩn bị tổ chức thi thật cho 120 sinh viên vào cuối tuần, nhưng chỉ còn 48 giờ để kiểm thử sau một bản cập nhật lớn. Với vai trò QA Lead, hãy áp dụng Risk-Based Testing để quyết định ưu tiên kiểm thử những gì trước và tiêu chí Go/No-Go.",
                    "Đánh giá rủi ro sản phẩm theo hai trục Xác suất xảy ra (Likelihood) × Mức độ nghiêm trọng (Impact) để tập trung 80% thời gian vào nhóm Rủi ro Cao (Critical Path): (1) Đăng nhập Kiosk, khóa thiết bị và vào ca đồng thời 120 SV; (2) Đồng hồ 2 tầng, Pre-Cache Audio, lưu nháp Writing và nộp bài Persist-First; (3) Khóa điểm một chiều One-Way Lock và phân quyền 6 roles không rò rỉ dữ liệu. Nhóm rủi ro thấp như tùy chỉnh giao diện phụ chỉ smoke test. Chốt tiêu chí Exit/Go-No-Go rõ ràng: 0 lỗi Severity Critical/Blocker, 100% luồng E2E thi thật PASS và smoke test VPS ổn định.",
                    ["Phân loại rủi ro theo Likelihood × Impact tập trung vào Critical Path", "Liệt kê đúng các vùng rủi ro cao nhất của hệ thống thi thật", "Đưa ra tiêu chí Exit Criteria (Go/No-Go) định lượng rõ ràng"]),
                new(10, "SCENARIO", 6, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Phân tích nguyên nhân gốc và loại bỏ Flaky Tests trong bộ kiểm thử E2E Playwright trên CI",
                    "Bộ kiểm thử Playwright E2E chạy trên máy cá nhân pass 100%, nhưng đẩy lên GitHub Actions CI lại thường xuyên fail ngẫu nhiên khoảng 15% lần chạy với lỗi timeout hoặc element not found. Phân tích các nguyên nhân phổ biến và biện pháp xử lý tận gốc.",
                    "Flaky test trên CI thường bắt nguồn từ: (1) dùng wait cứng (waitForTimeout) thay vì chờ điều kiện mạng/DOM xác định (web-first assertions); (2) chia sẻ trạng thái dữ liệu giữa các test chạy song song gây race condition; (3) chọn selector mong manh theo CSS/thứ tự thay vì role/label/data-testid; hoặc (4) môi trường CI chậm hơn máy local khiến request API chưa hoàn tất. Khắc phục tận gốc bằng cách cô lập dữ liệu từng test, thay toàn bộ sleep bằng waitForResponse / expect(locator).toBeVisible(), bật trace-on-first-retry để bắt bằng chứng, và nghiêm cấm bỏ qua test bằng .skip.",
                    ["Chỉ đúng 4 nguyên nhân phổ biến gây flaky test trên CI", "Thay hard sleep bằng web-first assertions và cô lập dữ liệu test", "Dùng trace/screenshot để chẩn đoán tận gốc thay vì skip test"]),
                new(11, "SCENARIO", 7, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Xây dựng chiến lược kiểm thử tích hợp PostgreSQL thật vs In-Memory Database trong .NET 8",
                    "Một số bài test viết bằng EF Core InMemory pass hoàn toàn nhưng lên PostgreSQL 16 thật lại lỗi 500 vì sai cú pháp SQL, không bắt được Partial Unique Index và Advisory Lock. Hãy phân tích giới hạn của InMemory provider và thiết kế phân tầng kiểm thử hợp lý.",
                    "EF Core InMemory không phải cơ sở dữ liệu quan hệ thật: nó bỏ qua ràng buộc khóa ngoại phức hợp, CHECK constraint, Partial Unique Index (NULLS NOT DISTINCT), mức cô lập Serializable, pg_advisory_xact_lock và không kiểm chứng được EF Migration. Chiến lược kiểm thử chuẩn phải phân làm 2 làn rõ ràng: làn Unit Test nhanh (InMemory/Mock) chỉ kiểm tra logic thuần, validation và tính toán điểm; làn Integration Test bắt buộc chạy trên PostgreSQL 16 container thật (Testcontainers/Docker) để kiểm chứng migration, concurrency, unique constraint và giao dịch SQL.",
                    ["Chỉ ra chính xác các ràng buộc PostgreSQL mà InMemory bỏ qua", "Phân tách rõ 2 làn Unit Test (logic thuần) và PG16 Integration Test", "Khẳng định không được dùng InMemory để xác nhận concurrency/constraint"]),
                new(12, "SCENARIO", 5, QuestionDifficulty.Hard, BloomLevel.Analyze,
                    "Đánh giá tình trạng Bug Leakage khi lỗi nghiêm trọng vẫn lọt ra Production dù độ phủ Unit Test đạt 90%",
                    "Dự án báo cáo Line Coverage của Unit Test đạt 90% nhưng khi chạy thử thực tế vẫn lọt 3 lỗi nghiêm trọng: sai múi giờ quota GMT+7, lộ quyền truy cập giữa 2 vai trò và lỗi CORS khi gọi từ frontend. Giải thích nghịch lý này và đề xuất cách vá lỗ hổng quy trình QA.",
                    "Line Coverage cao chỉ chứng minh dòng code đã được chạy qua, không đồng nghĩa với assertion có chất lượng hay kiểm thử đúng kịch bản tích hợp thực tế (ví dụ dùng mock che mất lỗi cấu hình CORS middleware, test chạy bằng UTC không kiểm tra ranh giới 00:00 GMT+7, hoặc thiếu bài test tiêu cực negative security test cho từng vai trò RBAC). Cần bổ sung: Mutation/Assertion review chống test hời hợt, bài kiểm thử ma trận phân quyền âm tính (403/401) cho cả 6 vai trò, test biên thời gian GMT+7 và kiểm thử tích hợp HTTP full pipeline qua WebApplicationFactory.",
                    ["Giải thích đúng vì sao 90% Line Coverage vẫn lọt lỗi tích hợp/cấu hình", "Phân tích lỗ hổng của việc lạm dụng mock và thiếu negative test", "Đề xuất WebApplicationFactory, ma trận RBAC 403 và test biên GMT+7"]),

                // 4 TEXT_WRITING Medium (Evaluate) — Slot 4
                new(13, "TEXT_WRITING", 4, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kiểm thử: Thiết kế Bug Report chuẩn cho lỗi mất dữ liệu bài viết khi chuyển Phần thi",
                    "Viết một Báo cáo lỗi (Bug Report) hoàn chỉnh (150–300 từ) theo chuẩn QA chuyên nghiệp cho tình huống: thí sinh gõ bài luận ở Phần 2 rồi bấm Nộp bài ngay trong vòng 10 giây khiến nội dung chưa kịp đồng bộ lên server bị mất trắng.",
                    "Tiêu đề: [MF-04][Desktop Kiosk] Mất nội dung bài luận TEXT_WRITING khi bấm Nộp bài trước chu kỳ auto-save 45 giây. Mức độ: Severity = Critical (mất dữ liệu bài thi thật), Priority = P0 (khắc phục ngay trước ngày thi). Môi trường: Windows 11 x64, Desktop Kiosk v2.0, Backend .NET 8 / PostgreSQL 16. Điều kiện tiên quyết: Thí sinh đã check-in vào ca thi PRN231 có Phần 2 kiểu TEXT_WRITING. Các bước tái hiện: (1) Vào Phần 2 và nhập 180 từ vào ô bài luận; (2) Trong vòng 10 giây (trước mốc auto-save 45s) bấm 'Nộp bài'. Kết quả thực tế: Hệ thống xóa bản nháp local trước khi đẩy bản nháp cuối lên API PUT /writing-draft, khiến bài nộp trên server có nội dung rỗng. Kết quả mong đợi: Nút Nộp bài phải flush đồng bộ bản nháp cuối lên server thành công trước khi gọi submit và chỉ xóa cache local sau khi server xác nhận HTTP 200.",
                    ["Đủ trường chuẩn: Tiêu đề, Severity/Priority, Môi trường, Precondition", "Các bước tái hiện rõ ràng, ngắn gọn, có thể lặp lại 100%", "Phân biệt rạch ròi Kết quả thực tế và Kết quả mong đợi"],
                    IsWriting: true),
                new(14, "TEXT_WRITING", 3, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kiểm thử: Thiết kế tập Test Case biên cho chức năng Tổng trọng số Khung đề (10.00 điểm)",
                    "Viết bộ đặc tả ngắn (150–300 từ) gồm tối thiểu 5 Test Case trọng tâm (tích cực và tiêu cực) áp dụng EP/BVA để kiểm thử tính năng Lưu Khung đề thi thật yêu cầu tổng điểm bằng chính xác 10.00 điểm và tối đa 20 câu.",
                    "TC-01 (Hợp lệ chuẩn): 2 Phần, 4 Slot có điểm lần lượt 2.00, 2.00, 3.00, 3.00 (tổng = 10.00 đ) -> Kỳ vọng: Lưu thành công HTTP 200, hiển thị phiên bản mới. TC-02 (Biên thiếu 0.01 đ): 2 Slot có điểm 5.00 và 4.99 (tổng = 9.99 đ) -> Kỳ vọng: UI đánh đỏ các ô điểm với cảnh báo 'Thiếu 0.01 đ', API từ chối HTTP 422 BLUEPRINT_POINTS_SUM_INVALID. TC-03 (Biên dư 0.01 đ): 2 Slot 5.00 và 5.01 (tổng = 10.01 đ) -> Kỳ vọng: Cảnh báo 'Dư 0.01 đ', chặn lưu HTTP 422. TC-04 (Điểm từng Slot <= 0 hoặc 3 chữ số thập phân): nhập 0 hoặc 3.333 -> Kỳ vọng: Chặn lưu HTTP 422 do sai phạm vi/độ chính xác thập phân. TC-05 (Biên số câu tối đa): tạo 20 Slot mỗi Slot 0.50 đ -> Lưu thành công; thêm Slot thứ 21 -> Nút thêm bị khóa và API từ chối HTTP 422.",
                    ["Bao phủ đủ ca hợp lệ và các biên 9.99 / 10.01 / 0 / 20–21 câu", "Có rõ Đầu vào và Kết quả kỳ vọng ở cả UI lẫn HTTP status", "Áp dụng đúng kỹ thuật EP và BVA"],
                    IsWriting: true),
                new(15, "TEXT_WRITING", 4, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kiểm thử: Đánh giá nguyên tắc Test Pyramid và phân bổ tỷ lệ Unit / Integration / E2E cho dự án SE",
                    "Viết bài luận kỹ thuật (150–300 từ) đánh giá mô hình Kim tự tháp kiểm thử (Test Pyramid) và giải thích vì sao đảo ngược thành 'Ice-Cream Cone' (quá nhiều E2E/Manual, ít Unit Test) lại làm chậm tiến độ phát hành CI/CD.",
                    "Test Pyramid khuyến nghị xây nền tảng dày bằng Unit Test (nhanh, rẻ, định vị lỗi chính xác tới từng hàm), tầng giữa là Integration/API Test kiểm chứng giao tiếp CSDL và hợp đồng REST, và đỉnh hẹp là E2E UI Test cho các luồng nghiệp vụ trọng yếu nhất. Nếu đảo ngược thành mô hình Ice-Cream Cone phụ thuộc nặng vào E2E trình duyệt và kiểm thử thủ công, thời gian phản hồi CI kéo dài hàng chục phút, tỷ lệ flaky test cao và rất khó khoanh vùng nguyên nhân gốc khi lỗi xảy ra. Duy trì đúng Test Pyramid giúp đội phát triển nhận phản hồi trong vài giây ngay khi sửa code, đảm bảo chất lượng bền vững khi phát hành liên tục.",
                    ["Trình bày đúng 3 tầng của Test Pyramid về tốc độ, chi phí và độ ổn định", "Phân tích rõ hệ lụy của anti-pattern Ice-Cream Cone lên CI/CD", "Nêu cách áp dụng thực tế cho stack .NET 8 + React/Playwright"],
                    IsWriting: true),
                new(16, "TEXT_WRITING", 7, QuestionDifficulty.Medium, BloomLevel.Evaluate,
                    "Bài luận kiểm thử: Đánh giá vai trò của Kiểm thử độc lập và nguyên tắc chống 'tự sửa test cho xanh'",
                    "Viết bài luận kỹ thuật (150–300 từ) phân tích lợi ích của kiểm thử độc lập (Independent Testing) trong Agile/Scrum và đánh giá tác hại nghiêm trọng của hành vi nới lỏng assertion hoặc bỏ qua test (.skip) chỉ để ép CI xanh.",
                    "Kiểm thử độc lập giảm thiểu thiên kiến xác nhận (Confirmation Bias) vì tác giả viết code thường có xu hướng chỉ thử những kịch bản họ đã lường trước, trong khi người kiểm thử độc lập tập trung tìm ca biên, dữ liệu bất thường và lỗ hổng phân quyền. Hành vi tự ý xóa assertion, dùng điều kiện giả như expect(true).toBe(true) hoặc gắn .skip lên bài test đang đỏ để ép pipeline xanh là cực kỳ nguy hiểm: nó biến lưới an toàn CI thành tín hiệu xanh giả (false confidence), che giấu lỗi hồi quy cho đến khi bùng phát trước mặt người dùng cuối. Mọi bài test fail đều phải được truy nguyên nhân gốc ở mã sản phẩm hoặc cập nhật hợp lệ theo thay đổi đặc tả có kiểm duyệt.",
                    ["Chỉ ra thiên kiến xác nhận khi lập trình viên tự test 100%", "Phân tích tác hại tạo 'xanh giả' của hành vi nới lỏng/skip test", "Đề xuất nguyên tắc xử lý bài test fail minh bạch trong nhóm Agile"],
                    IsWriting: true)
            ])
    ];
}
