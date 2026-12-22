using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.UploadQuestionAudio;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Persistence;

public class EntSeAudioSeparationAndSeederTests
{
    private static OralExamDbContext CreateInMemoryContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName: $"EntSeAudioSep_{Guid.NewGuid():N}")
            .Options;

        return new OralExamDbContext(options);
    }

    [Fact(DisplayName = "PKG1-01: PRN231 CASE_MULTI_ORAL bỏ nhãn Audio và mọi Khung đề SE active đều có MaxAudioPlays = null")]
    public async Task SeedAsync_RenamesPrn231CaseMultiOralWithoutAudio_AndKeepsSeActiveBlueprintsAudioFree()
    {
        await using var context = CreateInMemoryContext();
        await DevelopmentDataSeeder.SeedAsync(context);

        var seCodes = new[] { "PRN231", "SWD392", "SWR302", "SWT301" };
        var seCourses = await context.Courses.AsNoTracking()
            .Where(c => seCodes.Contains(c.Code))
            .ToListAsync();
        seCourses.Should().HaveCount(4);

        var seCourseIds = seCourses.Select(c => c.Id).ToArray();
        var seCaseMultiTypes = await context.CourseQuestionTypes.AsNoTracking()
            .Where(qt => seCourseIds.Contains(qt.CourseId) && qt.Code == "CASE_MULTI_ORAL")
            .ToListAsync();
        seCaseMultiTypes.Should().HaveCount(4);
        seCaseMultiTypes.Should().OnlyContain(qt =>
            !qt.Name.Contains("Audio", StringComparison.OrdinalIgnoreCase) &&
            !(qt.Description ?? string.Empty).Contains("Audio", StringComparison.OrdinalIgnoreCase));

        var prnCourse = seCourses.Single(c => c.Code == "PRN231");
        var prnCaseType = seCaseMultiTypes.Single(qt => qt.CourseId == prnCourse.Id);
        prnCaseType.Name.Should().Be("Tình huống hệ thống & Đa câu hỏi vấn đáp");
        prnCaseType.Description.Should().Be("Đọc mô tả tình huống hệ thống thực tế và trả lời chuỗi câu hỏi vấn đáp.");

        // Kiểm tra active SE official blueprints không có slot audio
        var activeSeBlueprints = await context.ExamStructures.AsNoTracking()
            .Include(s => s.Sections)
                .ThenInclude(sec => sec.Slots)
            .Where(s => seCourseIds.Contains(s.CourseId)
                        && s.StructureKind == ExamStructureKind.Official
                        && s.IsActive)
            .ToListAsync();
        activeSeBlueprints.Should().HaveCount(4);
        foreach (var bp in activeSeBlueprints)
        {
            var slots = bp.Sections.SelectMany(sec => sec.Slots).ToList();
            slots.Should().NotBeEmpty();
            slots.Should().OnlyContain(sl => sl.MaxAudioPlays == null,
                $"Khung đề SE active của {bp.Name} không được có slot audio");
        }
    }

    [Fact(DisplayName = "PKG1-02: SeedAsync tự động cập nhật nhãn cũ 'Ngữ liệu Audio & Đa câu hỏi vấn đáp' trên PRN231 nhưng giữ nguyên tên tùy chỉnh của TBM")]
    public async Task SeedAsync_UpgradesLegacyPrnAudioLabelIdempotently_WhilePreservingCustomName()
    {
        await using var context = CreateInMemoryContext();
        await DevelopmentDataSeeder.SeedAsync(context);

        var prnCaseType = await context.CourseQuestionTypes
            .FirstAsync(qt => qt.Id == DevelopmentDataSeeder.QuestionTypePrnStimulusMultiOralId);
        prnCaseType.Name = "Ngữ liệu Audio & Đa câu hỏi vấn đáp";
        prnCaseType.Description = "Đọc/nghe mô tả hệ thống thực tế và trả lời chuỗi câu hỏi vấn đáp.";
        await context.SaveChangesAsync();

        await DevelopmentDataSeeder.SeedAsync(context);

        var upgraded = await context.CourseQuestionTypes.AsNoTracking()
            .FirstAsync(qt => qt.Id == DevelopmentDataSeeder.QuestionTypePrnStimulusMultiOralId);
        upgraded.Name.Should().Be("Tình huống hệ thống & Đa câu hỏi vấn đáp");
        upgraded.Description.Should().Be("Đọc mô tả tình huống hệ thống thực tế và trả lời chuỗi câu hỏi vấn đáp.");

        // Đổi sang tên tùy chỉnh của TBM -> SeedAsync không được ghi đè
        var tracked = await context.CourseQuestionTypes
            .FirstAsync(qt => qt.Id == DevelopmentDataSeeder.QuestionTypePrnStimulusMultiOralId);
        tracked.Name = "Case Study Chuyên Sâu PRN231";
        await context.SaveChangesAsync();

        await DevelopmentDataSeeder.SeedAsync(context);

        var preserved = await context.CourseQuestionTypes.AsNoTracking()
            .FirstAsync(qt => qt.Id == DevelopmentDataSeeder.QuestionTypePrnStimulusMultiOralId);
        preserved.Name.Should().Be("Case Study Chuyên Sâu PRN231");
    }

    [Fact(DisplayName = "PKG1-03: Toàn bộ 6 môn ENT (ENT001..ENT503) có đủ 4 CourseQuestionType và Khung đề Official kèm Slot Listening-Speaking (∑=10.00, MaxAudioPlays=2)")]
    public async Task SeedAsync_SeedsAllEntQuestionTypesAndOfficialListeningSpeakingBlueprintIdempotently()
    {
        await using var context = CreateInMemoryContext();
        await DevelopmentDataSeeder.SeedAsync(context);

        var typeCountAfterRun1 = await context.CourseQuestionTypes.CountAsync();
        var sectionCountAfterRun1 = await context.ExamStructureSections.CountAsync();
        var slotCountAfterRun1 = await context.ExamStructureSlots.CountAsync();

        // Chạy lại lần 2 -> không nhân bản, không sửa đổi khung đề đã được ExamSet tham chiếu
        await DevelopmentDataSeeder.SeedAsync(context);

        (await context.CourseQuestionTypes.CountAsync()).Should().Be(typeCountAfterRun1);
        (await context.ExamStructureSections.CountAsync()).Should().Be(sectionCountAfterRun1);
        (await context.ExamStructureSlots.CountAsync()).Should().Be(slotCountAfterRun1);

        var entCodes = new[] { "ENT001", "ENT104", "ENT203", "ENT303", "ENT403", "ENT503" };
        var entCourses = await context.Courses.AsNoTracking()
            .Where(c => entCodes.Contains(c.Code))
            .ToListAsync();
        entCourses.Should().HaveCount(6);

        foreach (var entCourse in entCourses)
        {
            var types = await context.CourseQuestionTypes.AsNoTracking()
                .Where(qt => qt.CourseId == entCourse.Id && qt.IsActive)
                .ToListAsync();

            types.Should().Contain(t => t.Code == "STANDARD" && t.Name == "Speaking Standard" && t.ArchetypeCode == QuestionArchetype.OralStandard);
            types.Should().Contain(t => t.Code == "LISTENING_SPEAKING" && t.Name == "Listening & Multi-Question Speaking" && t.ArchetypeCode == QuestionArchetype.StimulusMultiOral);
            types.Should().Contain(t => t.Code == "AUDIO_QA" && t.Name == "Audio Prompt Q&A" && t.ArchetypeCode == QuestionArchetype.AudioPromptOral);
            types.Should().Contain(t => t.Code == "READ_ALOUD_CLOZE" && t.Name == "Read Aloud & Cloze" && t.ArchetypeCode == QuestionArchetype.OralClozeReadAloud);

            var officialBlueprint = await context.ExamStructures.AsNoTracking()
                .Include(s => s.Sections)
                    .ThenInclude(sec => sec.Slots)
                        .ThenInclude(sl => sl.QuestionType)
                .AsSplitQuery()
                .FirstOrDefaultAsync(s => s.CourseId == entCourse.Id
                                          && s.StructureKind == ExamStructureKind.Official
                                          && s.IsActive);

            officialBlueprint.Should().NotBeNull($"Môn {entCourse.Code} phải có khung đề Official active");
            var slots = officialBlueprint!.Sections.SelectMany(sec => sec.Slots).OrderBy(sl => sl.GlobalOrderIndex).ToList();
            slots.Sum(sl => sl.MaxPoints).Should().Be(10.00m, $"Tổng điểm khung đề {entCourse.Code} bắt buộc = 10.00");

            var listeningSlot = slots.FirstOrDefault(sl =>
                string.Equals(sl.QuestionType.Code, "LISTENING_SPEAKING", StringComparison.OrdinalIgnoreCase));
            listeningSlot.Should().NotBeNull($"Khung đề {entCourse.Code} phải có ít nhất 1 slot LISTENING_SPEAKING");
            listeningSlot!.QuestionType.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
            listeningSlot.MaxAudioPlays.Should().Be(2);
            listeningSlot.AllowNotepad.Should().BeTrue();
            listeningSlot.KeepStimulusVisible.Should().BeTrue();
            listeningSlot.MinSubItems.Should().Be(2);
            listeningSlot.MaxSubItems.Should().Be(4);
            listeningSlot.HasFollowUp.Should().BeFalse();
        }
    }

    [Fact(DisplayName = "PKG1-04: Giảng viên và Trưởng BM môn ENT tải lên audio R2 private và soạn được câu hỏi STIMULUS_MULTI_ORAL, AUDIO_PROMPT_ORAL và ORAL_STANDARD có audioObjectKey")]
    public async Task EntLecturerAndDepartmentHead_CanUploadAudio_AndAuthorEntQuestionsAcrossArchetypes()
    {
        await using var context = CreateInMemoryContext();
        await DevelopmentDataSeeder.SeedAsync(context);

        var entCourse = await context.Courses.AsNoTracking().FirstAsync(c => c.Code == "ENT001");
        var entClo = await context.CourseClos.AsNoTracking().FirstAsync(c => c.CourseId == entCourse.Id && c.IsActive);
        var entTypes = (await context.CourseQuestionTypes.AsNoTracking()
            .Where(t => t.CourseId == entCourse.Id && t.IsActive && t.Code != null)
            .ToListAsync())
            .ToDictionary(t => t.Code!, StringComparer.OrdinalIgnoreCase);

        var storageMock = new Mock<IStorageService>();
        storageMock
            .Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync((Stream _, string key, string _) => key);
        storageMock
            .Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan ttl, CancellationToken _) =>
                new StoragePresignedDownloadResult($"https://r2.private.example/{key}?sig=ok", key, DateTime.UtcNow.Add(ttl)));

        var uploadHandler = new UploadQuestionAudioCommandHandler(storageMock.Object, context);
        var validMp3Bytes = new byte[] { 0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0xFF, 0xFB, 0x90, 0x64 };

        // 1. Giảng viên được gán ENT001 tải audio thành công
        using var lecturerStream = new MemoryStream(validMp3Bytes);
        var lecturerUpload = await uploadHandler.Handle(
            new UploadQuestionAudioCommand(
                lecturerStream,
                "ent-listening.mp3",
                "audio/mpeg",
                validMp3Bytes.Length,
                entCourse.Id,
                DevelopmentDataSeeder.LecturerUserId,
                UserRole.Lecturer),
            CancellationToken.None);

        lecturerUpload.IsSuccess.Should().BeTrue($"Lỗi upload giảng viên ENT: {lecturerUpload.Error}");
        lecturerUpload.Value!.AudioObjectKey.Should().StartWith($"exam-media/questions/{entCourse.Id:D}/");
        lecturerUpload.Value.AudioObjectKey.Should().EndWith(".mp3");

        // 2. Trưởng BM môn ENT001 (headent) tải audio thành công, còn Trưởng BM SE (headse) bị chặn FORBIDDEN
        using var headStream = new MemoryStream(validMp3Bytes);
        var headUpload = await uploadHandler.Handle(
            new UploadQuestionAudioCommand(
                headStream,
                "ent-head.mp3",
                "audio/mpeg",
                validMp3Bytes.Length,
                entCourse.Id,
                DevelopmentDataSeeder.DepartmentHeadEntUserId,
                UserRole.DepartmentHead),
            CancellationToken.None);

        headUpload.IsSuccess.Should().BeTrue($"Lỗi upload Trưởng BM ENT: {headUpload.Error}");

        using var seHeadStream = new MemoryStream(validMp3Bytes);
        var seHeadUpload = await uploadHandler.Handle(
            new UploadQuestionAudioCommand(
                seHeadStream,
                "se-head-forbidden.mp3",
                "audio/mpeg",
                validMp3Bytes.Length,
                entCourse.Id,
                DevelopmentDataSeeder.DepartmentHeadUserId,
                UserRole.DepartmentHead),
            CancellationToken.None);

        seHeadUpload.IsSuccess.Should().BeFalse("Trưởng BM SE không được upload audio vào môn thuộc khối ENT");
        seHeadUpload.Error.Should().StartWith("FORBIDDEN:");

        // 3. Giảng viên ENT soạn câu hỏi exam cho STIMULUS_MULTI_ORAL, AUDIO_PROMPT_ORAL và ORAL_STANDARD đều gắn audioObjectKey hợp lệ
        var createHandler = new CreateDraftQuestionCommandHandler(context);
        var targetCodes = new[] { "LISTENING_SPEAKING", "AUDIO_QA", "STANDARD" };

        foreach (var code in targetCodes)
        {
            var createResult = await createHandler.Handle(
                new CreateDraftQuestionCommand(
                    CourseId: entCourse.Id,
                    LecturerId: DevelopmentDataSeeder.LecturerUserId,
                    Title: $"ENT001 Audio Question ({code})",
                    Content: "Listen carefully to the audio clip and respond clearly in academic English.",
                    SampleAnswer: "The speaker describes daily university study habits and recommends balancing reading, listening, and speaking practice every day.",
                    KeyPoints: new List<string> { "Main topic identified", "Supporting details mentioned" },
                    Difficulty: QuestionDifficulty.Medium,
                    BloomLevel: BloomLevel.Apply,
                    Source: QuestionSource.Manual,
                    UsageScope: "exam",
                    HasFollowUp: false,
                    FollowUpPrompt: null,
                    Rubric: null!,
                    RubricId: DevelopmentDataSeeder.RubricEnt001Id,
                    CloId: entClo.Id,
                    ActorUserId: DevelopmentDataSeeder.LecturerUserId,
                    QuestionTypeId: entTypes[code].Id,
                    AudioObjectKey: lecturerUpload.Value.AudioObjectKey,
                    Items: code == "LISTENING_SPEAKING"
                        ? new List<ExamQuestionItemInput>
                        {
                            new(1, "What is the speaker's main advice?", "Balance daily practice.", "Full credit if specific.", 1.00m),
                            new(2, "Why does the speaker recommend listening first?", "Builds natural pronunciation.", "Mention pronunciation.", 1.00m)
                        }
                        : null),
                CancellationToken.None);

            createResult.IsSuccess.Should().BeTrue($"Soạn câu hỏi ENT loại {code} có audioObjectKey phải thành công (Error: {createResult.Error})");
            var saved = await context.ExamQuestions.AsNoTracking().FirstAsync(q => q.Id == createResult.Value);
            saved.AudioObjectKey.Should().Be(lecturerUpload.Value.AudioObjectKey);
        }
    }

    [Fact(DisplayName = "PKG1-05: SeedAsync nâng cấp Slot 4 ENT legacy chưa tham chiếu lên LISTENING_SPEAKING nhưng không đụng khung đề đã có ExamSet tham chiếu")]
    public async Task SeedAsync_UpgradesUnreferencedLegacyEntSlot4_AndProtectsReferencedBlueprint()
    {
        await using var context = CreateInMemoryContext();

        // Mô phỏng DB cũ đã có ENT104 với Khung đề Official + 2 Section + 5 Slot legacy (Slot 4 dùng STANDARD, MaxAudioPlays = null) nhưng chưa có ExamSet tham chiếu
        var legacyCourse = new Course
        {
            Id = DevelopmentDataSeeder.CourseEnt104Id,
            Code = "ENT104",
            Name = "English 1",
            IsActive = true,
            DepartmentHeadUserId = DevelopmentDataSeeder.DepartmentHeadUserId
        };
        var legacyStdType = new CourseQuestionType
        {
            Id = Guid.Parse("00000000-0000-0000-0000-00000000e201"),
            CourseId = legacyCourse.Id,
            Code = "STANDARD",
            Name = "Speaking Standard",
            ArchetypeCode = QuestionArchetype.OralStandard,
            IsActive = true
        };
        var legacyStruct = new ExamStructure
        {
            Id = DevelopmentDataSeeder.StructureEnt104Id,
            BlueprintGroupId = legacyCourse.Id,
            CourseId = legacyCourse.Id,
            Name = "ENT104 Official Legacy",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 5,
            EasyCount = 2,
            MediumCount = 2,
            HardCount = 1,
            DurationMinutes = 20,
            IsActive = true
        };
        var sec1Id = Guid.Parse("00000000-0000-0000-0000-00000000ed21");
        var sec2Id = Guid.Parse("00000000-0000-0000-0000-00000000ed22");
        var slot4Id = Guid.Parse("00000000-0000-0000-0000-00000000ec24");

        context.Courses.Add(legacyCourse);
        context.CourseQuestionTypes.Add(legacyStdType);
        context.ExamStructures.Add(legacyStruct);
        context.ExamStructureSections.AddRange(
            new ExamStructureSection { Id = sec1Id, StructureId = legacyStruct.Id, OrderIndex = 1, Title = "Part 1: Social Interaction & Warm-up", DurationMinutes = 8 },
            new ExamStructureSection { Id = sec2Id, StructureId = legacyStruct.Id, OrderIndex = 2, Title = "Part 2: Extended Discussion & Follow-up", DurationMinutes = 12 });
        context.ExamStructureSlots.AddRange(
            new ExamStructureSlot { Id = Guid.Parse("00000000-0000-0000-0000-00000000ec21"), SectionId = sec1Id, StructureId = legacyStruct.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = legacyStdType.Id, Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Remember, MaxPoints = 1.50m },
            new ExamStructureSlot { Id = Guid.Parse("00000000-0000-0000-0000-00000000ec22"), SectionId = sec1Id, StructureId = legacyStruct.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = legacyStdType.Id, Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Understand, MaxPoints = 1.50m },
            new ExamStructureSlot { Id = Guid.Parse("00000000-0000-0000-0000-00000000ec23"), SectionId = sec1Id, StructureId = legacyStruct.Id, SlotOrderInSection = 3, GlobalOrderIndex = 3, QuestionTypeId = legacyStdType.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 2.00m },
            new ExamStructureSlot { Id = slot4Id, SectionId = sec2Id, StructureId = legacyStruct.Id, SlotOrderInSection = 1, GlobalOrderIndex = 4, QuestionTypeId = legacyStdType.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 2.00m, MaxAudioPlays = null },
            new ExamStructureSlot { Id = Guid.Parse("00000000-0000-0000-0000-00000000ec25"), SectionId = sec2Id, StructureId = legacyStruct.Id, SlotOrderInSection = 2, GlobalOrderIndex = 5, QuestionTypeId = legacyStdType.Id, Difficulty = QuestionDifficulty.Hard, BloomLevel = BloomLevel.Analyze, MaxPoints = 3.00m });
        await context.SaveChangesAsync();

        // Lần 1: ENT104 chưa bị ExamSet tham chiếu -> tự động nâng cấp Slot 4 lên LISTENING_SPEAKING (MaxAudioPlays = 2)
        await DevelopmentDataSeeder.SeedAsync(context);

        var upgradedSlot4 = await context.ExamStructureSlots.AsNoTracking()
            .Include(s => s.QuestionType)
            .FirstAsync(s => s.Id == slot4Id);
        upgradedSlot4.QuestionType.Code.Should().Be("LISTENING_SPEAKING");
        upgradedSlot4.MaxAudioPlays.Should().Be(2);
        upgradedSlot4.MinSubItems.Should().Be(2);
        upgradedSlot4.MaxSubItems.Should().Be(4);

        var upgradedSection2 = await context.ExamStructureSections.AsNoTracking()
            .FirstAsync(sec => sec.Id == sec2Id);
        upgradedSection2.Title.Should().Be("Part 2: Listening & Speaking Discussion");

        // Lần 2: Sau khi Seeder đã gắn ExamSet tham chiếu, chạy lại không được ném OneWayLockException
        await DevelopmentDataSeeder.SeedAsync(context);
    }
}
