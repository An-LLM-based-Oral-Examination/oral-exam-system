using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class SystemFaultShiftCancelAndConflictPostgresTests(PostgresFixture fixture)
{
    private sealed class MutableClock(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Set(DateTime utc) => _now = new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc));
    }

    [Fact]
    public async Task CancelDueToSystemFault_OnPostgres_ClearsRestrictFks_PreservesCandidates_ExposesPaper_AndReallocatesMakeupShiftWithFreshPaper()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var t0 = new DateTime(2026, 12, 29, 8, 30, 0, DateTimeKind.Utc);
        var clock = new MutableClock(t0);

        Guid officerId, proctorId, examinerId, studentId, sessionId, faultyShiftId, setExposedId, setFreshId, ssExposedId, ssFreshId, dlqId;
        const string parentAudioKey = "official-exams/sysfault/parent-take1.webm";
        const string take2AudioKey = "official-exams/sysfault/parent-take2.webm";
        const string followUpAudioKey = "official-exams/sysfault/followup-1.webm";

        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed, locked: false);
            var semester = await seed.Semesters.SingleAsync(s => s.Id == data.Academic.Course.SemesterId);
            semester.StartDate = new DateOnly(2026, 9, 1);
            semester.EndDate = new DateOnly(2027, 1, 31);
            semester.IsActive = true;

            var deptHead = new User { Email = $"dh.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
            var officer = new User { Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var proctor = new User { Email = $"pr.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };

            var course = await seed.Courses.SingleAsync(c => c.Id == data.Academic.Course.Id);
            course.Code = "SWD392";
            course.DepartmentHeadUser = deptHead;
            course.IsActive = true;

            var rubric = await seed.Rubrics.SingleAsync(r => r.Id == data.Academic.Rubric.Id);
            var criterion = new RubricCriterion { RubricId = rubric.Id, CriterionName = "Architecture", MaxScore = 10.00m, Weight = 1.00m };

            var structure = await seed.ExamStructures.SingleAsync(s => s.CourseId == course.Id);
            var section = await seed.ExamStructureSections.SingleAsync(s => s.StructureId == structure.Id);
            var slot = await seed.ExamStructureSlots.SingleAsync(s => s.StructureId == structure.Id);
            var qType = await seed.CourseQuestionTypes.SingleAsync(qt => qt.CourseId == course.Id);

            data.Question.SampleAnswer = new string('A', 65);
            data.Question.ApprovalStatus = ApprovalStatus.Approved;
            data.Question.IsActive = true;

            var freshQuestion = new ExamQuestion
            {
                CourseId = course.Id,
                RubricId = rubric.Id,
                CloId = data.Academic.Clo.Id,
                QuestionTypeId = qType.Id,
                StructureId = structure.Id,
                Title = "Fresh Makeup Question",
                Content = "Explain idempotent consumer with outbox table.",
                SampleAnswer = new string('B', 65),
                ApprovalStatus = ApprovalStatus.Approved,
                SubmittedBy = data.Academic.Lecturer.Id,
                IsActive = true
            };
            var freshSet = new ExamSet
            {
                CourseId = course.Id,
                StructureId = structure.Id,
                SetCode = "IT-SET-FRESH",
                Status = ExamSetStatus.Official,
                CreatedBy = deptHead.Id,
                IsActive = true
            };

            var session = await seed.OfficialExamSessions.SingleAsync(s => s.Id == data.Ticket.Shift.SessionId);
            session.ExamDate = DateOnly.FromDateTime(t0);
            session.Status = "in_progress";
            session.ExamDistributionMode = ExamDistributionModes.UniquePerStudent;
            session.RequiredSetCount = 2;
            session.HandedOverAt = t0.AddHours(-2);
            session.HandedOverBy = deptHead.Id;

            var exposedSessionSet = await seed.OfficialExamSessionSets.SingleAsync(ss => ss.Id == data.Ticket.SessionSetId);
            var freshSessionSet = new OfficialExamSessionSet
            {
                SessionId = session.Id,
                SemesterId = semester.Id,
                CourseId = course.Id,
                ExamSet = freshSet,
                StructureId = structure.Id,
                SourceType = SessionSetSourceType.FromBank,
                HandedOverBy = deptHead.Id,
                HandedOverAt = t0.AddHours(-2)
            };

            var shift = data.Ticket.Shift;
            shift.ShiftName = "Ca 1 - Sự cố điện";
            shift.RoomLab = "BE-401";
            shift.StartTime = t0.AddMinutes(-25);
            shift.EndTime = t0.AddMinutes(35);
            shift.OriginalStartTime = shift.StartTime;
            shift.OriginalEndTime = shift.EndTime;
            shift.ProctorUser = proctor;
            shift.ExaminerUserId = data.Academic.Lecturer.Id;
            shift.Status = ExamShiftWindow.InProgress;
            shift.IsExamPublished = true;
            shift.PublishedAt = t0.AddMinutes(-25);
            shift.CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled;

            var ticket = data.Ticket;
            ticket.Status = ExamTicketStatus.InProgress;
            ticket.IsLocked = false;
            ticket.ExamStartedAt = t0.AddMinutes(-20);
            ticket.ExamDeadlineUtc = t0.AddMinutes(10);
            ticket.AssignExamCode("SWD392-FA26-C1-FE-0001");

            var sectionState = new TicketSectionState
            {
                TicketId = ticket.Id,
                SectionId = section.Id,
                SectionOrderIndex = 1,
                Status = TicketSectionStatus.InProgress,
                AllocatedSeconds = 1800,
                StartedAt = t0.AddMinutes(-20),
                DeadlineUtc = t0.AddMinutes(10)
            };
            var slotState = new TicketSlotState
            {
                TicketId = ticket.Id,
                SectionState = sectionState,
                SlotId = slot.Id,
                SlotOrderInSection = 1,
                Status = TicketSlotStatus.InProgress,
                AllocatedSeconds = 1800,
                StartedAt = t0.AddMinutes(-20),
                DeadlineUtc = t0.AddMinutes(10)
            };

            var parentSubmission = new ExamQuestionSubmission
            {
                TicketId = ticket.Id,
                ExamQuestionId = data.Question.Id,
                IsFollowUp = false,
                RecordingCount = 2,
                SelectedTakeNumber = 2,
                AudioObjectKey = parentAudioKey,
                AudioR2Url = parentAudioKey,
                AudioHashSha256 = new string('1', 64),
                AudioVerifiedAt = t0.AddMinutes(-15),
                TranscriptWhisper = "CQRS separates read and write models.",
                GradingStatus = "ai_graded",
                AiScore = 7.50m,
                SubmittedAt = t0.AddMinutes(-15)
            };
            parentSubmission.RecordingTakes.Add(new RecordingTake
            {
                SubmissionId = parentSubmission.Id,
                TakeNumber = 1,
                ObjectKey = parentAudioKey,
                Hash = new string('1', 64),
                VerifiedAt = t0.AddMinutes(-16),
                Transcript = "Take 1"
            });
            parentSubmission.RecordingTakes.Add(new RecordingTake
            {
                SubmissionId = parentSubmission.Id,
                TakeNumber = 2,
                ObjectKey = take2AudioKey,
                Hash = new string('2', 64),
                VerifiedAt = t0.AddMinutes(-15),
                Transcript = "Take 2"
            });

            var followUpSubmission = new ExamQuestionSubmission
            {
                TicketId = ticket.Id,
                ExamQuestionId = data.Question.Id,
                IsFollowUp = true,
                ParentSubmission = parentSubmission,
                FollowUpIndex = 1,
                FollowUpPrompt = "How do you handle eventual consistency?",
                AudioObjectKey = followUpAudioKey,
                AudioR2Url = followUpAudioKey,
                AudioHashSha256 = new string('3', 64),
                AudioVerifiedAt = t0.AddMinutes(-12),
                TranscriptWhisper = "Using versioned projections.",
                GradingStatus = "pending",
                SubmittedAt = t0.AddMinutes(-12)
            };

            var incident = new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                Kind = "SESSION_INTERRUPTED",
                Status = "OPEN",
                DetectedAt = t0.AddMinutes(-5),
                ReportedAt = t0.AddMinutes(-4),
                Reason = "Mất mạng diện rộng toàn phòng BE-401"
            };

            var unlockedAudit = new LecturerAudit
            {
                TicketId = ticket.Id,
                LecturerId = data.Academic.Lecturer.Id,
                OriginalAiScore = 7.50m,
                AuditedScore = 8.00m,
                OverrideReason = "Bản lưu nháp chưa khóa",
                IsLocked = false
            };

            var dlq = new DeadLetterQueue
            {
                TaskType = "OFFICIAL_GRADING",
                CorrelationId = followUpSubmission.Id,
                PayloadJson = "{\"submissionId\":\"" + followUpSubmission.Id + "\"}",
                ErrorMessage = "Network timeout",
                Status = "pending",
                FlowType = "OFFICIAL_EXAM",
                ManagedByRole = "examination_officer"
            };

            seed.AddRange(
                deptHead,
                officer,
                proctor,
                criterion,
                freshQuestion,
                freshSet,
                new ExamSetQuestion { ExamSet = freshSet, ExamQuestion = freshQuestion, StructureSlotId = slot.Id, OrderIndex = 1 },
                freshSessionSet,
                sectionState,
                slotState,
                parentSubmission,
                followUpSubmission,
                incident,
                unlockedAudit,
                dlq);
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            proctorId = proctor.Id;
            examinerId = data.Academic.Lecturer.Id;
            studentId = data.Academic.Student.Id;
            sessionId = session.Id;
            faultyShiftId = shift.Id;
            setExposedId = exposedSessionSet.ExamSetId;
            setFreshId = freshSet.Id;
            ssExposedId = exposedSessionSet.Id;
            ssFreshId = freshSessionSet.Id;
            dlqId = dlq.Id;
        }

        // 1. Hủy khẩn cấp cả phòng thi lỗi hệ thống trên PostgreSQL 16 thật
        await using (var cancelDb = database.CreateContext())
        {
            var cancelRes = await new UpdateExamShiftStatusCommandHandler(cancelDb, clock).Handle(
                new UpdateExamShiftStatusCommand(
                    officerId,
                    UserRole.ExaminationOfficer,
                    faultyShiftId,
                    ExamShiftWindow.Cancelled,
                    Reason: "Biên bản: Sập aptomat điện và mạng toàn phòng BE-401 lúc 15:25, tổ chức ca thi lại.",
                    CancelDueToSystemFault: true),
                CancellationToken.None);

            cancelRes.IsSuccess.Should().BeTrue(cancelRes.Error);
            cancelRes.Value.Status.Should().Be(ExamShiftWindow.Cancelled);
            cancelRes.Value.AssignedTicketsCount.Should().Be(0);
        }

        // 2. Xác minh trạng thái CSDL PostgreSQL 16 sau khi hủy
        await using (var verifyDb = database.CreateContext())
        {
            (await verifyDb.StudentExamTickets.CountAsync(t => t.ShiftId == faultyShiftId)).Should().Be(0);
            (await verifyDb.ExamQuestionSubmissions.CountAsync()).Should().Be(0);
            (await verifyDb.ExamRecoveryIncidents.CountAsync()).Should().Be(0);
            (await verifyDb.LecturerAudits.CountAsync()).Should().Be(0);

            // OfficialExamCandidate vẫn còn nguyên vẹn để xếp phòng mới
            (await verifyDb.OfficialExamCandidates.CountAsync(c => c.SessionId == sessionId && c.StudentId == studentId)).Should().Be(1);

            // R2 audio keys đã đẩy vào PendingRecordingDeletions không trùng lặp
            var queuedKeys = await verifyDb.PendingRecordingDeletions.Select(p => p.ObjectKey).ToListAsync();
            queuedKeys.Should().Contain([parentAudioKey, take2AudioKey, followUpAudioKey]);

            // DLQ pending đã chuyển sang abandoned
            var updatedDlq = await verifyDb.DeadLetterQueues.SingleAsync(d => d.Id == dlqId);
            updatedDlq.Status.Should().Be("abandoned");

            // Bộ đề lộ trên phòng lỗi hệ thống đã bị thu hồi và đóng dấu AuditLog chống lộ
            var revokedSs = await verifyDb.OfficialExamSessionSets.SingleAsync(ss => ss.Id == ssExposedId);
            revokedSs.RevokedAt.Should().NotBeNull();

            var exposedAuditLogs = await verifyDb.AuditLogs
                .Where(a => a.EntityName == "official_exam_sessions"
                    && a.EntityId == sessionId
                    && a.Action == UpdateExamShiftStatusCommandHandler.ExposedExamSetAuditAction)
                .Select(a => a.NewValues)
                .ToListAsync();
            exposedAuditLogs.Should().Contain(setExposedId.ToString());
        }

        // 3. Mở ca thi bù mới trong cùng ngày (StartTime > nowUtc) & chia phòng tự động -> cấp vé mới với ĐỀ MỚI (setFreshId), tuyệt đối không phát lại đề lộ!
        await using (var makeupDb = database.CreateContext())
        {
            var openMakeup = await new OpenExamShiftCommandHandler(makeupDb, new OpenExamShiftCommandValidator(), clock).Handle(
                new OpenExamShiftCommand(
                    officerId,
                    sessionId,
                    "Ca Thi Bù Chiều",
                    "BE-405",
                    t0.AddHours(3),
                    t0.AddHours(4),
                    proctorId,
                    examinerId),
                CancellationToken.None);
            openMakeup.IsSuccess.Should().BeTrue(openMakeup.Error);
            var makeupShiftId = openMakeup.Value.Id;

            var allocateRes = await new AutoAllocateSessionStudentsCommandHandler(makeupDb, clock: clock).Handle(
                new AutoAllocateSessionStudentsCommand(officerId, sessionId, [makeupShiftId], AssignHandedOverExamSets: true),
                CancellationToken.None);
            allocateRes.IsSuccess.Should().BeTrue(allocateRes.Error);
            allocateRes.Value.NewlyAllocatedCount.Should().Be(1);

            var newTicket = await makeupDb.StudentExamTickets
                .Include(t => t.SessionSet)
                .SingleAsync(t => t.ShiftId == makeupShiftId && t.StudentId == studentId);
            newTicket.SessionSetId.Should().Be(ssFreshId);
            newTicket.SessionSet!.ExamSetId.Should().Be(setFreshId);
        }
    }

    [Fact]
    public async Task LockedTicketGuard_CrossCourseConflict_AndPreStartRoomLock_EnforcedOnPostgres()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var t0 = new DateTime(2026, 12, 29, 7, 0, 0, DateTimeKind.Utc);
        var clock = new MutableClock(t0);

        Guid officerId, lockedShiftId, sessionBId, shiftBMorningId, shiftBAfternoonId, busyStudentId, freeStudentId;

        await using (var seed = database.CreateContext())
        {
            var lockedData = await TestData.OfficialAsync(seed, locked: true);
            var officer = new User { Email = $"eo.lock.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var freeStudent = new User { Email = $"sv.free.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Free SV", StudentCode = "SE198802", Role = UserRole.Student, IsActive = true };
            lockedData.Academic.Student.StudentCode = "SE198801";

            // Shift A1 has a locked ticket -> CancelDueToSystemFault must be rejected 403 FORBIDDEN!
            lockedData.Ticket.Shift.Status = ExamShiftWindow.Completed;
            lockedData.Ticket.Shift.StartTime = t0.AddHours(-3);
            lockedData.Ticket.Shift.EndTime = t0.AddHours(-2);

            // Course ENT401 future shift (09:00..10:30 UTC) holds busyStudent
            var courseEnt = new Course { Code = "ENT401", Name = "English 4", SemesterId = lockedData.Academic.Course.SemesterId, IsActive = true };
            var courseAFutureSession = new OfficialExamSession
            {
                Course = courseEnt,
                SemesterId = lockedData.Academic.Course.SemesterId,
                Title = "ENT401 Morning",
                ExamDate = DateOnly.FromDateTime(t0),
                Status = "scheduled"
            };
            var shiftAMorning = new RealExamSessionShift
            {
                Session = courseAFutureSession,
                ShiftName = "Ca Sáng Môn A",
                RoomLab = "A-101",
                StartTime = t0.AddHours(2),
                EndTime = t0.AddHours(3).AddMinutes(30),
                MaxSeats = 24,
                Status = ExamShiftWindow.Scheduled
            };
            var candA = new OfficialExamCandidate { Session = courseAFutureSession, StudentId = lockedData.Academic.Student.Id, ImportedBy = officer.Id };
            var ticketAMorning = new StudentExamTicket
            {
                Shift = shiftAMorning,
                StudentId = lockedData.Academic.Student.Id,
                Candidate = candA,
                SeatNumber = 1,
                Status = ExamTicketStatus.Scheduled
            };

            // Course B has Morning Shift (09:30..11:00 UTC, overlaps Course A!) and Afternoon Shift (13:00..14:30 UTC, free!)
            var courseB = new Course { Code = "PRN231", Name = "PRN231", SemesterId = lockedData.Academic.Course.SemesterId, IsActive = true };
            var sessionB = new OfficialExamSession
            {
                Course = courseB,
                SemesterId = lockedData.Academic.Course.SemesterId,
                Title = "PRN231 FE",
                ExamDate = DateOnly.FromDateTime(t0),
                Status = "scheduled"
            };
            var shiftBMorning = new RealExamSessionShift
            {
                Session = sessionB,
                ShiftName = "Ca Sáng Môn B",
                RoomLab = "B-201",
                StartTime = t0.AddHours(2).AddMinutes(30),
                EndTime = t0.AddHours(4),
                MaxSeats = 1,
                Status = ExamShiftWindow.Scheduled
            };
            var shiftBAfternoon = new RealExamSessionShift
            {
                Session = sessionB,
                ShiftName = "Ca Chiều Môn B",
                RoomLab = "B-202",
                StartTime = t0.AddHours(6),
                EndTime = t0.AddHours(7).AddMinutes(30),
                MaxSeats = 1,
                Status = ExamShiftWindow.Scheduled
            };
            var candBBusy = new OfficialExamCandidate { Session = sessionB, StudentId = lockedData.Academic.Student.Id, ImportedBy = officer.Id };
            var candBFree = new OfficialExamCandidate { Session = sessionB, StudentId = freeStudent.Id, ImportedBy = officer.Id };

            seed.AddRange(officer, freeStudent, courseAFutureSession, shiftAMorning, candA, ticketAMorning, courseB, sessionB, shiftBMorning, shiftBAfternoon, candBBusy, candBFree);
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            lockedShiftId = lockedData.Ticket.ShiftId;
            sessionBId = sessionB.Id;
            shiftBMorningId = shiftBMorning.Id;
            shiftBAfternoonId = shiftBAfternoon.Id;
            busyStudentId = lockedData.Academic.Student.Id;
            freeStudentId = freeStudent.Id;
        }

        // 1. Vé đã khóa (IsLocked = true) -> Chặn tuyệt đối hủy phòng lỗi hệ thống!
        await using (var lockDb = database.CreateContext())
        {
            var blockedCancel = await new UpdateExamShiftStatusCommandHandler(lockDb, clock).Handle(
                new UpdateExamShiftStatusCommand(
                    officerId,
                    UserRole.ExaminationOfficer,
                    lockedShiftId,
                    ExamShiftWindow.Cancelled,
                    Reason: "Thử hủy phòng đã khóa sổ điểm để kiểm chứng OneWayLock",
                    CancelDueToSystemFault: true),
                CancellationToken.None);
            blockedCancel.IsSuccess.Should().BeFalse();
            blockedCancel.Error.Should().Contain("LOCKED: SHIFT_HAS_LOCKED_OR_PUBLISHED_TICKETS");
            (await lockDb.StudentExamTickets.CountAsync(t => t.ShiftId == lockedShiftId)).Should().Be(1);
        }

        // 2. Xếp trực tiếp busyStudent vào Ca Sáng Môn B -> bị chặn trùng giờ; AutoAllocate tự xếp freeStudent vào Ca Sáng và busyStudent vào Ca Chiều!
        Guid morningTicketId;
        await using (var conflictDb = database.CreateContext())
        {
            var directOverlap = await new AssignExamTicketCommandHandler(conflictDb, new AssignExamTicketCommandValidator(), clock).Handle(
                new AssignExamTicketCommand(officerId, shiftBMorningId, busyStudentId, 1, null, AllowWithoutExamSet: true),
                CancellationToken.None);
            directOverlap.IsSuccess.Should().BeFalse();
            directOverlap.Error.Should().Contain("STUDENT_SHIFT_TIME_CONFLICT");

            var autoAlloc = await new AutoAllocateSessionStudentsCommandHandler(conflictDb, clock: clock).Handle(
                new AutoAllocateSessionStudentsCommand(officerId, sessionBId, AssignHandedOverExamSets: false),
                CancellationToken.None);
            autoAlloc.IsSuccess.Should().BeTrue(autoAlloc.Error);

            var morningTicket = await conflictDb.StudentExamTickets.SingleAsync(t => t.ShiftId == shiftBMorningId);
            var afternoonTicket = await conflictDb.StudentExamTickets.SingleAsync(t => t.ShiftId == shiftBAfternoonId);
            morningTicket.StudentId.Should().Be(freeStudentId);
            afternoonTicket.StudentId.Should().Be(busyStudentId);
            morningTicketId = morningTicket.Id;
        }

        // 3. Khi đồng hồ chạm giờ bắt đầu Ca Sáng Môn B (09:30 UTC), Ca Sáng tự khóa thao tác vé dù chưa bấm mở đề, trong khi Ca Chiều (13:00 UTC) vẫn mở!
        clock.Set(t0.AddHours(2).AddMinutes(31));
        await using (var preStartDb = database.CreateContext())
        {
            var moveLocked = await new UpdateExamTicketCommandHandler(preStartDb, clock).Handle(
                new UpdateExamTicketCommand(officerId, UserRole.ExaminationOfficer, morningTicketId, shiftBMorningId, 2),
                CancellationToken.None);
            moveLocked.IsSuccess.Should().BeFalse();
            moveLocked.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

            var deleteLocked = await new DeleteExamTicketCommandHandler(preStartDb, clock).Handle(
                new DeleteExamTicketCommand(officerId, UserRole.ExaminationOfficer, morningTicketId),
                CancellationToken.None);
            deleteLocked.IsSuccess.Should().BeFalse();
            deleteLocked.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");
        }
    }
}
