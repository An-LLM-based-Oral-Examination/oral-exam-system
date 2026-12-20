using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.Appeals.Commands.AssignAppealLecturer;
using OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;
using OralExamination.Application.Features.Appeals.Commands.ReviewAppealDecision;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class AppealWorkflowPostgresTests(PostgresFixture fixture)
{
    [Fact]
    public async Task ConcurrentAssignments_ForLastLecturerSlot_CommitOnlyOne()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId;
        Guid lecturerId;
        Guid firstAppealId;
        Guid secondAppealId;

        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed, locked: true);
            lecturerId = data.Academic.Lecturer.Id;
            var officer = new User
            {
                Email = $"{Guid.NewGuid():N}@officer.example.test",
                FullName = "Appeal Officer",
                Role = UserRole.ExaminationOfficer,
                IsActive = true
            };
            seed.Users.Add(officer);
            officerId = officer.Id;

            for (var index = 0; index < 23; index++)
            {
                seed.AppealRequests.Add(NewAppeal(data.Ticket.Id, data.Academic.Student.Id, data.Ticket.Shift.SessionId, lecturerId, AppealStatus.AssignedToLecturer, index));
            }

            var first = NewAppeal(data.Ticket.Id, data.Academic.Student.Id, data.Ticket.Shift.SessionId, officerId, AppealStatus.SubmittedToExamOffice, 24);
            var second = NewAppeal(data.Ticket.Id, data.Academic.Student.Id, data.Ticket.Shift.SessionId, officerId, AppealStatus.SubmittedToExamOffice, 25);
            firstAppealId = first.Id;
            secondAppealId = second.Id;
            seed.AppealRequests.AddRange(first, second);
            await seed.SaveChangesAsync();
        }

        await using var firstContext = database.CreateContext();
        await using var secondContext = database.CreateContext();
        var results = await Task.WhenAll(
            new AssignAppealLecturerCommandHandler(firstContext).Handle(
                new AssignAppealLecturerCommand(firstAppealId, officerId, lecturerId), default),
            new AssignAppealLecturerCommandHandler(secondContext).Handle(
                new AssignAppealLecturerCommand(secondAppealId, officerId, lecturerId), default));

        results.Count(result => result.IsSuccess).Should().Be(1);
        results.Count(result => !result.IsSuccess && result.Error.StartsWith("CONFLICT:"))
            .Should().Be(1);

        await using var verify = database.CreateContext();
        (await verify.AppealRequests.CountAsync(appeal => appeal.AssignedTo == lecturerId &&
            (appeal.Status == AppealStatus.AssignedToLecturer || appeal.Status == AppealStatus.RegradedByLecturer)))
            .Should().Be(24);
        (await verify.AuditLogs.CountAsync(log => log.Action == "APPEAL_STATUS_CHANGED" &&
            (log.EntityId == firstAppealId || log.EntityId == secondAppealId))).Should().Be(1);
        (await verify.Notifications.CountAsync(notification => notification.UserId == lecturerId &&
            notification.Type == "APPEAL_ASSIGNED" &&
            (notification.RelatedEntityId == firstAppealId || notification.RelatedEntityId == secondAppealId)))
            .Should().Be(1);
    }

    [Fact]
    public async Task ConcurrentApprovals_ForDifferentSubmissions_KeepTicketAuditAggregateConsistent()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId;
        Guid firstAppealId;
        Guid secondAppealId;
        Guid ticketId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var officer = new User
            {
                Email = $"{Guid.NewGuid():N}@officer.example.test",
                FullName = "Decision Officer",
                Role = UserRole.ExaminationOfficer,
                IsActive = true
            };
            var questionType = new CourseQuestionType
            {
                CourseId = academic.Course.Id,
                Code = "THEORY",
                Name = "Lý thuyết",
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = academic.Lecturer.Id
            };
            var structure = new ExamStructure
            {
                CourseId = academic.Course.Id,
                Name = "Two-slot weighted blueprint",
                StructureKind = ExamStructureKind.Official,
                Version = 1,
                TotalQuestions = 2,
                DurationMinutes = 30,
                CreatedBy = academic.Lecturer.Id,
                IsActive = true
            };
            var section = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Structure = structure, Section = section, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = questionType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m };
            var slot2 = new ExamStructureSlot { Structure = structure, Section = section, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionType = questionType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m };
            var firstQuestion = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = questionType, Structure = structure, Title = "First question", Content = "Explain atomicity." };
            var secondQuestion = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = questionType, Structure = structure, Title = "Second integration question", Content = "Explain isolation.", KeyPoints = "[]" };
            var examSet = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "APPEAL-2Q", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "Appeal 2Q Session", ExamDate = new DateOnly(2026, 11, 14) };
            var sessionSet = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = examSet, Structure = structure, HandedOverBy = academic.Lecturer.Id };
            var candidate = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Appeal shift", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1) };
            var ticket = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = candidate, SessionSet = sessionSet, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true };
            var firstSubmission = new ExamQuestionSubmission { Ticket = ticket, ExamQuestion = firstQuestion, AiScore = 5m, FinalScore = 5m, GradingStatus = "audited" };
            var secondSubmission = new ExamQuestionSubmission { Ticket = ticket, ExamQuestion = secondQuestion, AiScore = 5m, FinalScore = 5m, GradingStatus = "audited" };

            seed.AddRange(
                officer, questionType, structure, section, slot1, slot2, firstQuestion, secondQuestion,
                examSet, session, sessionSet, candidate, shift, ticket, firstSubmission, secondSubmission,
                new ExamSetQuestion { ExamSet = examSet, ExamQuestion = firstQuestion, StructureSlot = slot1, OrderIndex = 1 },
                new ExamSetQuestion { ExamSet = examSet, ExamQuestion = secondQuestion, StructureSlot = slot2, OrderIndex = 2 },
                new LecturerAudit
                {
                    Ticket = ticket,
                    LecturerId = academic.Lecturer.Id,
                    OriginalAiScore = 5m,
                    AuditedScore = 5m,
                    OverrideReason = "Initial locked grade.",
                    IsLocked = true
                });
            await seed.SaveChangesAsync();

            ticketId = ticket.Id;
            officerId = officer.Id;

            var first = NewAppeal(ticket.Id, academic.Student.Id, session.Id, academic.Lecturer.Id, AppealStatus.RegradedByLecturer, 1);
            first.SubmissionId = firstSubmission.Id;
            first.ProposedScore = 7m;
            var second = NewAppeal(ticket.Id, academic.Student.Id, session.Id, academic.Lecturer.Id, AppealStatus.RegradedByLecturer, 2);
            second.SubmissionId = secondSubmission.Id;
            second.ProposedScore = 9m;
            firstAppealId = first.Id;
            secondAppealId = second.Id;
            seed.AddRange(first, second);
            await seed.SaveChangesAsync();
        }

        await using var firstContext = database.CreateContext();
        await using var secondContext = database.CreateContext();
        var decisions = await Task.WhenAll(
            new ReviewAppealDecisionCommandHandler(firstContext).Handle(
                new ReviewAppealDecisionCommand(firstAppealId, officerId, AppealStatus.Approved, 7m, "Approve first independent regrade."), default),
            new ReviewAppealDecisionCommandHandler(secondContext).Handle(
                new ReviewAppealDecisionCommand(secondAppealId, officerId, AppealStatus.Approved, 9m, "Approve second independent regrade."), default));

        decisions.Should().OnlyContain(decision => decision.IsSuccess);

        await using var verify = database.CreateContext();
        (await verify.ExamQuestionSubmissions.Where(submission => submission.TicketId == ticketId)
            .OrderBy(submission => submission.FinalScore).Select(submission => submission.FinalScore).ToListAsync())
            .Should().Equal(7m, 9m);
        (await verify.LecturerAudits.SingleAsync(audit => audit.TicketId == ticketId)).AuditedScore.Should().Be(8m);
        (await verify.AuditLogs.CountAsync(log => log.Action == "APPEAL_STATUS_CHANGED" &&
            (log.EntityId == firstAppealId || log.EntityId == secondAppealId))).Should().Be(2);
    }

    [Fact]
    public async Task ConcurrentAssignments_ForTwelfthDistinctStudentInCourseSemester_CommitOnlyOne()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId;
        Guid lecturerId;
        Guid firstAppealId;
        Guid secondAppealId;

        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed, locked: true);
            lecturerId = data.Academic.Lecturer.Id;
            var officer = new User
            {
                Email = $"{Guid.NewGuid():N}@officer.example.test",
                FullName = "Course Cap Officer",
                Role = UserRole.ExaminationOfficer,
                IsActive = true
            };
            seed.Users.Add(officer);
            officerId = officer.Id;

            var sessionId = data.Ticket.Shift.SessionId;
            var shiftId = data.Ticket.ShiftId;

            // Seed 11 distinct students already assigned to lecturerId in this (course, semester)
            for (var index = 1; index <= 11; index++)
            {
                var student = new User
                {
                    Email = $"cap-sv-{index}-{Guid.NewGuid():N}@student.example.test",
                    FullName = $"Cap Student {index}",
                    StudentCode = $"SE26{index:D4}",
                    Role = UserRole.Student,
                    IsActive = true
                };
                var candidate = new OfficialExamCandidate
                {
                    SessionId = sessionId,
                    Student = student,
                    ImportedBy = officer.Id
                };
                var ticket = new StudentExamTicket
                {
                    ShiftId = shiftId,
                    Student = student,
                    Candidate = candidate,
                    SeatNumber = index + 1,
                    Status = ExamTicketStatus.Locked,
                    IsLocked = true
                };
                seed.Users.Add(student);
                seed.OfficialExamCandidates.Add(candidate);
                seed.StudentExamTickets.Add(ticket);
                seed.AppealRequests.Add(NewAppeal(ticket.Id, student.Id, sessionId, lecturerId, AppealStatus.AssignedToLecturer, index));
            }

            // Two new distinct students (#12 and #13) racing for the 12th distinct-student slot
            var student12 = new User { Email = $"cap-sv-12-{Guid.NewGuid():N}@student.example.test", FullName = "Cap Student 12", StudentCode = "SE260012", Role = UserRole.Student, IsActive = true };
            var student13 = new User { Email = $"cap-sv-13-{Guid.NewGuid():N}@student.example.test", FullName = "Cap Student 13", StudentCode = "SE260013", Role = UserRole.Student, IsActive = true };
            var candidate12 = new OfficialExamCandidate { SessionId = sessionId, Student = student12, ImportedBy = officer.Id };
            var candidate13 = new OfficialExamCandidate { SessionId = sessionId, Student = student13, ImportedBy = officer.Id };
            var ticket12 = new StudentExamTicket { ShiftId = shiftId, Student = student12, Candidate = candidate12, SeatNumber = 14, Status = ExamTicketStatus.Locked, IsLocked = true };
            var ticket13 = new StudentExamTicket { ShiftId = shiftId, Student = student13, Candidate = candidate13, SeatNumber = 15, Status = ExamTicketStatus.Locked, IsLocked = true };
            var appeal12 = NewAppeal(ticket12.Id, student12.Id, sessionId, officerId, AppealStatus.SubmittedToExamOffice, 12);
            var appeal13 = NewAppeal(ticket13.Id, student13.Id, sessionId, officerId, AppealStatus.SubmittedToExamOffice, 13);
            appeal12.AssignedTo = null;
            appeal13.AssignedTo = null;
            firstAppealId = appeal12.Id;
            secondAppealId = appeal13.Id;

            seed.Users.AddRange(student12, student13);
            seed.OfficialExamCandidates.AddRange(candidate12, candidate13);
            seed.StudentExamTickets.AddRange(ticket12, ticket13);
            seed.AppealRequests.AddRange(appeal12, appeal13);
            await seed.SaveChangesAsync();
        }

        await using var firstContext = database.CreateContext();
        await using var secondContext = database.CreateContext();
        var results = await Task.WhenAll(
            new AssignAppealLecturerCommandHandler(firstContext).Handle(
                new AssignAppealLecturerCommand(firstAppealId, officerId, lecturerId), default),
            new AssignAppealLecturerCommandHandler(secondContext).Handle(
                new AssignAppealLecturerCommand(secondAppealId, officerId, lecturerId), default));

        results.Count(r => r.IsSuccess).Should().Be(1);
        results.Count(r => !r.IsSuccess && r.Error.StartsWith("CONFLICT:")).Should().Be(1);

        await using var verify = database.CreateContext();
        var distinctStudents = await verify.AppealRequests
            .Where(a => a.AssignedTo == lecturerId && a.Status == AppealStatus.AssignedToLecturer)
            .Select(a => a.StudentId)
            .Distinct()
            .CountAsync();
        distinctStudents.Should().Be(12);
    }

    [Fact]
    public async Task ConcurrentReassignAndDirectRegrade_SerializeWithoutDeadlock()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId;
        Guid lecturerAId;
        Guid lecturerBId;
        Guid appealId;

        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed, locked: false);
            lecturerAId = data.Academic.Lecturer.Id;
            var officer = new User { Email = $"{Guid.NewGuid():N}@officer.example.test", FullName = "Reassign Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
            var lecturerB = new User { Email = $"{Guid.NewGuid():N}@lecturer.example.test", FullName = "Replacement Lecturer", Role = UserRole.Lecturer, IsActive = true };
            seed.Users.AddRange(officer, lecturerB);
            seed.CourseLecturers.Add(new CourseLecturer
            {
                CourseId = data.Academic.Course.Id,
                SemesterId = data.Academic.Course.SemesterId,
                LecturerUserId = lecturerB.Id,
                AssignedByUserId = officer.Id,
                IsActive = true
            });
            seed.LecturerAudits.Add(new LecturerAudit
            {
                TicketId = data.Ticket.Id,
                LecturerId = officer.Id,
                OriginalAiScore = 6m,
                AuditedScore = 6m,
                OverrideReason = "Initial locked score",
                IsLocked = true
            });
            data.Ticket.Status = ExamTicketStatus.Locked;
            data.Ticket.IsLocked = true;
            var appeal = NewAppeal(data.Ticket.Id, data.Academic.Student.Id, data.Ticket.Shift.SessionId, lecturerAId, AppealStatus.AssignedToLecturer, 1);
            seed.AppealRequests.Add(appeal);
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            lecturerBId = lecturerB.Id;
            appealId = appeal.Id;
        }

        await using var reassignContext = database.CreateContext();
        await using var regradeContext = database.CreateContext();

        var reassignTask = new AssignAppealLecturerCommandHandler(reassignContext).Handle(
            new AssignAppealLecturerCommand(appealId, officerId, lecturerBId), default);
        var regradeTask = new RegradeAppealCommandHandler(regradeContext).Handle(
            new RegradeAppealCommand(appealId, lecturerAId, 8.5m, "Chấm lại trực tiếp từ giảng viên A."), default);

        var results = await Task.WhenAll(reassignTask, regradeTask);
        results.Count(r => r.IsSuccess).Should().Be(1, "chỉ đúng 1 thao tác thắng cuộc khi đổi GV và chấm lại chạy đồng thời");
        results.Count(r => !r.IsSuccess).Should().Be(1);

        await using var verify = database.CreateContext();
        var persisted = await verify.AppealRequests.SingleAsync(a => a.Id == appealId);
        if (results[1].IsSuccess)
        {
            persisted.Status.Should().Be(AppealStatus.Approved);
            persisted.AssignedTo.Should().Be(lecturerAId);
            persisted.ProposedScore.Should().Be(8.5m);
            (await verify.LecturerAudits.SingleAsync(a => a.TicketId == persisted.TicketId)).AuditedScore.Should().Be(8.5m);
        }
        else
        {
            persisted.Status.Should().Be(AppealStatus.AssignedToLecturer);
            persisted.AssignedTo.Should().Be(lecturerBId);
            (await verify.LecturerAudits.SingleAsync(a => a.TicketId == persisted.TicketId)).AuditedScore.Should().Be(6m);
        }
    }

    [Fact]
    public async Task ConcurrentDirectRegrades_ForDifferentSubmissions_KeepTicketAuditAndCertificateHashConsistent()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid lecturerId;
        Guid firstAppealId;
        Guid secondAppealId;
        Guid ticketId;
        Guid shiftId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var questionType = new CourseQuestionType
            {
                CourseId = academic.Course.Id,
                Code = "THEORY3",
                Name = "Lý thuyết 3 bước",
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = academic.Lecturer.Id
            };
            var structure = new ExamStructure
            {
                CourseId = academic.Course.Id,
                Name = "Two-slot 3-step blueprint",
                StructureKind = ExamStructureKind.Official,
                Version = 1,
                TotalQuestions = 2,
                DurationMinutes = 30,
                CreatedBy = academic.Lecturer.Id,
                IsActive = true
            };
            var section = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Structure = structure, Section = section, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = questionType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m };
            var slot2 = new ExamStructureSlot { Structure = structure, Section = section, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionType = questionType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m };
            var firstQuestion = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = questionType, Structure = structure, Title = "First 3-step question", Content = "Explain atomicity." };
            var secondQuestion = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = questionType, Structure = structure, Title = "Second 3-step question", Content = "Explain isolation.", KeyPoints = "[]" };
            var examSet = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "APPEAL-3STEP-2Q", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "Appeal 3-Step Session", ExamDate = new DateOnly(2026, 11, 15) };
            var sessionSet = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = examSet, Structure = structure, HandedOverBy = academic.Lecturer.Id };
            var candidate = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "3-step shift", RoomLab = "Lab 2", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1) };
            var ticket = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = candidate, SessionSet = sessionSet, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true };
            var firstSubmission = new ExamQuestionSubmission { Ticket = ticket, ExamQuestion = firstQuestion, AiScore = 5m, FinalScore = 5m, GradingStatus = "audited" };
            var secondSubmission = new ExamQuestionSubmission { Ticket = ticket, ExamQuestion = secondQuestion, AiScore = 5m, FinalScore = 5m, GradingStatus = "audited" };

            var independentRegrader = new User
            {
                Email = $"regrader-3step-{Guid.NewGuid():N}@test.local",
                FullName = "Giảng viên Phúc khảo Độc lập",
                Role = UserRole.Lecturer,
                IsActive = true
            };
            seed.Users.Add(independentRegrader);
            seed.AddRange(
                questionType, structure, section, slot1, slot2, firstQuestion, secondQuestion,
                examSet, session, sessionSet, candidate, shift, ticket, firstSubmission, secondSubmission,
                new ExamSetQuestion { ExamSet = examSet, ExamQuestion = firstQuestion, StructureSlot = slot1, OrderIndex = 1 },
                new ExamSetQuestion { ExamSet = examSet, ExamQuestion = secondQuestion, StructureSlot = slot2, OrderIndex = 2 },
                new LecturerAudit
                {
                    Ticket = ticket,
                    LecturerId = academic.Lecturer.Id,
                    OriginalAiScore = 5m,
                    AuditedScore = 5m,
                    OverrideReason = "Initial locked grade.",
                    IsLocked = true
                });
            await seed.SaveChangesAsync();

            lecturerId = independentRegrader.Id;
            ticketId = ticket.Id;
            shiftId = shift.Id;

            var first = NewAppeal(ticket.Id, academic.Student.Id, session.Id, lecturerId, AppealStatus.AssignedToLecturer, 1);
            first.SubmissionId = firstSubmission.Id;
            var second = NewAppeal(ticket.Id, academic.Student.Id, session.Id, lecturerId, AppealStatus.AssignedToLecturer, 2);
            second.SubmissionId = secondSubmission.Id;
            firstAppealId = first.Id;
            secondAppealId = second.Id;
            seed.AddRange(first, second);
            await seed.SaveChangesAsync();
        }

        await using var firstContext = database.CreateContext();
        await using var secondContext = database.CreateContext();
        var results = await Task.WhenAll(
            new RegradeAppealCommandHandler(firstContext).Handle(
                new RegradeAppealCommand(firstAppealId, lecturerId, 7m, "Chấm lại câu 1 đạt 7 điểm."), default),
            new RegradeAppealCommandHandler(secondContext).Handle(
                new RegradeAppealCommand(secondAppealId, lecturerId, 9m, "Chấm lại câu 2 đạt 9 điểm."), default));

        results.Should().OnlyContain(r => r.IsSuccess);
        results.Should().OnlyContain(r => r.Value.Status == AppealStatus.Approved);

        await using var verify = database.CreateContext();
        (await verify.ExamQuestionSubmissions.Where(s => s.TicketId == ticketId)
            .OrderBy(s => s.FinalScore).Select(s => s.FinalScore).ToListAsync())
            .Should().Equal(7m, 9m);
        (await verify.LecturerAudits.SingleAsync(a => a.TicketId == ticketId)).AuditedScore.Should().Be(8m);
        (await verify.RealExamSessionShifts.SingleAsync(s => s.Id == shiftId)).CertificateHash.Should().NotBeNullOrWhiteSpace();
    }

    private static AppealRequest NewAppeal(Guid ticketId, Guid studentId, Guid sessionId, Guid assignedTo, string status, int index) => new()
    {
        TicketId = ticketId,
        StudentId = studentId,
        SessionId = sessionId,
        Reason = $"Integration appeal {index}",
        Status = status,
        AssignedTo = assignedTo,
        OriginalScore = 5m,
        CreatedAt = DateTime.UtcNow.AddMinutes(-index),
        UpdatedAt = DateTime.UtcNow.AddMinutes(-index)
    };
}
