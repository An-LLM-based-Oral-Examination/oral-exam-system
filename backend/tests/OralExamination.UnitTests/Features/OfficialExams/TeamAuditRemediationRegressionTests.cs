using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Moq;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.UpdateInClassShift;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftCurrentPassword;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.QuestionBank.Commands.DeleteRubric;
using OralExamination.Application.Features.QuestionBank.Commands.UpdateRubric;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class TeamAuditRemediationRegressionTests
{
    private static OralExamDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"team-audit-{Guid.NewGuid():N}")
            .Options);

    private static byte[] BuildSimpleXlsx(IReadOnlyList<IReadOnlyList<string>> rows)
    {
        static string ColRef(int colIndex)
        {
            var sb = new StringBuilder();
            var idx = colIndex;
            while (idx > 0)
            {
                idx--;
                sb.Insert(0, (char)('A' + (idx % 26)));
                idx /= 26;
            }
            return sb.ToString();
        }

        static string XmlEscape(string value) =>
            value.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;");

        var sheetSb = new StringBuilder();
        sheetSb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        sheetSb.Append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>");
        for (var r = 0; r < rows.Count; r++)
        {
            sheetSb.Append($"<row r=\"{r + 1}\">");
            for (var c = 0; c < rows[r].Count; c++)
            {
                var cellRef = $"{ColRef(c + 1)}{r + 1}";
                sheetSb.Append($"<c r=\"{cellRef}\" t=\"inlineStr\"><is><t>{XmlEscape(rows[r][c])}</t></is></c>");
            }
            sheetSb.Append("</row>");
        }
        sheetSb.Append("</sheetData></worksheet>");

        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            void AddEntry(string path, string content)
            {
                var entry = archive.CreateEntry(path);
                using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
                writer.Write(content);
            }

            AddEntry("[Content_Types].xml",
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/></Types>");
            AddEntry("_rels/.rels",
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>");
            AddEntry("xl/workbook.xml",
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"Rubric\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>");
            AddEntry("xl/_rels/workbook.xml.rels",
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>");
            AddEntry("xl/worksheets/sheet1.xml", sheetSb.ToString());
        }

        return ms.ToArray();
    }

    private sealed class StubHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        public int CallCount { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            CallCount++;
            return Task.FromResult(responder(request));
        }
    }

    [Fact(DisplayName = "H-02: Khóa sửa/xóa Rubric gắn vào Khung đề đã tham chiếu và chặn gắn Rubric khác môn")]
    public async Task BlueprintRubric_ImmutabilityAndCrossCourseGuards_BlockUnauthorizedOrCrossCourseMutations()
    {
        await using var db = CreateDbContext();

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "head.h02@fpt.edu.vn", FullName = "Head H02", Role = UserRole.DepartmentHead, IsActive = true };
        var courseA = new Course { Id = Guid.NewGuid(), SemesterId = sem.Id, Code = "ENT403", Name = "English 4", Credits = 3, DepartmentHeadUserId = head.Id, IsActive = true };
        var courseB = new Course { Id = Guid.NewGuid(), SemesterId = sem.Id, Code = "SWD392", Name = "Architecture", Credits = 3, DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = courseA.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var rubricA = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            Name = "Speaking CEFR",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Range", MaxScore = 5.00m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Accuracy", MaxScore = 5.00m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var rubricB = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseB.Id,
            Name = "SE Oral Rubric",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Knowledge", MaxScore = 5.00m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Analysis", MaxScore = 5.00m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            CreatedBy = head.Id,
            Name = "ENT403 Blueprint",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var section = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Part 1",
            DurationMinutes = 30,
            RubricId = rubricA.Id
        };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = qt.Id,
            Difficulty = "medium",
            MaxPoints = 10.00m
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            StructureId = structure.Id,
            SetCode = "ENT403-SET-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        };

        db.Semesters.Add(sem);
        db.Users.Add(head);
        db.Courses.AddRange(courseA, courseB);
        db.CourseQuestionTypes.Add(qt);
        db.Rubrics.AddRange(rubricA, rubricB);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamSets.Add(examSet);
        await db.SaveChangesAsync();

        // 1. DeleteRubricCommandHandler blocks deleting blueprint rubric
        var deleteHandler = new DeleteRubricCommandHandler(db);
        var deleteRes = await deleteHandler.Handle(new DeleteRubricCommand(head.Id, rubricA.Id), CancellationToken.None);
        deleteRes.IsSuccess.Should().BeFalse();
        deleteRes.Error.Should().Contain("CONFLICT");

        // 2. UpdateRubricCommandHandler blocks updating referenced blueprint rubric
        var updateHandler = new UpdateRubricCommandHandler(db);
        var updateRes = await updateHandler.Handle(
            new UpdateRubricCommand(
                head.Id,
                rubricA.Id,
                "Tampered Rubric",
                null,
                [
                    new RubricCriterionDraftDto("Range", 5m, 0.5m, BloomLevel.Understand, "Desc", 1),
                    new RubricCriterionDraftDto("Accuracy", 5m, 0.5m, BloomLevel.Understand, "Desc", 2)
                ]),
            CancellationToken.None);
        updateRes.IsSuccess.Should().BeFalse();
        updateRes.Error.Should().Contain("CONFLICT");

        // 3. DbContext ExamPaperProtection directly blocks mutating criterion of referenced blueprint rubric
        var trackedCriterion = await db.RubricCriteria.FirstAsync(c => c.RubricId == rubricA.Id);
        trackedCriterion.CriterionName = "Tampered Direct";
        var directMutate = () => db.SaveChangesAsync();
        await directMutate.Should().ThrowAsync<OneWayLockException>()
            .WithMessage("*bảo vệ bất biến*");
        db.ChangeTracker.Clear();

        // 4. Cross-course blueprint section rubric throws CROSS_COURSE_SECTION_RUBRIC
        var unrefStructure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            CreatedBy = head.Id,
            Name = "ENT403 Unref",
            StructureKind = ExamStructureKind.Mock,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 20,
            IsActive = false
        };
        var badSection = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = unrefStructure.Id,
            OrderIndex = 1,
            Title = "Bad Section",
            DurationMinutes = 20,
            RubricId = rubricB.Id
        };
        db.ExamStructures.Add(unrefStructure);
        db.ExamStructureSections.Add(badSection);
        var crossCourseSave = () => db.SaveChangesAsync();
        await crossCourseSave.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*CROSS_COURSE_SECTION_RUBRIC*");
    }

    [Fact(DisplayName = "H-03: ClozeSampleAnswerHelper đồng bộ [Keys:...] và xóa sạch từ cũ khi xóa hết blank")]
    public void ClozeSampleAnswerHelper_ReplacesLegacyKeysAndStripsWhenEmpty()
    {
        var updated = ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(
            "Sample intro text [Part1 Keys: (1) oldword, (2) ancient] trailing [Key: (1) dup]",
            ["customs", "respect"]);

        updated.Should().Contain("[Key: (1) customs, (2) respect]");
        updated.Should().NotContain("oldword");
        updated.Should().NotContain("dup");
        ClozeTargetWordsExtractor.ExtractTargetWords(updated).Should().Equal("customs", "respect");

        var cleared = ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(updated, []);
        cleared.Should().NotBeNullOrWhiteSpace();
        cleared!.Length.Should().BeGreaterThanOrEqualTo(50);
        cleared.Should().NotContain("customs");
        cleared.Should().NotContain("[Key:");
        ClozeTargetWordsExtractor.ExtractTargetWords(cleared).Should().BeEmpty();
    }

    [Fact(DisplayName = "H-06: SpeakingRubricExcelParser chặn header > 200 ký tự, > 10 tiêu chí và phân bổ trọng số cân bằng 2 chữ số thập phân")]
    public void SpeakingRubricExcelParser_EnforcesBoundsAndComputesBalanced2DecimalWeights()
    {
        // 1. 8 equal criteria => 1.25đ each => balanced 0.12m/0.13m weights matching DB numeric(3,2) (no 0.09 rounding dump!)
        var eightHeader = new List<string> { "Band" };
        var eightBand10 = new List<string> { "10" };
        for (var i = 1; i <= 8; i++)
        {
            eightHeader.Add($"Criterion {i}");
            eightBand10.Add($"Band 10 descriptor for criterion {i}.");
        }
        var eightRes = SpeakingRubricExcelParser.Parse(BuildSimpleXlsx([eightHeader, eightBand10]), "eight.xlsx");
        eightRes.IsSuccess.Should().BeTrue(eightRes.Error);
        eightRes.Value!.Criteria.Should().HaveCount(8);
        eightRes.Value.Criteria.Should().OnlyContain(c =>
            c.MaxScore == 1.25m
            && (c.Weight == 0.12m || c.Weight == 0.13m)
            && decimal.Round(c.Weight, 2) == c.Weight);
        eightRes.Value.Criteria.Sum(c => c.Weight).Should().Be(1.00m);

        // 2. 11 criteria => UNPROCESSABLE
        var elevenHeader = new List<string> { "Band" };
        var elevenBand10 = new List<string> { "10" };
        for (var i = 1; i <= 11; i++)
        {
            elevenHeader.Add($"Crit {i}");
            elevenBand10.Add($"Desc {i}");
        }
        var elevenRes = SpeakingRubricExcelParser.Parse(BuildSimpleXlsx([elevenHeader, elevenBand10]), "eleven.xlsx");
        elevenRes.IsSuccess.Should().BeFalse();
        elevenRes.Error.Should().Contain("tối đa 10 tiêu chí");

        // 3. Header > 200 chars => UNPROCESSABLE
        var oversizedRes = SpeakingRubricExcelParser.Parse(
            BuildSimpleXlsx([
                ["Band", "Range", new string('X', 205)],
                ["10", "Good range", "Good oversized"]
            ]),
            "oversized.xlsx");
        oversizedRes.IsSuccess.Should().BeFalse();
        oversizedRes.Error.Should().Contain("200 ký tự");
    }

    [Fact(DisplayName = "H-08: GeminiAiGradingService ném HttpRequestException thay vì chấm text rỗng thành 0đ khi audio bị từ chối")]
    public async Task GeminiAiGradingService_ThrowsInsteadOfEmptyTextFallback_WhenAudioRejectedAndTranscriptEmpty()
    {
        var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.BadRequest)
        {
            Content = new StringContent("{\"error\":{\"message\":\"Unsupported inline audio MIME type\"}}", Encoding.UTF8, "application/json")
        });
        var httpClient = new HttpClient(handler);
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKey"] = "test-key-h08",
                ["Gemini:Model"] = "gemini-3.8-flash"
            })
            .Build();

        var service = new GeminiAiGradingService(httpClient, config);
        var request = new AiGradingRequest
        {
            QuestionContent = "Describe your hometown.",
            SampleAnswer = new string('A', 60),
            CourseCode = "ENT403",
            Transcript = string.Empty,
            GradingMode = SlotGradingMode.AudioNativeRubric,
            StrictSingleModel = true,
            Criteria =
            [
                new AiGradingCriterion { Id = Guid.NewGuid().ToString(), Name = "Range", MaxScore = 5m, Weight = 0.5m },
                new AiGradingCriterion { Id = Guid.NewGuid().ToString(), Name = "Accuracy", MaxScore = 5m, Weight = 0.5m }
            ]
        };

        var audioBase64 = Convert.ToBase64String(new byte[] { 0x1A, 0x45, 0xDF, 0xA3, 0x01, 0x02 });
        var act = () => service.GradeAudioNativeAsync(request, audioBase64, "audio/webm", CancellationToken.None);
        await act.Should().ThrowAsync<HttpRequestException>()
            .WithMessage("*transcript is empty*");
        handler.CallCount.Should().Be(1);
    }

    [Fact(DisplayName = "M-07: PronunciationAssessmentStatuses phân biệt explicit NoSpeech khỏi ServiceError khi Whisper có text")]
    public void PronunciationAssessmentStatuses_ExplicitNoSpeech_ReturnsNoSpeechEvenWithTranscript()
    {
        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: true,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: "orange",
            suspiciousReason: null,
            isOversizedAudio: false,
            isExplicitNoSpeech: true).Should().Be(PronunciationAssessmentStatuses.NoSpeech);

        PronunciationAssessmentStatuses.Resolve(
            hasAssessment: false,
            serviceEnabledForCourse: true,
            slotEligible: true,
            hasAudio: true,
            isSharedMasterAudio: false,
            jobStatus: "completed",
            gradingStatus: "ai_graded",
            transcript: "customs").Should().Be(PronunciationAssessmentStatuses.ServiceError);
    }

    [Fact(DisplayName = "M-12: GetOfficialExamTicketStateQueryHandler trả đủ ResumeState và CompensatedSeconds")]
    public async Task GetOfficialExamTicketState_IncludesResumeStateAndCompensatedSeconds()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = DateOnly.FromDateTime(now.AddDays(-5)), EndDate = DateOnly.FromDateTime(now.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = sem.Id, Code = "ENT403", Name = "English", Credits = 3, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.m12@fpt.edu.vn", FullName = "SV M12", StudentCode = "SE180112", Role = UserRole.Student, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.m12@fpt.edu.vn", FullName = "EO M12", Role = UserRole.ExaminationOfficer, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "ENT403 FE", ExamDate = DateOnly.FromDateTime(now), Status = "in_progress", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101", MaxSeats = 24, StartTime = now.AddMinutes(-10), EndTime = now.AddMinutes(50), OriginalStartTime = now.AddMinutes(-10), OriginalEndTime = now.AddMinutes(50), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            ResumeState = "ACTIVE",
            CompensatedSeconds = 95,
            DeviceId = "DEV-M12-0000000001",
            ExamStartedAt = now.AddMinutes(-8),
            ExamDeadlineUtc = now.AddMinutes(51)
        };

        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.Users.AddRange(student, officer);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var handler = new GetOfficialExamTicketStateQueryHandler(db);
        var res = await handler.Handle(
            new GetOfficialExamTicketStateQuery(student.Id, ticket.Id, DeviceId: "DEV-M12-0000000001"),
            CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value!.ResumeState.Should().Be("ACTIVE");
        res.Value.CompensatedSeconds.Should().Be(95);
    }

    [Fact(DisplayName = "MF-03: PromotePaperQuestionsCommand giữ nguyên BandDescriptorsJson khi đưa câu hỏi từ đề lên kho")]
    public async Task PromotePaperQuestions_PreservesBandDescriptorsJsonOnClonedCriteria()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = DateOnly.FromDateTime(now.AddDays(-5)), EndDate = DateOnly.FromDateTime(now.AddDays(30)), IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "tbm.promote@fpt.edu.vn", FullName = "TBM Promote", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.promote@fpt.edu.vn", FullName = "GV Promote", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = sem.Id, Code = "ENT403", Name = "English", Credits = 3, DepartmentHeadUserId = head.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READING_MULTI_ORAL", Name = "Reading Oral", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "ENT403 Official", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };
        var bandsJson = "[{\"band\":\"10\",\"descriptor\":\"Wide lexical resource\"},{\"band\":\"8\",\"descriptor\":\"Good lexical resource\"}]";
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Speaking CEFR",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Range", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1, BandDescriptorsJson = bandsJson },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Accuracy", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2, BandDescriptorsJson = bandsJson }
            ]
        };
        var paperQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Promote Band Test",
            Content = "Describe a memorable trip.",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            Source = QuestionSource.Manual,
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsPaperCopy = true,
            IsActive = true
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "ENT403-P01",
            Status = ExamSetStatus.Official,
            IsActive = true,
            IsSampleSet = false
        };
        var link = new ExamSetQuestion
        {
            ExamSetId = examSet.Id,
            ExamQuestionId = paperQuestion.Id,
            OrderIndex = 1,
            IsBankQuestion = false
        };

        db.Semesters.Add(sem);
        db.Users.AddRange(head, lecturer);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(paperQuestion);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.Add(link);
        await db.SaveChangesAsync();

        var handler = new PromotePaperQuestionsCommandHandler(db);
        var res = await handler.Handle(
            new PromotePaperQuestionsCommand(examSet.Id, [paperQuestion.Id], head.Id, UserRole.DepartmentHead),
            CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        var promoted = await db.ExamQuestions
            .Include(x => x.Rubric).ThenInclude(r => r.Criteria)
            .AsNoTracking()
            .SingleAsync(x => !x.IsPaperCopy && x.BankCurationStatus == BankCurationStatus.CuratedIntoBank);
        promoted.Rubric.Criteria.Should().HaveCount(2);
        promoted.Rubric.Criteria.Should().OnlyContain(c => c.BandDescriptorsJson == bandsJson);
    }

    [Fact(DisplayName = "MF-03: SpeechCourseLanguage.IsEnglishAcademicCourse khớp regex ranh giới từ và UpdateRubric chặn > 10 tiêu chí / mô tả > 500 ký tự")]
    public async Task Mf03_EnglishAcademicCourseRegex_AndUpdateRubricBounds()
    {
        SpeechCourseLanguage.IsEnglishAcademicCourse(null, "ENT403").Should().BeTrue();
        SpeechCourseLanguage.IsEnglishAcademicCourse(null, "PEN401").Should().BeTrue();
        SpeechCourseLanguage.IsEnglishAcademicCourse(null, "ENG_SPEAK").Should().BeTrue();
        SpeechCourseLanguage.IsEnglishAcademicCourse("ENT27", "CUSTOM").Should().BeTrue();
        SpeechCourseLanguage.IsEnglishAcademicCourse(null, "ENW492").Should().BeFalse();
        SpeechCourseLanguage.IsEnglishAcademicCourse(null, "ENTERPRISE101").Should().BeFalse();
        SpeechCourseLanguage.IsEnglishAcademicCourse(null, "ENT12").Should().BeFalse();

        await using var db = CreateDbContext();
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "tbm.bounds@fpt.edu.vn", FullName = "TBM", Role = UserRole.DepartmentHead, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = sem.Id, Code = "PRN231", Name = "PRN", Credits = 3, DepartmentHeadUserId = head.Id, IsActive = true };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Editable Rubric",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        db.AddRange(sem, head, course, rubric);
        await db.SaveChangesAsync();

        var handler = new UpdateRubricCommandHandler(db);
        var tooManyCriteria = Enumerable.Range(1, 11)
            .Select(i => new RubricCriterionDraftDto($"C{i}", i == 11 ? 1m : 0.9m, 0.09m, BloomLevel.Apply, "Desc", i))
            .ToList();
        var resTooMany = await handler.Handle(
            new UpdateRubricCommand(head.Id, rubric.Id, "Rubric 11", null, tooManyCriteria),
            CancellationToken.None);
        resTooMany.IsSuccess.Should().BeFalse();
        resTooMany.Error.Should().Contain("tối đa 10 tiêu chí");

        var resLongDesc = await handler.Handle(
            new UpdateRubricCommand(
                head.Id,
                rubric.Id,
                "Rubric Long Desc",
                new string('D', 505),
                [
                    new RubricCriterionDraftDto("C1", 5m, 0.5m, BloomLevel.Apply, "Desc", 1),
                    new RubricCriterionDraftDto("C2", 5m, 0.5m, BloomLevel.Apply, "Desc", 2)
                ]),
            CancellationToken.None);
        resLongDesc.IsSuccess.Should().BeFalse();
        resLongDesc.Error.Should().Contain("500 ký tự");
    }

    [Fact(DisplayName = "MF-02 & MF-05: MockExamScorecard trả CloCode tổng hợp, UpdateInClassShiftValidator khớp Create, và CurrentPassword trả ShiftLocked khi FINALIZED")]
    public async Task Mf02AndMf05_ScorecardClo_UpdateShiftValidator_AndFinalizedPasswordStatus()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = DateOnly.FromDateTime(now.AddDays(-5)), EndDate = DateOnly.FromDateTime(now.AddDays(30)), IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.mf25@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.mf25@fpt.edu.vn", FullName = "SV", StudentCode = "SE180999", Role = UserRole.Student, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = sem.Id, Code = "PRN231", Name = "PRN231", Credits = 3, IsActive = true };
        var clo1 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Desc 1", OrderIndex = 1, IsActive = true };
        var clo2 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO2", Description = "Desc 2", OrderIndex = 2, IsActive = true };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Mock Rubric",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Content", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
        };
        var pq1 = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain DI.", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Understand, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var pq2 = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo2.Id, RubricId = rubric.Id, Title = "Q2", Content = "Explain CQRS.", SampleAnswer = new string('B', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var mockSession = new MockExamSession { Id = Guid.NewGuid(), CourseId = course.Id, StudentId = student.Id, Status = "graded", TotalScore = 8.5m, StartedAt = now.AddMinutes(-20), ExpiresAt = now.AddMinutes(10), SubmittedAt = now.AddMinutes(-5) };
        var a1 = new MockExamAnswer { Id = Guid.NewGuid(), SessionId = mockSession.Id, QuestionId = pq1.Id, AnswerText = "DI explanation", Status = "graded", AnsweredAt = now.AddMinutes(-15) };
        var a2 = new MockExamAnswer { Id = Guid.NewGuid(), SessionId = mockSession.Id, QuestionId = pq2.Id, AnswerText = "CQRS explanation", Status = "graded", AnsweredAt = now.AddMinutes(-10) };
        var cls = new Class { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerId = lecturer.Id, Code = "SE1801", Name = "SE1801", MaxStudents = 30, IsActive = true };
        var finalizedShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca Finalized",
            StartTime = now.AddHours(-2),
            EndTime = now.AddHours(-1),
            Status = "FINALIZED",
            IsLocked = true,
            TotpSecretKey = "JBSWY3DPEHPK3PXP"
        };

        var auditedShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca Audited",
            StartTime = now.AddHours(-3),
            EndTime = now.AddHours(-2),
            Status = "AUDITED",
            IsLocked = false,
            TotpSecretKey = "JBSWY3DPEHPK3PXP"
        };

        db.AddRange(sem, lecturer, student, course, clo1, clo2, rubric, pq1, pq2, mockSession, a1, a2, cls, finalizedShift, auditedShift);
        await db.SaveChangesAsync();

        var detailRes = await new GetMockExamSessionDetailQueryHandler(db)
            .Handle(new GetMockExamSessionDetailQuery(mockSession.Id, student.Id), CancellationToken.None);
        detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
        detailRes.Value!.CloCode.Should().Be("CLO1 · CLO2");

        var validator = new UpdateInClassShiftCommandValidator();
        var invalidUpdate = validator.Validate(new UpdateInClassShiftCommand(
            lecturer.Id, finalizedShift.Id, "Test", now.AddHours(1), now.AddHours(2),
            QuestionPoolMode: "SELECTED_POOL", TotalQuestionsPerStudent: 11, ExamDurationMinutes: 75));
        invalidUpdate.IsValid.Should().BeFalse();
        invalidUpdate.Errors.Should().Contain(e => e.ErrorMessage == InClassShiftErrors.InvalidPoolMode);

        var pwdRes = await new GetInClassShiftCurrentPasswordQueryHandler(db, Mock.Of<IPasswordHasher>())
            .Handle(new GetInClassShiftCurrentPasswordQuery(lecturer.Id, finalizedShift.Id), CancellationToken.None);
        pwdRes.IsSuccess.Should().BeFalse();
        pwdRes.Error.Should().Be(InClassShiftErrors.ShiftLocked);

        var auditedPwdRes = await new GetInClassShiftCurrentPasswordQueryHandler(db, Mock.Of<IPasswordHasher>())
            .Handle(new GetInClassShiftCurrentPasswordQuery(lecturer.Id, auditedShift.Id), CancellationToken.None);
        auditedPwdRes.IsSuccess.Should().BeFalse();
        auditedPwdRes.Error.Should().Be(InClassShiftErrors.ShiftClosed);
    }
}
