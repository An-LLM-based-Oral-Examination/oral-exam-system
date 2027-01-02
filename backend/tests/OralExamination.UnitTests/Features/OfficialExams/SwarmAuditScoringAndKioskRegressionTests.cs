using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.Commands.ReviewAppealDecision;
using OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Application.Features.DeadLetterQueue.Commands.ReplayDlqTask;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CreateAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.SealOfficialExamAudio;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using OralExamination.Infrastructure.Services;
using Xunit;
using DlqEntity = OralExamination.Domain.Entities.DeadLetterQueue;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class SwarmAuditScoringAndKioskRegressionTests
{
    private const string DeviceA = "BYOD-SWARM-LAPTOP-A-0001";
    private const string ValidSha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public DateTime UtcNow { get; set; } = DateTime.SpecifyKind(utcNow, DateTimeKind.Utc);
        public override DateTimeOffset GetUtcNow() => new(UtcNow, TimeSpan.Zero);
    }

    private static OralExamDbContext CreateDbContext(string? dbName = null, bool withOneWayLock = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"swarm-eo-kiosk-{Guid.NewGuid():N}");
        if (withOneWayLock)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private static User MakeUser(string role, string prefix, string? studentCode = null, bool isActive = true) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{prefix}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {prefix}",
        StudentCode = studentCode,
        Role = role,
        IsActive = isActive
    };

    // =========================================================================
    // SWARM-EO-01: VerifyGradeCertificate + GetAppealEvidence + ScoreAggregator
    // =========================================================================

    [Fact(DisplayName = "SWARM-EO-01: VerifyGradeCertificate & GetAppealEvidence tải đủ trọng số Slot/Details, WeightedAi/Final tính bù follow-up, và ScoreAggregator tôn trọng audited=AiScore & xóa Details cũ khi override")]
    public async Task WeightedCertificate_AppealEvidence_AndScoreAggregator_StayConsistentWithFollowUps()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-01");
        var examiner = MakeUser(UserRole.Lecturer, "ex-01");
        var regrader = MakeUser(UserRole.Lecturer, "rg-01");
        var student = MakeUser(UserRole.Student, "sv-01", "SE188001");

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "THEORY", Name = "Lý thuyết trọng số", IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "Weighted 30/70", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
        var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần Cơ bản", DurationMinutes = 10 };
        var sec2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "Phần Chuyên sâu", DurationMinutes = 20 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec1.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, Difficulty = QuestionDifficulty.Easy, MaxPoints = 3.00m, HasFollowUp = true, MaxFollowUpQuestions = 2 };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec2.Id, SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, Difficulty = QuestionDifficulty.Hard, MaxPoints = 7.00m, HasFollowUp = false, MaxFollowUpQuestions = 0 };

        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric 10", TotalMaxScore = 10m, IsActive = true };
        var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 };
        var c2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Depth", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 };

        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain SOLID", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q2", Content = "Explain CQRS", SampleAnswer = new string('B', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "W-SET-01", Status = ExamSetStatus.Official, IsActive = true };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
        var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 };

        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE SWD392", ExamDate = new(2026, 11, 20), Status = "in_progress", CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-10), ProctorUserId = officer.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Completed, IsExamPublished = true };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.AiGraded, IsLocked = false };

        var sub1Main = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, IsFollowUp = false, FollowUpIndex = 0, TranscriptWhisper = "SOLID main", AiScore = 5.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-40) };
        var sub1Fu = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, IsFollowUp = true, ParentSubmissionId = sub1Main.Id, FollowUpIndex = 1, FollowUpPrompt = "Give example?", TranscriptWhisper = "SOLID FU", AiScore = 8.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-39) };
        var sub2Main = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q2.Id, IsFollowUp = false, FollowUpIndex = 0, TranscriptWhisper = "CQRS main", AiScore = 10.0m, GradingStatus = "ai_graded", SubmittedAt = DateTime.UtcNow.AddMinutes(-38) };

        var eval1Main = new AiEvaluation
        {
            Id = Guid.NewGuid(), AnswerType = "exam", StudentId = student.Id, ExamSubmissionId = sub1Main.Id, TotalScore = 5.0m, ConfidenceScore = 0.90m, EvaluatedAt = DateTime.UtcNow.AddMinutes(-30),
            Details = [new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = c1.Id, Score = 4.0m }, new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = c2.Id, Score = 1.0m }]
        };
        var eval1Fu = new AiEvaluation
        {
            Id = Guid.NewGuid(), AnswerType = "exam", StudentId = student.Id, ExamSubmissionId = sub1Fu.Id, TotalScore = 8.0m, ConfidenceScore = 0.90m, EvaluatedAt = DateTime.UtcNow.AddMinutes(-29),
            Details = [new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = c1.Id, Score = 3.0m }, new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = c2.Id, Score = 5.0m }]
        };
        // Criterion merge for Q1: max(4,3) + max(1,5) = 9.0 -> weighted = 9.0 * 3/10 = 2.70; Q2 = 10.0 * 7/10 = 7.00; total = 9.70!
        var eval2Main = new AiEvaluation
        {
            Id = Guid.NewGuid(), AnswerType = "exam", StudentId = student.Id, ExamSubmissionId = sub2Main.Id, TotalScore = 10.0m, ConfidenceScore = 0.95m, EvaluatedAt = DateTime.UtcNow.AddMinutes(-28),
            Details = [new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = c1.Id, Score = 5.0m }, new AiEvaluationDetail { Id = Guid.NewGuid(), CriterionId = c2.Id, Score = 5.0m }]
        };

        db.AddRange(officer, examiner, regrader, student, semester, course, qType, structure, sec1, sec2, slot1, slot2, rubric, c1, c2, q1, q2, examSet, esq1, esq2, session, sessionSet, shift, ticket, sub1Main, sub1Fu, sub2Main, eval1Main, eval1Fu, eval2Main);
        await db.SaveChangesAsync();

        // 1. FinalizeShiftGrading -> PublishGrades -> computes hash with weighted slots + AiEvaluations.Details (9.70m)
        var finalize = await new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommandHandler(db)
            .Handle(new OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading.FinalizeShiftGradingCommand(examiner.Id, shift.Id), default);
        finalize.IsSuccess.Should().BeTrue(finalize.Error);

        var publish = await new PublishGradesCommandHandler(db).Handle(new PublishGradesCommand(shift.Id, officer.Id), default);
        publish.IsSuccess.Should().BeTrue(publish.Error);
        var certHash = (await db.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shift.Id)).CertificateHash!;

        // 2. VerifyGradeCertificate MUST return VALID with 9.70m (NOT false TAMPERED!)
        var verify = await new VerifyGradeCertificateQueryHandler(db).Handle(new VerifyGradeCertificateQuery(certHash), default);
        verify.IsSuccess.Should().BeTrue(verify.Error);
        verify.Value.Status.Should().Be("VALID");
        verify.Value.IsTampered.Should().BeFalse();
        verify.Value.StudentScores.Single().FinalScore.Should().Be(9.70m);

        // 3. GetAppealEvidence loads Section/Slot/QuestionType & computes WeightedAiScore/WeightedFinalScore with follow-up (2.70m + 7.00m = 9.70m)
        var appeal = new AppealRequest
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id,
            Reason = "Kiểm tra trọng số", Status = AppealStatus.AssignedToLecturer, AssignedTo = regrader.Id, OriginalScore = 9.70m
        };
        db.AppealRequests.Add(appeal);
        await db.SaveChangesAsync();

        var appealEvidence = await new GetAppealEvidenceQueryHandler(db).Handle(new GetAppealEvidenceQuery(appeal.Id, regrader.Id), default);
        appealEvidence.IsSuccess.Should().BeTrue(appealEvidence.Error);
        appealEvidence.Value.TicketTotalFinalScore.Should().Be(9.70m);
        appealEvidence.Value.MainSubmissions.Should().HaveCount(2);
        var q1Item = appealEvidence.Value.MainSubmissions!.Single(m => m.ExamQuestionId == q1.Id);
        q1Item.SectionId.Should().Be(sec1.Id);
        q1Item.SectionTitle.Should().Be("Phần Cơ bản");
        q1Item.QuestionTypeName.Should().Be("Lý thuyết trọng số");
        q1Item.MaxPoints.Should().Be(3.00m);
        q1Item.WeightedAiScore.Should().Be(2.70m);
        q1Item.WeightedFinalScore.Should().Be(2.70m);
        appealEvidence.Value.MainSubmissions!.Sum(m => m.WeightedFinalScore ?? 0m).Should().Be(9.70m);

        // 4. ScoreAggregator: explicit audited main with FinalScore == AiScore (5.0) must NOT be overridden by follow-up (8.0)
        var auditedMain = new ExamQuestionSubmission { ExamQuestionId = q1.Id, AiScore = 5.0m, FinalScore = 5.0m, GradingStatus = "audited" };
        var fuSub = new ExamQuestionSubmission { ExamQuestionId = q1.Id, IsFollowUp = true, FollowUpIndex = 1, AiScore = 8.0m, FinalScore = 8.0m, GradingStatus = "ai_graded" };
        OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(auditedMain, [fuSub], useFinalScore: true).Should().Be(5.0m);

        // 5. ScoreAggregator.ToEvaluation: when FinalScore (9.5) != old AI evaluation TotalScore (5.0), old Details (sum 9.0) must be ignored
        var appealedMain = new ExamQuestionSubmission { ExamQuestionId = q1.Id, AiScore = 5.0m, FinalScore = 9.5m, GradingStatus = "ai_graded", AiEvaluations = [eval1Main] };
        var appealedFu = new ExamQuestionSubmission { ExamQuestionId = q1.Id, IsFollowUp = true, FollowUpIndex = 1, AiScore = 8.0m, FinalScore = 9.5m, GradingStatus = "ai_graded", AiEvaluations = [eval1Fu] };
        OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(appealedMain, [appealedFu], useFinalScore: true).Should().Be(9.5m);
    }

    // =========================================================================
    // SWARM-EO-02: Whole-Ticket Appeal Creates LecturerAudit + GetOfficialExamGrade
    // =========================================================================

    [Fact(DisplayName = "SWARM-EO-02: Duyệt phúc khảo toàn vé (audit==null, bỏ trống 1 câu) tạo LecturerAudit khóa 8.50đ xuyên OneWayLock & GetOfficialExamGrade hiển thị câu trống 0đ, không dùng email giả")]
    public async Task WholeTicketAppealWithoutAudit_CreatesLockedAuditAndValidCertificate_AndGradeQueryShowsUnansweredSlot()
    {
        var dbName = $"swarm-eo-02-{Guid.NewGuid():N}";
        Guid officerId, studentId, regraderId, shiftId, ticketId, appealId, q1Id, q2Id;
        string officerEmail;

        await using (var seed = CreateDbContext(dbName, withOneWayLock: false))
        {
            var officer = MakeUser(UserRole.ExaminationOfficer, "eo-pub");
            var regrader = MakeUser(UserRole.Lecturer, "rg-02");
            var student = MakeUser(UserRole.Student, "sv-02", "SE188002");
            officerId = officer.Id;
            officerEmail = officer.Email;
            studentId = student.Id;
            regraderId = regrader.Id;

            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", Credits = 3, SemesterId = semester.Id, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", IsActive = true, CreatedBy = officer.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "2x5", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Phần chính", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 5.00m };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, MaxPoints = 5.00m };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Answered Q1", Content = "C1", SampleAnswer = new string('s', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Unanswered Q2", Content = "C2", SampleAnswer = new string('s', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            q1Id = q1.Id;
            q2Id = q2.Id;
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-02", Status = ExamSetStatus.Official, IsActive = true };
            var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
            var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE PRN231", ExamDate = new(2026, 11, 20), Status = "in_progress", CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-5), Status = ExamShiftWindow.Completed, IsExamPublished = true };
            shiftId = shift.Id;
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, GradesPublishedAt = DateTime.UtcNow, IsLocked = true };
            ticketId = ticket.Id;
            // Only Q1 answered (6.0 -> weighted 3.00); Q2 unanswered!
            var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, TranscriptWhisper = "Q1 ans", AiScore = 6.0m, FinalScore = 6.0m, GradingStatus = "ai_graded" };
            var appeal = new AppealRequest
            {
                Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id,
                SubmissionId = null, Reason = "Phúc khảo toàn vé", Status = AppealStatus.RegradedByLecturer,
                AssignedTo = regrader.Id, OriginalScore = 3.00m, ProposedScore = 8.50m
            };
            appealId = appeal.Id;

            seed.AddRange(officer, regrader, student, semester, course, qType, structure, sec, slot1, slot2, rubric, q1, q2, examSet, esq1, esq2, session, sessionSet, shift, ticket, sub1, appeal);
            await seed.SaveChangesAsync();
        }

        await using var lockedDb = CreateDbContext(dbName, withOneWayLock: true);

        // 1. Before appeal decision: GetOfficialExamGrade includes unanswered Q2 as 0đ + real EO publisher email
        var preGrade = await new GetOfficialExamGradeQueryHandler(lockedDb).Handle(new GetOfficialExamGradeQuery(ticketId, studentId), default);
        preGrade.IsSuccess.Should().BeTrue(preGrade.Error);
        preGrade.Value.PublishedBy.Should().Be(officerEmail);
        preGrade.Value.PublishedBy.Should().NotBe("lecturer@fpt.edu.vn");
        preGrade.Value.DetailedScorecard.Should().HaveCount(2);
        var q2Card = preGrade.Value.DetailedScorecard.Single(x => x.QuestionId == q2Id);
        q2Card.Score.Should().Be(0m);
        q2Card.WeightedScore.Should().Be(0m);
        q2Card.MaxPoints.Should().Be(5.00m);
        q2Card.SectionTitle.Should().Be("Phần chính");

        // 2. Approve whole-ticket appeal -> creates locked LecturerAudit(8.50m) under OneWayLockInterceptor
        var review = await new ReviewAppealDecisionCommandHandler(lockedDb).Handle(
            new ReviewAppealDecisionCommand(appealId, officerId, AppealStatus.Approved, 8.50m, "Phê duyệt nâng điểm toàn vé lên 8.50."),
            default);
        review.IsSuccess.Should().BeTrue(review.Error);

        var createdAudit = await lockedDb.LecturerAudits.AsNoTracking().SingleOrDefaultAsync(a => a.TicketId == ticketId);
        createdAudit.Should().NotBeNull();
        createdAudit!.IsLocked.Should().BeTrue();
        createdAudit.AuditedScore.Should().Be(8.50m);
        createdAudit.LecturerId.Should().Be(regraderId);

        // 3. Re-hashed shift CertificateHash verifies as VALID with 8.50m (NOT 4.25m!)
        var updatedShift = await lockedDb.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shiftId);
        updatedShift.CertificateHash.Should().HaveLength(64);
        var verify = await new VerifyGradeCertificateQueryHandler(lockedDb).Handle(new VerifyGradeCertificateQuery(updatedShift.CertificateHash!), default);
        verify.IsSuccess.Should().BeTrue(verify.Error);
        verify.Value.StudentScores.Single().FinalScore.Should().Be(8.50m);
    }

    // =========================================================================
    // SWARM-EO-03: GradingWorker Sealed Ticket Guard + In-Flight GradingJob Guards
    // =========================================================================

    [Fact(DisplayName = "SWARM-EO-03: Chặn Override/Lock/Publish khi còn GradingJob pending/processing, LockTicketGrade map CONFLICT->409, và GradingWorker không crash OneWayLock trên vé đã niêm phong")]
    public async Task InFlightGradingJobGuards_AndGradingWorkerSealedTicketSafety()
    {
        var dbName = $"swarm-eo-03-{Guid.NewGuid():N}";
        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt =>
            opt.UseInMemoryDatabase(dbName).AddInterceptors(new OneWayLockInterceptor()));
        services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult { Score = 8.0m, ConfidenceScore = 0.95m, Feedback = "Good" });
        services.AddSingleton(aiMock.Object);

        await using var provider = services.BuildServiceProvider();
        Guid officerId, examinerId, shiftId, ticketId, sub2Id, job2Id;

        await using (var seed = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options))
        {
            var officer = MakeUser(UserRole.ExaminationOfficer, "eo-03");
            var examiner = MakeUser(UserRole.Lecturer, "ex-03");
            var student = MakeUser(UserRole.Student, "sv-03", "SE188003");
            officerId = officer.Id;
            examinerId = examiner.Id;

            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", IsActive = true };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R3", TotalMaxScore = 10m };
            var crit = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 10m, Weight = 1m, OrderIndex = 1 };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "C1", SampleAnswer = new string('x', 60), IsActive = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q2", Content = "C2", SampleAnswer = new string('x', 60), IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = Guid.NewGuid(), Title = "S3", ExamDate = new(2026, 11, 20), Status = "in_progress" };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 3", RoomLab = "Lab 3", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddMinutes(-5), ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Completed, IsExamPublished = true };
            shiftId = shift.Id;
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress, IsLocked = false };
            ticketId = ticket.Id;
            var sub1 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, TranscriptWhisper = "A1", AiScore = 7.0m, GradingStatus = "ai_graded" };
            var sub2 = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q2.Id, TranscriptWhisper = "A2", GradingStatus = "pending" };
            sub2Id = sub2.Id;
            var job2 = new GradingJob { Id = Guid.NewGuid(), SubmissionId = sub2.Id, Status = "processing", AttemptCount = 1, LockedUntil = DateTime.UtcNow.AddMinutes(10) };
            job2Id = job2.Id;
            seed.AddRange(officer, examiner, student, course, rubric, crit, q1, q2, session, shift, ticket, sub1, sub2, job2);
            await seed.SaveChangesAsync();
        }

        await using (var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options))
        {
            // 1. Override blocked on IN_PROGRESS ticket
            var overrideInProgress = await new OverrideExamScoreCommandHandler(db).Handle(
                new OverrideExamScoreCommand(examinerId, ticketId, 7.0m, "Cố ghi đè khi thí sinh đang làm bài."), default);
            overrideInProgress.IsSuccess.Should().BeFalse();
            overrideInProgress.Error.Should().StartWith("CONFLICT:");

            // Move ticket to AUDITED with LecturerAudit, while sub2 GradingJob is still processing
            var t = await db.StudentExamTickets.SingleAsync(x => x.Id == ticketId);
            t.Status = ExamTicketStatus.Audited;
            db.LecturerAudits.Add(new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticketId, LecturerId = examinerId, OriginalAiScore = 7m, AuditedScore = 7m, OverrideReason = "Tạm hậu kiểm khi câu 2 đang chấm.", IsLocked = false });
            await db.SaveChangesAsync();

            // 2. Override, Lock, Publish ALL blocked while job2 is processing
            var overrideInFlight = await new OverrideExamScoreCommandHandler(db).Handle(
                new OverrideExamScoreCommand(examinerId, ticketId, 8.0m, "Cố ghi đè khi câu 2 vẫn đang trong hàng đợi chấm."), default);
            overrideInFlight.IsSuccess.Should().BeFalse();
            overrideInFlight.Error.Should().StartWith("CONFLICT:");

            var lockInFlight = await new LockExamTicketCommandHandler(db).Handle(new LockExamTicketCommand(examinerId, ticketId), default);
            lockInFlight.IsSuccess.Should().BeFalse();
            lockInFlight.Error.Should().StartWith("CONFLICT:");

            var publishInFlight = await new PublishGradesCommandHandler(db).Handle(new PublishGradesCommand(shiftId, officerId), default);
            publishInFlight.IsSuccess.Should().BeFalse();
            publishInFlight.Error.Should().Be(PublishGradesErrors.IncompleteGrades);

            // 3. OfficialExamsController.LockTicketGrade maps CONFLICT: -> 409 Conflict
            var senderMock = new Mock<ISender>();
            senderMock.Setup(s => s.Send(It.IsAny<LockExamTicketCommand>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Result<LockExamTicketResponseDto>.Failure("CONFLICT: Vé thi đang chờ chấm."));
            var controller = new OfficialExamsController(senderMock.Object)
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext
                    {
                        User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, examinerId.ToString()), new Claim(ClaimTypes.Role, UserRole.Lecturer)], "Test"))
                    }
                }
            };
            var lockAction = await controller.LockTicketGrade(ticketId, null, default);
            lockAction.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status409Conflict);

            // 4. Seal ticket directly, then run OfficialExamGradingWorker.ProcessAsync & MarkFailedAsync WITH OneWayLockInterceptor
            t.Status = ExamTicketStatus.Published;
            t.IsLocked = true;
            await db.SaveChangesAsync();
        }

        var queueMock = new Mock<IOfficialExamGradingQueue>();
        var worker = new OfficialExamGradingWorker(queueMock.Object, provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<OfficialExamGradingWorker>.Instance);
        var task = new OfficialExamGradingTask(job2Id, sub2Id, ClaimedAttemptCount: 1);

        var actProcess = () => worker.ProcessAsync(task, default);
        await actProcess.Should().NotThrowAsync("worker must complete GradingJob cleanly without throwing OneWayLockException on locked ticket");

        await using (var verifyDb = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options))
        {
            var jobAfter = await verifyDb.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == job2Id);
            jobAfter.Status.Should().Be("completed");
            (await verifyDb.AiEvaluations.AnyAsync(e => e.ExamSubmissionId == sub2Id)).Should().BeFalse();

            // Re-open job2 to test MarkFailedAsync directly against locked ticket
            var jobTracked = await verifyDb.GradingJobs.SingleAsync(j => j.Id == job2Id);
            jobTracked.Status = "processing";
            await verifyDb.SaveChangesAsync();
        }

        var actFail = () => worker.MarkFailedAsync(task, new InvalidOperationException("Simulated LLM outage"), default);
        await actFail.Should().NotThrowAsync("MarkFailedAsync must not crash host with OneWayLockException on locked ticket");

        await using (var verifyDb2 = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options))
        {
            (await verifyDb2.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == job2Id)).Status.Should().Be("completed");
            (await verifyDb2.DeadLetterQueues.CountAsync()).Should().Be(0);
        }
    }

    // =========================================================================
    // SWARM-EO-04: DLQ Replay Lease Guard, Kiosk LOCKED Replay & CSV Semicolon
    // =========================================================================

    [Fact(DisplayName = "SWARM-EO-04: DLQ Replay chặn job processing còn lease, reset AttemptCount=0, giữ ResumeFromTranscribed, không bỏ qua vé Kiosk LOCKED (IsLocked=false) & CSV phân tách ';'")]
    public async Task DlqReplayGuards_AndSemicolonCsvParser()
    {
        var dbName = $"swarm-eo-04-{Guid.NewGuid():N}";
        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        await using var provider = services.BuildServiceProvider();
        await using var db = provider.GetRequiredService<OralExamDbContext>();

        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-dlq");
        var student = MakeUser(UserRole.Student, "sv-dlq", "SE188004");
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = Guid.NewGuid(), ShiftName = "Ca DLQ", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = ExamShiftWindow.InProgress };
        var blurLockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = false };
        var sub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = blurLockedTicket.Id, ExamQuestionId = Guid.NewGuid(), TranscriptWhisper = "Clean Architecture transcript", GradingStatus = "failed" };
        var job = new GradingJob { Id = Guid.NewGuid(), SubmissionId = sub.Id, Status = "processing", AttemptCount = 5, LockedUntil = DateTime.UtcNow.AddMinutes(5) };
        var payload = JsonSerializer.Serialize(new OfficialExamGradingTask(job.Id, sub.Id, ResumeFromTranscribed: true));
        var dlq = new DlqEntity { Id = Guid.NewGuid(), TaskType = "OfficialExamGrading", FlowType = "OFFICIAL_EXAM", ManagedByRole = "examination_officer", CorrelationId = job.Id, PayloadJson = payload, ErrorMessage = "LLM 429", RetryCount = 5, Status = "abandoned", NextRetryAt = DateTime.UtcNow.AddMinutes(-1) };
        db.AddRange(officer, student, shift, blurLockedTicket, sub, job, dlq);
        await db.SaveChangesAsync();

        var replayHandler = new ReplayDlqTaskCommandHandler(db, new Mock<IGradingQueueChannel>().Object);

        // 1. Live processing lease blocks manual replay with CONFLICT
        var conflictRes = await replayHandler.Handle(new ReplayDlqTaskCommand(dlq.Id, officer.Id, UserRole.ExaminationOfficer), default);
        conflictRes.IsSuccess.Should().BeFalse();
        conflictRes.Error.Should().StartWith("CONFLICT:");

        // 2. Worker auto-replay also respects live processing lease (defers NextRetryAt without clearing LockedUntil)
        dlq.Status = "pending";
        dlq.NextRetryAt = DateTime.UtcNow.AddMinutes(-1);
        await db.SaveChangesAsync();

        var replayWorker = new OfficialExamDlqReplayWorker(provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<OfficialExamDlqReplayWorker>.Instance);
        await replayWorker.ReplayDueAsync(default);
        var jobStillProcessing = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == job.Id);
        jobStillProcessing.Status.Should().Be("processing");
        jobStillProcessing.LockedUntil.Should().NotBeNull();

        // 3. Once job fails and DLQ is abandoned: manual replay on Kiosk LOCKED (IsLocked=false) resets AttemptCount=0 & restores "transcribed"
        var trackedJob = await db.GradingJobs.SingleAsync(j => j.Id == job.Id);
        trackedJob.Status = "failed";
        trackedJob.LockedUntil = null;
        var trackedDlq = await db.DeadLetterQueues.SingleAsync(d => d.Id == dlq.Id);
        trackedDlq.Status = "abandoned";
        await db.SaveChangesAsync();

        var okReplay = await replayHandler.Handle(new ReplayDlqTaskCommand(dlq.Id, officer.Id, UserRole.ExaminationOfficer), default);
        okReplay.IsSuccess.Should().BeTrue(okReplay.Error);
        var replayedJob = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == job.Id);
        replayedJob.Status.Should().Be("pending");
        replayedJob.AttemptCount.Should().Be(0);
        var replayedSub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == sub.Id);
        replayedSub.GradingStatus.Should().Be("transcribed");

        // 4. CandidateRosterFileParser supports semicolon ';' CSV (VN/EU Excel locale)
        var csv = "MSSV;HoTen;Lop\nSE180001;Nguyen Van A;SE1801\nSE180002;Tran Thi B;SE1802\n";
        await using var stream = new MemoryStream(Encoding.UTF8.GetBytes(csv));
        var parsed = await new CandidateRosterFileParser().ParseAsync(stream, "roster.csv", stream.Length, default);
        parsed.Errors.Should().BeEmpty();
        parsed.Rows.Should().HaveCount(2);
        parsed.Rows[0].StudentCode.Should().Be("SE180001");
        parsed.Rows[0].FullName.Should().Be("Nguyen Van A");
        parsed.Rows[0].ClassCode.Should().Be("SE1801");
    }

    // =========================================================================
    // SWARM-EO-05: EO Lifecycle Guards, Duration Mismatch, Suspend & Proposal
    // =========================================================================

    [Fact(DisplayName = "SWARM-EO-05: Lọc SV active, chặn session cancelled/grading, chặn scheduled->completed, kiểm tra thời lượng đề bàn giao, Suspend đóng SectionStates & lọc EligibleLecturerIds")]
    public async Task EoLifecycleGuards_DurationChecks_SuspendSections_AndAppealProposalFilter()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-05");
        var proctor = MakeUser(UserRole.Proctor, "pr-05");
        var examiner = MakeUser(UserRole.Lecturer, "ex-05");
        var eligibleLecturer = MakeUser(UserRole.Lecturer, "el-05");
        var activeStudent = MakeUser(UserRole.Student, "sv-act", "SE188051", isActive: true);
        var inactiveStudent = MakeUser(UserRole.Student, "sv-inact", "SE188052", isActive: false);

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(1)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWP391", Name = "Capstone", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var shortBlueprint = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "20m", StructureKind = ExamStructureKind.Official, DurationMinutes = 20, IsActive = true };
        var longBlueprint = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "45m", StructureKind = ExamStructureKind.Official, DurationMinutes = 45, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = shortBlueprint.Id, Title = "FE SWP391", ExamDate = new(2026, 12, 10), Status = "scheduled", CreatedBy = officer.Id };
        var cancelledSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = shortBlueprint.Id, Title = "Cancelled", ExamDate = new(2026, 12, 11), Status = "cancelled", CreatedBy = officer.Id };

        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 30p", RoomLab = "Lab 501", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(1).AddMinutes(30), ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.Scheduled, IsExamPublished = false, MaxSeats = 24 };
        var longSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = longBlueprint.Id, SetCode = "LONG-45", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = longSet.Id, StructureId = longBlueprint.Id, HandedOverBy = officer.Id };

        db.AddRange(officer, proctor, examiner, eligibleLecturer, activeStudent, inactiveStudent, semester, course, shortBlueprint, longBlueprint, session, cancelledSession, shift, longSet, sessionSet);
        db.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = eligibleLecturer.Id, AssignedByUserId = officer.Id, IsActive = true });
        db.OfficialExamCandidates.AddRange(
            new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = activeStudent.Id, ImportedBy = officer.Id },
            new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = inactiveStudent.Id, ImportedBy = officer.Id });
        await db.SaveChangesAsync();

        // 1. GetOfficialExamSessions detects HasShiftDurationMismatch from handed-over 45m set even when session blueprint is 20m
        var sessionsRes = await new GetOfficialExamSessionsQueryHandler(db).Handle(
            new GetOfficialExamSessionsQuery(course.Id, null, semester.Id, null, officer.Id, UserRole.ExaminationOfficer), default);
        sessionsRes.IsSuccess.Should().BeTrue(sessionsRes.Error);
        sessionsRes.Value.Single(s => s.Id == session.Id).HasShiftDurationMismatch.Should().BeTrue();

        // 2. Cancelled session blocks AutoAllocate, OpenExamShift, PreviewImport, RemoveCandidate
        (await new AutoAllocateSessionStudentsCommandHandler(db).Handle(new AutoAllocateSessionStudentsCommand(officer.Id, cancelledSession.Id), default)).IsSuccess.Should().BeFalse();
        (await new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator()).Handle(
            new OpenExamShiftCommand(officer.Id, cancelledSession.Id, "Ca X", "Lab X", DateTime.UtcNow.AddHours(2), DateTime.UtcNow.AddHours(3), proctor.Id, examiner.Id, 24), default)).IsSuccess.Should().BeFalse();
        (await new PreviewSessionCandidateImportQueryHandler(db).Handle(
            new PreviewSessionCandidateImportQuery(officer.Id, cancelledSession.Id, "REPLACE", [new CandidateRosterImportRow(2, activeStudent.StudentCode!)]), default)).IsSuccess.Should().BeFalse();
        (await new RemoveSessionCandidateCommandHandler(db).Handle(
            new RemoveSessionCandidateCommand(officer.Id, cancelledSession.Id, activeStudent.Id), default)).IsSuccess.Should().BeFalse();

        // 3. AutoAllocate excludes inactiveStudent (only allocates activeStudent)
        var allocRes = await new AutoAllocateSessionStudentsCommandHandler(db).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, null, AssignHandedOverExamSets: true, DryRun: false), default);
        allocRes.IsSuccess.Should().BeTrue(allocRes.Error);
        allocRes.Value.TotalEligibleStudents.Should().Be(1);
        allocRes.Value.NewlyAllocatedCount.Should().Be(1);

        // 4. UpdateExamShiftStatus blocks scheduled -> completed AND blocks scheduled -> in_progress when shift (30m) < blueprint (45m) even if IsExamPublished=true
        var directComplete = await new UpdateExamShiftStatusCommandHandler(db).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.Completed), default);
        directComplete.IsSuccess.Should().BeFalse();
        directComplete.Error.Should().StartWith("CONFLICT:");

        shift.IsExamPublished = true;
        await db.SaveChangesAsync();
        var shortStart = await new UpdateExamShiftStatusCommandHandler(db).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.InProgress), default);
        shortStart.IsSuccess.Should().BeFalse();
        shortStart.Error.Should().Contain("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");

        // 5. AssignExamTicket into published shift is locked (CONFLICT) once IsExamPublished=true
        var secondSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = longBlueprint.Id, SetCode = "LONG-45-2", Status = ExamSetStatus.Official, IsActive = true };
        var secondSessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = secondSet.Id, StructureId = longBlueprint.Id, HandedOverBy = officer.Id };
        var anotherStudent = MakeUser(UserRole.Student, "sv-53", "SE188053");
        db.AddRange(secondSet, secondSessionSet, anotherStudent);
        await db.SaveChangesAsync();

        var assignShort = await new AssignExamTicketCommandHandler(db, new AssignExamTicketCommandValidator()).Handle(
            new AssignExamTicketCommand(officer.Id, shift.Id, anotherStudent.Id, 2, null), default);
        assignShort.IsSuccess.Should().BeFalse();
        assignShort.Error.Should().StartWith("CONFLICT:");

        // 6. SuspendExamTicket closes TicketSectionStates with SectionCompletionReason.TicketLocked
        shift.Status = ExamShiftWindow.InProgress;
        var allocatedTicket = await db.StudentExamTickets.SingleAsync(t => t.StudentId == activeStudent.Id);
        allocatedTicket.Status = ExamTicketStatus.InProgress;
        var secState1 = new TicketSectionState { Id = Guid.NewGuid(), TicketId = allocatedTicket.Id, SectionId = Guid.NewGuid(), SectionOrderIndex = 1, Status = TicketSectionStatus.InProgress, AllocatedSeconds = 600, StartedAt = DateTime.UtcNow.AddMinutes(-2), DeadlineUtc = DateTime.UtcNow.AddMinutes(8) };
        var secState2 = new TicketSectionState { Id = Guid.NewGuid(), TicketId = allocatedTicket.Id, SectionId = Guid.NewGuid(), SectionOrderIndex = 2, Status = TicketSectionStatus.NotStarted, AllocatedSeconds = 600 };
        db.TicketSectionStates.AddRange(secState1, secState2);
        await db.SaveChangesAsync();

        var suspend = await new SuspendExamTicketCommandHandler(db, new FixedTimeProvider(shift.StartTime.AddMinutes(5))).Handle(
            new SuspendExamTicketCommand(officer.Id, allocatedTicket.Id, "Vi phạm quy chế nghiêm trọng, đình chỉ vĩnh viễn.", 4), default);
        suspend.IsSuccess.Should().BeTrue(suspend.Error);
        var closedStates = await db.TicketSectionStates.AsNoTracking().Where(s => s.TicketId == allocatedTicket.Id).ToListAsync();
        closedStates.Should().OnlyContain(s =>
            s.Status == TicketSectionStatus.Completed
            && s.CompletionReason == SectionCompletionReason.TicketLocked
            && s.UnusedSecondsCarriedOut == 0);

        // 7. GetAppealAllocationProposal excludes initialExaminerId from EligibleLecturerIds
        var pendingAppeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = allocatedTicket.Id, StudentId = activeStudent.Id, SessionId = session.Id, Reason = "Phúc khảo", Status = AppealStatus.SubmittedToExamOffice };
        db.AppealRequests.Add(pendingAppeal);
        await db.SaveChangesAsync();

        var proposal = await new GetAppealAllocationProposalQueryHandler(db).Handle(
            new GetAppealAllocationProposalQuery(session.Id, officer.Id, UserRole.ExaminationOfficer), default);
        proposal.IsSuccess.Should().BeTrue(proposal.Error);
        var item = proposal.Value.Items.Single(i => i.AppealId == pendingAppeal.Id);
        item.EligibleLecturerIds.Should().Contain(eligibleLecturer.Id);
        item.EligibleLecturerIds.Should().NotContain(examiner.Id);
    }

    // =========================================================================
    // SWARM-KIOSK-01: Legacy Batch Bypass Blocked + ExamDeadline Enforcement
    // =========================================================================

    [Fact(DisplayName = "SWARM-KIOSK-01: Chặn Legacy Batch Submit trên đề nhiều Phần & sau ExamDeadlineUtc+5s, chặn trộn Answers khi đã nộp per-turn, vẫn cho FinalizePerTurn=true")]
    public async Task LegacyBatchSubmit_AndMasterAudio_RespectMultiSectionAndExamDeadline()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-k1");
        var student = MakeUser(UserRole.Student, "sv-k1", "SE188101");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "2-Sec", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 20, IsActive = true };
        var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "P1", DurationMinutes = 10 };
        var sec2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "P2", DurationMinutes = 10 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec1.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 5m };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec2.Id, SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, MaxPoints = 5m };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "C1", SampleAnswer = new string('s', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q2", Content = "C2", SampleAnswer = new string('s', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "K1-SET", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "K1", ExamDate = DateOnly.FromDateTime(now), Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca K1", RoomLab = "Lab 1", StartTime = now.AddMinutes(-30), EndTime = now.AddMinutes(30), Status = ExamShiftWindow.InProgress, IsExamPublished = true };

        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SessionSetId = sessionSet.Id, SeatNumber = 1,
            Status = ExamTicketStatus.InProgress, DeviceId = DeviceA, DeviceLockedAt = now.AddMinutes(-25),
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = now.AddMinutes(-25),
            ExamDeadlineUtc = now.AddMinutes(-5) // Expired 5 minutes ago, shift still open 30m!
        };
        var state1 = new TicketSectionState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionId = sec1.Id, SectionOrderIndex = 1, Status = TicketSectionStatus.InProgress, AllocatedSeconds = 600, StartedAt = now.AddMinutes(-25), DeadlineUtc = now.AddMinutes(-15) };
        var state2 = new TicketSectionState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionId = sec2.Id, SectionOrderIndex = 2, Status = TicketSectionStatus.NotStarted, AllocatedSeconds = 600 };

        db.AddRange(officer, student, semester, course, qType, structure, sec1, sec2, slot1, slot2, rubric, q1, q2, examSet, session, sessionSet, shift, ticket, state1, state2);
        db.ExamSetQuestions.AddRange(
            new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
            new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 });
        await db.SaveChangesAsync();

        var storageMock = new Mock<IStorageService>(MockBehavior.Strict);
        var masterKey = OfficialExamAudioObjectKey.Create(shift.Id, ticket.Id, ticket.SeatNumber, student.StudentCode!);

        // 1. CreateAudioUploadAuthorization blocked past ExamDeadlineUtc + 5s
        var authRes = await new CreateAudioUploadAuthorizationCommandHandler(db, storageMock.Object).Handle(
            new CreateAudioUploadAuthorizationCommand(student.Id, ticket.Id, "10.0.0.1", now, DeviceA, rawToken), default);
        authRes.IsSuccess.Should().BeFalse();
        authRes.Error.Should().Be(OfficialExamErrors.SectionLocked);

        // 2. SealOfficialExamAudio blocked past ExamDeadlineUtc + 5s
        var sealRes = await new SealOfficialExamAudioCommandHandler(db, storageMock.Object).Handle(
            new SealOfficialExamAudioCommand(student.Id, ticket.Id, "10.0.0.1", masterKey, ValidSha256, DeviceA, rawToken), default);
        sealRes.IsSuccess.Should().BeFalse();
        sealRes.Error.Should().Be(OfficialExamErrors.SectionLocked);

        // 3. Batch SubmitOfficialExam blocked on multi-section ticket (409 BATCH_SUBMISSION_NOT_SUPPORTED)
        var batchRes = await new SubmitOfficialExamCommandHandler(db).Handle(
            new SubmitOfficialExamCommand(
                student.Id, ticket.Id, "10.0.0.1",
                [new OfficialExamAnswerSubmissionRequest(q1.Id, "A1", null, 30), new OfficialExamAnswerSubmissionRequest(q2.Id, "A2", null, 30)],
                DeviceA, rawToken, FinalizePerTurn: false),
            default);
        batchRes.IsSuccess.Should().BeFalse();
        batchRes.Error.Should().Be(OfficialExamErrors.BatchSubmissionNotSupported);

        // 4. Mixing per-turn submission with FinalizePerTurn=false & non-empty Answers returns BAD_REQUEST
        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = q1.Id, TranscriptWhisper = "Per turn Q1", GradingStatus = "pending" });
        await db.SaveChangesAsync();

        var mixedRes = await new SubmitOfficialExamCommandHandler(db).Handle(
            new SubmitOfficialExamCommand(
                student.Id, ticket.Id, "10.0.0.1",
                [new OfficialExamAnswerSubmissionRequest(q2.Id, "Late batch Q2", null, 10)],
                DeviceA, rawToken, FinalizePerTurn: false),
            default);
        mixedRes.IsSuccess.Should().BeFalse();
        mixedRes.Error.Should().StartWith("BAD_REQUEST:");

        // 5. FinalizePerTurn=true STILL succeeds up to shift.EndTime + 2m (fills missing Q2 as empty 0đ)
        var finalizeRes = await new SubmitOfficialExamCommandHandler(db).Handle(
            new SubmitOfficialExamCommand(student.Id, ticket.Id, "10.0.0.1", null, DeviceA, rawToken, FinalizePerTurn: true),
            default);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        finalizeRes.Value.SubmissionCount.Should().Be(2);
    }

    // =========================================================================
    // SWARM-KIOSK-02: CompleteSection Fast-Forward, Early Timeout Spoof, Lobby CheckIn, Grace 5s
    // =========================================================================

    [Fact(DisplayName = "SWARM-KIOSK-02: Lobby CheckIn không đốt giờ, CompleteSection chặn SECTION_TIMEOUT sớm & fast-forward S2->S3 theo DeadlineUtc, Recovery tôn trọng grace 5s & isNewlyInitialized quá hạn tự chốt")]
    public async Task MultiSectionClock_LobbyCheckIn_CompleteSectionFastForward_AndGrace5sRecovery()
    {
        await using var db = CreateDbContext();
        var t0 = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-k2");
        var student = MakeUser(UserRole.Student, "sv-k2", "SE188102");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "5+5+10", StructureKind = ExamStructureKind.Official, TotalQuestions = 3, DurationMinutes = 20, IsActive = true };
        var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "S1", DurationMinutes = 5 };
        var sec2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "S2", DurationMinutes = 5 };
        var sec3 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 3, Title = "S3", DurationMinutes = 10 };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "K2-SET", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "K2", ExamDate = new(2026, 12, 1), Status = "scheduled" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca K2", RoomLab = "Lab 2", StartTime = t0.AddMinutes(-5), EndTime = t0.AddMinutes(60), Status = ExamShiftWindow.Scheduled, IsExamPublished = false };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.AddRange(officer, student, semester, course, structure, sec1, sec2, sec3, examSet, session, sessionSet, shift, ticket);
        await db.SaveChangesAsync();

        var checkInHandler = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());

        // 1. Lobby check-in while shift is still scheduled & unpublished MUST NOT start ExamDeadlineUtc or SectionStates
        var lobbyCheckIn = await checkInHandler.Handle(new CheckInExamTicketCommand(student.Id, ticket.Id, "10.0.0.1", t0.AddMinutes(-2), DeviceA), default);
        lobbyCheckIn.IsSuccess.Should().BeTrue(lobbyCheckIn.Error);
        lobbyCheckIn.Value.ExamStartedAt.Should().BeNull();
        lobbyCheckIn.Value.ExamDeadlineUtc.Should().BeNull();
        lobbyCheckIn.Value.ActiveSectionId.Should().BeNull();
        lobbyCheckIn.Value.SectionStates.Should().BeEmpty();
        (await db.TicketSectionStates.CountAsync(s => s.TicketId == ticket.Id)).Should().Be(0);

        // 2. EO publishes/opens the shift and the proctor marks attendance. Check-in only rotates the kiosk token;
        // the explicit StartExam command starts S1 (10:00..10:05) and ExamDeadlineUtc = 10:20.
        shift.IsExamPublished = true;
        shift.Status = ExamShiftWindow.InProgress;
        ticket.Status = ExamTicketStatus.InProgress;
        await db.SaveChangesAsync();

        var attendedCheckIn = await checkInHandler.Handle(new CheckInExamTicketCommand(student.Id, ticket.Id, "10.0.0.1", t0, DeviceA), default);
        attendedCheckIn.IsSuccess.Should().BeTrue(attendedCheckIn.Error);
        var token = attendedCheckIn.Value.ActiveSessionToken!;
        var realStart = await new StartExamTicketCommandHandler(db).Handle(
            new StartExamTicketCommand(student.Id, ticket.Id, t0, DeviceA, token), default);
        realStart.IsSuccess.Should().BeTrue(realStart.Error);
        realStart.Value.ExamStartedAt.Should().Be(t0);
        realStart.Value.ExamDeadlineUtc.Should().Be(t0.AddMinutes(20));
        realStart.Value.ActiveSectionId.Should().Be(sec1.Id);

        // 3. Recovery check-in at 10:05:03 (within 5s grace) MUST keep S1 IN_PROGRESS (no premature TIMED_OUT)
        var graceRecovery = await checkInHandler.Handle(new CheckInExamTicketCommand(student.Id, ticket.Id, "10.0.0.1", t0.AddMinutes(5).AddSeconds(3), DeviceA), default);
        graceRecovery.IsSuccess.Should().BeTrue(graceRecovery.Error);
        graceRecovery.Value.ActiveSectionId.Should().Be(sec1.Id);
        graceRecovery.Value.AutoSubmittedOnTimeout.Should().BeFalse();
        token = graceRecovery.Value.ActiveSessionToken!;

        // 4. CompleteTicketSection rejects spoofed SECTION_TIMEOUT before server deadline (10:02 < 10:05)
        var earlyClock = new FixedTimeProvider(t0.AddMinutes(2));
        var earlyTimeout = await new CompleteTicketSectionCommandHandler(db, earlyClock).Handle(
            new CompleteTicketSectionCommand(student.Id, ticket.Id, sec1.Id, SectionCompletionReason.SectionTimeout, false, DeviceA, token), default);
        earlyTimeout.IsSuccess.Should().BeFalse();
        earlyTimeout.Error.Should().Contain("SECTION_NOT_TIMED_OUT");

        // 5. Delayed CompleteTicketSection(S1, SECTION_TIMEOUT) at 10:12 fast-forwards S2 (10:05..10:10 -> TIMED_OUT) and activates S3 (10:10..10:20)
        var lateClock = new FixedTimeProvider(t0.AddMinutes(12));
        var delayedComplete = await new CompleteTicketSectionCommandHandler(db, lateClock).Handle(
            new CompleteTicketSectionCommand(student.Id, ticket.Id, sec1.Id, SectionCompletionReason.SectionTimeout, false, DeviceA, token), default);
        delayedComplete.IsSuccess.Should().BeTrue(delayedComplete.Error);
        delayedComplete.Value.CompletedSection.Status.Should().Be(TicketSectionStatus.TimedOut);
        delayedComplete.Value.CompletedSection.CompletedAt.Should().Be(t0.AddMinutes(5));
        delayedComplete.Value.ActiveSectionId.Should().Be(sec3.Id);
        delayedComplete.Value.NextSection!.SectionId.Should().Be(sec3.Id);
        delayedComplete.Value.NextSection.StartedAt.Should().Be(t0.AddMinutes(10));
        delayedComplete.Value.NextSection.DeadlineUtc.Should().Be(t0.AddMinutes(20));
        delayedComplete.Value.SectionStates.Single(s => s.SectionId == sec2.Id).Status.Should().Be(TicketSectionStatus.TimedOut);

        // 6. Legacy IN_PROGRESS ticket without SectionStates recovering past effectiveExamDeadline + 6s closes all TIMED_OUT & auto-submits
        var legacyStudent = MakeUser(UserRole.Student, "sv-leg", "SE188103");
        var legacyTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = legacyStudent.Id, SessionSetId = sessionSet.Id, SeatNumber = 2,
            Status = ExamTicketStatus.InProgress, ExamStartedAt = t0, ExamDeadlineUtc = t0.AddMinutes(20)
        };
        db.AddRange(legacyStudent, legacyTicket);
        await db.SaveChangesAsync();

        var legacyOutcome = await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
            db, legacyTicket, shift, t0.AddMinutes(20).AddSeconds(6), default);
        legacyOutcome.AutoSubmittedOnTimeout.Should().BeTrue();
        legacyOutcome.ActiveSectionId.Should().BeNull();
        legacyOutcome.States.Should().HaveCount(3).And.OnlyContain(s => s.Status == TicketSectionStatus.TimedOut);
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == legacyTicket.Id)).Status.Should().Be(ExamTicketStatus.Submitted);
    }

    // =========================================================================
    // SWARM-KIOSK-03: Heartbeat Precision, Fail-Closed Clock, FollowUp Release, Unlock Shift Guard & Workstation Parity
    // =========================================================================

    [Fact(DisplayName = "SWARM-KIOSK-03: Heartbeat chính xác sub-second, Fail-closed SectionStates, SubmitAnswer cắt follow-up <15s, FollowUp nhả NextAttemptAt khi cancel/fail, Unlock chặn ca đóng & Workstation trả effectiveExamDeadline/[]")]
    public async Task HeartbeatPrecision_FailClosedClock_FollowUpRelease_UnlockShiftGuard_AndWorkstationParity()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-k3");
        var student = MakeUser(UserRole.Student, "sv-k3", "SE188104");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
        var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec1.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10m, HasFollowUp = true, MaxFollowUpQuestions = 2 };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m };
        var crit = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 10m, Weight = 1m, OrderIndex = 1 };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain DI", SampleAnswer = new string('s', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "K3-SET", Status = ExamSetStatus.Official, IsActive = true };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "K3", ExamDate = DateOnly.FromDateTime(now), Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca K3", RoomLab = "Lab 3", StartTime = now.AddMinutes(-10), EndTime = now.AddMinutes(30), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SessionSetId = sessionSet.Id, SeatNumber = 1,
            Status = ExamTicketStatus.InProgress, DeviceId = DeviceA, DeviceLockedAt = now.AddMinutes(-5),
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = now.AddMinutes(-5), ExamDeadlineUtc = now.AddMinutes(40) // > shift.EndTime -> effectiveExamDeadline == shift.EndTime
        };
        db.AddRange(officer, student, semester, course, qType, structure, sec1, slot1, rubric, crit, q1, examSet, esq1, session, sessionSet, shift, ticket);
        await db.SaveChangesAsync();

        // 1. GetMyWorkstationTicket returns effectiveExamDeadline (shift.EndTime) and [] (not null) for empty SectionStates
        var ws = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(student.Id, "10.0.0.1", now, DeviceA, rawToken), default);
        ws.IsSuccess.Should().BeTrue(ws.Error);
        ws.Value.ExamDeadlineUtc.Should().Be(TicketSectionClockHelper.AsUtc(shift.EndTime));
        ws.Value.SectionStates.Should().NotBeNull().And.BeEmpty();

        // 2. KioskHeartbeat at 500ms before shift.EndTime MUST NOT set ShouldTerminateExam = true
        var halfSecBeforeClock = new FixedTimeProvider(shift.EndTime.AddMilliseconds(-500));
        var hbBefore = await new KioskHeartbeatCommandHandler(db, halfSecBeforeClock).Handle(
            new KioskHeartbeatCommand(student.Id, ticket.Id, DeviceA, rawToken, "1.0.0", "10.0.0.1", 65), default);
        hbBefore.IsSuccess.Should().BeTrue(hbBefore.Error);
        hbBefore.Value.RemainingShiftSeconds.Should().Be(0);
        hbBefore.Value.ShouldTerminateExam.Should().BeFalse("500ms before deadline must NOT prematurely terminate exam");

        var atEndClock = new FixedTimeProvider(shift.EndTime);
        var hbAtEnd = await new KioskHeartbeatCommandHandler(db, atEndClock).Handle(
            new KioskHeartbeatCommand(student.Id, ticket.Id, DeviceA, rawToken, "1.0.0", "10.0.0.1", 65), default);
        hbAtEnd.IsSuccess.Should().BeTrue(hbAtEnd.Error);
        hbAtEnd.Value.ShouldTerminateExam.Should().BeFalse("inside 5-second grace window must NOT prematurely terminate exam");

        // 3. TicketSectionClockHelper fail-closed when SectionStates exist but sectionId missing/mismatched
        var activeState = new TicketSectionState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionId = sec1.Id, SectionOrderIndex = 1, Status = TicketSectionStatus.InProgress, AllocatedSeconds = 1200, StartedAt = now.AddMinutes(-19), DeadlineUtc = now.AddSeconds(10) };
        TicketSectionClockHelper.ValidateSectionAcceptsAnswer([activeState], null, now).Should().Be(OfficialExamErrors.SectionLocked);
        TicketSectionClockHelper.ValidateSectionAcceptsAnswer([activeState], Guid.NewGuid(), now).Should().Be(OfficialExamErrors.SectionLocked);
        TicketSectionClockHelper.IsFollowUpAllowedBySectionClock([activeState], Guid.NewGuid(), now).Should().BeFalse();
        // And enforces ExamDeadlineUtc + 5s when SectionStates is empty
        TicketSectionClockHelper.ValidateSectionAcceptsAnswer([], null, now.AddSeconds(6), effectiveExamDeadlineUtc: now).Should().Be(OfficialExamErrors.SectionLocked);

        // 4. SubmitOfficialQuestionAnswer with <15s left on section returns CanRequestFollowUp = false & does NOT defer GradingJob +60s
        var persistedState = await db.TicketSectionStates.FirstOrDefaultAsync(s => s.TicketId == ticket.Id && s.SectionId == sec1.Id);
        if (persistedState is null)
        {
            db.TicketSectionStates.Add(activeState);
            persistedState = activeState;
        }
        else
        {
            persistedState.Status = TicketSectionStatus.InProgress;
            persistedState.StartedAt = activeState.StartedAt;
            persistedState.DeadlineUtc = activeState.DeadlineUtc;
            persistedState.CompletedAt = null;
            persistedState.CompletionReason = null;
        }
        await db.SaveChangesAsync();

        var qAudioKey = OfficialExamAudioObjectKey.CreateForQuestion(shift.Id, ticket.Id, ticket.SeatNumber, student.StudentCode!, 1, 0);
        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.GetObjectMetadataAsync(qAudioKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(qAudioKey, 2048, "audio/webm", "etag", now));
        storageMock.Setup(s => s.VerifySha256Async(qAudioKey, ValidSha256, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var submitQ = await new SubmitOfficialQuestionAnswerCommandHandler(db, storageMock.Object).Handle(
            new SubmitOfficialQuestionAnswerCommand(student.Id, ticket.Id, q1.Id, 0, null, qAudioKey, ValidSha256, "DI decouples components.", "DI decouples components.", null, 20, false, DeviceA, rawToken),
            default);
        submitQ.IsSuccess.Should().BeTrue(submitQ.Error);
        submitQ.Value.CanRequestFollowUp.Should().BeFalse("remaining section time is 10s < 15s cutoff");
        var createdJob = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.SubmissionId == submitQ.Value.SubmissionId);
        createdJob.NextAttemptAt.Should().BeOnOrBefore(DateTime.UtcNow.AddSeconds(5), "must NOT defer +60s when < 15s left");

        // 5. GenerateOfficialExamFollowUp releases its own +90s NextAttemptAt extension on OperationCanceledException
        persistedState.DeadlineUtc = DateTime.UtcNow.AddMinutes(5);
        await db.SaveChangesAsync();

        using var cts = new CancellationTokenSource();
        var cancelAiMock = new Mock<IAiGradingService>();
        cancelAiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Returns((AiGradingRequest _, CancellationToken ct) =>
            {
                cts.Cancel();
                return Task.FromCanceled<AiGradingResult>(cts.Token);
            });

        var fuHandler = new GenerateOfficialExamFollowUpCommandHandler(db, cancelAiMock.Object);
        await fuHandler.Invoking(h => h.Handle(
            new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, submitQ.Value.SubmissionId, DeviceA, rawToken),
            cts.Token)).Should().ThrowAsync<OperationCanceledException>();

        var jobAfterCancel = await db.GradingJobs.AsNoTracking().SingleAsync(j => j.SubmissionId == submitQ.Value.SubmissionId);
        jobAfterCancel.NextAttemptAt.Should().BeOnOrBefore(DateTime.UtcNow.AddSeconds(5), "cancelled follow-up must release its +90s lease immediately");

        // 5b. Heartbeat past 5-second grace after shift.EndTime MUST set ShouldTerminateExam = true
        var pastGraceClock = new FixedTimeProvider(shift.EndTime.AddSeconds(OfficialExamRules.SectionSubmissionGraceSeconds + 1));
        var hbPastGrace = await new KioskHeartbeatCommandHandler(db, pastGraceClock).Handle(
            new KioskHeartbeatCommand(student.Id, ticket.Id, DeviceA, rawToken, "1.0.0", "10.0.0.1", 65), default);
        hbPastGrace.IsSuccess.Should().BeTrue(hbPastGrace.Error);
        hbPastGrace.Value.ShouldTerminateExam.Should().BeTrue();

        // 6. UnlockExamTicketDevice rejects completed shift and expired shift past 2m grace
        var expiredClock = new FixedTimeProvider(shift.EndTime.AddMinutes(3));
        var expiredUnlock = await new UnlockExamTicketDeviceCommandHandler(db, expiredClock).Handle(
            new UnlockExamTicketDeviceCommand(officer.Id, ticket.Id, "Thử mở khóa sau khi ca thi đã hết 2 phút ân hạn."), default);
        expiredUnlock.IsSuccess.Should().BeFalse();
        expiredUnlock.Error.Should().StartWith("CONFLICT:");

        shift.Status = ExamShiftWindow.Completed;
        await db.SaveChangesAsync();
        var completedUnlock = await new UnlockExamTicketDeviceCommandHandler(db, new FixedTimeProvider(now)).Handle(
            new UnlockExamTicketDeviceCommand(officer.Id, ticket.Id, "Thử mở khóa sau khi ca thi đã kết thúc."), default);
        completedUnlock.IsSuccess.Should().BeFalse();
        completedUnlock.Error.Should().StartWith("CONFLICT:");
    }
}
