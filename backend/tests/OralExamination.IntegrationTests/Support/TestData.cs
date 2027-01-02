using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.IntegrationTests.Support;

internal sealed record AcademicData(Course Course, Rubric Rubric, CourseClo Clo, User Student, User Lecturer);
internal sealed record OfficialData(AcademicData Academic, StudentExamTicket Ticket, ExamQuestion Question);

internal static class TestData
{
    public static async Task<AcademicData> AcademicAsync(OralExamDbContext context)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var minEndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var semester = new Semester
        {
            Code = "IT" + suffix, Name = "Integration semester",
            StartDate = new DateOnly(2026, 1, 1),
            EndDate = minEndDate > new DateOnly(2026, 12, 31) ? minEndDate : new DateOnly(2026, 12, 31)
        };
        var student = new User { Email = suffix + "@student.example.test", FullName = "Integration Student" };
        var lecturer = new User { Email = suffix + "@lecturer.example.test", FullName = "Integration Lecturer", Role = "lecturer" };
        var course = new Course { Code = "IT" + suffix, Name = "Integration Course", Semester = semester };
        var rubric = new Rubric { Course = course, Name = "Integration Rubric" };
        var clo = new CourseClo { Course = course, CloCode = "CLO1", Description = "Integration outcome" };
        var assignment = new CourseLecturer { Course = course, LecturerUser = lecturer, AssignedByUser = lecturer, IsActive = true };
        context.AddRange(student, lecturer, rubric, clo, assignment);
        await context.SaveChangesAsync();
        return new(course, rubric, clo, student, lecturer);
    }

    public static async Task<OfficialData> OfficialAsync(OralExamDbContext context, bool locked = false,
        bool sharedRoleplay = false)
    {
        var academic = await AcademicAsync(context);
        var questionType = new CourseQuestionType
        {
            CourseId = academic.Course.Id,
            Code = "THEORY",
            Name = "Lý thuyết chuẩn",
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = academic.Lecturer.Id
        };
        var structure = new ExamStructure
        {
            CourseId = academic.Course.Id,
            Name = "Integration structure",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 30,
            CreatedBy = academic.Lecturer.Id,
            IsActive = true
        };
        var section = new ExamStructureSection
        {
            Structure = structure,
            OrderIndex = 1,
            Title = "Phần 1",
            DurationMinutes = 30
        };
        var slot = new ExamStructureSlot
        {
            Section = section,
            Structure = structure,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionType = questionType,
            CloId = academic.Clo.Id,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            MaxPoints = 10.00m,
            InputMode = ExamInputMode.VoiceWithTranscriptEdit,
            TranscriptBufferSeconds = 60,
            HasFollowUp = false,
            MaxFollowUpQuestions = 0
        };
        var session = new OfficialExamSession
        {
            CourseId = academic.Course.Id,
            SemesterId = academic.Course.SemesterId,
            ExamStructure = structure,
            Title = "Integration official session",
            ExamDate = new DateOnly(2026, 11, 14)
        };
        if (sharedRoleplay)
        {
            academic.Course.Code = "PEN401";
            session.ExamDistributionMode = ExamDistributionModes.SharedPerShift;
            questionType.ArchetypeCode = QuestionArchetype.AiRoleplay;
            slot.InputMode = ExamInputMode.VoiceOnly;
            slot.HasFollowUp = true;
            slot.MaxFollowUpQuestions = 1; // Legacy column required by the slot constraint.
            slot.GradingMode = SlotGradingMode.TranscriptRubric;
            slot.RoleplayRulesJson = """{"responseMode":"AUDIO_AND_TEXT"}""";
        }
        var question = new ExamQuestion
        {
            CourseId = academic.Course.Id,
            RubricId = academic.Rubric.Id,
            CloId = academic.Clo.Id,
            QuestionType = questionType,
            Structure = structure,
            Title = "Integration question",
            Content = "Explain a transaction."
        };
        var set = new ExamSet
        {
            CourseId = academic.Course.Id,
            Structure = structure,
            SetCode = "IT-SET",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Session = session,
            SemesterId = academic.Course.SemesterId,
            CourseId = academic.Course.Id,
            ExamSet = set,
            Structure = structure,
            SourceType = SessionSetSourceType.NewAuthored,
            HandedOverBy = academic.Lecturer.Id,
            HandedOverAt = DateTime.UtcNow
        };
        var candidate = new OfficialExamCandidate
        {
            Session = session,
            StudentId = academic.Student.Id,
            ImportedBy = academic.Lecturer.Id,
            ImportedAt = DateTime.UtcNow
        };
        var shift = new RealExamSessionShift
        {
            Session = session,
            ShiftName = "Integration shift",
            RoomLab = "IT-LAB",
            StartTime = DateTime.UtcNow.AddHours(-1),
            EndTime = DateTime.UtcNow.AddHours(1)
        };
        var ticket = new StudentExamTicket
        {
            Shift = shift,
            StudentId = academic.Student.Id,
            Candidate = candidate,
            SessionSet = sessionSet,
            SeatNumber = 1,
            IpAddress = "127.0.0.1",
            Status = locked ? ExamTicketStatus.Locked : ExamTicketStatus.InProgress,
            IsLocked = locked,
            AudioVerifiedAt = DateTime.UtcNow,
            AudioObjectKey = "integration/test.webm",
            AudioHashSha256 = new string('a', 64)
        };
        context.AddRange(
            questionType,
            section,
            slot,
            sessionSet,
            candidate,
            ticket,
            new ExamSetQuestion { ExamSet = set, ExamQuestion = question, StructureSlot = slot, OrderIndex = 1 });
        await context.SaveChangesAsync();
        return new(academic, ticket, question);
    }
}
