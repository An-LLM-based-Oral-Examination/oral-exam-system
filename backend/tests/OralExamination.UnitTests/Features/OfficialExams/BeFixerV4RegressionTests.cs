using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using OralExamination.API.Middlewares;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.DistributeShiftTickets;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class BeFixerV4RegressionTests
{
    private static OralExamDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"BeFixerV4_{Guid.NewGuid():N}")
            .Options);

    // -------------------------------------------------------------------------
    // BE-3: GlobalExceptionMiddleware maps PostgreSQL 40001 & 40P01 -> 409 Conflict
    // -------------------------------------------------------------------------
    [Theory(DisplayName = "BE3-01: GlobalExceptionMiddleware map PostgreSQL 40001 và 40P01 thành 409 Conflict")]
    [InlineData(PostgresErrorCodes.SerializationFailure, "DB_SERIALIZATION_CONFLICT")]
    [InlineData(PostgresErrorCodes.DeadlockDetected, "DB_DEADLOCK_CONFLICT")]
    public async Task GlobalExceptionMiddleware_MapsSerializationAndDeadlock_ToConflict409(
        string sqlState,
        string expectedErrorCode)
    {
        var pgEx = new PostgresException("concurrent tx failure", "ERROR", "ERROR", sqlState);
        var middleware = new GlobalExceptionMiddleware(
            _ => throw pgEx,
            NullLogger<GlobalExceptionMiddleware>.Instance);

        var httpContext = new DefaultHttpContext();
        httpContext.Response.Body = new MemoryStream();
        httpContext.Request.Path = "/api/v1/admin/maintenance/official-exam-data-reset";

        await middleware.InvokeAsync(httpContext);

        httpContext.Response.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        httpContext.Response.Body.Position = 0;
        using var doc = await JsonDocument.ParseAsync(httpContext.Response.Body);
        doc.RootElement.GetProperty("status").GetInt32().Should().Be(StatusCodes.Status409Conflict);
        doc.RootElement.GetProperty("sqlState").GetString().Should().Be(sqlState);
        doc.RootElement.GetProperty("errorCode").GetString().Should().Be(expectedErrorCode);
    }

    // -------------------------------------------------------------------------
    // BE-4: SubmitOfficialExam empty body {} on multi-section ticket with 0 answers
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "BE4-01: POST /submit với body {} khi chưa nộp câu nào trên vé nhiều Section chốt nộp thành công (không 409 SECTION_LOCKED)")]
    public async Task SubmitOfficialExam_EmptyBodyWithZeroSubmissionsOnMultiSectionTicket_FinalizesPerTurnInsteadOfSectionLocked()
    {
        await using var db = CreateDbContext();
        var now = DateTime.UtcNow;
        var student = new User { Email = "be4-sv@fpt.edu.vn", FullName = "SV BE4", StudentCode = "SE184001", Role = UserRole.Student, IsActive = true };
        var officer = new User { Email = "be4-eo@fpt.edu.vn", FullName = "EO BE4", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31) };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester };
        var qType = new CourseQuestionType { Course = course, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Course = course, Name = "BP 2 Sec", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 2, DurationMinutes = 24, CreatedBy = officer.Id, IsActive = true };
        var sec1 = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 12 };
        var sec2 = new ExamStructureSection { Structure = structure, OrderIndex = 2, Title = "Phần 2", DurationMinutes = 12 };
        var slot1 = new ExamStructureSlot { Structure = structure, Section = sec1, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, MaxPoints = 5.00m };
        var slot2 = new ExamStructureSlot { Structure = structure, Section = sec2, SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionType = qType, MaxPoints = 5.00m };
        var rubric = new Rubric { Course = course, Name = "R", TotalMaxScore = 10.0m };
        var q1 = new ExamQuestion { Course = course, Rubric = rubric, QuestionType = qType, Title = "Q1", Content = "Content 1" };
        var q2 = new ExamQuestion { Course = course, Rubric = rubric, QuestionType = qType, Title = "Q2", Content = "Content 2" };
        var examSet = new ExamSet { Course = course, Structure = structure, SetCode = "BANK-BE4", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Course = course, Semester = semester, ExamStructure = structure, Title = "BE4 Session", ExamDate = DateOnly.FromDateTime(now) };
        var sessionSet = new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, ExamSet = examSet, Structure = structure, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L1", StartTime = now.AddMinutes(-2), EndTime = now.AddMinutes(58), Status = ExamShiftWindow.InProgress, IsExamPublished = true };

        var rawToken = OfficialExamDeviceGuard.GenerateSessionToken();
        const string deviceId = "BYOD-BE4-DEVICE-0001";
        var ticket = new StudentExamTicket
        {
            Shift = shift,
            Student = student,
            SessionSet = sessionSet,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceLockedAt = now.AddMinutes(-1),
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawToken),
            ExamStartedAt = now.AddMinutes(-1),
            ExamDeadlineUtc = now.AddMinutes(23)
        };
        var state1 = new TicketSectionState { Ticket = ticket, Section = sec1, SectionOrderIndex = 1, Status = TicketSectionStatus.InProgress, AllocatedSeconds = 720, StartedAt = now.AddMinutes(-1), DeadlineUtc = now.AddSeconds(719) };
        var state2 = new TicketSectionState { Ticket = ticket, Section = sec2, SectionOrderIndex = 2, Status = TicketSectionStatus.NotStarted, AllocatedSeconds = 720 };

        db.AddRange(student, officer, semester, course, qType, structure, sec1, sec2, slot1, slot2, rubric, q1, q2, examSet, session, sessionSet, shift, ticket, state1, state2,
            new ExamSetQuestion { ExamSet = examSet, ExamQuestion = q1, StructureSlot = slot1, OrderIndex = 1 },
            new ExamSetQuestion { ExamSet = examSet, ExamQuestion = q2, StructureSlot = slot2, OrderIndex = 2 });
        await db.SaveChangesAsync();

        var result = await new SubmitOfficialExamCommandHandler(db).Handle(
            new SubmitOfficialExamCommand(student.Id, ticket.Id, "10.0.0.1", Answers: null, deviceId, rawToken, FinalizePerTurn: false),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Status.Should().Be(ExamTicketStatus.Submitted);
        result.Value.SubmissionCount.Should().Be(2);
        (await db.ExamQuestionSubmissions.CountAsync(s => s.TicketId == ticket.Id)).Should().Be(2);
        (await db.GradingJobs.CountAsync()).Should().Be(2);
        (await db.TicketSectionStates.Where(s => s.TicketId == ticket.Id).ToListAsync())
            .Should().OnlyContain(s => s.Status == TicketSectionStatus.Completed);
    }

    // -------------------------------------------------------------------------
    // BE-5: ExamTicketCodeAllocator guards, TicketState ExamCode, CreateExamSetRequest.SetCode nullable
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "BE5-01: ExamTicketCodeAllocator fallback segment CA cho ShiftName không có ASCII và không throw ArgumentException")]
    public void ExamTicketCodeAllocator_HandlesNonAsciiShiftNameAndNullComponentsGracefully()
    {
        var prefix = ExamTicketCodeAllocator.BuildPrefix("PRN231", "FA26", "--- ☀️ ---", OfficialExamAttemptType.FinalExam);
        prefix.Should().Be("PRN231-FA26-CA-FE");

        ExamTicketCodeAllocator.TryBuildPrefix("PRN231", "FA26", "!!!", OfficialExamAttemptType.RetakeExam, out var tryPrefix)
            .Should().BeTrue();
        tryPrefix.Should().Be("PRN231-FA26-CA-RE");

        ExamTicketCodeAllocator.TryBuildPrefix("PRN231", null, "Ca 1", OfficialExamAttemptType.FinalExam, out _)
            .Should().BeFalse();
        ExamTicketCodeAllocator.TryBuildPrefix("!!!", "FA26", "Ca 1", OfficialExamAttemptType.FinalExam, out _)
            .Should().BeFalse();
    }

    [Fact(DisplayName = "BE5-02: GetOfficialExamTicketState trả về ExamCode của vé thi")]
    public async Task GetOfficialExamTicketState_IncludesExamCode()
    {
        await using var db = CreateDbContext();
        var student = new User { Email = "be5-state@fpt.edu.vn", FullName = "SV State", Role = UserRole.Student, IsActive = true };
        var shift = new RealExamSessionShift { SessionId = Guid.NewGuid(), ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddMinutes(-5), EndTime = DateTime.UtcNow.AddMinutes(55), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SeatNumber = 1, Status = ExamTicketStatus.InProgress };
        ticket.AssignExamCode("PRN231-FA26-CA1-FE-123456");
        db.AddRange(student, shift, ticket);
        await db.SaveChangesAsync();

        var res = await new GetOfficialExamTicketStateQueryHandler(db).Handle(
            new GetOfficialExamTicketStateQuery(student.Id, ticket.Id),
            CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.ExamCode.Should().Be("PRN231-FA26-CA1-FE-123456");
    }

    [Fact(DisplayName = "BE5-03: CreateExamSetRequest chấp nhận SetCode = null và tự sinh BANK-...")]
    public async Task CreateExamSet_WithNullSetCode_GeneratesBankCode()
    {
        await using var db = CreateDbContext();
        var request = new CreateExamSetRequest { SetCode = null };
        request.SetCode.Should().BeNull();

        var deptHead = new User { Email = "be5-dh@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "be5-lec@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31) };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, DepartmentHeadUser = deptHead };
        var cl = new CourseLecturer { Course = course, Semester = semester, LecturerUser = lecturer, AssignedByUser = deptHead, IsActive = true };
        var clo = new CourseClo { Course = course, CloCode = "CLO1", Description = "Desc", IsActive = true };
        var qType = new CourseQuestionType { Course = course, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = deptHead.Id };
        var structure = new ExamStructure { Course = course, Name = "Official BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 15, CreatedBy = deptHead.Id, IsActive = true };
        var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 15 };
        var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, Clo = clo, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
        var rubric = new Rubric { Course = course, Name = "R", TotalMaxScore = 10.0m };
        var criterion = new RubricCriterion { Rubric = rubric, CriterionName = "Core", MaxScore = 10.0m, Weight = 1.0m, OrderIndex = 1 };
        var question = new ExamQuestion
        {
            Course = course, Clo = clo, QuestionType = qType, Rubric = rubric,
            Title = "Q1", Content = "Explain Dependency Injection in ASP.NET Core.",
            SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true
        };
        db.AddRange(deptHead, lecturer, semester, course, cl, clo, qType, structure, sec, slot, rubric, criterion, question);
        await db.SaveChangesAsync();

        var result = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(structure.Id, course.Id, null, request.SetCode, [], lecturer.Id, UserRole.Lecturer,
                SlotAssignments: [new ExamSetSlotAssignmentInput(slot.Id, question.Id)]),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.SetCode.Should().StartWith("BANK-");
    }

    [Fact(DisplayName = "BE5-04: AutoAllocate, Distribute và UpdateExamTicket không crash khi ShiftName không có ký tự ASCII")]
    public async Task TicketCodeCallers_WithSymbolOnlyShiftName_DoNotThrowArgumentException()
    {
        await using var db = CreateDbContext();
        var officer = new User { Email = "be5-eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Email = "be5-sv@fpt.edu.vn", FullName = "SV", StudentCode = "SE185555", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(3)) };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester };
        var structure = new ExamStructure { Course = course, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, CreatedBy = officer.Id };
        var session = new OfficialExamSession { Course = course, Semester = semester, ExamStructure = structure, Title = "Final", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)) };
        var futureStart = DateTime.UtcNow.AddDays(2);
        var shift1 = new RealExamSessionShift { Session = session, ShiftName = "---", RoomLab = "L1", MaxSeats = 24, StartTime = futureStart, EndTime = futureStart.AddHours(2), Status = ExamShiftWindow.Scheduled };
        var shift2 = new RealExamSessionShift { Session = session, ShiftName = "***", RoomLab = "L2", MaxSeats = 24, StartTime = futureStart, EndTime = futureStart.AddHours(2), Status = ExamShiftWindow.Scheduled };
        var set1 = new ExamSet { Course = course, Structure = structure, SetCode = "BANK-SYM-01", Status = ExamSetStatus.Official, IsActive = true };
        var ss1 = new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, ExamSet = set1, Structure = structure, HandedOverBy = officer.Id };
        var cand = new OfficialExamCandidate { Session = session, Student = student, ImportedBy = officer.Id };
        db.AddRange(officer, student, semester, course, structure, session, shift1, shift2, set1, ss1, cand);
        await db.SaveChangesAsync();

        var autoAlloc = await new AutoAllocateSessionStudentsCommandHandler(db).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, AssignHandedOverExamSets: false, ShiftIds: [shift1.Id]),
            CancellationToken.None);
        autoAlloc.IsSuccess.Should().BeTrue(autoAlloc.Error);

        var distribute = await new DistributeShiftTicketsCommandHandler(db).Handle(
            new DistributeShiftTicketsCommand(officer.Id, officer.Role, shift1.Id, AllowRandomShuffle: false),
            CancellationToken.None);
        distribute.IsSuccess.Should().BeTrue(distribute.Error);
        var ticketId = distribute.Value.DistributedTickets.Single().TicketId;
        distribute.Value.DistributedTickets.Single().ExamCode.Should().StartWith("PRN231-FA26-CA-FE-");

        var transfer = await new UpdateExamTicketCommandHandler(db).Handle(
            new UpdateExamTicketCommand(officer.Id, officer.Role, ticketId, shift2.Id, 1),
            CancellationToken.None);
        transfer.IsSuccess.Should().BeTrue(transfer.Error);
        transfer.Value.ExamCode.Should().StartWith("PRN231-FA26-CA-FE-");
    }

    // -------------------------------------------------------------------------
    // BE-6: ExamPreparationWorkflow BuildDefaultSectionAndSlots follows 1 slot / section
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "BE6-01: PreparationAction.Configure tạo đúng N Section × 1 Slot/Section, tổng 10.00đ và lưu lại được qua SaveOfficialBlueprint")]
    public async Task ExamPreparationConfigure_CreatesOneSlotPerSection_AndPassesOfficialBlueprintValidation()
    {
        await using var db = CreateDbContext();
        var deptHead = new User { Email = "be6-dh@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Email = "be6-eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(3)) };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester, DepartmentHeadUser = deptHead, IsActive = true };
        var clo = new CourseClo { Course = course, CloCode = "CLO1", Description = "CLO 1", IsActive = true };
        var session = new OfficialExamSession
        {
            Course = course,
            Semester = semester,
            Title = "BE6 Session",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5)),
            Status = "scheduled",
            CreatedBy = officer.Id,
            RequiredSetCount = 2,
            PreparationDeadline = DateTime.UtcNow.AddDays(3),
            PreparationRequestedAt = DateTime.UtcNow,
            PreparationRequestedBy = officer.Id
        };
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L1", MaxSeats = 24, StartTime = DateTime.UtcNow.AddDays(5), EndTime = DateTime.UtcNow.AddDays(5).AddHours(2), Status = ExamShiftWindow.Scheduled };
        db.AddRange(deptHead, officer, semester, course, clo, session, shift);
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        var configRes = await workflow.Handle(
            new ExamPreparationCommand(
                session.Id,
                deptHead.Id,
                UserRole.DepartmentHead,
                PreparationAction.Configure,
                Blueprint: new ConfigureExamBlueprint("Khung 3 câu", TotalQuestions: 3, DurationMinutes: 20, EasyCount: 1, MediumCount: 1, HardCount: 1, [clo.Id])),
            CancellationToken.None);
        configRes.IsSuccess.Should().BeTrue(configRes.Error);

        var structure = await db.ExamStructures
            .Include(s => s.Sections)
                .ThenInclude(sec => sec.Slots)
            .AsSplitQuery()
            .SingleAsync(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Official);

        structure.Sections.Should().HaveCount(3);
        structure.Sections.Should().OnlyContain(sec => sec.Slots.Count == 1);
        structure.Sections.Sum(sec => sec.DurationMinutes).Should().Be(20);
        structure.Sections.SelectMany(sec => sec.Slots).Sum(sl => sl.MaxPoints).Should().Be(10.00m);

        // Xác nhận TBM có thể lưu lại khung đề này qua OfficialBlueprintsFeature mà KHÔNG bị chặn 422 SECTION_REQUIRES_ONE_SLOT
        var saveRes = await new SaveOfficialBlueprintCommandHandler(db).Handle(
            new SaveOfficialBlueprintCommand(
                course.Id,
                new SaveOfficialBlueprintRequest
                {
                    Name = structure.Name,
                    RequiredSetCount = structure.RequiredSetCount,
                    Sections = structure.Sections.OrderBy(s => s.OrderIndex).Select(sec => new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = sec.OrderIndex,
                        Title = sec.Title,
                        Description = sec.Description,
                        DurationMinutes = sec.DurationMinutes,
                        Slots = sec.Slots.OrderBy(sl => sl.SlotOrderInSection).Select(sl => new SaveOfficialBlueprintSlotInput
                        {
                            SlotOrderInSection = sl.SlotOrderInSection,
                            QuestionTypeId = sl.QuestionTypeId,
                            CloId = sl.CloId,
                            Difficulty = sl.Difficulty,
                            MaxPoints = sl.MaxPoints,
                            InputMode = sl.InputMode,
                            TranscriptBufferSeconds = sl.TranscriptBufferSeconds ?? 60,
                            HasFollowUp = sl.HasFollowUp,
                            MaxFollowUpQuestions = sl.MaxFollowUpQuestions
                        }).ToList()
                    }).ToList()
                },
                deptHead.Id,
                UserRole.DepartmentHead),
            CancellationToken.None);

        saveRes.IsSuccess.Should().BeTrue(saveRes.Error);
    }

    // -------------------------------------------------------------------------
    // BE-7: Early shift open (Status=in_progress && IsExamPublished && at < EndTime) allows GetMyWorkstationTicket & CheckIn before StartTime
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "BE7-01: EO mở ca sớm (in_progress + isExamPublished) trước StartTime cho phép SV lấy vé và CheckIn ngay")]
    public async Task EarlyOpenedShift_BeforeStartTime_AllowsWorkstationQueryAndCheckIn()
    {
        await using var db = CreateDbContext();
        var officer = new User { Email = "be7-eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Email = "be7-sv@fpt.edu.vn", FullName = "SV", StudentCode = "SE187001", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31) };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester };
        var structure = new ExamStructure { Course = course, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = officer.Id };
        var session = new OfficialExamSession { Course = course, Semester = semester, ExamStructure = structure, Title = "Early Shift", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
        var startTime = DateTime.UtcNow.AddMinutes(20); // StartTime vẫn ở tương lai 20 phút
        var endTime = startTime.AddMinutes(60);
        var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca sớm", RoomLab = "Lab 7", StartTime = startTime, EndTime = endTime, Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var examSet = new ExamSet { Course = course, Structure = structure, SetCode = "BANK-BE7", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, ExamSet = examSet, Structure = structure, HandedOverBy = officer.Id };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SessionSet = sessionSet, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.AddRange(officer, student, semester, course, structure, session, shift, examSet, sessionSet, ticket);
        await db.SaveChangesAsync();

        var beforeStartNow = startTime.AddMinutes(-15);

        var workstationRes = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator()).Handle(
            new GetMyWorkstationTicketQuery(student.Id, "10.0.0.5", beforeStartNow),
            CancellationToken.None);
        workstationRes.IsSuccess.Should().BeTrue(workstationRes.Error);
        workstationRes.Value.Id.Should().Be(ticket.Id);

        const string deviceId = "BYOD-BE7-EARLY-0001";
        var checkInRes = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator()).Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "10.0.0.5", beforeStartNow, deviceId),
            CancellationToken.None);
        checkInRes.IsSuccess.Should().BeTrue(checkInRes.Error);
        checkInRes.Value.Status.Should().Be(ExamTicketStatus.Scheduled, "early opening permits workstation binding but proctor attendance remains required before starting the exam");
        checkInRes.Value.DeviceId.Should().Be(deviceId);
    }

    // -------------------------------------------------------------------------
    // BE-8: Proctor attendance vs Kiosk clock, undo attendance guard, shift close, grace check-in
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "BE8-01: Giám thị điểm danh trước khi SV check-in Kiosk KHÔNG chạy đồng hồ, KHÔNG nộp trắng khi đóng ca, và KHÔNG mở ân hạn 2p check-in lần đầu")]
    public async Task ProctorAttendanceWithoutDevice_DoesNotStartClock_DoesNotAutoSubmitOnClose_AndBlocksGraceFirstCheckIn()
    {
        await using var db = CreateDbContext();
        var officer = new User { Email = "be8-eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = "be8-pr@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Email = "be8-ex@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Email = "be8-sv@fpt.edu.vn", FullName = "SV BE8", StudentCode = "SE188001", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(3)) };
        var course = new Course { Code = "PRN231", Name = "PRN231", Semester = semester };
        var qType = new CourseQuestionType { Course = course, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Course = course, Name = "BP BE8", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = officer.Id };
        var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 20 };
        var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, MaxPoints = 10.00m };
        var examSet = new ExamSet { Course = course, Structure = structure, SetCode = "BANK-BE8", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Course = course, Semester = semester, ExamStructure = structure, Title = "BE8 Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
        var sessionSet = new OfficialExamSessionSet { Session = session, Semester = semester, Course = course, ExamSet = examSet, Structure = structure, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift
        {
            Session = session, ShiftName = "Ca BE8", RoomLab = "Lab 8",
            StartTime = DateTime.UtcNow.AddMinutes(-5), EndTime = DateTime.UtcNow.AddMinutes(55),
            ProctorUser = proctor, ExaminerUser = examiner, Status = ExamShiftWindow.Scheduled, IsExamPublished = true, MaxSeats = 24
        };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SessionSet = sessionSet, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.AddRange(officer, proctor, examiner, student, semester, course, qType, structure, sec, slot, examSet, session, sessionSet, shift, ticket);
        await db.SaveChangesAsync();

        // 1. Giám thị điểm danh trước khi ca mở (DeviceId vẫn null)
        var attendRes = await new UpdateTicketAttendanceCommandHandler(db).Handle(
            new UpdateTicketAttendanceCommand(proctor.Id, ticket.Id, IsPresent: true),
            CancellationToken.None);
        attendRes.IsSuccess.Should().BeTrue(attendRes.Error);
        ticket.DeviceId.Should().BeNull();

        // 2. EO mở ca scheduled -> in_progress: KHÔNG được khởi tạo đồng hồ cho vé chưa gắn DeviceId
        var openRes = await new UpdateExamShiftStatusCommandHandler(db).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, officer.Role, shift.Id, ExamShiftWindow.InProgress),
            CancellationToken.None);
        openRes.IsSuccess.Should().BeTrue(openRes.Error);
        ticket.ExamStartedAt.Should().BeNull();
        ticket.ExamDeadlineUtc.Should().BeNull();
        (await db.TicketSectionStates.CountAsync(s => s.TicketId == ticket.Id)).Should().Be(0);

        // 3. Trong 2 phút ân hạn sau EndTime, vé chưa gắn máy KHÔNG được coi là isRecoveryCheckIn để check-in lần đầu
        var lateFirstCheckIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator()).Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "10.0.0.1", shift.EndTime.AddSeconds(30), "BYOD-BE8-LATE-0001"),
            CancellationToken.None);
        lateFirstCheckIn.IsSuccess.Should().BeFalse();
        lateFirstCheckIn.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        shift.StartTime = DateTime.UtcNow.AddHours(-1);
        shift.EndTime = DateTime.UtcNow.AddMinutes(-3);
        await db.SaveChangesAsync();
        // 4. EO đóng ca in_progress -> completed: Gói 5 Case 2 chốt 0đ UNSTARTED_AFTER_CHECKIN (bảo toàn CheckedInAt & không tạo submission giả)
        var closeRes = await new UpdateExamShiftStatusCommandHandler(db).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, officer.Role, shift.Id, ExamShiftWindow.Completed),
            CancellationToken.None);
        closeRes.IsSuccess.Should().BeTrue(closeRes.Error);
        ticket.Status.Should().Be(ExamTicketStatus.Audited);
        ticket.SubmittedAt.Should().NotBeNull();
        (await db.AuditLogs.AnyAsync(a => a.Action == "SHIFT_CLOSE_FORCED_ZERO_UNSTARTED" && a.EntityId == ticket.Id))
            .Should().BeTrue();
        (await db.ExamQuestionSubmissions.CountAsync(s => s.TicketId == ticket.Id)).Should().Be(0);
    }

    [Fact(DisplayName = "BE8-02: Giám thị không thể hoàn tác điểm danh nếu vé đã khởi chạy SectionStates hoặc ExamStartedAt")]
    public async Task ProctorUndoAttendance_BlockedWhenSectionStatesExist()
    {
        await using var db = CreateDbContext();
        var proctor = new User { Email = "be8-pr2@fpt.edu.vn", FullName = "Proctor 2", Role = UserRole.Proctor, IsActive = true };
        var student = new User { Email = "be8-sv2@fpt.edu.vn", FullName = "SV 2", Role = UserRole.Student, IsActive = true };
        var shift = new RealExamSessionShift { SessionId = Guid.NewGuid(), ShiftName = "Ca 2", RoomLab = "L2", StartTime = DateTime.UtcNow.AddMinutes(-5), EndTime = DateTime.UtcNow.AddMinutes(55), ProctorUser = proctor, Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var ticket = new StudentExamTicket { Shift = shift, Student = student, SessionSetId = Guid.NewGuid(), SeatNumber = 1, Status = ExamTicketStatus.InProgress, ExamStartedAt = DateTime.UtcNow.AddMinutes(-2) };
        var secState = new TicketSectionState { Ticket = ticket, SectionId = Guid.NewGuid(), SectionOrderIndex = 1, Status = TicketSectionStatus.InProgress, AllocatedSeconds = 600, StartedAt = DateTime.UtcNow.AddMinutes(-2), DeadlineUtc = DateTime.UtcNow.AddMinutes(8) };
        db.AddRange(proctor, student, shift, ticket, secState);
        await db.SaveChangesAsync();

        var undoRes = await new UpdateTicketAttendanceCommandHandler(db).Handle(
            new UpdateTicketAttendanceCommand(proctor.Id, ticket.Id, IsPresent: false),
            CancellationToken.None);

        undoRes.IsSuccess.Should().BeFalse();
        undoRes.Error.Should().StartWith("CONFLICT:");
        ticket.Status.Should().Be(ExamTicketStatus.InProgress);
    }
}
