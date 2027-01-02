using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.PublishSessionGrades;
using OralExamination.Application.Features.OfficialExams.Commands.ResolveTicketReconciliation;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class Mf04RuntimeSyncGo1To5PostgresTests(PostgresFixture fixture)
{
    private sealed class MutableTimeProvider(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Set(DateTime utc) => _now = new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc));
    }

    [Fact(DisplayName = "T15 (PG16): Đóng ca hợp nhất 5 trường hợp — Case 1 vắng 0đ, Case 2 UNSTARTED_AFTER_CHECKIN 0đ (FK hợp lệ), Case 3 lỗi chưa bắt đầu 05-A, Case 4 trắng sạch 0đ, Case 5 DENY_RESUME LOCKED & 05-A")]
    public async Task T15_FiveCaseShiftClosure_EndToEndOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        var startUtc = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(60);
        var closeAtUtc = endUtc.AddMinutes(3); // Past Shift.EndTime + 120s

        Guid shiftId, sessionId, officerId, examinerId;
        Guid tCase1Id, tCase2Id, tCase3Id, tCase4Id, tCase5DenyId, tCase5TruncHoldId;

        await using (var db = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(db);
            examinerId = academic.Lecturer.Id;

            var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var proctor = new User { Id = Guid.NewGuid(), Email = $"pr.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
            var sv2 = new User { Id = Guid.NewGuid(), Email = $"sv2.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV2", StudentCode = "SE195002", Role = UserRole.Student, IsActive = true };
            var sv3 = new User { Id = Guid.NewGuid(), Email = $"sv3.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV3", StudentCode = "SE195003", Role = UserRole.Student, IsActive = true };
            var sv4 = new User { Id = Guid.NewGuid(), Email = $"sv4.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV4", StudentCode = "SE195004", Role = UserRole.Student, IsActive = true };
            var sv5 = new User { Id = Guid.NewGuid(), Email = $"sv5.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV5", StudentCode = "SE195005", Role = UserRole.Student, IsActive = true };
            var sv6 = new User { Id = Guid.NewGuid(), Email = $"sv6.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV6", StudentCode = "SE195006", Role = UserRole.Student, IsActive = true };
            officerId = officer.Id;

            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = academic.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = academic.Lecturer.Id, IsActive = true };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = academic.Course.Id, CreatedBy = academic.Lecturer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10m };
            var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = academic.Course.Id, QuestionTypeId = qType.Id, RubricId = academic.Rubric.Id, Title = "Q1", Content = "Explain 3NF", SampleAnswer = new string('S', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = academic.Course.Id, StructureId = structure.Id, SetCode = "SET-PG-5C", Status = ExamSetStatus.Official, IsActive = true };
            var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamStructureId = structure.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, ExamDistributionMode = ExamDistributionModes.UniquePerStudent, Title = "FE PG", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress", CreatedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca PG", RoomLab = "Lab PG", StartTime = startUtc, EndTime = endUtc, ProctorUserId = proctor.Id, ExaminerUserId = examinerId, Status = ExamShiftWindow.InProgress, IsExamPublished = true, MaxSeats = 24 };
            shiftId = shift.Id;
            sessionId = session.Id;

            OfficialExamSessionSet MakeUniqueSessionSet(int idx)
            {
                var set = new ExamSet { Id = Guid.NewGuid(), CourseId = academic.Course.Id, StructureId = structure.Id, SetCode = $"SET-PG-5C-{idx}", Status = ExamSetStatus.Official, IsActive = true };
                var link = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = set.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };
                var ss = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = startUtc.AddDays(-1) };
                db.AddRange(set, link, ss);
                return ss;
            }

            // Candidates (required by 3NF composite FK fk_tickets_candidate_student on PG16)
            var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = academic.Student.Id, ImportedBy = officer.Id };
            var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv2.Id, ImportedBy = officer.Id };
            var c3 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv3.Id, ImportedBy = officer.Id };
            var c4 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv4.Id, ImportedBy = officer.Id };
            var c5 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv5.Id, ImportedBy = officer.Id };
            var c6 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv6.Id, ImportedBy = officer.Id };

            // Case 1: Absent (Scheduled, never checked in)
            var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = academic.Student.Id, CandidateId = c1.Id, SessionSetId = MakeUniqueSessionSet(1).Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
            // Case 2: Checked-in, no start, NO fault -> UNSTARTED_AFTER_CHECKIN 0đ
            var checkedInAt2 = startUtc.AddMinutes(-2);
            var t2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv2.Id, CandidateId = c2.Id, SessionSetId = MakeUniqueSessionSet(2).Id, SeatNumber = 2, Status = ExamTicketStatus.InProgress, CheckedInAt = checkedInAt2 };
            // Case 3: Checked-in, no start, WITH device/fault -> 05-A
            var t3 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv3.Id, CandidateId = c3.Id, SessionSetId = MakeUniqueSessionSet(3).Id, SeatNumber = 3, Status = ExamTicketStatus.InProgress, CheckedInAt = startUtc.AddMinutes(-1), DeviceId = "BYOD-PG-CASE3-0001", DeviceLockedAt = startUtc.AddMinutes(-1), DeviceSessionTokenHash = new string('b', 64) };
            // Case 4: Started, clean all-UNANSWERED blank -> 0đ, NO 05-A
            var t4 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv4.Id, CandidateId = c4.Id, SessionSetId = MakeUniqueSessionSet(4).Id, SeatNumber = 4, Status = ExamTicketStatus.InProgress, CheckedInAt = startUtc.AddMinutes(-1), ExamStartedAt = startUtc.AddMinutes(1), ExamDeadlineUtc = startUtc.AddMinutes(31), DeviceId = "BYOD-PG-CASE4-0001", DeviceLockedAt = startUtc.AddMinutes(-1), DeviceSessionTokenHash = new string('c', 64) };
            // Case 5A: DENY_RESUME -> LOCKED with IsLocked = false (kept for audit, not overwritten as [KIOSK_LOCKED])
            var t5Deny = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv5.Id, CandidateId = c5.Id, SessionSetId = MakeUniqueSessionSet(5).Id, SeatNumber = 5, Status = ExamTicketStatus.Locked, ResumeState = "BLOCKED", IsLocked = false, CheckedInAt = startUtc.AddMinutes(-1), ExamStartedAt = startUtc.AddMinutes(1), ExamDeadlineUtc = startUtc.AddMinutes(31), DeviceId = "BYOD-PG-CASE5A-0001", DeviceLockedAt = startUtc.AddMinutes(-1), DeviceSessionTokenHash = new string('d', 64) };
            var denyIncident = new ExamRecoveryIncident { Id = Guid.NewGuid(), TicketId = t5Deny.Id, Kind = "SESSION_INTERRUPTED", Status = "DENIED", DetectedAt = startUtc.AddMinutes(5), ReportedAt = startUtc.AddMinutes(5), ResolvedBy = officer.Id, ResolvedAt = startUtc.AddMinutes(6), Reason = "Từ chối khôi phục" };
            // Case 5B: Stuck HOLD past Shift.EndTime + 120s -> auto-closed + 05-A
            var t5Hold = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = sv6.Id, CandidateId = c6.Id, SessionSetId = MakeUniqueSessionSet(6).Id, SeatNumber = 6, Status = ExamTicketStatus.InProgress, ResumeState = "HOLD", CheckedInAt = startUtc.AddMinutes(-1), ExamStartedAt = startUtc.AddMinutes(1), ExamDeadlineUtc = startUtc.AddMinutes(31), DeviceId = "BYOD-PG-CASE5B-0001", DeviceLockedAt = startUtc.AddMinutes(-1), DeviceSessionTokenHash = new string('e', 64) };
            var holdIncident = new ExamRecoveryIncident { Id = Guid.NewGuid(), TicketId = t5Hold.Id, Kind = "SESSION_INTERRUPTED", Status = "OPEN", DetectedAt = startUtc.AddMinutes(10), ReportedAt = startUtc.AddMinutes(10) };

            tCase1Id = t1.Id;
            tCase2Id = t2.Id;
            tCase3Id = t3.Id;
            tCase4Id = t4.Id;
            tCase5DenyId = t5Deny.Id;
            tCase5TruncHoldId = t5Hold.Id;

            db.AddRange(officer, proctor, sv2, sv3, sv4, sv5, sv6, qType, structure, sec, slot, question, examSet, esq, session, shift, c1, c2, c3, c4, c5, c6, t1, t2, t3, t4, t5Deny, denyIncident, t5Hold, holdIncident);
            await db.SaveChangesAsync();
        }

        // Execute CloseDueOfficialShifts on real PG16 with background clock (actorUserId == null)
        await using (var closeDb = database.CreateContext())
        {
            var closed = await new CloseDueOfficialShiftsCommandHandler(closeDb, new MutableTimeProvider(new DateTimeOffset(closeAtUtc, TimeSpan.Zero)))
                .Handle(new CloseDueOfficialShiftsCommand(), CancellationToken.None);
            closed.Should().Be(1);
        }

        await using (var verifyDb = database.CreateContext())
        {
            // Case 1: Remains Scheduled (eligible for Absent marking on finalize)
            var r1 = await verifyDb.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == tCase1Id);
            r1.Status.Should().Be(ExamTicketStatus.Scheduled);

            // Case 2: Audited 0đ, Valid FK LecturerAudit, CheckedInAt preserved, SHIFT_CLOSE_FORCED_ZERO_UNSTARTED logged, NO 05-A
            var r2 = await verifyDb.StudentExamTickets.AsNoTracking().Include(t => t.LecturerAudit).SingleAsync(t => t.Id == tCase2Id);
            r2.Status.Should().Be(ExamTicketStatus.Audited);
            r2.CheckedInAt.Should().Be(startUtc.AddMinutes(-2));
            r2.LecturerAudit.Should().NotBeNull();
            r2.LecturerAudit!.AuditedScore.Should().Be(0m);
            r2.LecturerAudit.OverrideReason.Should().StartWith("[UNSTARTED_AFTER_CHECKIN]");
            (await verifyDb.AuditLogs.AnyAsync(a => a.Action == "SHIFT_CLOSE_FORCED_ZERO_UNSTARTED" && a.EntityName == "student_exam_tickets" && a.EntityId == tCase2Id)).Should().BeTrue();
            (await verifyDb.AuditLogs.AnyAsync(a => a.Action == "RECONCILIATION_05A_REQUIRED" && a.EntityName == "student_exam_tickets" && a.EntityId == tCase2Id)).Should().BeFalse();

            // Case 3: Unstarted WITH device/fault -> RECONCILIATION_05A_REQUIRED logged
            (await verifyDb.AuditLogs.AnyAsync(a => a.Action == "RECONCILIATION_05A_REQUIRED" && a.EntityName == "student_exam_tickets" && a.EntityId == tCase3Id)).Should().BeTrue();

            // Case 4: Started clean all-UNANSWERED -> Submitted with 0 answered, NO 05-A
            var r4 = await verifyDb.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == tCase4Id);
            r4.Status.Should().Be(ExamTicketStatus.Submitted);
            (await verifyDb.AuditLogs.AnyAsync(a => a.Action == "RECONCILIATION_05A_REQUIRED" && a.EntityName == "student_exam_tickets" && a.EntityId == tCase4Id)).Should().BeFalse();

            // Case 5A: DENY_RESUME preserved LOCKED with IsLocked = false
            var r5Deny = await verifyDb.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == tCase5DenyId);
            r5Deny.Status.Should().Be(ExamTicketStatus.Locked);
            r5Deny.IsLocked.Should().BeFalse();

            // Case 5B: Stuck HOLD closed into Submitted + 05-A
            var r5Hold = await verifyDb.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == tCase5TruncHoldId);
            r5Hold.Status.Should().Be(ExamTicketStatus.Submitted);
            (await verifyDb.AuditLogs.AnyAsync(a => a.Action == "RECONCILIATION_05A_REQUIRED" && a.EntityName == "student_exam_tickets" && a.EntityId == tCase5TruncHoldId)).Should().BeTrue();
        }
    }

    [Fact(DisplayName = "T16 (PG16): Chặn 05-A ở 4 cổng Lock/Finalize/PublishShift/PublishSession, chống trùng timestamp bằng resolvedRequiredAuditIds & ResolveTicketReconciliation")]
    public async Task T16_FourGates_SameTimestampSafePending_ForceDeadDevicePg16_AndResolveReconciliation()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        var startUtc = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(60);
        var sameTs = endUtc.AddMinutes(3);

        Guid officerId, deptHeadId, examinerId, shiftId, sessionId, ticketId, studentId;

        await using (var db = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(db);
            examinerId = academic.Lecturer.Id;
            studentId = academic.Student.Id;

            var officer = new User { Id = Guid.NewGuid(), Email = $"eo16.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var deptHead = new User { Id = Guid.NewGuid(), Email = $"dh16.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
            academic.Course.DepartmentHeadUserId = deptHead.Id;
            officerId = officer.Id;
            deptHeadId = deptHead.Id;

            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, Title = "FE 16", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress", CreatedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 16", RoomLab = "Lab 16", StartTime = startUtc, EndTime = endUtc, ExaminerUserId = examinerId, Status = ExamShiftWindow.InProgress, IsExamPublished = true, MaxSeats = 24 };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = studentId, ImportedBy = officer.Id };
            var ticket = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = studentId,
                CandidateId = cand.Id,
                SeatNumber = 1,
                Status = ExamTicketStatus.InProgress,
                ResumeState = "ACTIVE",
                DeviceId = "BYOD-PG16-DEAD-0001",
                DeviceLockedAt = startUtc,
                DeviceSessionTokenHash = new string('f', 64),
                ExamStartedAt = startUtc,
                ExamDeadlineUtc = endUtc,
                PendingAnswerCount = 2
            };
            shiftId = shift.Id;
            sessionId = session.Id;
            ticketId = ticket.Id;

            db.AddRange(officer, deptHead, session, shift, cand, ticket);
            await db.SaveChangesAsync();
        }

        // Verify PG16 ForceDeadDeviceReplacement on real ck_tickets_device_binding_consistency + unique filtered index!
        await using (var dbG4 = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(startUtc.AddMinutes(15), TimeSpan.Zero));
            var unlockRes = await new UnlockExamTicketDeviceCommandHandler(dbG4, clock)
                .Handle(new(officerId, ticketId, "Máy tính sinh viên tắt nguồn đột ngột giữa ca PG16.", ForceDeadDeviceReplacement: true), default);
            unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);
            unlockRes.Value.FreezeApplied.Should().BeTrue();
            unlockRes.Value.Reconciliation05ARequired.Should().BeTrue();

            var reloaded = await dbG4.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticketId);
            reloaded.DeviceId.Should().BeNull();
            reloaded.DeviceSessionTokenHash.Should().BeNull();
            reloaded.ResumeState.Should().Be("RESUME_READY");
            reloaded.PendingAnswerCount.Should().Be(0);
        }

        // Close shift after EndTime + 120s -> moves ticket out of RESUME_READY into Submitted + keeps 05-A pending
        await using (var dbClose = database.CreateContext())
        {
            var closed = await new CloseDueOfficialShiftsCommandHandler(dbClose, new MutableTimeProvider(new DateTimeOffset(sameTs, TimeSpan.Zero)))
                .Handle(new CloseDueOfficialShiftsCommand(), default);
            closed.Should().Be(1);
        }

        // Mark ticket AiGraded with a score so only 05-A blocks the 4 gates!
        await using (var dbScore = database.CreateContext())
        {
            var t = await dbScore.StudentExamTickets.SingleAsync(x => x.Id == ticketId);
            t.Status = ExamTicketStatus.AiGraded;
            dbScore.LecturerAudits.Add(new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = ticketId,
                LecturerId = examinerId,
                OriginalAiScore = 7.0m,
                AuditedScore = 7.0m,
                OverrideReason = "Đã hậu kiểm tạm",
                IsLocked = false,
                AuditedAt = sameTs
            });
            await dbScore.SaveChangesAsync();
        }

        // All 4 Lock / Finalize / PublishShift / PublishSession gates MUST return 409 UNRESOLVED_05A_RECONCILIATION!
        await using (var dbGates = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(sameTs, TimeSpan.Zero));
            (await new LockExamTicketCommandHandler(dbGates).Handle(new(examinerId, ticketId), default)).Error
                .Should().Be(OfficialExamErrors.Unresolved05AReconciliation);
            (await new FinalizeShiftGradingCommandHandler(dbGates, clock).Handle(new(examinerId, shiftId), default)).Error
                .Should().Contain("UNRESOLVED_05A_RECONCILIATION");
            (await new PublishGradesCommandHandler(dbGates, null, clock).Handle(new(shiftId, officerId), default)).Error
                .Should().Contain("UNRESOLVED_05A_RECONCILIATION");
            (await new PublishSessionGradesCommandHandler(dbGates, null, clock).Handle(new(sessionId, officerId), default)).Error
                .Should().Contain("UNRESOLVED_05A_RECONCILIATION");
        }

        // Resolve at identical timestamp sameTs -> resolved; then insert second REQUIRED at IDENTICAL sameTs -> MUST stay pending via resolvedRequiredAuditIds!
        await using (var dbResolve = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(sameTs, TimeSpan.Zero));
            var resolveHandler = new ResolveTicketReconciliationCommandHandler(dbResolve, clock);
            var firstResolve = await resolveHandler.Handle(
                new(ticketId, deptHeadId, UserRole.DepartmentHead, "GRADE_AS_IS", "Hội đồng đối soát giữ nguyên kết quả hiện có."), default);
            firstResolve.IsSuccess.Should().BeTrue(firstResolve.Error);

            // Second REQUIRED at exact same timestamp sameTs!
            dbResolve.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = officerId,
                Action = "RECONCILIATION_05A_REQUIRED",
                EntityName = "student_exam_tickets",
                EntityId = ticketId,
                NewValues = "{\"trigger\":\"SECOND_FAULT\"}",
                CreatedAt = sameTs
            });
            await dbResolve.SaveChangesAsync();

            // Must STILL be blocked at sameTs!
            (await new LockExamTicketCommandHandler(dbResolve).Handle(new(examinerId, ticketId), default)).Error
                .Should().Be(OfficialExamErrors.Unresolved05AReconciliation);

            // Resolve second REQUIRED with FORCE_ZERO -> sets Audited 0đ and unblocks Lock/Finalize/Publish!
            var secondResolve = await resolveHandler.Handle(
                new(ticketId, deptHeadId, UserRole.DepartmentHead, "FORCE_ZERO", "Xác nhận hủy điểm về 0 theo biên bản đối soát."), default);
            secondResolve.IsSuccess.Should().BeTrue(secondResolve.Error);
            secondResolve.Value.ResolutionDecision.Should().Be("FORCE_ZERO");

            // No pending left -> repeating resolve returns 409 NO_PENDING_05A_RECONCILIATION
            (await resolveHandler.Handle(
                new(ticketId, officerId, UserRole.ExaminationOfficer, "GRADE_AS_IS", "Thử đối soát lại khi không còn 05-A."), default)).Error
                .Should().Be(OfficialExamErrors.NoPending05AReconciliation);
        }

        // Now Finalize & Publish succeed cleanly on PG16!
        await using (var dbPublish = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(sameTs.AddSeconds(10), TimeSpan.Zero));
            var finalize = await new FinalizeShiftGradingCommandHandler(dbPublish, clock).Handle(new(examinerId, shiftId), default);
            finalize.IsSuccess.Should().BeTrue(finalize.Error);

            var publish = await new PublishGradesCommandHandler(dbPublish, null, clock).Handle(new(shiftId, officerId), default);
            publish.IsSuccess.Should().BeTrue(publish.Error);
            publish.Value.TotalPublished.Should().Be(1);

            var finalTicket = await dbPublish.StudentExamTickets.AsNoTracking().Include(t => t.LecturerAudit).SingleAsync(t => t.Id == ticketId);
            finalTicket.IsLocked.Should().BeTrue();
            finalTicket.Status.Should().Be(ExamTicketStatus.Published);
            finalTicket.LecturerAudit!.AuditedScore.Should().Be(0m);
        }
    }

    [Fact(DisplayName = "P1-1 (PG16): ResolveTicketReconciliation FORCE_ZERO chốt toàn bộ submission failed/RequiresPronunciationReview & GradingJob pending, mở khóa Finalize/Lock/Publish")]
    public async Task T17_P1_1_ForceZero_SettlesPendingJobAndFailedPronunciationReview_UnblockingFinalizeLockAndPublish()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        var endUtc = DateTime.UtcNow.AddMinutes(-10);
        var startUtc = endUtc.AddMinutes(-30);
        var actionUtc = DateTime.UtcNow;

        Guid shiftId, officerId, examinerId, ticketId, submissionId, jobId;

        await using (var db = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(db);
            examinerId = academic.Lecturer.Id;

            var officer = new User { Id = Guid.NewGuid(), Email = $"eo-p11.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var proctor = new User { Id = Guid.NewGuid(), Email = $"pr-p11.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
            officerId = officer.Id;

            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = academic.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = academic.Lecturer.Id, IsActive = true };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = academic.Course.Id, CreatedBy = academic.Lecturer.Id, Name = "BP P11", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10m };
            var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = academic.Course.Id, QuestionTypeId = qType.Id, RubricId = academic.Rubric.Id, Title = "Q1", Content = "Explain ACID", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = academic.Course.Id, StructureId = structure.Id, SetCode = "SET-PG-P11", Status = ExamSetStatus.Official, IsActive = true };
            var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamStructureId = structure.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, ExamDistributionMode = ExamDistributionModes.UniquePerStudent, Title = "FE P11", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress", CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = startUtc.AddDays(-1) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca P11", RoomLab = "Lab P11", StartTime = startUtc, EndTime = endUtc, ProctorUserId = proctor.Id, ExaminerUserId = examinerId, Status = ExamShiftWindow.InProgress, IsExamPublished = true, MaxSeats = 24 };
            var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = academic.Student.Id, ImportedBy = officer.Id };

            var ticket = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = academic.Student.Id,
                CandidateId = candidate.Id,
                SessionSetId = sessionSet.Id,
                SeatNumber = 1,
                Status = ExamTicketStatus.Submitted,
                CheckedInAt = startUtc.AddMinutes(-2),
                ExamStartedAt = startUtc,
                SubmittedAt = endUtc.AddSeconds(-10),
                ResumeState = "SEALED_SYNC"
            };

            var sub = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = question.Id,
                FollowUpIndex = 0,
                GradingStatus = "failed",
                RequiresPronunciationReview = true,
                SubmittedAt = startUtc.AddMinutes(10)
            };

            var job = new GradingJob
            {
                Id = Guid.NewGuid(),
                SubmissionId = sub.Id,
                Status = "pending"
            };

            var audit05A = new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = officer.Id,
                Action = "RECONCILIATION_05A_REQUIRED",
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                NewValues = "{\"trigger\":\"MISSING_EVIDENCE\"}",
                CreatedAt = endUtc.AddMinutes(1)
            };

            shiftId = shift.Id;
            ticketId = ticket.Id;
            submissionId = sub.Id;
            jobId = job.Id;

            db.AddRange(officer, proctor, qType, structure, sec, slot, question, examSet, esq, session, sessionSet, shift, candidate, ticket, sub, job, audit05A);
            await db.SaveChangesAsync();
        }

        await using (var dbResolve = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(actionUtc, TimeSpan.Zero));
            var resolveRes = await new ResolveTicketReconciliationCommandHandler(dbResolve, clock).Handle(
                new(ticketId, officerId, UserRole.ExaminationOfficer, "CONFIRM_NO_DATA", "Đã kiểm tra khôi phục và không có bản ghi.", true),
                default);
            resolveRes.IsSuccess.Should().BeTrue(resolveRes.Error);
            resolveRes.Value.ResolutionDecision.Should().Be("CONFIRM_NO_DATA");

            var settledSub = await dbResolve.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == submissionId);
            settledSub.FinalScore.Should().Be(0.00m);
            settledSub.GradingStatus.Should().Be("audited");
            settledSub.RequiresPronunciationReview.Should().BeFalse();

            var settledJob = await dbResolve.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == jobId);
            settledJob.Status.Should().Be("completed");
            settledJob.LastError.Should().Be("RECONCILIATION_05A_CONFIRM_NO_DATA");

            // Lock, Finalize, and Publish all succeed cleanly!
            var lockRes = await new LockExamTicketCommandHandler(dbResolve).Handle(new(examinerId, ticketId), default);
            lockRes.IsSuccess.Should().BeTrue(lockRes.Error);

            var finalizeRes = await new FinalizeShiftGradingCommandHandler(dbResolve, clock).Handle(new(examinerId, shiftId), default);
            finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);

            var publishRes = await new PublishGradesCommandHandler(dbResolve, null, clock).Handle(new(shiftId, officerId), default);
            publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
            publishRes.Value.TotalPublished.Should().Be(1);
        }
    }

    [Fact(DisplayName = "T18 (PG16): ResolveTicketReconciliation GRADE_AS_IS bảo toàn điểm câu hợp lệ, chốt 0đ câu MISSING_EVIDENCE/failed và xử lý vé UNSTARTED_WITH_FAULT chưa gắn đề không gây kẹt Finalize/Publish")]
    public async Task T18_GradeAsIs_PreservesValidScoredAnswers_SettlesMissingEvidenceAndUnassignedSetTickets_EndToEndOnPg16()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        var endUtc = DateTime.UtcNow.AddMinutes(-10);
        var startUtc = endUtc.AddMinutes(-30);
        var actionUtc = DateTime.UtcNow;

        Guid shiftId, officerId, deptHeadId, examinerId, partialTicketId, unstartedNoSetTicketId, q1SubId, q2MissingSubId, q2JobId;

        await using (var db = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(db);
            examinerId = academic.Lecturer.Id;

            var officer = new User { Id = Guid.NewGuid(), Email = $"eo-t18.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var deptHead = new User { Id = Guid.NewGuid(), Email = $"dh-t18.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
            var proctor = new User { Id = Guid.NewGuid(), Email = $"pr-t18.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
            var sv2 = new User { Id = Guid.NewGuid(), Email = $"sv2-t18.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV2", StudentCode = "SE198002", Role = UserRole.Student, IsActive = true };
            academic.Course.DepartmentHeadUserId = deptHead.Id;
            officerId = officer.Id;
            deptHeadId = deptHead.Id;

            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = academic.Course.Id, Code = "ORAL18", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = academic.Lecturer.Id, IsActive = true };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = academic.Course.Id, CreatedBy = academic.Lecturer.Id, Name = "BP T18", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 5m };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, MaxPoints = 5m };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = academic.Course.Id, QuestionTypeId = qType.Id, RubricId = academic.Rubric.Id, Title = "Q1", Content = "Explain CAP", SampleAnswer = new string('C', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = academic.Course.Id, QuestionTypeId = qType.Id, RubricId = academic.Rubric.Id, Title = "Q2", Content = "Explain Paxos", SampleAnswer = new string('P', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = academic.Course.Id, StructureId = structure.Id, SetCode = "SET-PG-T18", Status = ExamSetStatus.Official, IsActive = true };
            var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
            var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamStructureId = structure.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, ExamDistributionMode = ExamDistributionModes.UniquePerStudent, Title = "FE T18", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress", CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = startUtc.AddDays(-1) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca T18", RoomLab = "Lab T18", StartTime = startUtc, EndTime = endUtc, ProctorUserId = proctor.Id, ExaminerUserId = examinerId, Status = ExamShiftWindow.Completed, IsExamPublished = true, MaxSeats = 24 };

            var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = academic.Student.Id, ImportedBy = officer.Id };
            var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv2.Id, ImportedBy = officer.Id };

            // Ticket 1: Q1 validly graded 8.0m; Q2 unverified missing evidence (failed job)
            var t1 = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = academic.Student.Id,
                CandidateId = c1.Id,
                SessionSetId = sessionSet.Id,
                SeatNumber = 1,
                Status = ExamTicketStatus.Submitted,
                CheckedInAt = startUtc.AddMinutes(-2),
                ExamStartedAt = startUtc,
                SubmittedAt = endUtc,
                ResumeState = "SEALED_SYNC",
                PendingAnswerCount = 1
            };
            var sub1 = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = t1.Id,
                ExamQuestionId = q1.Id,
                FollowUpIndex = 0,
                AudioObjectKey = $"official-exams/{shift.Id:D}/{t1.Id:D}/q1.webm",
                AudioR2Url = $"official-exams/{shift.Id:D}/{t1.Id:D}/q1.webm",
                AudioHashSha256 = new string('a', 64),
                AudioVerifiedAt = startUtc.AddMinutes(5),
                TranscriptWhisper = "Valid answer for Q1",
                AiScore = 8.0m,
                FinalScore = 8.0m,
                GradingStatus = "ai_graded",
                SubmittedAt = startUtc.AddMinutes(5)
            };
            var sub2 = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = t1.Id,
                ExamQuestionId = q2.Id,
                FollowUpIndex = 0,
                RecordingCount = 1,
                AudioObjectKey = $"official-exams/{shift.Id:D}/{t1.Id:D}/q2-unverified.webm",
                AudioVerifiedAt = null,
                GradingStatus = "failed",
                RequiresPronunciationReview = true,
                SubmittedAt = startUtc.AddMinutes(15)
            };
            var job2 = new GradingJob
            {
                Id = Guid.NewGuid(),
                SubmissionId = sub2.Id,
                Status = "pending"
            };

            // Ticket 2: Checked-in, bound device, no SessionSetId assigned (Case 3 UNSTARTED_WITH_FAULT)
            var t2 = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = sv2.Id,
                CandidateId = c2.Id,
                SessionSetId = null,
                SeatNumber = 2,
                Status = ExamTicketStatus.Submitted,
                CheckedInAt = startUtc.AddMinutes(-3),
                SubmittedAt = endUtc,
                DeviceId = "BYOD-T18-NOSET-0001",
                DeviceLockedAt = startUtc.AddMinutes(-3),
                DeviceSessionTokenHash = new string('9', 64)
            };

            var req1 = new AuditLog { Id = Guid.NewGuid(), UserId = officer.Id, Action = "RECONCILIATION_05A_REQUIRED", EntityName = "student_exam_tickets", EntityId = t1.Id, NewValues = "{\"trigger\":\"MISSING_EVIDENCE\"}", CreatedAt = endUtc.AddMinutes(1) };
            var req2 = new AuditLog { Id = Guid.NewGuid(), UserId = officer.Id, Action = "RECONCILIATION_05A_REQUIRED", EntityName = "student_exam_tickets", EntityId = t2.Id, NewValues = "{\"trigger\":\"UNSTARTED_WITH_FAULT\"}", CreatedAt = endUtc.AddMinutes(1) };

            shiftId = shift.Id;
            partialTicketId = t1.Id;
            unstartedNoSetTicketId = t2.Id;
            q1SubId = sub1.Id;
            q2MissingSubId = sub2.Id;
            q2JobId = job2.Id;

            db.AddRange(officer, deptHead, proctor, sv2, qType, structure, sec, slot1, slot2, q1, q2, examSet, esq1, esq2, session, sessionSet, shift, c1, c2, t1, sub1, sub2, job2, t2, req1, req2);
            await db.SaveChangesAsync();
        }

        await using (var dbResolve = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(actionUtc, TimeSpan.Zero));
            var handler = new ResolveTicketReconciliationCommandHandler(dbResolve, clock);

            var res1 = await handler.Handle(
                new(partialTicketId, deptHeadId, UserRole.DepartmentHead, "GRADE_AS_IS", "Chấm giữ nguyên câu 1 hợp lệ 8.0, câu 2 thiếu file ghi âm tính 0 điểm."),
                default);
            res1.IsSuccess.Should().BeTrue(res1.Error);

            var res2 = await handler.Handle(
                new(unstartedNoSetTicketId, officerId, UserRole.ExaminationOfficer, "CONFIRM_NO_DATA", "Xác nhận hồ sơ sự cố chưa gắn đề không có bài làm thực tế.", true),
                default);
            res2.IsSuccess.Should().BeTrue(res2.Error);

            var reloadedQ1 = await dbResolve.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == q1SubId);
            reloadedQ1.FinalScore.Should().Be(8.0m);
            reloadedQ1.GradingStatus.Should().Be("ai_graded");

            var reloadedQ2 = await dbResolve.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == q2MissingSubId);
            reloadedQ2.FinalScore.Should().Be(0.00m);
            reloadedQ2.GradingStatus.Should().Be("audited");
            reloadedQ2.RequiresPronunciationReview.Should().BeFalse();

            var reloadedJob2 = await dbResolve.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == q2JobId);
            reloadedJob2.Status.Should().Be("completed");

            var reloadedT1 = await dbResolve.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == partialTicketId);
            reloadedT1.Status.Should().Be(ExamTicketStatus.AiGraded);
            reloadedT1.PendingAnswerCount.Should().Be(0);

            var reloadedT2 = await dbResolve.StudentExamTickets.AsNoTracking().Include(t => t.LecturerAudit).SingleAsync(t => t.Id == unstartedNoSetTicketId);
            reloadedT2.Status.Should().Be(ExamTicketStatus.Audited);
            reloadedT2.LecturerAudit.Should().NotBeNull();
            reloadedT2.LecturerAudit!.AuditedScore.Should().Be(0m);

            // FinalizeShiftGrading & PublishGrades succeed cleanly without deadlocking!
            var finalizeRes = await new FinalizeShiftGradingCommandHandler(dbResolve, clock).Handle(new(examinerId, shiftId), default);
            finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);

            var publishRes = await new PublishGradesCommandHandler(dbResolve, null, clock).Handle(new(shiftId, officerId), default);
            publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
            publishRes.Value.TotalPublished.Should().Be(2);
        }
    }

    [Fact(DisplayName = "T19 (PG16): Hoàn tác điểm danh (IsPresent=false) xóa CheckedInAt, sau FinalizeShiftGrading [ABSENT] cả GetShiftAttendance lẫn GetShiftOverview đều báo IsCheckedIn=false / CheckedInAt=null")]
    public async Task T19_UndoAttendanceThenAbsentFinalize_ClearsCheckedInAtAcrossProctorAndOverviewOnPg16()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        var startUtc = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(60);

        Guid shiftId, proctorId, examinerId, ticketId;

        await using (var db = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(db);
            examinerId = academic.Lecturer.Id;

            var officer = new User { Id = Guid.NewGuid(), Email = $"eo-t19.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var proctor = new User { Id = Guid.NewGuid(), Email = $"pr-t19.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
            proctorId = proctor.Id;

            var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, Title = "FE T19", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress", CreatedBy = officer.Id };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca T19", RoomLab = "Lab T19", StartTime = startUtc, EndTime = endUtc, ProctorUserId = proctor.Id, ExaminerUserId = examinerId, Status = ExamShiftWindow.InProgress, IsExamPublished = true, MaxSeats = 10 };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = academic.Student.Id, ImportedBy = officer.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = academic.Student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

            shiftId = shift.Id;
            ticketId = ticket.Id;

            db.AddRange(officer, proctor, session, shift, cand, ticket);
            await db.SaveChangesAsync();
        }

        // Proctor marks present at -5m, then undoes attendance at +2m
        await using (var dbAttend = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(startUtc.AddMinutes(-5), TimeSpan.Zero));
            var handler = new UpdateTicketAttendanceCommandHandler(dbAttend, clock);

            (await handler.Handle(new(proctorId, ticketId, IsPresent: true), default)).IsSuccess.Should().BeTrue();
            clock.Set(startUtc.AddMinutes(2));
            (await handler.Handle(new(proctorId, ticketId, IsPresent: false, Note: "Điểm danh nhầm ghế"), default)).IsSuccess.Should().BeTrue();
        }

        // Finalize shift grading after EndTime + 3m -> marks ticket [ABSENT]
        await using (var dbFin = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(endUtc.AddMinutes(3), TimeSpan.Zero));
            var finRes = await new FinalizeShiftGradingCommandHandler(dbFin, clock).Handle(new(examinerId, shiftId), default);
            finRes.IsSuccess.Should().BeTrue(finRes.Error);
        }

        // Verify both GetShiftAttendanceQuery and GetShiftOverviewQuery report IsCheckedIn = false and CheckedInAt = null!
        await using (var dbRead = database.CreateContext())
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(endUtc.AddMinutes(4), TimeSpan.Zero));
            var attRes = await new OralExamination.Application.Features.Proctor.Queries.GetShiftAttendance.GetShiftAttendanceQueryHandler(dbRead, clock)
                .Handle(new(shiftId, proctorId), default);
            attRes.IsSuccess.Should().BeTrue(attRes.Error);
            attRes.Value.CheckedInCount.Should().Be(0);
            var seat1 = attRes.Value.Seats.Single(s => s.SeatNumber == 1);
            seat1.IsCheckedIn.Should().BeFalse();
            seat1.CheckedInAt.Should().BeNull();

            var ovRes = await new OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview.GetShiftOverviewQueryHandler(dbRead, clock)
                .Handle(new(shiftId, examinerId, UserRole.Lecturer), default);
            ovRes.IsSuccess.Should().BeTrue(ovRes.Error);
            var st1 = ovRes.Value.Students.Single(s => s.TicketId == ticketId);
            st1.IsAbsent.Should().BeTrue();
            st1.CheckedInAt.Should().BeNull();
        }
    }
}
