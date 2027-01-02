using System;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Moq;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Ct6FreezeWithinShiftRecoveryTests
{
    private sealed class MutableClock(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now = _now.Add(delta);
        public void Set(DateTime utc) => _now = new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc));
    }

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"ct6-recovery-{Guid.NewGuid():N}")
            .AddInterceptors(new OneWayLockInterceptor())
            .Options);

    private static async Task<(
        User Officer,
        User Proctor,
        User Examiner,
        User Student,
        RealExamSessionShift Shift,
        StudentExamTicket Ticket,
        ExamStructureSection Section1,
        ExamStructureSection Section2,
        TicketSectionState SectionState1,
        TicketSectionState SectionState2,
        TicketSlotState StrictSlot1,
        ExamQuestion Question,
        ExamQuestionItem Item,
        string DeviceId,
        string SessionToken)> SeedTwoSectionTicketAsync(
            OralExamDbContext db,
            DateTime shiftStartUtc,
            DateTime shiftEndUtc,
            int section1Minutes = 10,
            int section2Minutes = 20,
            int? strictSlot1Seconds = 180,
            bool slot1HasFollowUp = false,
            int? strictSlot2Seconds = null)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.ct6@fpt.edu.vn", FullName = "Khảo thí CT6", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.ct6@fpt.edu.vn", FullName = "Giám thị CT6", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.ct6@fpt.edu.vn", FullName = "Giám khảo CT6", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.ct6@fpt.edu.vn", FullName = "Sinh viên CT6", StudentCode = "SE186601", Role = UserRole.Student, IsActive = true };

        var sem = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(shiftStartUtc.AddDays(-10)),
            EndDate = DateOnly.FromDateTime(shiftEndUtc.AddDays(20)),
            IsActive = true
        };
        var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "English Oral 4", Credits = 3, SemesterId = sem.Id, IsActive = true };
        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ROLEPLAY",
            Name = "AI Roleplay",
            ArchetypeCode = QuestionArchetype.AiRoleplay,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = officer.Id
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = officer.Id,
            Name = "PEN401 Blueprint",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = section1Minutes + section2Minutes,
            IsActive = true
        };
        var sec1 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Part 1",
            DurationMinutes = section1Minutes,
            HasStrictSlotTimers = strictSlot1Seconds.HasValue
        };
        var sec2 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 2,
            Title = "Part 2",
            DurationMinutes = section2Minutes,
            HasStrictSlotTimers = strictSlot2Seconds.HasValue
        };
        var slot1 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = sec1.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = qType.Id,
            Difficulty = "medium",
            MaxPoints = strictSlot2Seconds.HasValue ? 5m : 10m,
            DurationSeconds = strictSlot1Seconds,
            HasFollowUp = slot1HasFollowUp,
            MaxFollowUpQuestions = slot1HasFollowUp ? 2 : 0
        };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "R",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Fluency", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Q1",
            Content = "Prompt",
            SampleAnswer = new string('A', 60),
            Difficulty = "medium",
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            IsActive = true
        };
        var item = new ExamQuestionItem
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = question.Id,
            OrderIndex = 1,
            PromptText = "Sub 1",
            ExpectedAnswer = "Ans 1",
            InternalWeight = 1m
        };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "PEN401-S1", Status = ExamSetStatus.Official, IsActive = true };
        var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            Title = "PEN401 FE",
            ExamDate = DateOnly.FromDateTime(shiftStartUtc),
            Status = "in_progress",
            ExamStructureId = structure.Id,
            CreatedBy = officer.Id
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = sem.Id,
            CourseId = course.Id,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = officer.Id,
            HandedOverAt = shiftStartUtc.AddDays(-1)
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 301",
            MaxSeats = 24,
            StartTime = shiftStartUtc,
            EndTime = shiftEndUtc,
            OriginalStartTime = shiftStartUtc,
            OriginalEndTime = shiftEndUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };

        const string deviceId = "BYOD-CT6-TEST-0001";
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        var examBaseEnd = shiftStartUtc.AddMinutes(section1Minutes + section2Minutes);
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            ResumeState = "ACTIVE",
            DeviceId = deviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token),
            ExamStartedAt = shiftStartUtc,
            ExamDeadlineUtc = examBaseEnd,
            LastSyncAt = shiftStartUtc
        };
        var secState1 = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = sec1.Id,
            SectionOrderIndex = 1,
            AllocatedSeconds = section1Minutes * 60,
            StartedAt = shiftStartUtc,
            DeadlineUtc = shiftStartUtc.AddMinutes(section1Minutes),
            Status = TicketSectionStatus.InProgress
        };
        var secState2 = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = sec2.Id,
            SectionOrderIndex = 2,
            AllocatedSeconds = section2Minutes * 60,
            Status = TicketSectionStatus.NotStarted
        };
        var slotState1 = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionStateId = secState1.Id,
            SlotId = slot1.Id,
            SlotOrderInSection = 1,
            AllocatedSeconds = strictSlot1Seconds,
            StartedAt = shiftStartUtc,
            DeadlineUtc = strictSlot1Seconds.HasValue
                ? shiftStartUtc.AddMinutes(section1Minutes)
                : null,
            Status = TicketSlotStatus.InProgress
        };

        db.AddRange(
            officer, proctor, examiner, student,
            sem, course, qType, structure, sec1, sec2, slot1,
            rubric, question, item, examSet, esq,
            session, sessionSet, shift, ticket,
            secState1, secState2, slotState1);
        if (strictSlot2Seconds.HasValue)
        {
            var p2Slot1 = new ExamStructureSlot
            {
                Id = Guid.NewGuid(),
                SectionId = sec2.Id,
                StructureId = structure.Id,
                SlotOrderInSection = 1,
                GlobalOrderIndex = 2,
                QuestionTypeId = qType.Id,
                Difficulty = "medium",
                MaxPoints = 2.5m,
                DurationSeconds = strictSlot2Seconds.Value
            };
            var p2Slot2 = new ExamStructureSlot
            {
                Id = Guid.NewGuid(),
                SectionId = sec2.Id,
                StructureId = structure.Id,
                SlotOrderInSection = 2,
                GlobalOrderIndex = 3,
                QuestionTypeId = qType.Id,
                Difficulty = "medium",
                MaxPoints = 2.5m,
                DurationSeconds = strictSlot2Seconds.Value
            };
            db.AddRange(
                p2Slot1,
                p2Slot2,
                new TicketSlotState
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticket.Id,
                    SectionStateId = secState2.Id,
                    SlotId = p2Slot1.Id,
                    SlotOrderInSection = 1,
                    AllocatedSeconds = strictSlot2Seconds.Value,
                    Status = TicketSlotStatus.NotStarted
                },
                new TicketSlotState
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticket.Id,
                    SectionStateId = secState2.Id,
                    SlotId = p2Slot2.Id,
                    SlotOrderInSection = 2,
                    AllocatedSeconds = strictSlot2Seconds.Value,
                    Status = TicketSlotStatus.NotStarted
                });
        }
        await db.SaveChangesAsync();

        return (officer, proctor, examiner, student, shift, ticket, sec1, sec2, secState1, secState2, slotState1, question, item, deviceId, token);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(10)]
    // CT-6.1: Lỗi hệ thống khi Phần 1 còn 2 phút, chờ duyệt 10 phút -> giữ đủ 2 phút Phần 1 và nguyên vẹn 20 phút Phần 2 trong lòng Shift.EndTime
    public async Task SystemFault_TenMinuteApprovalWait_PreservesFullTwoMinutesOnPart1_AndFullTwentyMinutesOnPart2_InsideFixedShiftEnd(int credited)
    {
        await using var db = CreateDb();
        var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = shiftStart.AddMinutes(60); // 08:00–09:00 (30m blueprint + 30m buffer)
        var s = await SeedTwoSectionTicketAsync(db, shiftStart, shiftEnd, section1Minutes: 10, section2Minutes: 20, strictSlot1Seconds: 120);

        // Lỗi xảy ra lúc 08:08:00 (Phần 1 còn đúng 120s: 08:08 -> 08:10)
        var faultAt = shiftStart.AddMinutes(8);
        if (credited > 0)
        {
            s.Ticket.CompensatedSeconds = credited;
            s.Ticket.ExamDeadlineUtc = s.Ticket.ExamDeadlineUtc!.Value.AddSeconds(credited);
            s.SectionState1.DeadlineUtc = s.SectionState1.DeadlineUtc!.Value.AddSeconds(credited);
            s.StrictSlot1.DeadlineUtc = s.StrictSlot1.DeadlineUtc!.Value.AddSeconds(credited);
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = "ExamSystemFault", Action = "ROLEPLAY_CLOCK_CREDIT", EntityId = s.Ticket.Id,
                CreatedAt = faultAt.AddSeconds(credited), UserId = s.Student.Id,
                NewValues = JsonSerializer.Serialize(new { Start = faultAt, End = faultAt.AddSeconds(credited) })
            });
        }
        s.Ticket.LastSyncAt = faultAt;
        s.Ticket.ResumeState = "HOLD";
        db.AuditLogs.Add(new AuditLog
        {
            EntityName = "ExamSystemFault",
            EntityId = s.Ticket.Id,
            UserId = s.Student.Id,
            Action = "AI_UNAVAILABLE", // Kiểm chứng luôn Mục #9: AI_UNAVAILABLE được nhận diện là SYSTEM fault!
            CreatedAt = faultAt
        });
        await db.SaveChangesAsync();

        var clock = new MutableClock(new DateTimeOffset(faultAt.AddSeconds(20), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);
        var incId = Guid.NewGuid();
        var reportReq = new RecoveryRequest(
            s.Student.Id,
            s.Ticket.Id,
            new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", new DateTimeOffset(faultAt, TimeSpan.Zero), s.Question.Id, s.Item.Id, "cap-part1")),
            DeviceId: s.DeviceId,
            SessionToken: s.SessionToken);

        (await handler.Handle(reportReq, CancellationToken.None)).IsSuccess.Should().BeTrue();
        clock.Set(shiftStart.AddMinutes(12)); // 08:12 Giám thị mới bấm FORWARD
        (await handler.Handle(new RecoveryRequest(s.Proctor.Id, incId, Decision: new("FORWARD", "AI Roleplay ngắt kết nối")), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
        clock.Set(shiftStart.AddMinutes(17)); // 08:17 Khảo thí mới bấm APPROVE_RESUME
        (await handler.Handle(new RecoveryRequest(s.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Duyệt khôi phục")), CancellationToken.None))
            .IsSuccess.Should().BeTrue();

        // 08:18:00 (đúng 10 phút sau lỗi!) thí sinh vào lại -> giữ đủ 2 phút Phần 1 (08:18 -> 08:20)
        var resumeAt = shiftStart.AddMinutes(18);
        clock.Set(resumeAt);
        var resumeRes = await handler.Handle(
            reportReq with { ResumeId = incId, Report = new SyncReport(0) },
            CancellationToken.None);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);

        var resumeJson = JsonSerializer.SerializeToElement(resumeRes.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        resumeJson.GetProperty("resumeState").GetString().Should().Be("ACTIVE");
        resumeJson.GetProperty("recoveryMode").GetString().Should().Be("FREEZE");
        resumeJson.GetProperty("frozenRemainingSeconds").GetInt32().Should().Be(120);
        resumeJson.GetProperty("frozenRemainingSlotSeconds").GetInt32().Should().Be(120);
        resumeJson.GetProperty("compensationSeconds").GetInt32().Should().Be(600 - credited);
        resumeJson.GetProperty("compensatedSeconds").GetInt32().Should().Be(600);

        s.SectionState1.DeadlineUtc.Should().Be(shiftStart.AddMinutes(20)); // 08:20:00 (đủ 2 phút!)
        s.StrictSlot1.DeadlineUtc.Should().Be(shiftStart.AddMinutes(20));
        s.Ticket.ExamDeadlineUtc.Should().Be(shiftStart.AddMinutes(40)); // 08:40:00 <= Shift.EndTime (09:00:00)

        // Khi thí sinh làm hết 2 phút Phần 1 tại 08:20:00 và chuyển sang Phần 2 -> Phần 2 giữ nguyên đủ 20 phút (08:20 -> 08:40)!
        clock.Set(shiftStart.AddMinutes(20));
        var completePart1 = await new CompleteTicketSectionCommandHandler(db, clock).Handle(
            new CompleteTicketSectionCommand(
                s.Student.Id,
                s.Ticket.Id,
                s.Section1.Id,
                SectionCompletionReason.SectionTimeout,
                ConfirmUnanswered: true,
                s.DeviceId,
                s.SessionToken),
            CancellationToken.None);
        completePart1.IsSuccess.Should().BeTrue(completePart1.Error);

        var reloadedPart2 = await db.TicketSectionStates.AsNoTracking().SingleAsync(x => x.Id == s.SectionState2.Id);
        reloadedPart2.Status.Should().Be(TicketSectionStatus.InProgress);
        reloadedPart2.StartedAt.Should().Be(shiftStart.AddMinutes(20));
        reloadedPart2.DeadlineUtc.Should().Be(shiftStart.AddMinutes(40)); // Đủ 20 phút trọn vẹn!
    }

    [Fact(DisplayName = "CT-6.2: Rớt Wi-Fi phòng Lab (0 lỗi server) -> EO tích IsRoomInfrastructureFault bắt buộc lý do >= 15 ký tự, ghi audit và đóng băng đồng hồ (cả duyệt lẻ và duyệt nhóm)")]
    public async Task RoomInfrastructureFault_EnforcesMin15CharReason_RejectsProctor_AndFreezesClocksWithoutServerFault()
    {
        await using var db = CreateDb();
        var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = shiftStart.AddMinutes(60);
        var s = await SeedTwoSectionTicketAsync(db, shiftStart, shiftEnd);

        var wifiDropAt = shiftStart.AddMinutes(6); // Phần 1 còn 4 phút (240s)
        s.Ticket.LastSyncAt = wifiDropAt;
        s.Ticket.ResumeState = "HOLD";
        await db.SaveChangesAsync();

        var clock = new MutableClock(new DateTimeOffset(wifiDropAt.AddMinutes(1), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);
        var incId = Guid.NewGuid();
        var reportReq = new RecoveryRequest(
            s.Student.Id,
            s.Ticket.Id,
            new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", new DateTimeOffset(wifiDropAt, TimeSpan.Zero), s.Question.Id, s.Item.Id, "cap-wifi", EvidenceCode: "NETWORK_LOSS")),
            DeviceId: s.DeviceId,
            SessionToken: s.SessionToken);

        (await handler.Handle(reportReq, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(s.Proctor.Id, incId, Decision: new("FORWARD", "Mất Wi-Fi phòng Lab 301")), CancellationToken.None))
            .IsSuccess.Should().BeTrue();

        // 1. Proctor cố truyền IsRoomInfrastructureFault = true -> chặn 403 FORBIDDEN
        var proctorInfraAttempt = await handler.Handle(
            new RecoveryRequest(s.Proctor.Id, incId, Decision: new("APPROVE_RESUME", "Giám thị tự duyệt hạ tầng phòng thi", IsRoomInfrastructureFault: true)),
            CancellationToken.None);
        proctorInfraAttempt.IsSuccess.Should().BeFalse();
        proctorInfraAttempt.Error.Should().Be("FORBIDDEN");

        // 2. EO tích IsRoomInfrastructureFault = true nhưng lý do < 15 ký tự -> chặn 400 VALIDATION
        var shortReasonAttempt = await handler.Handle(
            new RecoveryRequest(s.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Mất mạng", IsRoomInfrastructureFault: true)),
            CancellationToken.None);
        shortReasonAttempt.IsSuccess.Should().BeFalse();
        shortReasonAttempt.Error.Should().StartWith("VALIDATION:");

        // Kiểm chứng cả IncidentCenterController.Approve cũng trả 400 ROOM_INFRASTRUCTURE_REASON_TOO_SHORT khi lý do < 15 ký tự
        var services = new ServiceCollection();
        services.AddApplication();
        services.AddScoped<IApplicationDbContext>(_ => db);
        await using var provider = services.BuildServiceProvider();
        var incidentController = new IncidentCenterController(
            provider.GetRequiredService<ISender>(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<IncidentCenterController>.Instance)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                        [new Claim(ClaimTypes.NameIdentifier, s.Officer.Id.ToString()), new Claim(ClaimTypes.Role, UserRole.ExaminationOfficer)],
                        "Test"))
                }
            }
        };
        var batchBadRes = await incidentController.Approve(
            new IncidentCenterController.Batch([incId], "Quá ngắn", IsRoomInfrastructureFault: true),
            CancellationToken.None);
        var batchBadObj = batchBadRes.Should().BeOfType<ObjectResult>().Subject;
        batchBadObj.StatusCode.Should().Be(StatusCodes.Status400BadRequest);

        // 3. EO tích IsRoomInfrastructureFault = true kèm lý do >= 15 ký tự -> đóng băng đủ 240s của Phần 1!
        clock.Set(shiftStart.AddMinutes(10)); // 4 phút gián đoạn Wi-Fi
        var validInfraReason = "Rớt bộ phát Wi-Fi phòng Lab 301 trong 4 phút, đã chuyển AP dự phòng.";
        var approved = await handler.Handle(
            new RecoveryRequest(s.Officer.Id, incId, Decision: new("APPROVE_RESUME", validInfraReason, IsRoomInfrastructureFault: true)),
            CancellationToken.None);
        approved.IsSuccess.Should().BeTrue(approved.Error);

        var resumed = await handler.Handle(
            reportReq with { ResumeId = incId, Report = new SyncReport(0) },
            CancellationToken.None);
        resumed.IsSuccess.Should().BeTrue(resumed.Error);

        var json = JsonSerializer.SerializeToElement(resumed.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        json.GetProperty("recoveryMode").GetString().Should().Be("FREEZE");
        json.GetProperty("frozenRemainingSeconds").GetInt32().Should().Be(240);
        s.SectionState1.DeadlineUtc.Should().Be(shiftStart.AddMinutes(14)); // 08:10 + 4m = 08:14

        (await db.AuditLogs.AnyAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId && a.Action == "ROOM_INFRASTRUCTURE"))
            .Should().BeTrue();
        (await db.AuditLogs.AnyAsync(a => a.EntityName == "exam_recovery_incidents" && a.EntityId == incId && a.Action == "ROOM_INFRASTRUCTURE_CONFIRMED"))
            .Should().BeTrue();

        var ws = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(s.Student.Id, "127.0.0.1", shiftStart.AddMinutes(10), s.DeviceId, s.SessionToken), CancellationToken.None);
        ws.IsSuccess.Should().BeTrue(ws.Error);
        ws.Value.RecoveryMode.Should().Be("FREEZE");
        ws.Value.FrozenRemainingSeconds.Should().Be(240);
    }

    [Fact(DisplayName = "CT-6.3 & Mục #6: Giám thị FORWARD trước lúc Kiosk gửi POST /recovery VÀ server hồi phục 15s trước FORWARD -> vẫn đính kèm đủ chứng cứ lần đầu & giữ nguyên bằng chứng SYSTEM fault")]
    public async Task ForwardBeforeKioskReport_AndServiceRecovered15sBeforeForward_AttachesFirstDeviceEvidence_PreservesSystemFault_AndBlocksAncientBlipExploit()
    {
        // Kịch bản A: Server nghẽn 6 phút (08:03 -> 08:08:45 hồi phục), Giám thị bấm FORWARD lúc 08:09:00 trước khi Kiosk kịp gửi POST /recovery lúc 08:09:20
        await using (var db = CreateDb())
        {
            var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
            var shiftEnd = shiftStart.AddMinutes(60);
            var s = await SeedTwoSectionTicketAsync(db, shiftStart, shiftEnd);

            var faultAt = shiftStart.AddMinutes(3);
            var recovered15sBeforeForward = shiftStart.AddMinutes(8).AddSeconds(45);
            var forwardAt = shiftStart.AddMinutes(9);
            s.Ticket.LastSyncAt = faultAt;

            db.AuditLogs.AddRange(
                new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_FAILURE", CreatedAt = faultAt },
                new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_RECOVERED", CreatedAt = recovered15sBeforeForward });
            await db.SaveChangesAsync();

            var clock = new MutableClock(new DateTimeOffset(forwardAt, TimeSpan.Zero));
            var handler = new RecoveryHandler(db, clock);

            // 1. Giám thị bấm ForwardFromRoom TRƯỚC khi Kiosk gửi POST /recovery -> tạo incident ở trạng thái FORWARDED
            var forwardRes = await handler.Handle(
                new RecoveryRequest(
                    s.Proctor.Id,
                    s.Ticket.Id,
                    Decision: new("FORWARD", "Máy thí sinh treo kết nối khi nộp câu 1"),
                    ShiftId: s.Shift.Id),
                CancellationToken.None);
            forwardRes.IsSuccess.Should().BeTrue(forwardRes.Error);
            var incId = (Guid)forwardRes.Value;

            // 2. 20 giây sau (08:09:20), Kiosk gửi POST /recovery lần đầu khi incident đã là FORWARDED -> Mục #6 phải đính kèm đủ CaptureId, QuestionId, EvidenceCode!
            clock.Advance(TimeSpan.FromSeconds(20));
            var kioskFirstReport = new RecoveryRequest(
                s.Student.Id,
                s.Ticket.Id,
                new SyncReport(1, new IncidentReport(incId, "SESSION_INTERRUPTED", new DateTimeOffset(faultAt.AddSeconds(5), TimeSpan.Zero), s.Question.Id, s.Item.Id, "cap-after-forward", EvidenceCode: "NETWORK_LOSS")),
                DeviceId: s.DeviceId,
                SessionToken: s.SessionToken);
            var reportRes = await handler.Handle(kioskFirstReport, CancellationToken.None);
            reportRes.IsSuccess.Should().BeTrue(reportRes.Error);

            var storedIncident = await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == incId);
            storedIncident.Status.Should().Be("FORWARDED");
            storedIncident.CaptureId.Should().Be("cap-after-forward");
            storedIncident.QuestionId.Should().Be(s.Question.Id);
            storedIncident.QuestionItemId.Should().Be(s.Item.Id);
            storedIncident.DetectedAt.Should().Be(faultAt); // Server fault (08:03:00) sớm hơn capture (08:03:05)

            (await db.AuditLogs.AnyAsync(a => a.EntityName == "ExamDeviceEvidence" && a.EntityId == incId && a.Action == "NETWORK_LOSS"))
                .Should().BeTrue();
            (await db.AuditLogs.AnyAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId && a.Action == "SYSTEM"))
                .Should().BeTrue("SERVICE_RECOVERED 15s trước FORWARD không được xóa mất bằng chứng đợt lỗi vừa xảy ra");

            // 3. Gửi lần thứ 2 cố tình đổi CaptureId khác -> bị chặn ghi đè (chỉ nhận chứng cứ lần đầu)
            var tamperSecondReport = new RecoveryRequest(
                s.Student.Id,
                s.Ticket.Id,
                new SyncReport(1, new IncidentReport(incId, "SESSION_INTERRUPTED", new DateTimeOffset(faultAt.AddSeconds(10), TimeSpan.Zero), s.Question.Id, s.Item.Id, "cap-tamper-second")),
                DeviceId: s.DeviceId,
                SessionToken: s.SessionToken);
            (await handler.Handle(tamperSecondReport, CancellationToken.None)).IsSuccess.Should().BeTrue();
            (await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == incId))
                .CaptureId.Should().Be("cap-after-forward");
        }

        // Kịch bản B (Đối kháng): Lỗi 2 giây lúc 08:02 đã tự khỏi lúc 08:02:02; sinh viên làm bài bình thường đến 08:18 mới cố tình tắt máy (PERSONAL/UNKNOWN) -> 0 giây đóng băng!
        await using (var db2 = CreateDb())
        {
            var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
            var shiftEnd = shiftStart.AddMinutes(60);
            var s2 = await SeedTwoSectionTicketAsync(db2, shiftStart, shiftEnd, section1Minutes: 25, section2Minutes: 10);

            db2.AuditLogs.AddRange(
                new AuditLog { EntityName = "ExamSystemFault", EntityId = s2.Ticket.Id, UserId = s2.Student.Id, Action = "SERVICE_FAILURE", CreatedAt = shiftStart.AddMinutes(2) },
                new AuditLog { EntityName = "ExamSystemFault", EntityId = s2.Ticket.Id, UserId = s2.Student.Id, Action = "SERVICE_RECOVERED", CreatedAt = shiftStart.AddMinutes(2).AddSeconds(2) },
                new AuditLog { EntityName = "student_exam_tickets", EntityId = s2.Ticket.Id, UserId = s2.Student.Id, Action = "KIOSK_EMERGENCY_EXIT_CHALLENGE_CONSUMED", CreatedAt = shiftStart.AddMinutes(18) });
            s2.Ticket.LastSyncAt = shiftStart.AddMinutes(17);
            s2.Ticket.ResumeState = "HOLD";
            await db2.SaveChangesAsync();

            var clock2 = new MutableClock(new DateTimeOffset(shiftStart.AddMinutes(18), TimeSpan.Zero));
            var handler2 = new RecoveryHandler(db2, clock2);
            var inc2Id = Guid.NewGuid();
            var req2 = new RecoveryRequest(
                s2.Student.Id,
                s2.Ticket.Id,
                new SyncReport(0, new IncidentReport(inc2Id, "SESSION_INTERRUPTED", clock2.GetUtcNow(), s2.Question.Id, s2.Item.Id, "cap-personal", EvidenceCode: "EMERGENCY_EXIT")),
                DeviceId: s2.DeviceId,
                SessionToken: s2.SessionToken);

            (await handler2.Handle(req2, CancellationToken.None)).IsSuccess.Should().BeTrue();
            (await handler2.Handle(new RecoveryRequest(s2.Proctor.Id, inc2Id, Decision: new("FORWARD", "SV xin ra ngoài cá nhân")), CancellationToken.None)).IsSuccess.Should().BeTrue();
            clock2.Advance(TimeSpan.FromMinutes(5)); // 08:23
            (await handler2.Handle(new RecoveryRequest(s2.Officer.Id, inc2Id, Decision: new("APPROVE_RESUME", "Cho vào làm tiếp theo giờ thực")), CancellationToken.None)).IsSuccess.Should().BeTrue();

            var resumePersonal = await handler2.Handle(req2 with { ResumeId = inc2Id, Report = new SyncReport(0) }, CancellationToken.None);
            resumePersonal.IsSuccess.Should().BeTrue(resumePersonal.Error);

            var personalJson = JsonSerializer.SerializeToElement(resumePersonal.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            personalJson.GetProperty("recoveryMode").GetString().Should().Be("FREEZE");
            personalJson.GetProperty("compensationSeconds").GetInt32().Should().Be(300);
            s2.Ticket.CompensatedSeconds.Should().Be(300);
            s2.SectionState1.DeadlineUtc.Should().Be(shiftStart.AddMinutes(30)); // Gói 2: Universal FREEZE kẹp theo Shift.EndTime
            (await db2.AuditLogs.SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == inc2Id)).Action.Should().Be("PERSONAL");
        }
    }

    [Fact(DisplayName = "CT-6.4 (Red-Team P0-1): RequestNextFollowUp xuyên qua ExamServiceFaultMiddleware khi AI lỗi không tự ghi đè SERVICE_RECOVERED trên cùng request HTTP 200")]
    public async Task RequestNextFollowUp_ThroughExamServiceFaultMiddleware_PreservesAiUnavailable_WithoutSelfErasingServiceRecovered()
    {
        var dbName = $"ct6-mw-followup-{Guid.NewGuid():N}";
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName)
            .AddInterceptors(new OneWayLockInterceptor())
            .Options;

        var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = shiftStart.AddMinutes(60);
        var clock = new MutableClock(new DateTimeOffset(shiftStart.AddMinutes(4), TimeSpan.Zero));

        await using var seedDb = new OralExamDbContext(options);
        var s = await SeedTwoSectionTicketAsync(seedDb, shiftStart, shiftEnd, slot1HasFollowUp: true);

        var failingAi = new Moq.Mock<IAiGradingService>();
        failingAi.Setup(x => x.GradeAnswerAsync(Moq.It.IsAny<AiGradingRequest>(), Moq.It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("Gemini 503 overloaded", null, System.Net.HttpStatusCode.ServiceUnavailable));

        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = s.Ticket.Id,
            ExamQuestionId = s.Question.Id,
            QuestionItemId = s.Item.Id,
            TranscriptWhisper = "Good morning, I would like to discuss our project schedule.",
            GradingStatus = "pending",
            RecordingFinalized = true,
            SubmittedAt = shiftStart.AddMinutes(3)
        };
        seedDb.ExamQuestionSubmissions.Add(sub);
        await seedDb.SaveChangesAsync();

        var services = new ServiceCollection();
        services.AddScoped<IApplicationDbContext>(_ => new OralExamDbContext(options));
        services.AddSingleton<TimeProvider>(clock);
        await using var provider = services.BuildServiceProvider();

        var senderMock = new Moq.Mock<ISender>();
        senderMock
            .Setup(m => m.Send(Moq.It.IsAny<OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp.GenerateOfficialExamFollowUpCommand>(), Moq.It.IsAny<CancellationToken>()))
            .Returns<OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp.GenerateOfficialExamFollowUpCommand, CancellationToken>(async (cmd, ct) =>
            {
                await using var handlerDb = new OralExamDbContext(options);
                var followUpHandler = new OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp.GenerateOfficialExamFollowUpCommandHandler(
                    handlerDb,
                    aiGradingService: failingAi.Object,
                    clock: clock);
                return await followUpHandler.Handle(cmd, ct);
            });

        var http = new DefaultHttpContext
        {
            RequestServices = provider,
            User = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim("sub", s.Student.Id.ToString()), new Claim(ClaimTypes.Role, "student")],
                "test"))
        };
        http.SetEndpoint(new Endpoint(
            null,
            new EndpointMetadataCollection(new Microsoft.AspNetCore.Mvc.Controllers.ControllerActionDescriptor
            {
                ControllerName = "OfficialExamSubmissions",
                ActionName = "RequestNextFollowUp"
            }),
            "RequestNextFollowUp"));
        http.Request.RouteValues["ticketId"] = s.Ticket.Id.ToString();
        http.Request.RouteValues["submissionId"] = sub.Id.ToString();
        http.Request.Headers[OfficialExamDeviceGuard.DeviceIdHeaderName] = s.DeviceId;
        http.Request.Headers[OfficialExamDeviceGuard.SessionTokenHeaderName] = s.SessionToken;

        var middleware = new OralExamination.API.Middlewares.ExamServiceFaultMiddleware(async ctx =>
        {
            var controller = new OfficialExamSubmissionsController(senderMock.Object)
            {
                ControllerContext = new ControllerContext { HttpContext = ctx }
            };
            var actionRes = await controller.RequestNextFollowUp(s.Ticket.Id, sub.Id, cancellationToken: CancellationToken.None);
            var ok = actionRes.Should().BeOfType<OkObjectResult>().Subject;
            ctx.Response.StatusCode = ok.StatusCode ?? StatusCodes.Status200OK;
        }, NullLogger<OralExamination.API.Middlewares.ExamServiceFaultMiddleware>.Instance, clock);

        await middleware.InvokeAsync(http);

        await using var verifyDb = new OralExamDbContext(options);
        (await verifyDb.AuditLogs.CountAsync(a => a.EntityName == "ExamSystemFault" && a.EntityId == s.Ticket.Id && a.Action == "AI_UNAVAILABLE"))
            .Should().Be(1);
        (await verifyDb.AuditLogs.CountAsync(a => a.EntityName == "ExamSystemFault" && a.EntityId == s.Ticket.Id && a.Action == "SERVICE_RECOVERED"))
            .Should().Be(0, "cùng request HTTP 200 trả SYSTEM_ERROR không được tự ghi đè SERVICE_RECOVERED xóa mất AI_UNAVAILABLE");

        // Kể cả Giám thị FORWARD sau 7 phút (> 300s), bằng chứng AI_UNAVAILABLE chưa từng bị SERVICE_RECOVERED ghi đè nên vẫn là SYSTEM fault!
        var trackedTicket = await verifyDb.StudentExamTickets.SingleAsync(t => t.Id == s.Ticket.Id);
        trackedTicket.ResumeState = "HOLD";
        await verifyDb.SaveChangesAsync();

        clock.Advance(TimeSpan.FromMinutes(7)); // 08:11:00
        var recoveryHandler = new RecoveryHandler(verifyDb, clock);
        var incId = Guid.NewGuid();
        var rep = new RecoveryRequest(
            s.Student.Id,
            s.Ticket.Id,
            new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", new DateTimeOffset(shiftStart.AddMinutes(4), TimeSpan.Zero), s.Question.Id, s.Item.Id, "cap-ai-down")),
            DeviceId: s.DeviceId,
            SessionToken: s.SessionToken);
        (await recoveryHandler.Handle(rep, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await recoveryHandler.Handle(new RecoveryRequest(s.Proctor.Id, incId, Decision: new("FORWARD", "AI Roleplay lỗi liên tục")), CancellationToken.None))
            .IsSuccess.Should().BeTrue();

        (await verifyDb.AuditLogs.AnyAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId && a.Action == "SYSTEM"))
            .Should().BeTrue();
    }

    [Fact(DisplayName = "CT-6.5 (Red-Team P0-2): Chặn giả mạo lùi DetectedAt qua sàn hoạt động server & chặn chập chờn ngắn trong 300s biến EMERGENCY_EXIT thành SYSTEM")]
    public async Task AntiClockSpoofing_EnforcesServerActivityFloor_AnchorsSystemFaultToServerTime_AndBlocks300sBlipHijackingPersonalExit()
    {
        // Nhánh A: Chập chờn 2s lúc 08:02:00 -> 08:02:02 (còn trong cửa sổ 300s), lúc 08:05:30 SV bấm EMERGENCY_EXIT cá nhân -> PHẢI là PERSONAL (0s đóng băng)
        await using (var db = CreateDb())
        {
            var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
            var shiftEnd = shiftStart.AddMinutes(60);
            var s = await SeedTwoSectionTicketAsync(db, shiftStart, shiftEnd, section1Minutes: 20, section2Minutes: 10);

            db.AuditLogs.AddRange(
                new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_FAILURE", CreatedAt = shiftStart.AddMinutes(2) },
                new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_RECOVERED", CreatedAt = shiftStart.AddMinutes(2).AddSeconds(2) },
                new AuditLog { EntityName = "student_exam_tickets", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "KIOSK_EMERGENCY_EXIT_CHALLENGE_CONSUMED", CreatedAt = shiftStart.AddMinutes(5).AddSeconds(30) });
            s.Ticket.ResumeState = "HOLD";
            await db.SaveChangesAsync();

            var clock = new MutableClock(new DateTimeOffset(shiftStart.AddMinutes(5).AddSeconds(40), TimeSpan.Zero));
            var handler = new RecoveryHandler(db, clock);
            var incId = Guid.NewGuid();
            var req = new RecoveryRequest(
                s.Student.Id,
                s.Ticket.Id,
                new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", new DateTimeOffset(shiftStart.AddMinutes(5).AddSeconds(30), TimeSpan.Zero), s.Question.Id, s.Item.Id, "cap-exit-300s", EvidenceCode: "EMERGENCY_EXIT")),
                DeviceId: s.DeviceId,
                SessionToken: s.SessionToken);
            (await handler.Handle(req, CancellationToken.None)).IsSuccess.Should().BeTrue();
            (await handler.Handle(new RecoveryRequest(s.Proctor.Id, incId, Decision: new("FORWARD", "SV thoát khẩn cấp trong 5p đầu")), CancellationToken.None)).IsSuccess.Should().BeTrue();
            clock.Advance(TimeSpan.FromMinutes(3));
            (await handler.Handle(new RecoveryRequest(s.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Cho làm tiếp giờ thực")), CancellationToken.None)).IsSuccess.Should().BeTrue();
            var res = await handler.Handle(req with { ResumeId = incId, Report = new SyncReport(0) }, CancellationToken.None);
            res.IsSuccess.Should().BeTrue(res.Error);

            (await db.AuditLogs.SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId)).Action.Should().Be("PERSONAL");
            s.Ticket.CompensatedSeconds.Should().Be(190); // Gói 2: Universal FREEZE (05:30 -> 08:40 = 190s) trong khi Cause vẫn là PERSONAL
        }

        // Nhánh B: SV đã nộp bài câu 1 lúc 08:25 (dù LastSyncAt vẫn ở 08:00), rớt Wi-Fi phòng lúc 08:28 nhưng client sửa payload lùi DetectedAt = 08:00:05 -> bị gắn INVALID_CAPTURE_TIME và kẹp về mốc FORWARD (08:29), không chiếm khống 28 phút!
        await using (var db2 = CreateDb())
        {
            var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
            var shiftEnd = shiftStart.AddMinutes(60);
            var s2 = await SeedTwoSectionTicketAsync(db2, shiftStart, shiftEnd, section1Minutes: 30, section2Minutes: 10, strictSlot1Seconds: null);
            s2.Ticket.LastSyncAt = shiftStart; // LastSyncAt cũ ở đầu giờ
            db2.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = s2.Ticket.Id,
                ExamQuestionId = s2.Question.Id,
                QuestionItemId = s2.Item.Id,
                TranscriptWhisper = "Submitted at 08:25",
                GradingStatus = "pending",
                RecordingFinalized = true,
                SubmittedAt = shiftStart.AddMinutes(25)
            });
            s2.Ticket.ResumeState = "HOLD";
            await db2.SaveChangesAsync();

            var clock2 = new MutableClock(new DateTimeOffset(shiftStart.AddMinutes(28).AddSeconds(30), TimeSpan.Zero));
            var handler2 = new RecoveryHandler(db2, clock2);
            var inc2Id = Guid.NewGuid();
            var spoofReq = new RecoveryRequest(
                s2.Student.Id,
                s2.Ticket.Id,
                new SyncReport(0, new IncidentReport(inc2Id, "SESSION_INTERRUPTED", new DateTimeOffset(shiftStart.AddSeconds(5), TimeSpan.Zero), s2.Question.Id, s2.Item.Id, "cap-spoof")),
                DeviceId: s2.DeviceId,
                SessionToken: s2.SessionToken);
            (await handler2.Handle(spoofReq, CancellationToken.None)).IsSuccess.Should().BeTrue();
            (await db2.AuditLogs.AnyAsync(a => a.EntityId == inc2Id && a.Action == "INVALID_CAPTURE_TIME")).Should().BeTrue();

            clock2.Set(shiftStart.AddMinutes(29)); // Giám thị FORWARD lúc 08:29 (Phần 1 còn đúng 1 phút: 08:29 -> 08:30)
            (await handler2.Handle(new RecoveryRequest(s2.Proctor.Id, inc2Id, Decision: new("FORWARD", "Mất Wi-Fi cuối phần 1")), CancellationToken.None)).IsSuccess.Should().BeTrue();
            clock2.Set(shiftStart.AddMinutes(33)); // EO duyệt hạ tầng phòng thi lúc 08:33 (4 phút chờ từ 08:29 -> 08:33)
            (await handler2.Handle(new RecoveryRequest(s2.Officer.Id, inc2Id, Decision: new("APPROVE_RESUME", "Xác nhận rớt AP Wi-Fi phòng thi Lab 301 cuối ca", IsRoomInfrastructureFault: true)), CancellationToken.None)).IsSuccess.Should().BeTrue();
            var resumed2 = await handler2.Handle(spoofReq with { ResumeId = inc2Id, Report = new SyncReport(0) }, CancellationToken.None);
            resumed2.IsSuccess.Should().BeTrue(resumed2.Error);

            // Chỉ đóng băng 4 phút chờ từ mốc FORWARD (08:29 -> 08:33 = 240s), Phần 1 còn đúng 1 phút (08:33 -> 08:34), KHÔNG bị hoàn khống 28 phút!
            s2.Ticket.CompensatedSeconds.Should().Be(240);
            s2.SectionState1.DeadlineUtc.Should().Be(shiftStart.AddMinutes(34));
        }
    }

    [Fact(DisplayName = "CT-6.6 (Red-Team P0-3 & P1): FastForwardFollowingSections bảo toàn Strict Slots của Phần 2 sau khi đóng băng VÀ đồng bộ trần Shift.EndTime trên /recovery, /workstation-ticket, /state")]
    public async Task FastForwardFollowingSections_PreservesNextSectionStrictSlots_AndClampsFrozenRemainingToShiftEndAcrossAllKioskEndpoints()
    {
        await using var db = CreateDb();
        var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = shiftStart.AddMinutes(36); // Ca thi chỉ có 6 phút đệm (08:00 -> 08:36)
        var s = await SeedTwoSectionTicketAsync(
            db,
            shiftStart,
            shiftEnd,
            section1Minutes: 10,
            section2Minutes: 20,
            strictSlot1Seconds: 120,
            strictSlot2Seconds: 180);
        var p2Slots = await db.TicketSlotStates
            .AsNoTracking()
            .Where(x => x.SectionStateId == s.SectionState2.Id)
            .OrderBy(x => x.SlotOrderInSection)
            .ToListAsync();
        var p2SlotState1Id = p2Slots[0].Id;
        var p2SlotState2Id = p2Slots[1].Id;

        // Phần 1 vừa chạm 08:10:00 thì lúc 08:10:01 máy gặp lỗi hệ thống trước khi chuyển sang Phần 2
        var faultAt = shiftStart.AddMinutes(10).AddSeconds(1);
        s.Ticket.LastSyncAt = shiftStart.AddMinutes(10);
        s.Ticket.ResumeState = "HOLD";
        db.AuditLogs.Add(new AuditLog
        {
            EntityName = "ExamSystemFault",
            EntityId = s.Ticket.Id,
            UserId = s.Student.Id,
            Action = "SERVICE_FAILURE",
            CreatedAt = faultAt
        });
        await db.SaveChangesAsync();

        var clock = new MutableClock(new DateTimeOffset(faultAt.AddSeconds(5), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);
        var incId = Guid.NewGuid();
        var rep = new RecoveryRequest(
            s.Student.Id,
            s.Ticket.Id,
            new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", new DateTimeOffset(faultAt, TimeSpan.Zero), s.Question.Id, s.Item.Id, "cap-boundary")),
            DeviceId: s.DeviceId,
            SessionToken: s.SessionToken);
        (await handler.Handle(rep, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(s.Proctor.Id, incId, Decision: new("FORWARD", "Ngắt ngay lúc chuyển Phần 2")), CancellationToken.None)).IsSuccess.Should().BeTrue();

        // P1: Khi đang HOLD lúc 08:31:00 (chỉ còn 5 phút = 300s là chạm Shift.EndTime 08:36:00),
        // cả /recovery, /workstation-ticket và /tickets/{id}/state đều phải kẹp frozenRemainingSeconds <= 300s!
        clock.Set(shiftStart.AddMinutes(31));
        var holdPoll = await handler.Handle(rep with { Report = new SyncReport(0) }, CancellationToken.None);
        var holdJson = JsonSerializer.SerializeToElement(holdPoll.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        holdJson.GetProperty("ShiftEndTimeUtc".ToLowerInvariant()[..1] + "hiftEndTimeUtc").GetDateTime().Should().Be(shiftEnd);

        var stateWhileHold = await new OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState.GetOfficialExamTicketStateQueryHandler(db, clock: clock)
            .Handle(new(s.Student.Id, s.Ticket.Id, s.DeviceId, s.SessionToken), CancellationToken.None);
        stateWhileHold.IsSuccess.Should().BeTrue(stateWhileHold.Error);
        stateWhileHold.Value.RecoveryMode.Should().Be("FREEZE");
        stateWhileHold.Value.ShiftEndTimeUtc.Should().Be(shiftEnd);
        stateWhileHold.Value.FrozenRemainingSeconds.Should().Be(0); // Section 1 đã chạm 00:00 trước mốc lỗi 08:10:01

        // Bây giờ kiểm chứng P0-3 khi khôi phục sớm lúc 08:15:01 (5 phút = 300s gián đoạn, nằm gọn trong đệm 6 phút của ca 08:36):
        clock.Set(shiftStart.AddMinutes(15).AddSeconds(1));
        (await handler.Handle(new RecoveryRequest(s.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Duyệt vào Phần 2")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        var resumeRes = await handler.Handle(rep with { ResumeId = incId, Report = new SyncReport(0) }, CancellationToken.None);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);

        // 1 giây sau (08:15:02), Kiosk chốt Phần 1 (SECTION_TIMEOUT) để mở Phần 2 -> Slot 1 của Phần 2 PHẢI mở InProgress với ~178s còn lại, KHÔNG bị TIMED_OUT oan!
        clock.Set(shiftStart.AddMinutes(15).AddSeconds(2));
        var completeP1 = await new CompleteTicketSectionCommandHandler(db, clock).Handle(
            new CompleteTicketSectionCommand(
                s.Student.Id,
                s.Ticket.Id,
                s.Section1.Id,
                SectionCompletionReason.SectionTimeout,
                ConfirmUnanswered: true,
                s.DeviceId,
                s.SessionToken),
            CancellationToken.None);
        completeP1.IsSuccess.Should().BeTrue(completeP1.Error);

        var reloadedP2Slot1 = await db.TicketSlotStates.AsNoTracking().SingleAsync(x => x.Id == p2SlotState1Id);
        var reloadedP2Slot2 = await db.TicketSlotStates.AsNoTracking().SingleAsync(x => x.Id == p2SlotState2Id);
        reloadedP2Slot1.Status.Should().Be(TicketSlotStatus.InProgress, "Strict Slot 1 của Phần 2 phải được cộng 300s đóng băng thay vì bị TIMED_OUT oan");
        reloadedP2Slot1.DeadlineUtc.Should().Be(shiftStart.AddMinutes(18)); // 08:10 + 3m slot + 5m freeze = 08:18 (còn ~178s từ 08:15:02!)
        reloadedP2Slot2.Status.Should().Be(TicketSlotStatus.NotStarted);

        // Kiểm chứng trực tiếp P1: Phần đang mở còn 15 phút (900s) lúc gặp lỗi, nhưng chờ tới khi ca chỉ còn 5 phút (300s) trước Shift.EndTime -> cả 3 endpoint kẹp về đúng 300s!
        await using var dbClamp = CreateDb();
        var sClamp = await SeedTwoSectionTicketAsync(dbClamp, shiftStart, shiftStart.AddMinutes(36), section1Minutes: 20, section2Minutes: 10, strictSlot1Seconds: 900);
        var clampFaultAt = shiftStart.AddMinutes(5); // Phần 1 còn 15m (900s), Strict Slot 1 còn 15m (900s)
        sClamp.StrictSlot1.DeadlineUtc = shiftStart.AddMinutes(20);
        sClamp.Ticket.LastSyncAt = clampFaultAt;
        sClamp.Ticket.ResumeState = "HOLD";
        dbClamp.AuditLogs.Add(new AuditLog { EntityName = "ExamSystemFault", EntityId = sClamp.Ticket.Id, UserId = sClamp.Student.Id, Action = "SERVICE_FAILURE", CreatedAt = clampFaultAt });
        await dbClamp.SaveChangesAsync();

        var clampClock = new MutableClock(new DateTimeOffset(clampFaultAt.AddSeconds(10), TimeSpan.Zero));
        var clampHandler = new RecoveryHandler(dbClamp, clampClock);
        var clampIncId = Guid.NewGuid();
        var clampRep = new RecoveryRequest(
            sClamp.Student.Id,
            sClamp.Ticket.Id,
            new SyncReport(0, new IncidentReport(clampIncId, "SESSION_INTERRUPTED", new DateTimeOffset(clampFaultAt, TimeSpan.Zero), sClamp.Question.Id, sClamp.Item.Id, "cap-clamp")),
            DeviceId: sClamp.DeviceId,
            SessionToken: sClamp.SessionToken);
        (await clampHandler.Handle(clampRep, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await clampHandler.Handle(new RecoveryRequest(sClamp.Proctor.Id, clampIncId, Decision: new("FORWARD", "Chờ gần cuối ca")), CancellationToken.None)).IsSuccess.Should().BeTrue();

        // Tiến đồng hồ tới 08:31:00 (cách Shift.EndTime 08:36:00 đúng 300s < 900s frozen)
        var nearShiftEnd = shiftStart.AddMinutes(31);
        clampClock.Set(nearShiftEnd);
        var clampPoll = await clampHandler.Handle(clampRep with { Report = new SyncReport(0) }, CancellationToken.None);
        var clampJson = JsonSerializer.SerializeToElement(clampPoll.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        clampJson.GetProperty("frozenRemainingSeconds").GetInt32().Should().Be(300);
        clampJson.GetProperty("frozenRemainingSlotSeconds").GetInt32().Should().Be(300);

        var clampWs = await new GetMyWorkstationTicketQueryHandler(dbClamp, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(sClamp.Student.Id, "127.0.0.1", nearShiftEnd, sClamp.DeviceId, sClamp.SessionToken), CancellationToken.None);
        clampWs.Value.FrozenRemainingSeconds.Should().Be(300);
        clampWs.Value.FrozenRemainingSlotSeconds.Should().Be(300);
        clampWs.Value.ShiftEndTimeUtc.Should().Be(shiftStart.AddMinutes(36));

        var clampState = await new OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState.GetOfficialExamTicketStateQueryHandler(dbClamp, clock: clampClock)
            .Handle(new(sClamp.Student.Id, sClamp.Ticket.Id, sClamp.DeviceId, sClamp.SessionToken), CancellationToken.None);
        clampState.Value.FrozenRemainingSeconds.Should().Be(300);
        clampState.Value.FrozenRemainingSlotSeconds.Should().Be(300);
        clampState.Value.ShiftEndTimeUtc.Should().Be(shiftStart.AddMinutes(36));
    }

    [Fact(DisplayName = "CT-6.7 (M1 T1a): Giám thị FORWARD khi có SERVICE_FAILURE cũ (CauseEvidence=SYSTEM), sau đó Kiosk gửi báo cáo đầu tiên với EMERGENCY_EXIT -> đánh giá lại thành PERSONAL và giữ nguyên ROOM_INFRASTRUCTURE bất biến")]
    public async Task ForwardWithStaleServiceFailure_ThenDelayedEmergencyExit_ReevaluatesToPersonal_WhileKeepingRoomInfrastructureImmutable()
    {
        // Nhánh A: Stale SERVICE_FAILURE + SERVICE_RECOVERED trong 300s khiến FORWARD ghi CauseEvidence = SYSTEM,
        // sau đó báo cáo thiết bị đầu tiên đến muộn kèm EMERGENCY_EXIT -> phải cập nhật SYSTEM -> PERSONAL.
        await using (var db = CreateDb())
        {
            var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
            var shiftEnd = shiftStart.AddMinutes(60);
            var s = await SeedTwoSectionTicketAsync(db, shiftStart, shiftEnd, section1Minutes: 20, section2Minutes: 10);

            db.AuditLogs.AddRange(
                new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_FAILURE", CreatedAt = shiftStart.AddMinutes(2) },
                new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_RECOVERED", CreatedAt = shiftStart.AddMinutes(2).AddSeconds(5) });
            s.Ticket.LastSyncAt = shiftStart.AddMinutes(4);
            s.Ticket.ResumeState = "HOLD";
            await db.SaveChangesAsync();

            var clock = new MutableClock(new DateTimeOffset(shiftStart.AddMinutes(5), TimeSpan.Zero));
            var handler = new RecoveryHandler(db, clock);

            var forwardRes = await handler.Handle(
                new RecoveryRequest(
                    s.Proctor.Id,
                    s.Ticket.Id,
                    Decision: new("FORWARD", "Giám thị chuyển yêu cầu trước khi Kiosk kịp gửi báo cáo"),
                    ShiftId: s.Shift.Id),
                CancellationToken.None);
            forwardRes.IsSuccess.Should().BeTrue(forwardRes.Error);
            var incId = (Guid)forwardRes.Value;

            (await db.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId))
                .Action.Should().Be("SYSTEM");

            // 20 giây sau, Kiosk gửi báo cáo đầu tiên với EvidenceCode = EMERGENCY_EXIT
            clock.Advance(TimeSpan.FromSeconds(20));
            var delayedDeviceReport = new RecoveryRequest(
                s.Student.Id,
                s.Ticket.Id,
                new SyncReport(0, new IncidentReport(
                    incId,
                    "SESSION_INTERRUPTED",
                    new DateTimeOffset(shiftStart.AddMinutes(5), TimeSpan.Zero),
                    s.Question.Id,
                    s.Item.Id,
                    "cap-delayed-emergency",
                    EvidenceCode: "EMERGENCY_EXIT")),
                DeviceId: s.DeviceId,
                SessionToken: s.SessionToken);
            var reportRes = await handler.Handle(delayedDeviceReport, CancellationToken.None);
            reportRes.IsSuccess.Should().BeTrue(reportRes.Error);

            (await db.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == "ExamDeviceEvidence" && a.EntityId == incId))
                .Action.Should().Be("EMERGENCY_EXIT");
            (await db.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId))
                .Action.Should().Be("PERSONAL");

            clock.Advance(TimeSpan.FromMinutes(3));
            (await handler.Handle(
                new RecoveryRequest(s.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Duyệt vào thi tiếp")),
                CancellationToken.None)).IsSuccess.Should().BeTrue();
            var resumeRes = await handler.Handle(delayedDeviceReport with { ResumeId = incId, Report = new SyncReport(0) }, CancellationToken.None);
            resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);

            var resumeJson = JsonSerializer.SerializeToElement(resumeRes.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            resumeJson.GetProperty("recoveryMode").GetString().Should().Be("FREEZE");
            resumeJson.GetProperty("compensationSeconds").GetInt32().Should().Be(200);
        }

        // Nhánh B: Nếu CauseEvidence đã là ROOM_INFRASTRUCTURE trên sự cố FORWARDED, báo cáo EMERGENCY_EXIT đến muộn vẫn giữ nguyên ROOM_INFRASTRUCTURE bất biến.
        await using (var dbInfra = CreateDb())
        {
            var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
            var shiftEnd = shiftStart.AddMinutes(60);
            var s2 = await SeedTwoSectionTicketAsync(dbInfra, shiftStart, shiftEnd, section1Minutes: 20, section2Minutes: 10);

            var inc2Id = Guid.NewGuid();
            dbInfra.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
            {
                Id = inc2Id,
                TicketId = s2.Ticket.Id,
                Kind = "SESSION_INTERRUPTED",
                Status = "FORWARDED",
                DetectedAt = shiftStart.AddMinutes(5),
                ReportedAt = shiftStart.AddMinutes(5)
            });
            dbInfra.AuditLogs.Add(new AuditLog
            {
                EntityName = "ExamRecoveryCause",
                EntityId = inc2Id,
                UserId = s2.Officer.Id,
                Action = "ROOM_INFRASTRUCTURE",
                CreatedAt = shiftStart.AddMinutes(5)
            });
            s2.Ticket.LastSyncAt = shiftStart.AddMinutes(4);
            s2.Ticket.ResumeState = "HOLD";
            await dbInfra.SaveChangesAsync();

            var clock2 = new MutableClock(new DateTimeOffset(shiftStart.AddMinutes(5).AddSeconds(20), TimeSpan.Zero));
            var handler2 = new RecoveryHandler(dbInfra, clock2);
            var delayedReport = new RecoveryRequest(
                s2.Student.Id,
                s2.Ticket.Id,
                new SyncReport(0, new IncidentReport(
                    inc2Id,
                    "SESSION_INTERRUPTED",
                    new DateTimeOffset(shiftStart.AddMinutes(5), TimeSpan.Zero),
                    s2.Question.Id,
                    s2.Item.Id,
                    "cap-infra-immutable",
                    EvidenceCode: "EMERGENCY_EXIT")),
                DeviceId: s2.DeviceId,
                SessionToken: s2.SessionToken);
            (await handler2.Handle(delayedReport, CancellationToken.None)).IsSuccess.Should().BeTrue();

            (await dbInfra.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == inc2Id))
                .Action.Should().Be("ROOM_INFRASTRUCTURE");
        }
    }

    [Fact(DisplayName = "CT-6.8 (M1 T1b): Giám thị FORWARD khi có SERVICE_FAILURE cũ (CauseEvidence=SYSTEM), sau đó Kiosk gửi lùi DetectedAt (> 45s) -> INVALID_CAPTURE_TIME vô hiệu hóa hasValidCaptureEvidence ngay trong cùng request và cập nhật SYSTEM -> UNKNOWN")]
    public async Task ForwardWithStaleServiceFailure_ThenDelayedRolledBackDetectedAt_DisablesValidCaptureEvidence_AndUpdatesCauseToUnknown()
    {
        await using var db = CreateDb();
        var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = shiftStart.AddMinutes(60);
        var s = await SeedTwoSectionTicketAsync(db, shiftStart, shiftEnd, section1Minutes: 20, section2Minutes: 10);

        db.AuditLogs.AddRange(
            new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_FAILURE", CreatedAt = shiftStart.AddMinutes(2) },
            new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_RECOVERED", CreatedAt = shiftStart.AddMinutes(2).AddSeconds(5) });
        // LastSyncAt = 08:05:00 tạo sàn hoạt động xác thực cho lần báo cáo đầu tiên của Kiosk;
        // lúc Giám thị FORWARD (08:06:00), DetermineCause(includeLastSyncAt: false) chỉ thấy shiftStart (08:00:00) nên ghi SYSTEM.
        s.Ticket.LastSyncAt = shiftStart.AddMinutes(5);
        s.Ticket.ResumeState = "HOLD";
        await db.SaveChangesAsync();

        var clock = new MutableClock(new DateTimeOffset(shiftStart.AddMinutes(6), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);

        var forwardRes = await handler.Handle(
            new RecoveryRequest(
                s.Proctor.Id,
                s.Ticket.Id,
                Decision: new("FORWARD", "Giám thị chuyển sự cố khi có lỗi cũ trong cửa sổ 300s"),
                ShiftId: s.Shift.Id),
            CancellationToken.None);
        forwardRes.IsSuccess.Should().BeTrue(forwardRes.Error);
        var incId = (Guid)forwardRes.Value;

        (await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId))
            .Action.Should().Be("SYSTEM");

        // 20 giây sau (08:06:20), Kiosk gửi báo cáo đầu tiên với DetectedAt lùi về 08:01:00 (lùi 240s > 45s so với sàn LastSyncAt 08:05:00)
        clock.Advance(TimeSpan.FromSeconds(20));
        var rolledBackReport = new RecoveryRequest(
            s.Student.Id,
            s.Ticket.Id,
            new SyncReport(0, new IncidentReport(
                incId,
                "SESSION_INTERRUPTED",
                new DateTimeOffset(shiftStart.AddMinutes(1), TimeSpan.Zero),
                s.Question.Id,
                s.Item.Id,
                "cap-rolled-back")),
            DeviceId: s.DeviceId,
            SessionToken: s.SessionToken);
        var reportRes = await handler.Handle(rolledBackReport, CancellationToken.None);
        reportRes.IsSuccess.Should().BeTrue(reportRes.Error);

        (await db.AuditLogs.AsNoTracking()
            .AnyAsync(a => a.EntityName == "exam_recovery_incidents" && a.EntityId == incId && a.Action == "INVALID_CAPTURE_TIME"))
            .Should().BeTrue();
        (await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId))
            .Action.Should().Be("UNKNOWN");
    }

    [Fact(DisplayName = "CT-6.9 (Gate 2 Bug B): Giám thị FORWARD sau SERVICE_FAILURE cũ (CauseEvidence=SYSTEM), sau đó Kiosk gửi báo cáo đầu tiên với EMERGENCY_EXIT và CaptureId=null, QuestionId=null -> vẫn gọi DetermineCause, cập nhật PERSONAL và giữ REALTIME 0s")]
    public async Task ForwardWithStaleServiceFailure_ThenDelayedEmergencyExitWithNullCaptureAndQuestion_UpdatesCauseToPersonal_AndDeniesFreezeOnResume()
    {
        await using var db = CreateDb();
        var shiftStart = new DateTime(2026, 12, 28, 8, 0, 0, DateTimeKind.Utc);
        var shiftEnd = shiftStart.AddMinutes(60);
        var s = await SeedTwoSectionTicketAsync(db, shiftStart, shiftEnd, section1Minutes: 20, section2Minutes: 10);

        db.AuditLogs.AddRange(
            new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_FAILURE", CreatedAt = shiftStart.AddMinutes(2) },
            new AuditLog { EntityName = "ExamSystemFault", EntityId = s.Ticket.Id, UserId = s.Student.Id, Action = "SERVICE_RECOVERED", CreatedAt = shiftStart.AddMinutes(2).AddSeconds(5) });
        s.Ticket.LastSyncAt = shiftStart.AddMinutes(4);
        s.Ticket.ResumeState = "HOLD";
        await db.SaveChangesAsync();

        var clock = new MutableClock(new DateTimeOffset(shiftStart.AddMinutes(5), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);

        // 1. Giám thị FORWARD trước khi Kiosk báo cáo -> ghi CauseEvidence = SYSTEM
        var forwardRes = await handler.Handle(
            new RecoveryRequest(
                s.Proctor.Id,
                s.Ticket.Id,
                Decision: new("FORWARD", "Giám thị chuyển sự cố trước khi có gói thiết bị"),
                ShiftId: s.Shift.Id),
            CancellationToken.None);
        forwardRes.IsSuccess.Should().BeTrue(forwardRes.Error);
        var incId = (Guid)forwardRes.Value;

        (await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId))
            .Action.Should().Be("SYSTEM");

        // 2. Kiosk gửi báo cáo đầu tiên với EvidenceCode = EMERGENCY_EXIT nhưng CaptureId = null, QuestionId = null
        clock.Advance(TimeSpan.FromSeconds(20));
        var delayedReportWithoutCapture = new RecoveryRequest(
            s.Student.Id,
            s.Ticket.Id,
            new SyncReport(0, new IncidentReport(
                incId,
                "SESSION_INTERRUPTED",
                new DateTimeOffset(shiftStart.AddMinutes(5), TimeSpan.Zero),
                QuestionId: null,
                QuestionItemId: null,
                CaptureId: null,
                EvidenceCode: "EMERGENCY_EXIT")),
            DeviceId: s.DeviceId,
            SessionToken: s.SessionToken);
        var reportRes = await handler.Handle(delayedReportWithoutCapture, CancellationToken.None);
        reportRes.IsSuccess.Should().BeTrue(reportRes.Error);

        var reportJson = JsonSerializer.SerializeToElement(reportRes.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        reportJson.GetProperty("recoveryMode").GetString().Should().Be("FREEZE");
        reportJson.GetProperty("compensationSeconds").GetInt32().Should().Be(0);

        (await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == "ExamDeviceEvidence" && a.EntityId == incId))
            .Action.Should().Be("EMERGENCY_EXIT");
        (await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == incId))
            .Action.Should().Be("PERSONAL");

        // 3. Khảo thí duyệt và thí sinh resume -> Gói 2: Cause vẫn là PERSONAL nhưng mọi ca HOLD đều dùng Universal FREEZE
        clock.Advance(TimeSpan.FromMinutes(3));
        (await handler.Handle(
            new RecoveryRequest(s.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Cho vào thi tiếp theo giờ thực")),
            CancellationToken.None)).IsSuccess.Should().BeTrue();
        var resumeRes = await handler.Handle(delayedReportWithoutCapture with { ResumeId = incId, Report = new SyncReport(0) }, CancellationToken.None);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);

        var resumeJson = JsonSerializer.SerializeToElement(resumeRes.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        resumeJson.GetProperty("recoveryMode").GetString().Should().Be("FREEZE");
        resumeJson.GetProperty("compensationSeconds").GetInt32().Should().Be(200);
        s.Ticket.CompensatedSeconds.Should().Be(200);
        s.SectionState1.DeadlineUtc.Should().Be(shiftStart.AddMinutes(20).AddSeconds(200));
    }
}