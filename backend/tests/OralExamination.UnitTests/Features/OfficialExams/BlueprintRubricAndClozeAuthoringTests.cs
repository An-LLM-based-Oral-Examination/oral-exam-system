using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class BlueprintRubricAndClozeAuthoringTests
{
    [Fact]
    public void SpeakingRubricExcelParser_ParsesMergedRowsFixesBandTyposAndStripsSoftHyphens()
    {
        var xlsx = BuildSyntheticSpeakingRubricXlsx();

        var parsed = SpeakingRubricExcelParser.Parse(xlsx, "Speaking rubric.xlsx");

        Assert.True(parsed.IsSuccess, parsed.Error);
        var rubric = parsed.Value!;
        Assert.Equal("Speaking rubric", rubric.Name);
        Assert.Equal(10.00m, rubric.TotalMaxScore);
        Assert.Equal(5, rubric.Criteria.Count);
        Assert.Equal(10.00m, rubric.Criteria.Sum(c => c.MaxScore));
        Assert.Equal(["Range", "Accuracy", "Fluency", "Coherence", "Interaction"],
            rubric.Criteria.Select(c => c.CriterionName).ToArray());

        var coherence = rubric.Criteria.Single(c => c.CriterionName == "Coherence");
        Assert.NotNull(coherence.BandDescriptors);
        var band8 = coherence.BandDescriptors!.Single(b => b.Band == "8");
        Assert.DoesNotContain("\u00ad", band8.Descriptor, StringComparison.Ordinal);
        Assert.Contains("contribution", band8.Descriptor);

        var band5 = coherence.BandDescriptors!.Single(b => b.Band == "5");
        Assert.Contains("Bands 4 and 6", band5.Descriptor);

        var band3 = coherence.BandDescriptors!.Single(b => b.Band == "3");
        Assert.Contains("Bands 2 and 4", band3.Descriptor);

        var interaction = rubric.Criteria.Single(c => c.CriterionName == "Interaction");
        Assert.Contains(interaction.BandDescriptors!, b => b.Band == "<2" && b.Descriptor == "Says (almost) nothing");
    }

    [Fact]
    public void SpeakingRubricExcelParser_RejectsEmptyAndCorruptPayloads()
    {
        var emptyResult = SpeakingRubricExcelParser.Parse([], "empty.xlsx");
        Assert.False(emptyResult.IsSuccess);

        var corruptResult = SpeakingRubricExcelParser.Parse(Encoding.UTF8.GetBytes("not a zip"), "bad.xlsx");
        Assert.False(corruptResult.IsSuccess);
    }

    [Theory]
    [InlineData(0, 60, true)]
    [InlineData(25, 70, true)]
    [InlineData(50, 70, true)]
    [InlineData(75, 80, true)]
    [InlineData(30, 70, false)]
    [InlineData(50, 65, false)]
    public void SlotPresentationRules_ValidatesClozeStructuredRuleBounds(
        int missingEndingPercent,
        int fullCreditThreshold,
        bool expectedValid)
    {
        var groups = new[]
        {
            new ItemGroupRule(
                Code: "CLOZE",
                Label: "Đọc từ khuyết",
                Count: 5,
                Weight: 1m,
                PassageCount: 1,
                MissingEndingScorePercent: missingEndingPercent,
                FullCreditAccuracyThreshold: fullCreditThreshold,
                AutoApproveClearMatches: true)
        };

        var err = SlotPresentationRules.Validate(
            "READ_ALOUD_CLOZE",
            minSubItems: 5,
            maxSubItems: 5,
            groups: groups,
            roleplayRules: null,
            archetypeCode: QuestionArchetype.OralClozeReadAloud);

        Assert.Equal(expectedValid, err is null);
    }

    [Fact]
    public void ExamSetStructureValidator_AllowsUpTo20ItemsOnUnconfiguredLegacyClozeSlot()
    {
        var legacyClozeSlot = new ExamStructureSlot
        {
            GlobalOrderIndex = 1,
            MinSubItems = 0,
            MaxSubItems = 0,
            ItemGroupsJson = null,
            QuestionType = new CourseQuestionType
            {
                Code = "READ_ALOUD_CLOZE",
                ArchetypeCode = QuestionArchetype.OralClozeReadAloud
            }
        };

        Assert.True(ExamSetStructureValidator.IsUnconfiguredLegacyClozeSlot(legacyClozeSlot));
        Assert.True(ExamSetStructureValidator.ValidateSlotCompatibility(legacyClozeSlot, 5, null, []).IsSuccess);
        Assert.True(ExamSetStructureValidator.ValidateSlotCompatibility(legacyClozeSlot, 20, null, []).IsSuccess);
        Assert.False(ExamSetStructureValidator.ValidateSlotCompatibility(legacyClozeSlot, 21, null, []).IsSuccess);
    }

    [Fact]
    public void ClozeTargetWordsExtractor_ExtractsOnlyTargetWordsFromNumberedExplanationLines()
    {
        const string legacyAnswerKey = """
            1 gestures Vocabulary: body language and manners in conversation
            2 should Grammar: modal verb expressing advice
            3 polite Adjective describing respectful behavior
            """;

        var words = ClozeTargetWordsExtractor.ExtractTargetWords(legacyAnswerKey);

        Assert.Equal(["gestures", "should", "polite"], words);
    }

    [Fact]
    public void ClozeSampleAnswerHelper_SynthesizesValidKeyBlockParseableByExtractor()
    {
        var synthesized = ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(
            string.Empty,
            ["gestures", "should", "polite"]);

        Assert.NotNull(synthesized);
        Assert.True(synthesized!.Length >= ClozeSampleAnswerHelper.MinSampleAnswerLength);
        Assert.Equal(["gestures", "should", "polite"], ClozeTargetWordsExtractor.ExtractTargetWords(synthesized));
    }

    [Fact]
    public void CouncilPromptBuilder_IncludesBandDescriptorsInPromptWhenPresent()
    {
        var bands = new[]
        {
            new RubricBandDescriptorDto("10", "Broad range of language with precise formulation."),
            new RubricBandDescriptorDto("<2", "Says (almost) nothing")
        };
        var request = new AiGradingRequest
        {
            CourseCode = "ENT403",
            QuestionContent = "Describe a memorable trip.",
            SampleAnswer = "A memorable trip I took was to Da Nang with my friends during summer vacation.",
            Criteria =
            [
                new AiGradingCriterion
                {
                    Id = Guid.NewGuid().ToString(),
                    Name = "Range",
                    Description = "Lexical and grammatical range",
                    MaxScore = 2.5m,
                    Weight = 0.25m,
                    BandDescriptorsJson = JsonSerializer.Serialize(bands, new JsonSerializerOptions(JsonSerializerDefaults.Web))
                }
            ]
        };

        var prompt = CouncilPromptBuilder.BuildRound1Prompt(request, "Last summer I visited Da Nang.", isEnglishCourse: true);

        Assert.Contains("Band 10: Broad range of language with precise formulation.", prompt);
        Assert.Contains("Band <2: Says (almost) nothing", prompt);
    }

    [Fact]
    public void SpeakingRubricExcelParser_RejectsXxeZipBombCellOverflowAndCaps15Bands()
    {
        // 1. XXE DOCTYPE must be rejected safely
        var xxeXlsx = BuildRawSingleSheetXlsx("""
            <?xml version="1.0" encoding="UTF-8"?>
            <!DOCTYPE foo [<!ENTITY xxe "pwned">]>
            <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
              <sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&xxe;</t></is></c></row></sheetData>
            </worksheet>
            """);
        var xxeResult = SpeakingRubricExcelParser.Parse(xxeXlsx, "xxe.xlsx");
        Assert.False(xxeResult.IsSuccess);

        // 2. Decompressed entry > 5 MB (zip bomb) must be rejected safely
        var hugePadding = new string('A', 5 * 1024 * 1024 + 2048);
        var zipBombXlsx = BuildRawSingleSheetXlsx(
            $"""<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>{hugePadding}</t></is></c></row></sheetData></worksheet>""");
        var bombResult = SpeakingRubricExcelParser.Parse(zipBombXlsx, "bomb.xlsx");
        Assert.False(bombResult.IsSuccess);

        // 3. Overflow row & 4-letter column cell refs must NOT throw OverflowException
        var overflowXlsx = BuildRawSingleSheetXlsx("""
            <?xml version="1.0" encoding="UTF-8"?>
            <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
              <sheetData>
                <row r="1">
                  <c r="A999999999999999999999" t="inlineStr"><is><t>OverflowRow</t></is></c>
                  <c r="AAAA1" t="inlineStr"><is><t>OverflowCol</t></is></c>
                </row>
              </sheetData>
            </worksheet>
            """);
        var overflowResult = SpeakingRubricExcelParser.Parse(overflowXlsx, "overflow.xlsx");
        Assert.False(overflowResult.IsSuccess);

        // 4. > 15 Band rows must cap at 15 and report 15 mức Band (not 16)
        var rows = new StringBuilder();
        rows.Append("""<row r="1"><c r="A1" t="inlineStr"><is><t>Band</t></is></c><c r="B1" t="inlineStr"><is><t>Range</t></is></c><c r="C1" t="inlineStr"><is><t>Accuracy</t></is></c></row>""");
        for (var i = 1; i <= 18; i++)
        {
            rows.Append($"""<row r="{i + 1}"><c r="A{i + 1}" t="inlineStr"><is><t>{i}</t></is></c><c r="B{i + 1}" t="inlineStr"><is><t>Range band {i}</t></is></c><c r="C{i + 1}" t="inlineStr"><is><t>Accuracy band {i}</t></is></c></row>""");
        }

        var manyBandsXlsx = BuildRawSingleSheetXlsx(
            $"""<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{rows}</sheetData></worksheet>""");
        var cappedResult = SpeakingRubricExcelParser.Parse(manyBandsXlsx, "bands18.xlsx");
        Assert.True(cappedResult.IsSuccess, cappedResult.Error);
        Assert.All(cappedResult.Value!.Criteria, c => Assert.Equal(15, c.BandDescriptors!.Count));
        Assert.Contains("15 mức Band", cappedResult.Value.Description);
    }

    [Fact]
    public async Task ParseOfficialBlueprintRubricXlsxCommandHandler_EnforcesDepartmentHeadRbac()
    {
        await using var db = CreateInMemoryDb();
        var ownerHeadId = Guid.NewGuid();
        var otherHeadId = Guid.NewGuid();
        var lecturerId = Guid.NewGuid();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();

        db.Users.AddRange(
            new User { Id = ownerHeadId, Email = "head1@fpt.edu.vn", FullName = "Head 1", Role = UserRole.DepartmentHead, IsActive = true },
            new User { Id = otherHeadId, Email = "head2@fpt.edu.vn", FullName = "Head 2", Role = UserRole.DepartmentHead, IsActive = true },
            new User { Id = lecturerId, Email = "lec@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true },
            new User { Id = studentId, Email = "stu@fpt.edu.vn", FullName = "Student", Role = UserRole.Student, IsActive = true });
        db.Courses.Add(new Course
        {
            Id = courseId,
            Code = "ENT403",
            Name = "English 4",
            DepartmentHeadUserId = ownerHeadId,
            IsActive = true
        });
        await db.SaveChangesAsync();

        var handler = new ParseOfficialBlueprintRubricXlsxCommandHandler(db);
        var xlsx = BuildSyntheticSpeakingRubricXlsx();

        var studentRes = await handler.Handle(new(courseId, "rubric.xlsx", xlsx, studentId, UserRole.Student), CancellationToken.None);
        Assert.False(studentRes.IsSuccess);
        Assert.Equal(OfficialExamErrors.Forbidden, studentRes.Error);

        var lecturerRes = await handler.Handle(new(courseId, "rubric.xlsx", xlsx, lecturerId, UserRole.Lecturer), CancellationToken.None);
        Assert.False(lecturerRes.IsSuccess);
        Assert.Equal(OfficialExamErrors.Forbidden, lecturerRes.Error);

        var otherHeadRes = await handler.Handle(new(courseId, "rubric.xlsx", xlsx, otherHeadId, UserRole.DepartmentHead), CancellationToken.None);
        Assert.False(otherHeadRes.IsSuccess);
        Assert.Equal(OfficialExamErrors.Forbidden, otherHeadRes.Error);

        var ownerRes = await handler.Handle(new(courseId, "rubric.xlsx", xlsx, ownerHeadId, UserRole.DepartmentHead), CancellationToken.None);
        Assert.True(ownerRes.IsSuccess, ownerRes.Error);
        Assert.Equal(5, ownerRes.Value!.Criteria.Count);
    }

    [Fact]
    public async Task SaveOfficialBlueprint_CleansUpOrphanRubrics_PreservesV1OnV2_AndPaperCopyIsolatesBands()
    {
        await using var db = CreateInMemoryDb();
        var headId = Guid.NewGuid();
        var lecturerId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var qTypeId = Guid.NewGuid();

        db.Users.AddRange(
            new User { Id = headId, Email = "head@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true },
            new User { Id = lecturerId, Email = "lec@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true });
        db.Courses.Add(new Course
        {
            Id = courseId,
            Code = "ENT403",
            Name = "English 4",
            DepartmentHeadUserId = headId,
            IsActive = true
        });
        db.CourseQuestionTypes.Add(new CourseQuestionType
        {
            Id = qTypeId,
            CourseId = courseId,
            Code = "SPEAKING_PART4",
            Name = "Speaking Part 4",
            ArchetypeCode = QuestionArchetype.OralStandard,
            IsActive = true
        });
        await db.SaveChangesAsync();

        var saveHandler = new SaveOfficialBlueprintCommandHandler(db);

        SaveOfficialBlueprintRequest BuildRequest(string rubricName, string band10Text) => new()
        {
            Name = "ENT403 Blueprint",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Part 4: Speaking",
                    DurationMinutes = 10,
                    Rubric = new SaveBlueprintRubricInput
                    {
                        Name = rubricName,
                        Description = "Shared speaking rubric",
                        Criteria =
                        [
                            new SaveBlueprintRubricCriterionInput
                            {
                                CriterionName = "Range",
                                Description = "Lexical range",
                                MaxScore = 5.00m,
                                Weight = 0.50m,
                                OrderIndex = 1,
                                BandDescriptors = [new RubricBandDescriptorDto("10", band10Text)]
                            },
                            new SaveBlueprintRubricCriterionInput
                            {
                                CriterionName = "Fluency",
                                Description = "Fluency",
                                MaxScore = 5.00m,
                                Weight = 0.50m,
                                OrderIndex = 2,
                                BandDescriptors = [new RubricBandDescriptorDto("10", "Fluent and effortless.")]
                            }
                        ]
                    },
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput
                        {
                            SlotOrderInSection = 1,
                            QuestionTypeId = qTypeId,
                            MaxPoints = 10.00m,
                            InputMode = "VoiceOnly",
                            GradingMode = SlotGradingMode.AudioNativeRubric
                        }
                    ]
                }
            ]
        };

        // 1. Save v1 twice while unreferenced -> old orphan Rubric is deleted, only 1 Rubric remains
        var save1 = await saveHandler.Handle(new(courseId, BuildRequest("Rubric V1-A", "Initial Band 10"), headId, UserRole.DepartmentHead), CancellationToken.None);
        Assert.True(save1.IsSuccess, save1.Error);
        var save1Updated = await saveHandler.Handle(new(courseId, BuildRequest("Rubric V1-B", "Updated Band 10"), headId, UserRole.DepartmentHead), CancellationToken.None);
        Assert.True(save1Updated.IsSuccess, save1Updated.Error);
        Assert.False(save1Updated.Value!.CreatedNewVersion);
        Assert.Equal(1, await db.Rubrics.CountAsync());

        // 2. Reference v1 via an ExamSet -> saving again creates immutable v2 while v1 Rubric stays intact
        var v1StructureId = save1Updated.Value.Blueprint.Id;
        var v1SlotId = save1Updated.Value.Blueprint.Sections[0].Slots[0].Id;
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            StructureId = v1StructureId,
            SetCode = "ENT403-SET-01",
            CreatedBy = lecturerId,
            Status = ExamSetStatus.Draft,
            IsActive = true
        };
        db.ExamSets.Add(examSet);
        await db.SaveChangesAsync();

        var save2 = await saveHandler.Handle(new(courseId, BuildRequest("Rubric V2", "V2 Band 10"), headId, UserRole.DepartmentHead), CancellationToken.None);
        Assert.True(save2.IsSuccess, save2.Error);
        Assert.True(save2.Value!.CreatedNewVersion);
        Assert.Equal(2, save2.Value.Blueprint.Version);

        var v1Section = await db.ExamStructureSections.Include(s => s.Rubric!).ThenInclude(r => r.Criteria)
            .SingleAsync(s => s.StructureId == v1StructureId);
        Assert.Equal("Rubric V1-B", v1Section.Rubric!.Name);
        Assert.Contains("Updated Band 10", v1Section.Rubric.Criteria.Single(c => c.CriterionName == "Range").BandDescriptorsJson);

        // 3. PaperCopy inherits Blueprint Section Rubric and isolates its BandDescriptorsJson into a distinct Rubric
        var dummyQuestionRubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Name = "Fallback Rubric",
            TotalMaxScore = 10m,
            Criteria =
            [
                new RubricCriterion { CriterionName = "Old1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { CriterionName = "Old2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var bankQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            QuestionTypeId = qTypeId,
            RubricId = dummyQuestionRubric.Id,
            Rubric = dummyQuestionRubric,
            Title = "Speaking topic",
            Content = "Discuss the impact of AI on education.",
            SampleAnswer = "Artificial intelligence has transformed education by enabling personalized learning paths.",
            Difficulty = QuestionDifficulty.Medium,
            SubmittedBy = lecturerId,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        db.Rubrics.Add(dummyQuestionRubric);
        db.ExamQuestions.Add(bankQuestion);
        await db.SaveChangesAsync();

        var syncError = await ExamPaperRules.SetQuestionsWithSlots(
            db,
            examSet,
            [new ExamSetSlotAssignmentInput(v1SlotId, bankQuestion.Id)],
            fallbackQuestionIds: null,
            lecturerId,
            CancellationToken.None);
        Assert.Null(syncError);
        await db.SaveChangesAsync();

        var paperCopy = await db.ExamQuestions.Include(q => q.Rubric!).ThenInclude(r => r.Criteria)
            .SingleAsync(q => q.IsPaperCopy);
        Assert.NotEqual(v1Section.RubricId, paperCopy.RubricId);
        Assert.Equal("Rubric V1-B", paperCopy.Rubric!.Name);
        Assert.Contains("Updated Band 10", paperCopy.Rubric.Criteria.Single(c => c.CriterionName == "Range").BandDescriptorsJson);
    }

    [Fact]
    public void ClozeSampleAnswerHelper_ReSyncsKeyBlockWhenBlankItemsChangeAfterInitialSave()
    {
        var initial = ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(
            string.Empty,
            ["gestures", "should"]);
        Assert.NotNull(initial);
        Assert.True(initial!.Length >= ClozeSampleAnswerHelper.MinSampleAnswerLength);
        Assert.Equal(["gestures", "should"], ClozeTargetWordsExtractor.ExtractTargetWords(initial));

        var updated = ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(
            initial,
            ["polite", "greeting", "culture"]);
        Assert.NotNull(updated);
        Assert.True(updated!.Length >= ClozeSampleAnswerHelper.MinSampleAnswerLength);
        Assert.Equal(["polite", "greeting", "culture"], ClozeTargetWordsExtractor.ExtractTargetWords(updated));
        Assert.DoesNotContain("gestures", updated, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void WordReadingPolicy_EvaluateAutoApproval_RespectsThresholdEndingErrorAndToggle()
    {
        var clearReading = new WordReadingResult(10m, "Đọc đúng từ.");
        var ruleAutoOn = new ItemGroupRule(
            Code: "CLOZE",
            Label: "Cloze",
            Count: 5,
            Weight: 1m,
            PassageCount: 1,
            MissingEndingScorePercent: 50,
            FullCreditAccuracyThreshold: 80,
            AutoApproveClearMatches: true);
        var ruleAutoOff = ruleAutoOn with { AutoApproveClearMatches = false };

        PronunciationAssessmentSnapshot Snapshot(decimal accuracy, bool missingEnding = false, string errorType = "None") =>
            new(
                Provider: "azure_speech",
                AssessmentMode: "SCRIPTED",
                Locale: "en-US",
                AccuracyScore: accuracy,
                FluencyScore: 90m,
                ProsodyScore: 85m,
                CompletenessScore: 100m,
                PronunciationScore: accuracy,
                SpeechRateWpm: 110m,
                PauseCount: 0,
                MispronouncedWordCount: 0,
                OmissionCount: 0,
                Words: [new PronunciationWordDetail("gestures", 0, 500, accuracy, errorType, [], missingEnding)],
                AssessedAtUtc: DateTime.UtcNow);

        // Auto-approve succeeds only when toggle ON, ContentScore=10, Accuracy>=80, no missing ending, no service error
        var approved = WordReadingPolicy.EvaluateAutoApproval(clearReading, ruleAutoOn, Snapshot(88m), null, "gestures");
        Assert.False(approved.RequiresReview);
        Assert.Contains("88/100", approved.Feedback);

        // Below threshold -> requires lecturer review
        var belowThreshold = WordReadingPolicy.EvaluateAutoApproval(clearReading, ruleAutoOn, Snapshot(79m), null, "gestures");
        Assert.True(belowThreshold.RequiresReview);

        // Suspected missing ending -> requires lecturer review
        var missingEnding = WordReadingPolicy.EvaluateAutoApproval(clearReading, ruleAutoOn, Snapshot(90m, missingEnding: true), null, "gestures");
        Assert.True(missingEnding.RequiresReview);

        // Service error present -> requires lecturer review
        var serviceError = WordReadingPolicy.EvaluateAutoApproval(clearReading, ruleAutoOn, Snapshot(95m), "Azure timeout", "gestures");
        Assert.True(serviceError.RequiresReview);

        // Toggle OFF -> always requires lecturer review
        var disabled = WordReadingPolicy.EvaluateAutoApproval(clearReading, ruleAutoOff, Snapshot(95m), null, "gestures");
        Assert.True(disabled.RequiresReview);
    }

    private static OralExamDbContext CreateInMemoryDb()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"BlueprintRubricTests_{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static byte[] BuildRawSingleSheetXlsx(string sheetXml)
    {
        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            WriteZipEntry(archive, "xl/worksheets/sheet1.xml", sheetXml);
        }

        return ms.ToArray();
    }

    private static byte[] BuildSyntheticSpeakingRubricXlsx()
    {
        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var sharedStrings = new List<string>
            {
                "Band",
                "Range",
                "Accuracy",
                "Fluency",
                "Coherence",
                "Interaction",
                "10",
                "Broad range of language.",
                "High grammatical accuracy.",
                "Fluent and spontaneous.",
                "Clear, smoothly-flowing speech.",
                "Skilful turn-taking.",
                "9",
                "Performance shares features of Bands 8 and 10",
                "8",
                "Sufficient range of language.",
                "Good grammatical control.",
                "Even tempo.",
                "Some jumpiness in a long con\u00adtribution.",
                "Confirming comprehen\u00adsion.",
                "5",
                "Performance shares features of Bands 6 and 8",
                "3",
                "Performance shares features of Bands 6 and 8",
                "<2",
                "Says (almost) nothing"
            };

            var ssXml = new StringBuilder();
            ssXml.Append(@"<?xml version=""1.0"" encoding=""UTF-8""?><sst xmlns=""http://schemas.openxmlformats.org/spreadsheetml/2006/main"">");
            foreach (var s in sharedStrings)
            {
                ssXml.Append("<si><t>").Append(System.Security.SecurityElement.Escape(s)).Append("</t></si>");
            }
            ssXml.Append("</sst>");

            var sheetXml = """
                <?xml version="1.0" encoding="UTF-8"?>
                <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
                  <sheetData>
                    <row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="s"><v>1</v></c><c r="C3" t="s"><v>2</v></c><c r="D3" t="s"><v>3</v></c><c r="E3" t="s"><v>4</v></c><c r="F3" t="s"><v>5</v></c></row>
                    <row r="4"><c r="A4" t="s"><v>6</v></c><c r="B4" t="s"><v>7</v></c><c r="C4" t="s"><v>8</v></c><c r="D4" t="s"><v>9</v></c><c r="E4" t="s"><v>10</v></c><c r="F4" t="s"><v>11</v></c></row>
                    <row r="5"><c r="A5" t="s"><v>12</v></c><c r="B5" t="s"><v>13</v></c></row>
                    <row r="6"><c r="A6" t="s"><v>14</v></c><c r="B6" t="s"><v>15</v></c><c r="C6" t="s"><v>16</v></c><c r="D6" t="s"><v>17</v></c><c r="E6" t="s"><v>18</v></c><c r="F6" t="s"><v>19</v></c></row>
                    <row r="9"><c r="A9" t="s"><v>20</v></c><c r="B9" t="s"><v>21</v></c></row>
                    <row r="11"><c r="A11" t="s"><v>22</v></c><c r="B11" t="s"><v>23</v></c></row>
                    <row r="13"><c r="A13" t="s"><v>24</v></c><c r="B13" t="s"><v>25</v></c></row>
                  </sheetData>
                  <mergeCells count="4">
                    <mergeCell ref="B5:F5"/>
                    <mergeCell ref="B9:F9"/>
                    <mergeCell ref="B11:F11"/>
                    <mergeCell ref="B13:F13"/>
                  </mergeCells>
                </worksheet>
                """;

            WriteZipEntry(archive, "xl/sharedStrings.xml", ssXml.ToString());
            WriteZipEntry(archive, "xl/worksheets/sheet1.xml", sheetXml);
        }

        return ms.ToArray();
    }

    private static void WriteZipEntry(ZipArchive archive, string path, string content)
    {
        var entry = archive.CreateEntry(path);
        using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
        writer.Write(content);
    }
}
