using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class SwarmAuditDbAndLocksRegressionTests
{
    private static OralExamDbContext CreateDb(string? dbName = null, bool withOneWayLock = true)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"swarm-audit-db-{Guid.NewGuid():N}");
        if (withOneWayLock)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private static async Task SaveAsyncOrSync(OralExamDbContext db, bool useAsync)
    {
        if (useAsync)
        {
            await db.SaveChangesAsync();
        }
        else
        {
            db.SaveChanges();
        }
    }

    private static async Task AssertOneWayLockThrownAsync(OralExamDbContext db, bool useAsync)
    {
        if (useAsync)
        {
            await Assert.ThrowsAsync<OneWayLockException>(() => db.SaveChangesAsync());
        }
        else
        {
            Assert.Throws<OneWayLockException>(() => db.SaveChanges());
        }
    }

    // =========================================================================
    // 1. ExamPaperProtection (#6 🔴 #3a, #3b, #3c & 🟡 #3)
    // =========================================================================

    [Fact(DisplayName = "SWARM-DB-01: ExamPaperProtection §6 chặn re-parent ExamSetQuestion.ExamSetId từ OFFICIAL hoặc SUBMITTED_FOR_REVIEW sang DRAFT")]
    public async Task ExamPaperProtection_BlocksReparentingExamSetQuestionFromOfficialOrSubmittedSetToDraft()
    {
        var dbName = $"swarm-reparent-{Guid.NewGuid():N}";
        Guid officialLinkId;
        Guid submittedLinkId;
        Guid draftSetId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@rp.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "T", Name = "Theory", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "C1", SampleAnswer = new string('A', 60), IsPaperCopy = true };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q2", Content = "C2", SampleAnswer = new string('B', 60), IsPaperCopy = true };
            var officialSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "OFF-1", Status = ExamSetStatus.Official, IsActive = true };
            var submittedSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SUB-1", Status = ExamSetStatus.SubmittedForReview, IsActive = true };
            var draftSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "DRF-1", Status = ExamSetStatus.Draft, IsActive = true };
            var offLink = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = officialSet.Id, ExamQuestionId = q1.Id, OrderIndex = 1 };
            var subLink = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = submittedSet.Id, ExamQuestionId = q2.Id, OrderIndex = 1 };

            seed.AddRange(head, semester, course, qType, rubric, structure, q1, q2, officialSet, submittedSet, draftSet, offLink, subLink);
            await seed.SaveChangesAsync();

            officialLinkId = offLink.Id;
            submittedLinkId = subLink.Id;
            draftSetId = draftSet.Id;
        }

        await using (var ctx1 = CreateDb(dbName, withOneWayLock: false))
        {
            var link = await ctx1.ExamSetQuestions.SingleAsync(x => x.Id == officialLinkId);
            link.ExamSetId = draftSetId;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx1.SaveChangesAsync());
        }

        await using (var ctx2 = CreateDb(dbName, withOneWayLock: false))
        {
            var link = await ctx2.ExamSetQuestions.SingleAsync(x => x.Id == submittedLinkId);
            link.ExamSetId = draftSetId;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx2.SaveChangesAsync());
        }
    }

    [Fact(DisplayName = "SWARM-DB-02: ExamPaperProtection §5 cấm hạ cấp ExamSet.Status từ OFFICIAL kể cả chưa gắn SessionSet và khóa bất biến IsSampleSet cả 2 chiều")]
    public async Task ExamPaperProtection_BlocksDowngradingOfficialSetStatusAndMutatingIsSampleSet()
    {
        var dbName = $"swarm-set-immut-{Guid.NewGuid():N}";
        Guid officialSetId;
        Guid sampleSetId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@s5.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var officialSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "UNREF-OFF", Status = ExamSetStatus.Official, IsSampleSet = false, IsActive = true };
            var sampleSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SAMPLE-1", Status = ExamSetStatus.Official, IsSampleSet = true, IsActive = true };

            seed.AddRange(head, semester, course, structure, officialSet, sampleSet);
            await seed.SaveChangesAsync();

            officialSetId = officialSet.Id;
            sampleSetId = sampleSet.Id;
        }

        // 1. Hạ cấp OFFICIAL -> DRAFT khi chưa có OfficialExamSessionSet -> phải bị chặn
        await using (var ctx1 = CreateDb(dbName, withOneWayLock: false))
        {
            var set = await ctx1.ExamSets.SingleAsync(s => s.Id == officialSetId);
            set.Status = ExamSetStatus.Draft;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx1.SaveChangesAsync());
        }

        // 2. Bật IsSampleSet false -> true để lách §5/§6 -> phải bị chặn
        await using (var ctx2 = CreateDb(dbName, withOneWayLock: false))
        {
            var set = await ctx2.ExamSets.SingleAsync(s => s.Id == officialSetId);
            set.IsSampleSet = true;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx2.SaveChangesAsync());
        }

        // 3. Tắt IsSampleSet true -> false -> phải bị chặn
        await using (var ctx3 = CreateDb(dbName, withOneWayLock: false))
        {
            var sample = await ctx3.ExamSets.SingleAsync(s => s.Id == sampleSetId);
            sample.IsSampleSet = false;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx3.SaveChangesAsync());
        }
    }

    [Fact(DisplayName = "SWARM-DB-03: ExamPaperProtection chặn sửa Khung đề OFFICIAL đang bị TicketSectionState tham chiếu, chặn đổi MOCK -> OFFICIAL và xử lý 2 successor cùng parent không ném ArgumentException")]
    public async Task ExamPaperProtection_BlocksBlueprintReferencedByTicketSectionState_MockToOfficial_AndDuplicateSuccessors()
    {
        var dbName = $"swarm-bp-guard-{Guid.NewGuid():N}";
        Guid referencedStructId;
        Guid referencedSectionId;
        Guid mockStructId;
        Guid freeOfficialStructId;
        Guid courseId;
        Guid headId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@bp.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv@bp.test", FullName = "SV", StudentCode = "SE90100", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };

            var refStruct = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Ref BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var refSec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = refStruct.Id, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "S1", ExamDate = new(2026, 11, 1) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow, EndTime = DateTime.UtcNow.AddHours(1) };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = head.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress };
            var sectionState = new TicketSectionState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionId = refSec.Id, SectionOrderIndex = 1, Status = TicketSectionStatus.NotStarted, AllocatedSeconds = 1200 };

            var mockStruct = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Mock BP", StructureKind = ExamStructureKind.Mock, Version = 1, TotalQuestions = 5, DurationMinutes = 30, IsActive = true };
            var freeOfficial = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Free Official BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };

            seed.AddRange(head, student, semester, course, refStruct, refSec, session, shift, cand, ticket, sectionState, mockStruct, freeOfficial);
            await seed.SaveChangesAsync();

            referencedStructId = refStruct.Id;
            referencedSectionId = refSec.Id;
            mockStructId = mockStruct.Id;
            freeOfficialStructId = freeOfficial.Id;
            courseId = course.Id;
            headId = head.Id;
        }

        // 1. Sửa section trên blueprint chỉ đang bị TicketSectionState tham chiếu (0 ExamSet/0 SessionSet) -> OneWayLockException
        await using (var ctx1 = CreateDb(dbName, withOneWayLock: false))
        {
            var sec = await ctx1.ExamStructureSections.SingleAsync(s => s.Id == referencedSectionId);
            sec.Title = "Hacked Title";
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx1.SaveChangesAsync());
        }

        // 2. Sửa metadata trên blueprint bị TicketSectionState tham chiếu -> OneWayLockException
        await using (var ctx1b = CreateDb(dbName, withOneWayLock: false))
        {
            var st = await ctx1b.ExamStructures.SingleAsync(s => s.Id == referencedStructId);
            st.Name = "Hacked Name";
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx1b.SaveChangesAsync());
        }

        // 3. Đổi MOCK -> OFFICIAL -> OneWayLockException
        await using (var ctx2 = CreateDb(dbName, withOneWayLock: false))
        {
            var mock = await ctx2.ExamStructures.SingleAsync(s => s.Id == mockStructId);
            mock.StructureKind = ExamStructureKind.Official;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx2.SaveChangesAsync());
        }

        // 4. Thêm 2 successor cùng ParentStructureId trong cùng context -> OneWayLockException (không ném ArgumentException)
        await using (var ctx3 = CreateDb(dbName, withOneWayLock: false))
        {
            var parent = await ctx3.ExamStructures.SingleAsync(s => s.Id == freeOfficialStructId);
            parent.IsActive = false;
            ctx3.ExamStructures.AddRange(
                new ExamStructure { Id = Guid.NewGuid(), CourseId = courseId, CreatedBy = headId, Name = "V2-A", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = parent.Id, TotalQuestions = 1, DurationMinutes = 15, IsActive = true },
                new ExamStructure { Id = Guid.NewGuid(), CourseId = courseId, CreatedBy = headId, Name = "V2-B", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = parent.Id, TotalQuestions = 1, DurationMinutes = 15, IsActive = true });
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx3.SaveChangesAsync());
        }
    }

    [Fact(DisplayName = "SWARM-DB-04: ExamPaperProtection §7 chặn TicketSectionState sai Khung đề và ExamAuthoringAssignment sai CourseId với SessionId")]
    public async Task ExamPaperProtection_EnforcesCrossTableIntegrityForTicketSectionStateAndExamAuthoringAssignment()
    {
        await using var db = CreateDb(withOneWayLock: false);
        var head = new User { Id = Guid.NewGuid(), Email = "head@ct.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec@ct.test", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@ct.test", FullName = "SV", StudentCode = "SE90101", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var courseA = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
        var courseB = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };

        var structA = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseA.Id, CreatedBy = head.Id, Name = "Struct A", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
        var structB = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseB.Id, CreatedBy = head.Id, Name = "Struct B", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
        var secB = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structB.Id, OrderIndex = 1, Title = "Sec B", DurationMinutes = 20 };

        var setA = new ExamSet { Id = Guid.NewGuid(), CourseId = courseA.Id, StructureId = structA.Id, SetCode = "SET-A", Status = ExamSetStatus.Official, IsActive = true };
        var sessionA = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseA.Id, SemesterId = semester.Id, ExamStructureId = structA.Id, Title = "Session A", ExamDate = new(2026, 11, 2) };
        var sessionB = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseB.Id, SemesterId = semester.Id, ExamStructureId = structB.Id, Title = "Session B", ExamDate = new(2026, 11, 2) };
        var ssA = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionA.Id, SemesterId = semester.Id, CourseId = courseA.Id, ExamSetId = setA.Id, StructureId = structA.Id, HandedOverBy = head.Id };
        var shiftA = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionA.Id, ShiftName = "Ca A", RoomLab = "L1", StartTime = DateTime.UtcNow, EndTime = DateTime.UtcNow.AddHours(1) };
        var candA = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionA.Id, StudentId = student.Id, ImportedBy = head.Id };
        var ticketA = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftA.Id, StudentId = student.Id, CandidateId = candA.Id, SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress };

        db.AddRange(head, lec, student, semester, courseA, courseB, structA, structB, secB, setA, sessionA, sessionB, ssA, shiftA, candA, ticketA);
        await db.SaveChangesAsync();

        // 1. TicketSectionState trỏ sang Section thuộc structB trong khi ticket dùng ssA (structA) -> InvalidOperationException
        db.TicketSectionStates.Add(new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticketA.Id,
            SectionId = secB.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.NotStarted,
            AllocatedSeconds = 1200
        });
        var secEx = await Assert.ThrowsAsync<InvalidOperationException>(() => db.SaveChangesAsync());
        secEx.Message.Should().Contain("CROSS_STRUCTURE_TICKET_SECTION_STATE");
        db.ChangeTracker.Clear();

        // 2. ExamAuthoringAssignment mang CourseId = courseA nhưng SessionId = sessionB (courseB) -> InvalidOperationException
        db.ExamAuthoringAssignments.Add(new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = courseA.Id,
            SessionId = sessionB.Id,
            StructureId = structA.Id,
            LecturerId = lec.Id,
            AssignedBy = head.Id,
            SetCount = 1,
            Deadline = DateTime.UtcNow.AddDays(5)
        });
        var assignEx = await Assert.ThrowsAsync<InvalidOperationException>(() => db.SaveChangesAsync());
        assignEx.Message.Should().Contain("CROSS_COURSE_AUTHORING_ASSIGNMENT_SESSION");
    }

    // =========================================================================
    // 2. OneWayLockInterceptor (#6 🔴 #4a, #4b, #4c & 🟡 #7)
    // =========================================================================

    [Theory(DisplayName = "SWARM-DB-05: OneWayLockInterceptor chặn cascade-delete RealExamSessionShift, OfficialExamSession và Class khi có con IsLocked = true (chưa load vào ChangeTracker)")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneWayLockInterceptor_BlocksCascadeDeleteOfShiftSessionAndClassWhenLockedChildrenExist(bool useAsync)
    {
        var dbName = $"swarm-cascade-{useAsync}-{Guid.NewGuid():N}";
        Guid lockedSessionId;
        Guid lockedShiftId;
        Guid lockedClassId;
        Guid unlockedShiftId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@cas.test", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv@cas.test", FullName = "SV", StudentCode = "SE90201", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };

            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "Locked Session", ExamDate = new(2026, 11, 10) };
            var lockedShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Locked Shift", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
            var unlockedShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Unlocked Shift", RoomLab = "L2", StartTime = DateTime.UtcNow.AddHours(1), EndTime = DateTime.UtcNow.AddHours(2), Status = "scheduled" };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = lecturer.Id };
            var lockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = lockedShift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };

            var cls = new Class { Id = Guid.NewGuid(), Code = "SE1701", Name = "SE1701", JoinCode = "J1701", CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id, IsActive = true };
            var lockedInClass = new InClassExamShift { Id = Guid.NewGuid(), ClassId = cls.Id, LecturerId = lecturer.Id, ShiftName = "Locked MF05", TotpSecretKey = "SECRET123456", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "FINALIZED", IsLocked = true };

            seed.AddRange(lecturer, student, semester, course, session, lockedShift, unlockedShift, cand, lockedTicket, cls, lockedInClass);
            await seed.SaveChangesAsync();

            lockedSessionId = session.Id;
            lockedShiftId = lockedShift.Id;
            lockedClassId = cls.Id;
            unlockedShiftId = unlockedShift.Id;
        }

        // 1. Xóa RealExamSessionShift chưa load StudentExamTickets -> bị chặn OneWayLockException
        await using (var ctx1 = CreateDb(dbName, withOneWayLock: true))
        {
            var shift = await ctx1.RealExamSessionShifts.SingleAsync(s => s.Id == lockedShiftId);
            ctx1.ChangeTracker.Entries<StudentExamTicket>().Should().BeEmpty();
            ctx1.RealExamSessionShifts.Remove(shift);
            await AssertOneWayLockThrownAsync(ctx1, useAsync);
        }

        // 2. Xóa OfficialExamSession chưa load shifts/tickets -> bị chặn OneWayLockException
        await using (var ctx2 = CreateDb(dbName, withOneWayLock: true))
        {
            var session = await ctx2.OfficialExamSessions.SingleAsync(s => s.Id == lockedSessionId);
            ctx2.RealExamSessionShifts.Local.Should().BeEmpty();
            ctx2.OfficialExamSessions.Remove(session);
            await AssertOneWayLockThrownAsync(ctx2, useAsync);
        }

        // 3. Xóa Class chưa load InClassExamShifts -> bị chặn OneWayLockException
        await using (var ctx3 = CreateDb(dbName, withOneWayLock: true))
        {
            var cls = await ctx3.Classes.SingleAsync(c => c.Id == lockedClassId);
            ctx3.InClassExamShifts.Local.Should().BeEmpty();
            ctx3.Classes.Remove(cls);
            await AssertOneWayLockThrownAsync(ctx3, useAsync);
        }

        // 4. Xóa RealExamSessionShift KHÔNG có vé khóa vẫn được phép
        await using (var ctx4 = CreateDb(dbName, withOneWayLock: true))
        {
            var shift = await ctx4.RealExamSessionShifts.SingleAsync(s => s.Id == unlockedShiftId);
            ctx4.RealExamSessionShifts.Remove(shift);
            await SaveAsyncOrSync(ctx4, useAsync);
        }

        await using var verify = CreateDb(dbName, withOneWayLock: false);
        (await verify.RealExamSessionShifts.AnyAsync(s => s.Id == unlockedShiftId)).Should().BeFalse();
        (await verify.RealExamSessionShifts.AnyAsync(s => s.Id == lockedShiftId)).Should().BeTrue();
    }

    [Theory(DisplayName = "SWARM-DB-06: OneWayLockInterceptor chặn Added/Modified/Deleted ExamAntiCheatLog trên vé đã khóa IsLocked = true")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneWayLockInterceptor_BlocksExamAntiCheatLogMutationsOnLockedTicket(bool useAsync)
    {
        var dbName = $"swarm-anticheat-lock-{useAsync}-{Guid.NewGuid():N}";
        Guid ticketId;
        Guid shiftId;
        Guid studentId;
        Guid existingLogId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var student = new User { Id = Guid.NewGuid(), Email = "sv@ac.test", FullName = "SV", StudentCode = "SE90301", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "AC Session", ExamDate = new(2026, 11, 10) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };
            var log = new ExamAntiCheatLog { Id = Guid.NewGuid(), TicketId = ticket.Id, ShiftId = shift.Id, StudentId = student.Id, EventType = AntiCheatEventType.WindowBlur, Severity = AntiCheatSeverity.Low, Details = "Original" };

            seed.AddRange(student, semester, course, session, shift, cand, ticket, log);
            await seed.SaveChangesAsync();

            ticketId = ticket.Id;
            shiftId = shift.Id;
            studentId = student.Id;
            existingLogId = log.Id;
        }

        // Added
        await using (var ctxAdd = CreateDb(dbName, withOneWayLock: true))
        {
            ctxAdd.ExamAntiCheatLogs.Add(new ExamAntiCheatLog
            {
                Id = Guid.NewGuid(),
                TicketId = ticketId,
                ShiftId = shiftId,
                StudentId = studentId,
                EventType = AntiCheatEventType.TabSwitch,
                Severity = AntiCheatSeverity.Medium,
                Details = "Forged post-lock event"
            });
            await AssertOneWayLockThrownAsync(ctxAdd, useAsync);
        }

        // Modified
        await using (var ctxMod = CreateDb(dbName, withOneWayLock: true))
        {
            var log = await ctxMod.ExamAntiCheatLogs.SingleAsync(l => l.Id == existingLogId);
            log.Details = "Tampered details";
            await AssertOneWayLockThrownAsync(ctxMod, useAsync);
        }

        // Deleted
        await using (var ctxDel = CreateDb(dbName, withOneWayLock: true))
        {
            var log = await ctxDel.ExamAntiCheatLogs.SingleAsync(l => l.Id == existingLogId);
            ctxDel.ExamAntiCheatLogs.Remove(log);
            await AssertOneWayLockThrownAsync(ctxDel, useAsync);
        }
    }

    [Theory(DisplayName = "SWARM-DB-07: OneWayLockInterceptor chỉ whitelist AuditedScore & LecturerComment trên LecturerAuditDetail khi duyệt phúc khảo và đối chiếu DB cho StudentAcknowledgementStatus")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneWayLockInterceptor_WhitelistsAuditDetailColumnsDuringAppeal_AndCrossChecksDbForAcknowledgementStub(bool useAsync)
    {
        var dbName = $"swarm-detail-ack-{useAsync}-{Guid.NewGuid():N}";
        Guid ticketId;
        Guid appealedTicketId;
        Guid auditDetailId;
        Guid appealId;
        Guid otherCriterionId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@da.test", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
            var student1 = new User { Id = Guid.NewGuid(), Email = "sv1@da.test", FullName = "SV1", StudentCode = "SE90401", Role = UserRole.Student, IsActive = true };
            var student2 = new User { Id = Guid.NewGuid(), Email = "sv2@da.test", FullName = "SV2", StudentCode = "SE90402", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
            var crit1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 };
            var crit2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "DA Session", ExamDate = new(2026, 11, 10) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
            var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student1.Id };
            var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student2.Id };
            var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, CandidateId = cand1.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, StudentAcknowledgementStatus = "PENDING" };
            var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, CandidateId = cand2.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, IsLocked = true, StudentAcknowledgementStatus = "APPEALED" };
            var audit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket1.Id, LecturerId = lecturer.Id, OriginalAiScore = 6.0m, AuditedScore = 6.0m, OverrideReason = "Init", IsLocked = true };
            var detail = new LecturerAuditDetail { Id = Guid.NewGuid(), AuditId = audit.Id, CriterionId = crit1.Id, AiScore = 3.0m, AuditedScore = 3.0m, LecturerComment = "Init note" };
            var appeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket1.Id, StudentId = student1.Id, SessionId = session.Id, Reason = "Xin chấm lại", Status = AppealStatus.RegradedByLecturer, Decision = AppealStatus.Pending, OriginalScore = 6.0m, ProposedScore = 8.0m };

            seed.AddRange(lecturer, student1, student2, semester, course, rubric, crit1, crit2, session, shift, cand1, cand2, ticket1, ticket2, audit, detail, appeal);
            await seed.SaveChangesAsync();

            ticketId = ticket1.Id;
            appealedTicketId = ticket2.Id;
            auditDetailId = detail.Id;
            appealId = appeal.Id;
            otherCriterionId = crit2.Id;
        }

        // 1. Trong lúc duyệt phúc khảo, sửa AiScore trên LecturerAuditDetail -> BỊ CHẶN OneWayLockException
        await using (var ctxBadAi = CreateDb(dbName, withOneWayLock: true))
        {
            var appeal = await ctxBadAi.AppealRequests.SingleAsync(a => a.Id == appealId);
            appeal.Decision = AppealStatus.Approved;
            appeal.Status = AppealStatus.Approved;
            var detail = await ctxBadAi.LecturerAuditDetails.SingleAsync(d => d.Id == auditDetailId);
            detail.AiScore = 4.5m;
            await AssertOneWayLockThrownAsync(ctxBadAi, useAsync);
        }

        // 2. Trong lúc duyệt phúc khảo, sửa CriterionId trên LecturerAuditDetail -> BỊ CHẶN OneWayLockException
        await using (var ctxBadCrit = CreateDb(dbName, withOneWayLock: true))
        {
            var appeal = await ctxBadCrit.AppealRequests.SingleAsync(a => a.Id == appealId);
            appeal.Decision = AppealStatus.Approved;
            appeal.Status = AppealStatus.Approved;
            var detail = await ctxBadCrit.LecturerAuditDetails.SingleAsync(d => d.Id == auditDetailId);
            detail.CriterionId = otherCriterionId;
            await AssertOneWayLockThrownAsync(ctxBadCrit, useAsync);
        }

        // 3. Trong lúc duyệt phúc khảo, chỉ sửa AuditedScore + LecturerComment -> ĐƯỢC PHÉP
        await using (var ctxGood = CreateDb(dbName, withOneWayLock: true))
        {
            var appeal = await ctxGood.AppealRequests.SingleAsync(a => a.Id == appealId);
            appeal.Decision = AppealStatus.Approved;
            appeal.Status = AppealStatus.Approved;
            var detail = await ctxGood.LecturerAuditDetails.SingleAsync(d => d.Id == auditDetailId);
            detail.AuditedScore = 4.5m;
            detail.LecturerComment = "Đã chấm lại phúc khảo";
            await SaveAsyncOrSync(ctxGood, useAsync);
        }

        // 4. Detached stub giả OriginalValue = PENDING -> ACKNOWLEDGED trên vé DB đang là APPEALED -> BỊ CHẶN OneWayLockException
        await using (var ctxStub = CreateDb(dbName, withOneWayLock: true))
        {
            var stub = new StudentExamTicket
            {
                Id = appealedTicketId,
                IsLocked = true,
                StudentAcknowledgementStatus = "PENDING"
            };
            ctxStub.StudentExamTickets.Attach(stub);
            stub.StudentAcknowledgementStatus = "ACKNOWLEDGED";
            await AssertOneWayLockThrownAsync(ctxStub, useAsync);
        }

        // 5. Chuyển hợp lệ PENDING -> ACKNOWLEDGED trên vé thật đang PENDING -> ĐƯỢC PHÉP
        await using (var ctxAck = CreateDb(dbName, withOneWayLock: true))
        {
            var ticket = await ctxAck.StudentExamTickets.SingleAsync(t => t.Id == ticketId);
            ticket.StudentAcknowledgementStatus = "ACKNOWLEDGED";
            await SaveAsyncOrSync(ctxAck, useAsync);
        }
    }

    // =========================================================================
    // 3. Create / UpdateOfficialExamSession (#6 🟡 #2 & #7 🟡 #3)
    // =========================================================================

    [Fact(DisplayName = "SWARM-DB-08: CreateOfficialExamSession và UpdateOfficialExamSession bắt buộc StructureKind == OFFICIAL, chặn gắn khung MOCK")]
    public async Task CreateAndUpdateOfficialExamSession_RejectMockExamStructure()
    {
        await using var db = CreateDb(withOneWayLock: false);
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@st.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = today.AddDays(-60), EndDate = today.AddDays(60), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
        var mockStructure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "Mock Struct", StructureKind = ExamStructureKind.Mock, TotalQuestions = 5, DurationMinutes = 30, IsActive = true };
        var officialStructure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "Official Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 20, IsActive = true };

        db.AddRange(officer, semester, course, mockStructure, officialStructure);
        await db.SaveChangesAsync();

        var createHandler = new CreateOfficialExamSessionCommandHandler(db, new CreateOfficialExamSessionCommandValidator());
        var createWithMock = await createHandler.Handle(new CreateOfficialExamSessionCommand(
            officer.Id, course.Id, mockStructure.Id, "FE Mock Reject", today.AddDays(15),
            false, OfficialExamRules.DefaultFollowUpQuestions, ExamInputMode.VoiceOnly, 60, OfficialExamAttemptType.FinalExam, semester.Id), default);
        createWithMock.IsSuccess.Should().BeFalse();
        createWithMock.Error.Should().Be(OfficialExamErrors.StructureNotFound);

        var createWithOfficial = await createHandler.Handle(new CreateOfficialExamSessionCommand(
            officer.Id, course.Id, officialStructure.Id, "FE Official Valid", today.AddDays(15),
            false, OfficialExamRules.DefaultFollowUpQuestions, ExamInputMode.VoiceOnly, 60, OfficialExamAttemptType.FinalExam, semester.Id), default);
        createWithOfficial.IsSuccess.Should().BeTrue(createWithOfficial.Error);

        var updateHandler = new UpdateOfficialExamSessionCommandHandler(db);
        var updateWithMock = await updateHandler.Handle(new UpdateOfficialExamSessionCommand(
            officer.Id, officer.Role, createWithOfficial.Value.Id, mockStructure.Id, "Try Mock",
            today.AddDays(16), ExamInputMode.VoiceOnly, 60), default);
        updateWithMock.IsSuccess.Should().BeFalse();
        updateWithMock.Error.Should().Contain(OfficialExamErrors.StructureNotFound);
    }

    // =========================================================================
    // 4. ImportExamRosterHandlers (#6 🔴 #1 & #7 🟡 #6)
    // =========================================================================

    [Fact(DisplayName = "SWARM-DB-09: ImportExamRoster chặn ca đã IsExamPublished hoặc in_progress có thời lượng ngắn hơn SessionSet.Structure.DurationMinutes")]
    public async Task ImportExamRoster_RejectsPublishedOrInProgressShiftShorterThanBlueprintDuration()
    {
        await using var db = CreateDb(withOneWayLock: false);
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@imp.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@imp.test", FullName = "SV", StudentCode = "SE99101", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "45m BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 45, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "Import Duration", ExamDate = new(2026, 11, 20) };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "IMP-45M", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shortPublishedShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca ngắn 20p đã công bố",
            RoomLab = "L-201",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(15), // 20 phút < 45 phút Blueprint
            Status = "in_progress",
            IsExamPublished = true,
            MaxSeats = 24
        };

        db.AddRange(officer, student, semester, course, structure, session, examSet, sessionSet, shortPublishedShift);
        await db.SaveChangesAsync();

        var rows = new[] { new BulkExamTicketImportRow(2, "SE99101", 1, "10.0.0.1") };

        var preview = await new PreviewExamRosterImportQueryHandler(db)
            .Handle(new PreviewExamRosterImportQuery(officer.Id, shortPublishedShift.Id, rows), default);
        preview.IsSuccess.Should().BeFalse();
        preview.Error.Should().StartWith("CONFLICT:");

        var commit = await new CommitExamRosterImportCommandHandler(db)
            .Handle(new CommitExamRosterImportCommand(officer.Id, shortPublishedShift.Id, rows), default);
        commit.IsSuccess.Should().BeFalse();
        commit.Error.Should().StartWith("CONFLICT:");
        (await db.StudentExamTickets.CountAsync()).Should().Be(0);
    }

    // =========================================================================
    // 5. DevelopmentDataSeeder Paper Copies (#6 🔴 #5b) & ExamStructureSlot (#6 🟡 #6)
    // =========================================================================

    [Fact(DisplayName = "SWARM-DB-10: DevelopmentDataSeeder tạo bản sao IsPaperCopy = true riêng cho từng đề PRN231-SET01..SET04 và giữ OriginQuestionId = null")]
    public async Task DevelopmentDataSeeder_Prn231SetsUseDedicatedPaperCopiesAndValidRubrics()
    {
        await using var db = CreateDb(withOneWayLock: true);
        await DevelopmentDataSeeder.SeedAsync(db);

        var prnSets = await db.ExamSets
            .AsNoTracking()
            .Include(s => s.ExamSetQuestions)
                .ThenInclude(sq => sq.ExamQuestion)
                    .ThenInclude(q => q.Rubric)
                        .ThenInclude(r => r.Criteria)
            .Where(s => s.CourseId == DevelopmentDataSeeder.CoursePrn231Id && s.IsActive && !s.IsSampleSet)
            .ToListAsync();

        prnSets.Should().HaveCount(4);
        var allPaperQuestionIds = new HashSet<Guid>();
        foreach (var set in prnSets)
        {
            set.Status.Should().Be(ExamSetStatus.Official);
            set.ExamSetQuestions.Should().HaveCount(2);
            foreach (var link in set.ExamSetQuestions)
            {
                link.StructureSlotId.Should().NotBeNull();
                link.SourceQuestionId.Should().NotBeNull();
                link.ExamQuestionId.Should().NotBe(link.SourceQuestionId!.Value);
                link.ExamQuestion.IsPaperCopy.Should().BeTrue("mọi câu trong bộ đề PRN231-SET01..04 bắt buộc là Paper Copy");
                link.ExamQuestion.OriginQuestionId.Should().BeNull("ix_exam_questions_origin_question_id là UNIQUE; nguồn lưu tại SourceQuestionId");
                link.ExamQuestion.Rubric.Criteria.Sum(c => c.MaxScore).Should().Be(10.00m);
                allPaperQuestionIds.Add(link.ExamQuestionId).Should().BeTrue("mỗi bộ đề phải có bản sao ExamQuestion độc lập");
            }
        }

        // Kiểm chứng TicketHoangId & TicketMaiId submissions trỏ đúng Paper Copy của bộ đề tương ứng
        var hoangSub = await db.ExamQuestionSubmissions.AsNoTracking()
            .FirstAsync(s => s.TicketId == DevelopmentDataSeeder.TicketHoangId);
        var set01PaperIds = prnSets.Single(s => s.SetCode == "PRN231-SET01")
            .ExamSetQuestions.Select(sq => sq.ExamQuestionId).ToHashSet();
        set01PaperIds.Should().Contain(hoangSub.ExamQuestionId);
    }

    [Fact(DisplayName = "SWARM-DB-11: ExamStructureSlot tự xóa TranscriptBufferSeconds về null khi gán InputMode = VoiceOnly và giữ 60s cho VoiceWithTranscriptEdit")]
    public void ExamStructureSlot_VoiceOnlyClearsDefaultTranscriptBufferSeconds()
    {
        var defaultSlot = new ExamStructureSlot();
        defaultSlot.InputMode.Should().Be(ExamInputMode.VoiceWithTranscriptEdit);
        defaultSlot.TranscriptBufferSeconds.Should().Be(60);

        var voiceOnlySlot = new ExamStructureSlot { InputMode = ExamInputMode.VoiceOnly };
        voiceOnlySlot.InputMode.Should().Be(ExamInputMode.VoiceOnly);
        voiceOnlySlot.TranscriptBufferSeconds.Should().BeNull("tránh vi phạm ck_exam_structure_slots_buffer trên PostgreSQL 16");

        var explicitInvalidSlot = new ExamStructureSlot { InputMode = ExamInputMode.VoiceOnly, TranscriptBufferSeconds = 45 };
        explicitInvalidSlot.TranscriptBufferSeconds.Should().Be(45);
    }

    // =========================================================================
    // 6. MF-04 v4.1 Persistence Guards (OneWayLock + ExamPaperProtection v4.1)
    // =========================================================================

    [Theory(DisplayName = "SWARM-DB-12: OneWayLockInterceptor chặn Added/Modified/Deleted TicketSlotState (cả Sync/Async & detached stub) trên vé đã khóa")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneWayLockInterceptor_BlocksTicketSlotStateMutationsOnLockedTicket(bool useAsync)
    {
        var dbName = $"swarm-slot-state-lock-{useAsync}-{Guid.NewGuid():N}";
        Guid lockedTicketId;
        Guid unlockedTicketId;
        Guid lockedSectionStateId;
        Guid slot1Id;
        Guid slot2Id;
        Guid existingSlotStateId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@v4lock.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var student1 = new User { Id = Guid.NewGuid(), Email = "sv1@v4lock.test", FullName = "SV1", StudentCode = "SE91001", Role = UserRole.Student, IsActive = true };
            var student2 = new User { Id = Guid.NewGuid(), Email = "sv2@v4lock.test", FullName = "SV2", StudentCode = "SE91002", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN", SemesterId = semester.Id, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "STD", Name = "Standard", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "PEN v4", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 2, DurationMinutes = 20, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 20, HasStrictSlotTimers = true };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 5.00m, DurationSeconds = 600 };
            var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, MaxPoints = 5.00m, DurationSeconds = 600 };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "PEN FE", ExamDate = new(2026, 11, 15) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
            var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student1.Id };
            var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student2.Id };
            var lockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, CandidateId = cand1.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };
            var unlockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, CandidateId = cand2.Id, SeatNumber = 2, Status = ExamTicketStatus.InProgress, IsLocked = false };
            var sectionState = new TicketSectionState { Id = Guid.NewGuid(), TicketId = lockedTicket.Id, SectionId = section.Id, SectionOrderIndex = 1, Status = TicketSectionStatus.Completed, AllocatedSeconds = 1200, StartedAt = DateTime.UtcNow.AddHours(-2), DeadlineUtc = DateTime.UtcNow.AddHours(-1), CompletedAt = DateTime.UtcNow.AddHours(-1), CompletionReason = SectionCompletionReason.ExamSubmitted };
            var slotState = new TicketSlotState { Id = Guid.NewGuid(), TicketId = lockedTicket.Id, SectionStateId = sectionState.Id, SlotId = slot1.Id, SlotOrderInSection = 1, Status = TicketSlotStatus.Completed, AllocatedSeconds = 600, StartedAt = DateTime.UtcNow.AddHours(-2), DeadlineUtc = DateTime.UtcNow.AddHours(-1), CompletedAt = DateTime.UtcNow.AddHours(-1), CompletionReason = SlotCompletionReason.ExamSubmitted };

            seed.AddRange(head, student1, student2, semester, course, qType, structure, section, slot1, slot2, session, shift, cand1, cand2, lockedTicket, unlockedTicket, sectionState, slotState);
            await seed.SaveChangesAsync();

            lockedTicketId = lockedTicket.Id;
            unlockedTicketId = unlockedTicket.Id;
            lockedSectionStateId = sectionState.Id;
            slot1Id = slot1.Id;
            slot2Id = slot2.Id;
            existingSlotStateId = slotState.Id;
        }

        // Added on locked ticket -> OneWayLockException
        await using (var ctxAdd = CreateDb(dbName, withOneWayLock: true))
        {
            ctxAdd.TicketSlotStates.Add(new TicketSlotState
            {
                Id = Guid.NewGuid(),
                TicketId = lockedTicketId,
                SectionStateId = lockedSectionStateId,
                SlotId = slot2Id,
                SlotOrderInSection = 2,
                Status = TicketSlotStatus.NotStarted,
                AllocatedSeconds = 600
            });
            await AssertOneWayLockThrownAsync(ctxAdd, useAsync);
        }

        // Modified on locked ticket -> OneWayLockException
        await using (var ctxMod = CreateDb(dbName, withOneWayLock: true))
        {
            var state = await ctxMod.TicketSlotStates.SingleAsync(s => s.Id == existingSlotStateId);
            state.AudioPlayCount = 1;
            await AssertOneWayLockThrownAsync(ctxMod, useAsync);
        }

        // Deleted via detached stub spoofing unlocked TicketId -> still blocked by persisted TicketId lookup
        await using (var ctxDel = CreateDb(dbName, withOneWayLock: true))
        {
            var stub = new TicketSlotState { Id = existingSlotStateId, TicketId = unlockedTicketId, SectionStateId = lockedSectionStateId, SlotId = slot1Id };
            ctxDel.TicketSlotStates.Attach(stub);
            ctxDel.TicketSlotStates.Remove(stub);
            await AssertOneWayLockThrownAsync(ctxDel, useAsync);
        }
    }

    [Fact(DisplayName = "SWARM-DB-13: ExamPaperProtection bảo vệ bất biến ExamQuestionItem của PaperCopy nhưng cho phép tạo đồng thời & soft-retire không còn link")]
    public async Task ExamPaperProtection_ProtectsExamQuestionItemsOfPaperCopies()
    {
        var dbName = $"swarm-paper-items-{Guid.NewGuid():N}";
        Guid linkedPaperId;
        Guid linkedItemId;
        Guid orphanPaperId;
        Guid orphanItemId;
        Guid bankQuestionId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@v4items.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN", SemesterId = semester.Id, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "MULTI", Name = "Stimulus Multi", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "PEN-01", Status = ExamSetStatus.Official, IsActive = true };

            var linkedPaper = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Linked Paper", Content = "Passage", SampleAnswer = new string('A', 60), IsPaperCopy = true };
            var linkedItem = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = linkedPaper.Id, OrderIndex = 1, PromptText = "Sub Q1", InternalWeight = 1.00m };
            var link = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = set.Id, ExamQuestionId = linkedPaper.Id, OrderIndex = 1 };

            var orphanPaper = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Orphan Paper", Content = "Passage 2", SampleAnswer = new string('B', 60), IsPaperCopy = true };
            var orphanItem = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = orphanPaper.Id, OrderIndex = 1, PromptText = "Orphan Sub Q1", InternalWeight = 1.00m };

            var bankQuestion = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Bank Q", Content = "Bank Passage", SampleAnswer = new string('C', 60), IsPaperCopy = false };

            // Creating PaperCopy + its ExamQuestionItems in the same SaveChanges MUST succeed
            seed.AddRange(head, semester, course, qType, rubric, structure, set, linkedPaper, linkedItem, link, orphanPaper, orphanItem, bankQuestion);
            await seed.SaveChangesAsync();

            linkedPaperId = linkedPaper.Id;
            linkedItemId = linkedItem.Id;
            orphanPaperId = orphanPaper.Id;
            orphanItemId = orphanItem.Id;
            bankQuestionId = bankQuestion.Id;
        }

        // 1. Add item to existing PaperCopy -> blocked
        await using (var ctxAdd = CreateDb(dbName, withOneWayLock: false))
        {
            ctxAdd.ExamQuestionItems.Add(new ExamQuestionItem
            {
                Id = Guid.NewGuid(),
                ExamQuestionId = linkedPaperId,
                OrderIndex = 2,
                PromptText = "Injected Sub Q2",
                InternalWeight = 1.00m
            });
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxAdd.SaveChangesAsync());
        }

        // 2. Modify item of existing PaperCopy -> blocked
        await using (var ctxMod = CreateDb(dbName, withOneWayLock: false))
        {
            var item = await ctxMod.ExamQuestionItems.SingleAsync(i => i.Id == linkedItemId);
            item.PromptText = "Tampered prompt";
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxMod.SaveChangesAsync());
        }

        // 3. Delete item of existing PaperCopy -> blocked
        await using (var ctxDel = CreateDb(dbName, withOneWayLock: false))
        {
            var item = await ctxDel.ExamQuestionItems.SingleAsync(i => i.Id == linkedItemId);
            ctxDel.ExamQuestionItems.Remove(item);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxDel.SaveChangesAsync());
        }

        // 4. Mutate item of bank question (IsPaperCopy = false) -> allowed
        await using (var ctxBank = CreateDb(dbName, withOneWayLock: false))
        {
            ctxBank.ExamQuestionItems.Add(new ExamQuestionItem
            {
                Id = Guid.NewGuid(),
                ExamQuestionId = bankQuestionId,
                OrderIndex = 1,
                PromptText = "Bank Sub Q1",
                InternalWeight = 1.00m
            });
            await ctxBank.SaveChangesAsync();
        }

        // 5. Soft-retire unlinked PaperCopy together with removing its item -> allowed
        await using (var ctxRetire = CreateDb(dbName, withOneWayLock: false))
        {
            var orphan = await ctxRetire.ExamQuestions.SingleAsync(q => q.Id == orphanPaperId);
            var item = await ctxRetire.ExamQuestionItems.SingleAsync(i => i.Id == orphanItemId);
            orphan.IsActive = false;
            orphan.IsDeleted = true;
            ctxRetire.ExamQuestionItems.Remove(item);
            await ctxRetire.SaveChangesAsync();
        }
    }

    [Fact(DisplayName = "SWARM-DB-14: IsOfficialBlueprintReferencedAsync chặn sửa Khung đề khi chỉ đang bị TicketSlotState tham chiếu")]
    public async Task ExamPaperProtection_BlocksBlueprintReferencedOnlyByTicketSlotState()
    {
        var dbName = $"swarm-bp-slot-ref-{Guid.NewGuid():N}";
        Guid sectionId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@slotref.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv@slotref.test", FullName = "SV", StudentCode = "SE91100", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN", SemesterId = semester.Id, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "STD", Name = "Standard", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP SlotRef", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 15 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10.00m };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "S", ExamDate = new(2026, 11, 20) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow, EndTime = DateTime.UtcNow.AddHours(1) };
            var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id };
            var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress };
            var slotState = new TicketSlotState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionStateId = Guid.NewGuid(), SlotId = slot.Id, SlotOrderInSection = 1, Status = TicketSlotStatus.NotStarted };

            seed.AddRange(head, student, semester, course, qType, structure, section, slot, session, shift, cand, ticket, slotState);
            await seed.SaveChangesAsync();

            sectionId = section.Id;
        }

        await using var ctx = CreateDb(dbName, withOneWayLock: false);
        var sec = await ctx.ExamStructureSections.SingleAsync(s => s.Id == sectionId);
        sec.Title = "Mutated";
        await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
    }

    [Fact(DisplayName = "SWARM-DB-15: ExamPaperProtection kiểm định cứng strict timers, DAG, ma trận archetype <-> grading_mode, min<=max và Composite FK #10/#12")]
    public async Task ExamPaperProtection_EnforcesMf04V4BlueprintInvariantsAndCrossTableParity()
    {
        static (OralExamDbContext Db, User Head, Semester Semester, Course Course, CourseQuestionType QtMulti, CourseQuestionType QtWrite, CourseQuestionType QtRepro) CreateSeededV4Db()
        {
            var ctx = CreateDb(withOneWayLock: false);
            var h = new User { Id = Guid.NewGuid(), Email = $"head-{Guid.NewGuid():N}@v4val.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var sem = new Semester { Id = Guid.NewGuid(), Code = $"FA{Guid.NewGuid():N}"[..8], Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var c = new Course { Id = Guid.NewGuid(), Code = $"P{Guid.NewGuid():N}"[..8], Name = "PEN", SemesterId = sem.Id, IsActive = true };
            var qm = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = c.Id, Code = "MULTI", Name = "Multi", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 1, IsActive = true, CreatedBy = h.Id };
            var qw = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = c.Id, Code = "WRITE", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 2, IsActive = true, CreatedBy = h.Id };
            var qr = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = c.Id, Code = "REPRO", Name = "Repro", ArchetypeCode = QuestionArchetype.OralReproduction, DisplayOrder = 3, IsActive = true, CreatedBy = h.Id };
            ctx.AddRange(h, sem, c, qm, qw, qr);
            ctx.SaveChanges();
            return (ctx, h, sem, c, qm, qw, qr);
        }

        // 1. Valid multi-archetype v4.1 blueprint (Strict Timers + CarryOver + Writing + DAG Reproduction) -> PASS
        {
            var (db, head, _, course, qtMulti, qtWrite, qtRepro) = CreateSeededV4Db();
            await using var _ = db;
            var validStruct = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Valid v4", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 3, DurationMinutes = 30, IsActive = true };
            var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = validStruct.Id, OrderIndex = 1, Title = "Part 1-3", DurationMinutes = 30, HasStrictSlotTimers = true, AllowSlotCarryOver = true };
            var s1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec1.Id, StructureId = validStruct.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qtMulti.Id, MaxPoints = 3.00m, DurationSeconds = 600, MinSubItems = 2, MaxSubItems = 5, GradingMode = SlotGradingMode.TranscriptRubric, MaxAudioPlays = 2, AllowNotepad = true };
            var s2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec1.Id, StructureId = validStruct.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qtWrite.Id, MaxPoints = 4.00m, DurationSeconds = 900, GradingMode = SlotGradingMode.TextRubric, HasFollowUp = false, MaxFollowUpQuestions = 0 };
            var s3 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec1.Id, StructureId = validStruct.Id, SlotOrderInSection = 3, GlobalOrderIndex = 3, QuestionTypeId = qtRepro.Id, MaxPoints = 3.00m, DurationSeconds = 300, GradingMode = SlotGradingMode.CrossBlockCheck, ContextSourceSlotId = s2.Id };
            db.AddRange(validStruct, sec1, s1, s2, s3);
            await db.SaveChangesAsync();
        }

        // 2. AllowSlotCarryOver = true khi HasStrictSlotTimers = false -> FAIL
        {
            var (badCarry, head, _, course, _, _, _) = CreateSeededV4Db();
            await using var _ = badCarry;
            var st = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BadCarry", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 10, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = st.Id, OrderIndex = 1, Title = "S1", DurationMinutes = 10, HasStrictSlotTimers = false, AllowSlotCarryOver = true };
            badCarry.AddRange(st, sec);
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => badCarry.SaveChangesAsync());
            ex.Message.Should().Contain("SLOT_CARRY_OVER_REQUIRES_STRICT_TIMERS");
        }

        // 3. SUM(duration_seconds) > duration_minutes * 60 -> FAIL
        {
            var (badSum, head, _, course, _, qtWrite, _) = CreateSeededV4Db();
            await using var _ = badSum;
            var st = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BadSum", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 2, DurationMinutes = 10, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = st.Id, OrderIndex = 1, Title = "S1", DurationMinutes = 10, HasStrictSlotTimers = true };
            var a = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = st.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qtWrite.Id, MaxPoints = 5.00m, DurationSeconds = 400, GradingMode = SlotGradingMode.TextRubric };
            var b = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = st.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qtWrite.Id, MaxPoints = 5.00m, DurationSeconds = 300, GradingMode = SlotGradingMode.TextRubric };
            badSum.AddRange(st, sec, a, b);
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => badSum.SaveChangesAsync());
            ex.Message.Should().Contain("SLOT_TIMER_EXCEEDS_SECTION_DURATION");
        }

        // 4. DAG backward ref (source.GlobalOrderIndex >= current.GlobalOrderIndex) -> FAIL
        {
            var (badDag, head, _, course, _, qtWrite, qtRepro) = CreateSeededV4Db();
            await using var _ = badDag;
            var st = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BadDag", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 2, DurationMinutes = 20, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = st.Id, OrderIndex = 1, Title = "S1", DurationMinutes = 20 };
            var a = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = st.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qtRepro.Id, MaxPoints = 5.00m, GradingMode = SlotGradingMode.CrossBlockCheck };
            var b = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = st.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = qtWrite.Id, MaxPoints = 5.00m, GradingMode = SlotGradingMode.TextRubric };
            a.ContextSourceSlotId = b.Id; // trỏ tới Slot đứng sau (2 > 1)
            badDag.AddRange(st, sec, a, b);
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => badDag.SaveChangesAsync());
            ex.Message.Should().Contain("SLOT_DAG_CYCLE_OR_BACKWARD_REF");
        }

        // 5. Archetype <-> GradingMode mismatch (TEXT_WRITING với TRANSCRIPT_RUBRIC) -> FAIL
        {
            var (badMatrix, head, _, course, _, qtWrite, _) = CreateSeededV4Db();
            await using var _ = badMatrix;
            var st = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BadMatrix", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = st.Id, OrderIndex = 1, Title = "S1", DurationMinutes = 15 };
            var a = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = st.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qtWrite.Id, MaxPoints = 10.00m, GradingMode = SlotGradingMode.TranscriptRubric };
            badMatrix.AddRange(st, sec, a);
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => badMatrix.SaveChangesAsync());
            ex.Message.Should().Contain("ARCHETYPE_GRADING_MODE_MISMATCH");
        }

        // 6. min_sub_items > max_sub_items -> FAIL
        {
            var (badCorridor, head, _, course, qtMulti, _, _) = CreateSeededV4Db();
            await using var _ = badCorridor;
            var st = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BadCorridor", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 15, IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = st.Id, OrderIndex = 1, Title = "S1", DurationMinutes = 15 };
            var a = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = st.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qtMulti.Id, MaxPoints = 10.00m, MinSubItems = 5, MaxSubItems = 2 };
            badCorridor.AddRange(st, sec, a);
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => badCorridor.SaveChangesAsync());
            ex.Message.Should().Contain("INVALID_SUB_ITEMS_CORRIDOR");
        }

        // 7. Composite FK #10 parity trên InMemory: QuestionItemId khác ExamQuestionId -> FAIL
        {
            var (badSubItem, head, _, course, qtMulti, _, _) = CreateSeededV4Db();
            await using var _ = badSubItem;
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
            var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qtMulti.Id, RubricId = rubric.Id, Title = "Q1", Content = "C1", SampleAnswer = new string('A', 60) };
            var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qtMulti.Id, RubricId = rubric.Id, Title = "Q2", Content = "C2", SampleAnswer = new string('B', 60) };
            var itemOfQ2 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = q2.Id, OrderIndex = 1, PromptText = "Sub of Q2", InternalWeight = 1.00m };
            badSubItem.AddRange(rubric, q1, q2, itemOfQ2);
            await badSubItem.SaveChangesAsync();

            badSubItem.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = Guid.NewGuid(),
                ExamQuestionId = q1.Id,
                QuestionItemId = itemOfQ2.Id,
                GradingStatus = "pending"
            });
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => badSubItem.SaveChangesAsync());
            ex.Message.Should().Contain("CROSS_QUESTION_SUBMISSION_ITEM");
        }
    }

    [Fact(DisplayName = "SWARM-DB-16: ExamPaperProtection khóa persistence CourseQuestionType (cấm xóa/đổi ArchetypeCode cả tracked & detached stub khi đang tham chiếu, vẫn cho đổi Name/IsActive)")]
    public async Task ExamPaperProtection_ProtectsReferencedCourseQuestionTypeArchetypeAndDelete()
    {
        var dbName = $"swarm-qt-lock-{Guid.NewGuid():N}";
        Guid courseId;
        Guid headId;
        Guid typeUsedByQuestionId;
        Guid typeUsedBySlotId;
        Guid unusedTypeId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@qtlock.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "PEN", SemesterId = semester.Id, IsActive = true };
            var qtByQuestion = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "Q_ONLY", Name = "Used By Q", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var qtBySlot = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "S_ONLY", Name = "Used By Slot", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
            var qtUnused = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "UNUSED", Name = "Unused", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 3, IsActive = true, CreatedBy = head.Id };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
            var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qtByQuestion.Id, RubricId = rubric.Id, Title = "Q1", Content = "Content", SampleAnswer = new string('A', 60) };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qtBySlot.Id, MaxPoints = 10.00m, GradingMode = SlotGradingMode.TextRubric };

            seed.AddRange(head, semester, course, qtByQuestion, qtBySlot, qtUnused, rubric, question, structure, section, slot);
            await seed.SaveChangesAsync();

            courseId = course.Id;
            headId = head.Id;
            typeUsedByQuestionId = qtByQuestion.Id;
            typeUsedBySlotId = qtBySlot.Id;
            unusedTypeId = qtUnused.Id;
        }

        // 1. Tracked: đổi ArchetypeCode khi đang bị ExamQuestion tham chiếu -> OneWayLockException
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var qt = await ctx.CourseQuestionTypes.SingleAsync(x => x.Id == typeUsedByQuestionId);
            qt.ArchetypeCode = QuestionArchetype.TextWriting;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        // 2. Detached stub: đổi ArchetypeCode khi đang bị ExamStructureSlot tham chiếu -> OneWayLockException
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            ctx.CourseQuestionTypes.Update(new CourseQuestionType
            {
                Id = typeUsedBySlotId,
                CourseId = courseId,
                Name = "Used By Slot",
                ArchetypeCode = QuestionArchetype.OralStandard,
                DisplayOrder = 2,
                IsActive = true,
                CreatedBy = headId
            });
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        // 3. Detached stub: xóa CourseQuestionType đang được ExamQuestion tham chiếu -> OneWayLockException
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new CourseQuestionType { Id = typeUsedByQuestionId, CourseId = courseId, Name = "Stub" };
            ctx.CourseQuestionTypes.Attach(stub);
            ctx.CourseQuestionTypes.Remove(stub);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        // 4. Sửa Name/IsActive (giữ nguyên ArchetypeCode & CourseId) trên loại đang tham chiếu -> hợp lệ
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var qt = await ctx.CourseQuestionTypes.SingleAsync(x => x.Id == typeUsedByQuestionId);
            qt.Name = "Used By Q (Renamed)";
            qt.IsActive = false;
            await ctx.SaveChangesAsync();
        }

        // 5. Đổi ArchetypeCode rồi xóa loại CHƯA bị tham chiếu -> hợp lệ
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var qt = await ctx.CourseQuestionTypes.SingleAsync(x => x.Id == unusedTypeId);
            qt.ArchetypeCode = QuestionArchetype.AiRoleplay;
            await ctx.SaveChangesAsync();

            ctx.CourseQuestionTypes.Remove(qt);
            await ctx.SaveChangesAsync();
        }
    }

    [Fact(DisplayName = "SWARM-DB-17: ExamPaperProtection chống bypass bằng detached stub trên toàn bộ Rules 0, 1, 2, 3, 4, 5")]
    public async Task ExamPaperProtection_BlocksDetachedStubBypassAcrossRules0To5()
    {
        var dbName = $"swarm-detached-stubs-{Guid.NewGuid():N}";
        Guid courseId;
        Guid headId;
        Guid auditId;
        Guid paperCopyId;
        Guid paperRubricId;
        Guid paperCritId;
        Guid officialStructId;
        Guid officialSecId;
        Guid officialSlotId;
        Guid officialSetId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@stub.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "STD", Name = "Standard", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Paper R", TotalMaxScore = 10.00m, IsActive = true };
            var crit1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "C1", MaxScore = 6.00m, Weight = 0.60m, OrderIndex = 1 };
            var crit2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "C2", MaxScore = 4.00m, Weight = 0.40m, OrderIndex = 2 };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Official BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10.00m };
            var paperCopy = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Paper Q", Content = "Content", SampleAnswer = new string('P', 60), IsPaperCopy = true, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var officialSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "OFF-STUB-01", Status = ExamSetStatus.Official, IsSampleSet = false, IsActive = true };
            var link = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = officialSet.Id, StructureSlotId = slot.Id, ExamQuestionId = paperCopy.Id, OrderIndex = 1 };
            var audit = new AuditLog { Id = Guid.NewGuid(), UserId = head.Id, EntityName = "ExamSet", EntityId = officialSet.Id, Action = "APPROVED", NewValues = "{}" };

            seed.AddRange(head, semester, course, qType, rubric, crit1, crit2, structure, section, slot, paperCopy, officialSet, link, audit);
            await seed.SaveChangesAsync();

            courseId = course.Id;
            headId = head.Id;
            auditId = audit.Id;
            paperCopyId = paperCopy.Id;
            paperRubricId = rubric.Id;
            paperCritId = crit1.Id;
            officialStructId = structure.Id;
            officialSecId = section.Id;
            officialSlotId = slot.Id;
            officialSetId = officialSet.Id;
        }

        // Rule 0: Detached stub giả mạo EntityName != "ExamSet" trên AuditLog
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new AuditLog { Id = auditId, EntityName = "OtherEntity", Action = "SPOOF" };
            ctx.AuditLogs.Attach(stub);
            ctx.AuditLogs.Remove(stub);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        // Rule 1: Detached stub giả mạo IsPaperCopy = false trên Paper Copy (cả Update lẫn Remove)
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            ctx.ExamQuestions.Update(new ExamQuestion
            {
                Id = paperCopyId,
                CourseId = courseId,
                RubricId = paperRubricId,
                Title = "Tampered",
                Content = "Tampered",
                SampleAnswer = new string('X', 60),
                IsPaperCopy = false
            });
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new ExamQuestion { Id = paperCopyId, IsPaperCopy = false };
            ctx.ExamQuestions.Attach(stub);
            ctx.ExamQuestions.Remove(stub);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        // Rule 2: Detached stub giả mạo RubricId khác trên RubricCriterion gắn Paper Copy
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new RubricCriterion { Id = paperCritId, RubricId = Guid.NewGuid(), CriterionName = "Fake", MaxScore = 1m };
            ctx.RubricCriteria.Attach(stub);
            ctx.RubricCriteria.Remove(stub);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        // Rule 3: Detached stub giả mạo StructureKind = MOCK trên Khung đề OFFICIAL (Remove & Update)
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new ExamStructure { Id = officialStructId, StructureKind = ExamStructureKind.Mock, Name = "Fake" };
            ctx.ExamStructures.Attach(stub);
            ctx.ExamStructures.Remove(stub);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            ctx.ExamStructures.Update(new ExamStructure
            {
                Id = officialStructId,
                CourseId = courseId,
                CreatedBy = headId,
                Name = "Downgraded to Mock",
                StructureKind = ExamStructureKind.Mock,
                Version = 1,
                DurationMinutes = 20,
                IsActive = true
            });
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        // Rule 4: Detached stub giả mạo StructureId = Guid.Empty trên Slot & Section thuộc Khung đề đã tham chiếu
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new ExamStructureSlot { Id = officialSlotId, StructureId = Guid.Empty, SectionId = Guid.Empty };
            ctx.ExamStructureSlots.Attach(stub);
            ctx.ExamStructureSlots.Remove(stub);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            ctx.ExamStructureSections.Update(new ExamStructureSection
            {
                Id = officialSecId,
                StructureId = Guid.Empty,
                OrderIndex = 1,
                Title = "Spoofed Section",
                DurationMinutes = 20
            });
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        // Rule 5: Detached stub giả mạo IsSampleSet = true khi Remove & Status = DRAFT khi Update trên ExamSet OFFICIAL
        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new ExamSet { Id = officialSetId, IsSampleSet = true, SetCode = "OFF-STUB-01" };
            ctx.ExamSets.Attach(stub);
            ctx.ExamSets.Remove(stub);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }

        await using (var ctx = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new ExamSet { Id = officialSetId, Status = ExamSetStatus.Draft, IsSampleSet = false, SetCode = "OFF-STUB-01" };
            ctx.ExamSets.Attach(stub);
            ctx.Entry(stub).Property(s => s.Status).IsModified = true;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctx.SaveChangesAsync());
        }
    }

    [Theory(DisplayName = "SWARM-DB-18: OneWayLockInterceptor chặn detached-stub AppealRequest/LecturerAudit/Submission giả mạo và whitelist follow-up con cùng (TicketId, ExamQuestionId, QuestionItemId) khi duyệt phúc khảo")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneWayLockInterceptor_BlocksDetachedStubAppealBypass_AndWhitelistsMatchingChildFollowUpSync(bool useAsync)
    {
        var dbName = $"swarm-appeal-stub-{useAsync}-{Guid.NewGuid():N}";
        Guid ticket1Id;
        Guid ticket2Id;
        Guid audit1Id;
        Guid audit2Id;
        Guid mainSub1Id;
        Guid followUpSub1Id;
        Guid otherQuestionFollowUpId;
        Guid sub2Id;
        Guid realRegradedAppeal1Id;
        Guid pendingAppeal2Id;
        Guid examQuestion1Id;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@apstub.test", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
            var student1 = new User { Id = Guid.NewGuid(), Email = "sv1@apstub.test", FullName = "SV1", StudentCode = "SE92101", Role = UserRole.Student, IsActive = true };
            var student2 = new User { Id = Guid.NewGuid(), Email = "sv2@apstub.test", FullName = "SV2", StudentCode = "SE92102", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "Appeal Stub Session", ExamDate = new(2026, 11, 15) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
            var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student1.Id };
            var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student2.Id };

            var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, CandidateId = cand1.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };
            var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, CandidateId = cand2.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, IsLocked = true };

            var q1Id = Guid.NewGuid();
            var q2Id = Guid.NewGuid();
            var sharedItemId = Guid.NewGuid();

            var mainSub1 = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket1.Id,
                ExamQuestionId = q1Id,
                QuestionItemId = sharedItemId,
                IsFollowUp = false,
                FollowUpIndex = 0,
                AiScore = 6.0m,
                FinalScore = 6.0m,
                GradingStatus = "audited"
            };
            var followUpSub1 = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket1.Id,
                ExamQuestionId = q1Id,
                QuestionItemId = sharedItemId,
                IsFollowUp = true,
                ParentSubmissionId = mainSub1.Id,
                FollowUpIndex = 1,
                AiScore = 5.0m,
                FinalScore = 5.0m,
                GradingStatus = "audited"
            };
            var otherQuestionFollowUp = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket1.Id,
                ExamQuestionId = q2Id,
                QuestionItemId = null,
                IsFollowUp = true,
                FollowUpIndex = 1,
                AiScore = 6.0m,
                FinalScore = 6.0m,
                GradingStatus = "audited"
            };
            var sub2 = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket2.Id,
                ExamQuestionId = q1Id,
                IsFollowUp = false,
                AiScore = 5.0m,
                FinalScore = 5.0m,
                GradingStatus = "audited"
            };

            var audit1 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket1.Id, LecturerId = lecturer.Id, OriginalAiScore = 6.0m, AuditedScore = 6.0m, OverrideReason = "Init 1", IsLocked = true };
            var audit2 = new LecturerAudit { Id = Guid.NewGuid(), TicketId = ticket2.Id, LecturerId = lecturer.Id, OriginalAiScore = 5.0m, AuditedScore = 5.0m, OverrideReason = "Init 2", IsLocked = true };

            var appeal1 = new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket1.Id,
                StudentId = student1.Id,
                SessionId = session.Id,
                SubmissionId = mainSub1.Id,
                Reason = "Phúc khảo câu 1",
                Status = AppealStatus.RegradedByLecturer,
                Decision = AppealStatus.Pending,
                OriginalScore = 6.0m,
                ProposedScore = 8.5m
            };
            var pendingAppeal2 = new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket2.Id,
                StudentId = student2.Id,
                SessionId = session.Id,
                SubmissionId = sub2.Id,
                Reason = "Chưa chấm lại",
                Status = AppealStatus.SubmittedToExamOffice,
                Decision = AppealStatus.Pending,
                OriginalScore = 5.0m,
                ProposedScore = null
            };

            seed.AddRange(lecturer, student1, student2, semester, course, session, shift, cand1, cand2,
                ticket1, ticket2, mainSub1, followUpSub1, otherQuestionFollowUp, sub2, audit1, audit2, appeal1, pendingAppeal2);
            await seed.SaveChangesAsync();

            ticket1Id = ticket1.Id;
            ticket2Id = ticket2.Id;
            audit1Id = audit1.Id;
            audit2Id = audit2.Id;
            mainSub1Id = mainSub1.Id;
            followUpSub1Id = followUpSub1.Id;
            otherQuestionFollowUpId = otherQuestionFollowUp.Id;
            sub2Id = sub2.Id;
            realRegradedAppeal1Id = appeal1.Id;
            pendingAppeal2Id = pendingAppeal2.Id;
            examQuestion1Id = q1Id;
        }

        // 1. Detached fake AppealRequest stub (ID không tồn tại trong DB) cố sửa audit2 -> BỊ CHẶN OneWayLockException
        await using (var ctxFakeAppeal = CreateDb(dbName, withOneWayLock: true))
        {
            var fakeAppeal = new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket2Id,
                SubmissionId = null,
                Status = AppealStatus.RegradedByLecturer,
                Decision = AppealStatus.Pending,
                ProposedScore = 9.5m
            };
            ctxFakeAppeal.AppealRequests.Attach(fakeAppeal);
            fakeAppeal.Decision = AppealStatus.Approved;
            fakeAppeal.Status = AppealStatus.Approved;

            var audit2 = await ctxFakeAppeal.LecturerAudits.SingleAsync(a => a.Id == audit2Id);
            audit2.AuditedScore = 9.5m;
            await AssertOneWayLockThrownAsync(ctxFakeAppeal, useAsync);
        }

        // 2. Detached AppealRequest stub trỏ tới pendingAppeal2 (DB đang SUBMITTED_TO_EXAM_OFFICE) giả OriginalValue = REGRADED_BY_LECTURER -> BỊ CHẶN
        await using (var ctxSpoofStatus = CreateDb(dbName, withOneWayLock: true))
        {
            var spoofAppeal = new AppealRequest
            {
                Id = pendingAppeal2Id,
                TicketId = ticket2Id,
                SubmissionId = sub2Id,
                Status = AppealStatus.RegradedByLecturer,
                Decision = AppealStatus.Pending,
                ProposedScore = 9.5m
            };
            ctxSpoofStatus.AppealRequests.Attach(spoofAppeal);
            spoofAppeal.Decision = AppealStatus.Approved;
            spoofAppeal.Status = AppealStatus.Approved;

            var sub2 = await ctxSpoofStatus.ExamQuestionSubmissions.SingleAsync(s => s.Id == sub2Id);
            sub2.FinalScore = 9.5m;
            await AssertOneWayLockThrownAsync(ctxSpoofStatus, useAsync);
        }

        // 3. Cross-ticket LecturerAudit detached stub: mượn đơn appeal1 hợp lệ của ticket1 để sửa audit2 của ticket2 -> BỊ CHẶN
        await using (var ctxCrossAudit = CreateDb(dbName, withOneWayLock: true))
        {
            var appeal1 = await ctxCrossAudit.AppealRequests.SingleAsync(a => a.Id == realRegradedAppeal1Id);
            appeal1.Decision = AppealStatus.Approved;
            appeal1.Status = AppealStatus.Approved;

            var spoofAudit2 = new LecturerAudit
            {
                Id = audit2Id,
                TicketId = ticket1Id,
                IsLocked = true,
                AuditedScore = 5.0m
            };
            ctxCrossAudit.LecturerAudits.Attach(spoofAudit2);
            spoofAudit2.AuditedScore = 8.5m;
            await AssertOneWayLockThrownAsync(ctxCrossAudit, useAsync);
        }

        // 4. Follow-up của CÂU KHÁC (q2 != q1) trên cùng ticket1 trong lúc duyệt appeal1 -> BỊ CHẶN
        await using (var ctxWrongFollowUp = CreateDb(dbName, withOneWayLock: true))
        {
            var appeal1 = await ctxWrongFollowUp.AppealRequests.SingleAsync(a => a.Id == realRegradedAppeal1Id);
            appeal1.Decision = AppealStatus.Approved;
            appeal1.Status = AppealStatus.Approved;

            var wrongFollowUp = await ctxWrongFollowUp.ExamQuestionSubmissions.SingleAsync(s => s.Id == otherQuestionFollowUpId);
            wrongFollowUp.FinalScore = 8.5m;
            wrongFollowUp.GradingStatus = "audited";
            await AssertOneWayLockThrownAsync(ctxWrongFollowUp, useAsync);
        }

        // 5. Hợp lệ (Lane 5 coordination): duyệt appeal1 thật trên mainSub1 + đồng bộ followUpSub1 cùng (TicketId, ExamQuestionId, QuestionItemId) + cập nhật audit1 -> ĐƯỢC PHÉP
        await using (var ctxValid = CreateDb(dbName, withOneWayLock: true))
        {
            var appeal1 = await ctxValid.AppealRequests.SingleAsync(a => a.Id == realRegradedAppeal1Id);
            appeal1.Decision = AppealStatus.Approved;
            appeal1.Status = AppealStatus.Approved;

            var mainSub1 = await ctxValid.ExamQuestionSubmissions.SingleAsync(s => s.Id == mainSub1Id);
            var followUpSub1 = await ctxValid.ExamQuestionSubmissions.SingleAsync(s => s.Id == followUpSub1Id);
            var audit1 = await ctxValid.LecturerAudits.SingleAsync(a => a.Id == audit1Id);

            mainSub1.ExamQuestionId.Should().Be(examQuestion1Id);
            mainSub1.FinalScore = 8.5m;
            mainSub1.GradingStatus = "audited";
            followUpSub1.FinalScore = 8.5m;
            followUpSub1.GradingStatus = "audited";
            audit1.AuditedScore = 8.5m;

            await SaveAsyncOrSync(ctxValid, useAsync);
        }

        await using var verify = CreateDb(dbName, withOneWayLock: false);
        (await verify.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == mainSub1Id)).FinalScore.Should().Be(8.5m);
        (await verify.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == followUpSub1Id)).FinalScore.Should().Be(8.5m);
        (await verify.LecturerAudits.AsNoTracking().SingleAsync(a => a.Id == audit2Id)).AuditedScore.Should().Be(5.0m);
    }

    [Fact(DisplayName = "SWARM-DB-19: ExamPaperProtection không báo lỗi giả khi partial-attach thuộc tính hợp lệ và khóa Rule 1 không cho hạ cấp PaperCopy đã APPROVED")]
    public async Task ExamPaperProtection_AllowsValidPartialAttach_AndLocksApprovedPaperCopyApprovalFields()
    {
        var dbName = $"swarm-partial-attach-{Guid.NewGuid():N}";
        Guid qtId;
        Guid unrefStructId;
        Guid unrefSecId;
        Guid officialSetId;
        Guid approvedPaperCopyId;

        await using (var seed = CreateDb(dbName, withOneWayLock: false))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@pa.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };
            var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WR", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10.00m, IsActive = true };
            var unrefStruct = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Unref BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
            var unrefSec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = unrefStruct.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 20 };
            var unrefSlot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = unrefSec.Id, StructureId = unrefStruct.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, MaxPoints = 10.00m, GradingMode = SlotGradingMode.TextRubric };

            var refStruct = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Ref BP", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = unrefStruct.Id, TotalQuestions = 1, DurationMinutes = 20, IsActive = false };
            var paperCopy = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qt.Id, RubricId = rubric.Id, Title = "Approved Paper Q", Content = "Content", SampleAnswer = new string('A', 60), IsPaperCopy = true, ApprovalStatus = ApprovalStatus.Approved, ApprovedBy = head.Id, ApprovedAt = DateTime.UtcNow, IsActive = true };
            var officialSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = refStruct.Id, CreatedBy = head.Id, SetCode = "OFF-PA-01", Status = ExamSetStatus.Official, IsSampleSet = false, IsActive = true };
            var link = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = officialSet.Id, ExamQuestionId = paperCopy.Id, OrderIndex = 1 };

            seed.AddRange(head, semester, course, qt, rubric, unrefStruct, unrefSec, unrefSlot, refStruct, paperCopy, officialSet, link);
            await seed.SaveChangesAsync();

            qtId = qt.Id;
            unrefStructId = unrefStruct.Id;
            unrefSecId = unrefSec.Id;
            officialSetId = officialSet.Id;
            approvedPaperCopyId = paperCopy.Id;
        }

        // 1. Partial-attach CourseQuestionType chỉ đổi Name (ArchetypeCode để mặc định OralStandard != TextWriting nhưng không IsModified) -> HỢP LỆ
        await using (var ctxQt = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new CourseQuestionType { Id = qtId, Name = "Writing (Partial Rename)" };
            ctxQt.CourseQuestionTypes.Attach(stub);
            ctxQt.Entry(stub).Property(x => x.Name).IsModified = true;
            await ctxQt.SaveChangesAsync();
        }

        // 2. Partial-attach ExamStructure OFFICIAL chưa tham chiếu chỉ đổi Name (StructureKind mặc định MOCK không IsModified) -> HỢP LỆ
        await using (var ctxStruct = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new ExamStructure { Id = unrefStructId, Name = "Unref BP (Partial Rename)" };
            ctxStruct.ExamStructures.Attach(stub);
            ctxStruct.Entry(stub).Property(x => x.Name).IsModified = true;
            await ctxStruct.SaveChangesAsync();
        }

        // 3. Partial-attach ExamStructureSection chưa tham chiếu chỉ đổi Title (StructureId = Guid.Empty không IsModified) -> HỢP LỆ
        await using (var ctxSec = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new ExamStructureSection { Id = unrefSecId, Title = "Part 1 (Partial Rename)" };
            ctxSec.ExamStructureSections.Attach(stub);
            ctxSec.Entry(stub).Property(x => x.Title).IsModified = true;
            await ctxSec.SaveChangesAsync();
        }

        // 4. Partial-attach ExamSet OFFICIAL chỉ đổi ReviewNotes (Status mặc định DRAFT & CourseId = Guid.Empty không IsModified) -> HỢP LỆ
        await using (var ctxSet = CreateDb(dbName, withOneWayLock: false))
        {
            var stub = new ExamSet { Id = officialSetId, ReviewNotes = "Ghi chú hậu kiểm" };
            ctxSet.ExamSets.Attach(stub);
            ctxSet.Entry(stub).Property(x => x.ReviewNotes).IsModified = true;
            await ctxSet.SaveChangesAsync();
        }

        // 5. Rule 1: Cấm hạ cấp ApprovalStatus hoặc ghi đè ApprovedBy sau khi PaperCopy đã APPROVED -> BỊ CHẶN OneWayLockException
        await using (var ctxDowngrade = CreateDb(dbName, withOneWayLock: false))
        {
            var paper = await ctxDowngrade.ExamQuestions.SingleAsync(q => q.Id == approvedPaperCopyId);
            paper.ApprovalStatus = ApprovalStatus.Draft;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxDowngrade.SaveChangesAsync());
        }

        await using (var ctxOverwriteApprover = CreateDb(dbName, withOneWayLock: false))
        {
            var paper = await ctxOverwriteApprover.ExamQuestions.SingleAsync(q => q.Id == approvedPaperCopyId);
            paper.ApprovedBy = Guid.NewGuid();
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxOverwriteApprover.SaveChangesAsync());
        }
    }

    [Theory(DisplayName = "SWARM-DB-PA-01: OneWayLockInterceptor chặn Added/Modified/Deleted (kể cả detached stub) trên PronunciationAssessment khi vé đã is_locked = true")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneWayLock_BlocksPronunciationAssessmentMutationsOnLockedTicket(bool useAsync)
    {
        var dbName = $"swarm-owl-pa-{useAsync}-{Guid.NewGuid():N}";
        Guid lockedSubId;
        Guid unlockedSubId;
        Guid existingPaId;

        await using (var seed = CreateDb(dbName, withOneWayLock: true))
        {
            var head = new User { Id = Guid.NewGuid(), Email = "head@pa.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var student1 = new User { Id = Guid.NewGuid(), Email = "sv1@pa.test", FullName = "SV1", StudentCode = "SE181001", Role = UserRole.Student, IsActive = true };
            var student2 = new User { Id = Guid.NewGuid(), Email = "sv2@pa.test", FullName = "SV2", StudentCode = "SE181002", Role = UserRole.Student, IsActive = true };
            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "ENT403", SemesterId = semester.Id, IsActive = true };
            var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "CLOZE", Name = "Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
            var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "Read", SampleAnswer = new string('A', 60), IsPaperCopy = true, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "S", ExamDate = new(2026, 12, 17) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "P1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
            var lockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student1.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted, IsLocked = false };
            var unlockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student2.Id, SeatNumber = 2, Status = ExamTicketStatus.Submitted, IsLocked = false };
            var lockedSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = lockedTicket.Id, ExamQuestionId = question.Id, GradingStatus = "graded" };
            var unlockedSub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = unlockedTicket.Id, ExamQuestionId = question.Id, GradingStatus = "graded" };
            var existingPa = new PronunciationAssessment
            {
                Id = Guid.NewGuid(),
                ExamSubmissionId = lockedSub.Id,
                Provider = "azure_speech",
                AssessmentMode = "SCRIPTED",
                Locale = "en-US",
                AccuracyScore = 85m,
                FluencyScore = 84m,
                PronunciationScore = 84.5m
            };

            seed.AddRange(head, student1, student2, semester, course, qType, rubric, question, session, shift, lockedTicket, unlockedTicket, lockedSub, unlockedSub, existingPa);
            await SaveAsyncOrSync(seed, useAsync);

            // Lock ticket 1 via One-Way Lock
            lockedTicket.Status = ExamTicketStatus.Published;
            lockedTicket.IsLocked = true;
            await SaveAsyncOrSync(seed, useAsync);

            lockedSubId = lockedSub.Id;
            unlockedSubId = unlockedSub.Id;
            existingPaId = existingPa.Id;
        }

        // 0. Unlocked ticket allows Adding PronunciationAssessment
        await using (var ctxUnlocked = CreateDb(dbName, withOneWayLock: true))
        {
            ctxUnlocked.PronunciationAssessments.Add(new PronunciationAssessment
            {
                Id = Guid.NewGuid(),
                ExamSubmissionId = unlockedSubId,
                AccuracyScore = 80m,
                FluencyScore = 80m,
                PronunciationScore = 80m
            });
            await SaveAsyncOrSync(ctxUnlocked, useAsync);
        }

        // 1. Added PronunciationAssessment targeting locked ticket submission -> blocked
        await using (var ctxAdd = CreateDb(dbName, withOneWayLock: true))
        {
            ctxAdd.PronunciationAssessments.Add(new PronunciationAssessment
            {
                Id = Guid.NewGuid(),
                ExamSubmissionId = lockedSubId,
                AccuracyScore = 95m,
                FluencyScore = 95m,
                PronunciationScore = 95m
            });
            await AssertOneWayLockThrownAsync(ctxAdd, useAsync);
        }

        // 2. Tracked Modified on locked ticket's PronunciationAssessment -> blocked
        await using (var ctxMod = CreateDb(dbName, withOneWayLock: true))
        {
            var pa = await ctxMod.PronunciationAssessments.SingleAsync(x => x.Id == existingPaId);
            pa.PronunciationScore = 99m;
            await AssertOneWayLockThrownAsync(ctxMod, useAsync);
        }

        // 3. Tracked Deleted on locked ticket's PronunciationAssessment -> blocked
        await using (var ctxDel = CreateDb(dbName, withOneWayLock: true))
        {
            var pa = await ctxDel.PronunciationAssessments.SingleAsync(x => x.Id == existingPaId);
            ctxDel.PronunciationAssessments.Remove(pa);
            await AssertOneWayLockThrownAsync(ctxDel, useAsync);
        }

        // 4. Detached stub Remove (ExamSubmissionId = Guid.Empty) targeting locked row -> blocked via DB lookup
        await using (var ctxDetachedDel = CreateDb(dbName, withOneWayLock: true))
        {
            ctxDetachedDel.PronunciationAssessments.Remove(new PronunciationAssessment { Id = existingPaId });
            await AssertOneWayLockThrownAsync(ctxDetachedDel, useAsync);
        }

        // 5. Detached stub Update attempting to reparent ExamSubmissionId to unlocked submission -> blocked
        await using (var ctxDetachedUpd = CreateDb(dbName, withOneWayLock: true))
        {
            var stub = new PronunciationAssessment
            {
                Id = existingPaId,
                ExamSubmissionId = unlockedSubId,
                PronunciationScore = 100m
            };
            ctxDetachedUpd.PronunciationAssessments.Update(stub);
            await AssertOneWayLockThrownAsync(ctxDetachedUpd, useAsync);
        }
    }

    [Fact(DisplayName = "SWARM-DB-CLO-02: ExamSetInlineQuestionHelper miễn CloId cho môn Tiếng Anh (ENT*/ENG*) khi có 0 CLO active, vẫn bắt buộc với môn SE")]
    public async Task CreateExamSet_InlineManualQuestion_ExemptsCloIdForEnglishCourseWithZeroActiveClos()
    {
        await using var db = CreateDb(withOneWayLock: false);
        var head = new User { Id = Guid.NewGuid(), Email = "head@entclo.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@entclo.test", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };

        var entCourse = new Course { Id = Guid.NewGuid(), Code = "ENT601", Name = "English 6", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var seCourse = new Course { Id = Guid.NewGuid(), Code = "PRN999", Name = "PRN", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };

        var entQt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var seQt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = seCourse.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };

        var entRubric = new Rubric
        {
            Id = Guid.NewGuid(), CourseId = entCourse.Id, Name = "ENT R", TotalMaxScore = 10m, IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 }
            ]
        };
        var seRubric = new Rubric
        {
            Id = Guid.NewGuid(), CourseId = seCourse.Id, Name = "SE R", TotalMaxScore = 10m, IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 }
            ]
        };

        var entStruct = new ExamStructure { Id = Guid.NewGuid(), CourseId = entCourse.Id, CreatedBy = head.Id, Name = "ENT BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 10, IsActive = true };
        var entSec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = entStruct.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10 };
        var entSlot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = entStruct.Id, SectionId = entSec.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = entQt.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m };

        var seStruct = new ExamStructure { Id = Guid.NewGuid(), CourseId = seCourse.Id, CreatedBy = head.Id, Name = "SE BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 10, IsActive = true };
        var seSec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = seStruct.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10 };
        var seSlot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = seStruct.Id, SectionId = seSec.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = seQt.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m };

        db.AddRange(
            head, lecturer, semester, entCourse, seCourse, entQt, seQt, entRubric, seRubric,
            entStruct, entSec, entSlot, seStruct, seSec, seSlot,
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = entCourse.Id, LecturerUserId = lecturer.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = seCourse.Id, LecturerUserId = lecturer.Id, IsActive = true });
        await db.SaveChangesAsync();

        var handler = new CreateExamSetCommandHandler(db);

        // 1. ENT course with 0 active CLOs allows CloId = null
        var entRes = await handler.Handle(new CreateExamSetCommand(
            entStruct.Id, entCourse.Id, null, "ENT601-INLINE-01", [], lecturer.Id, UserRole.Lecturer, false,
            [
                new CreateInlineExamQuestionDto
                {
                    StructureSlotId = entSlot.Id,
                    Title = "ENT Inline No CLO",
                    Content = "Describe your daily commute and give two reasons why you prefer it.",
                    SampleAnswer = "I commute by bus every morning because it is affordable, reliable, and allows me to review notes before class.",
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = null,
                    QuestionTypeId = entQt.Id,
                    RubricId = entRubric.Id
                }
            ]), default);
        entRes.IsSuccess.Should().BeTrue(entRes.Error);

        // 2. SE course with 0 active CLOs still rejects CloId = null
        var seRes = await handler.Handle(new CreateExamSetCommand(
            seStruct.Id, seCourse.Id, null, "PRN999-INLINE-01", [], lecturer.Id, UserRole.Lecturer, false,
            [
                new CreateInlineExamQuestionDto
                {
                    StructureSlotId = seSlot.Id,
                    Title = "SE Inline No CLO",
                    Content = "Explain dependency injection lifetimes in ASP.NET Core.",
                    SampleAnswer = "ASP.NET Core provides Transient, Scoped, and Singleton lifetimes to manage service instances safely per request or process.",
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = null,
                    QuestionTypeId = seQt.Id,
                    RubricId = seRubric.Id
                }
            ]), default);
        seRes.IsSuccess.Should().BeFalse();
        seRes.Error.Should().Contain("CLO");
    }

    [Fact(DisplayName = "SWARM-DB-UPLOAD-03: CreateQuestionAudioUploadAuthorization không gọi DeleteObjectAsync (tránh TOCTOU) và re-check Section/Slot trong lock")]
    public async Task CreateQuestionAudioUploadAuthorization_NeverDeletesObjectAndRechecksLockState()
    {
        await using var db = CreateDb(withOneWayLock: false);
        var nowUtc = new DateTime(2026, 12, 17, 9, 0, 0, DateTimeKind.Utc);
        var head = new User { Id = Guid.NewGuid(), Email = "head@up.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@up.test", FullName = "SV", StudentCode = "SE181099", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "ENT403", SemesterId = semester.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 20, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 20 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10m };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "Speak", SampleAnswer = new string('A', 60), IsPaperCopy = true, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "UP-01", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = head.Id };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "S", ExamDate = new(2026, 12, 17), Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = head.Id, HandedOverAt = nowUtc.AddHours(-1) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = nowUtc.AddMinutes(-5), EndTime = nowUtc.AddMinutes(30), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        const string deviceId = "BYOD-UPLOAD-OUTSIDE-01";
        const string sessionToken = "kiosk-token-upload-outside-01";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SessionSetId = sessionSet.Id, SeatNumber = 1,
            Status = ExamTicketStatus.InProgress, ExamStartedAt = nowUtc.AddMinutes(-1), ExamDeadlineUtc = nowUtc.AddMinutes(19),
            DeviceId = deviceId, DeviceLockedAt = nowUtc.AddMinutes(-1), DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken)
        };
        var secState = new TicketSectionState
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, SectionId = section.Id, SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress, AllocatedSeconds = 1200, StartedAt = nowUtc.AddMinutes(-1), DeadlineUtc = nowUtc.AddMinutes(19)
        };

        db.AddRange(head, student, semester, course, qType, rubric, structure, section, slot, question, examSet, session, sessionSet, shift, ticket, secState,
            new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 });
        await db.SaveChangesAsync();

        // MockBehavior.Strict với 0 setup cho DeleteObjectAsync -> chứng minh handler tuyệt đối KHÔNG gọi DeleteObjectAsync
        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(s => s.CreatePresignedUploadUrlAsync(It.IsAny<string>(), "audio/webm", It.IsAny<TimeSpan>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, string ct, TimeSpan ttl, string? _, CancellationToken _) =>
                new StoragePresignedUploadResult($"https://r2.test/put/{key}", key, nowUtc.Add(ttl), new Dictionary<string, string> { ["Content-Type"] = ct }));

        var handler = new CreateQuestionAudioUploadAuthorizationCommandHandler(db, storage.Object);
        var res = await handler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(student.Id, ticket.Id, question.Id, 0, null, deviceId, sessionToken, nowUtc, null),
            default);

        res.IsSuccess.Should().BeTrue(res.Error);
        storage.Verify(s => s.DeleteObjectAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
        (await db.AuditLogs.CountAsync(a => a.Action == CreateQuestionAudioUploadAuthorizationCommandHandler.QuestionAudioUploadAuthorizedAction && a.EntityId == ticket.Id))
            .Should().Be(1);

        // Khi section đã đóng (COMPLETED), handler từ chối với SECTION_LOCKED và không ghi thêm fencing AuditLog
        secState.Status = TicketSectionStatus.Completed;
        secState.CompletedAt = nowUtc;
        await db.SaveChangesAsync();

        var lockedRes = await handler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(student.Id, ticket.Id, question.Id, 0, null, deviceId, sessionToken, nowUtc.AddSeconds(1), null),
            default);
        lockedRes.IsSuccess.Should().BeFalse();
        lockedRes.Error.Should().Be(OfficialExamErrors.SectionLocked);
        (await db.AuditLogs.CountAsync(a => a.Action == CreateQuestionAudioUploadAuthorizationCommandHandler.QuestionAudioUploadAuthorizedAction && a.EntityId == ticket.Id))
            .Should().Be(1);
    }
}
