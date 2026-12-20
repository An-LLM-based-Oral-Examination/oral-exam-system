using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.CourseQuestionTypes;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.ExamSetBank;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class Mf04V3SchemaAndKioskClockPostgresTests(PostgresFixture fixture)
{
    [Fact]
    public async Task CleanBaselineSchema_Has57Tables_EnforcesCiQuestionTypeUnique_AndPassesFailClosedVerifier()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var context = database.CreateContext();

        await PostgresSchemaReconciler.VerifyOfficialExamSchemaInvariantsAsync(context);

        var conn = context.Database.GetDbConnection();
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT COUNT(*)
            FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_type = 'BASE TABLE'
              AND table_name <> '__EFMigrationsHistory'
            """;
        var tableCount = Convert.ToInt32(await cmd.ExecuteScalarAsync());
        tableCount.Should().Be(57);

        // Verify case-insensitive / trim unique index uq_course_question_types_course_name_ci on PG16
        var academic = await TestData.AcademicAsync(context);
        context.CourseQuestionTypes.Add(new CourseQuestionType
        {
            CourseId = academic.Course.Id,
            Code = "THEORY",
            Name = "Lý thuyết",
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = academic.Lecturer.Id
        });
        await context.SaveChangesAsync();

        context.CourseQuestionTypes.Add(new CourseQuestionType
        {
            CourseId = academic.Course.Id,
            Code = "THEORY2",
            Name = "  LÝ THUYẾT  ",
            DisplayOrder = 2,
            IsActive = true,
            CreatedBy = academic.Lecturer.Id
        });

        var act = async () => await context.SaveChangesAsync();
        var ex = await act.Should().ThrowAsync<DbUpdateException>();
        ex.Which.InnerException.Should().BeOfType<PostgresException>()
            .Which.SqlState.Should().Be("23505");
    }

    [Fact]
    public async Task TicketSectionStates_TwoPhaseTransition_AndFastForward_RespectPartialUniqueIndexAndCheckConstraintOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid studentId;
        Guid ticketId;
        Guid sec1Id;
        Guid sec2Id;
        Guid sec3Id;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            studentId = academic.Student.Id;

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
                Name = "3-Section PG16 Blueprint",
                StructureKind = ExamStructureKind.Official,
                Version = 1,
                TotalQuestions = 3,
                DurationMinutes = 30,
                CreatedBy = academic.Lecturer.Id,
                IsActive = true
            };
            var sec1 = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 10 };
            var sec2 = new ExamStructureSection { Structure = structure, OrderIndex = 2, Title = "Phần 2", DurationMinutes = 10 };
            var sec3 = new ExamStructureSection { Structure = structure, OrderIndex = 3, Title = "Phần 3", DurationMinutes = 10 };
            var slot1 = new ExamStructureSlot { Structure = structure, Section = sec1, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = questionType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Easy, MaxPoints = 3.00m };
            var slot2 = new ExamStructureSlot { Structure = structure, Section = sec2, SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionType = questionType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 4.00m };
            var slot3 = new ExamStructureSlot { Structure = structure, Section = sec3, SlotOrderInSection = 1, GlobalOrderIndex = 3, QuestionType = questionType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Hard, MaxPoints = 3.00m };
            var q1 = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = questionType, Structure = structure, Title = "Q1", Content = "Content 1" };
            var q2 = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = questionType, Structure = structure, Title = "Q2", Content = "Content 2" };
            var q3 = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = questionType, Structure = structure, Title = "Q3", Content = "Content 3" };
            var set = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "PG16-SEC-SET", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "PG16 3-Section Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
            var sessionSet = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set, Structure = structure, SourceType = SessionSetSourceType.NewAuthored, HandedOverBy = academic.Lecturer.Id };
            var cand = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca PG16", RoomLab = "Lab 1", StartTime = DateTime.UtcNow.AddMinutes(-2), EndTime = DateTime.UtcNow.AddMinutes(60), Status = "in_progress", IsExamPublished = true };
            var ticket = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = cand, SessionSet = sessionSet, SeatNumber = 1, Status = ExamTicketStatus.InProgress };

            seed.AddRange(
                questionType, structure, sec1, sec2, sec3, slot1, slot2, slot3, q1, q2, q3, set, session, sessionSet, cand, shift, ticket,
                new ExamSetQuestion { ExamSet = set, ExamQuestion = q1, StructureSlot = slot1, OrderIndex = 1 },
                new ExamSetQuestion { ExamSet = set, ExamQuestion = q2, StructureSlot = slot2, OrderIndex = 2 },
                new ExamSetQuestion { ExamSet = set, ExamQuestion = q3, StructureSlot = slot3, OrderIndex = 3 });
            await seed.SaveChangesAsync();

            ticketId = ticket.Id;
            sec1Id = sec1.Id;
            sec2Id = sec2.Id;
            sec3Id = sec3.Id;
        }

        // 1. Proctor attendance is already recorded. Check-in binds the kiosk; StartExam initializes Section 1.
        await using var ctx1 = database.CreateContext();
        var checkIn = await new CheckInExamTicketCommandHandler(ctx1, new CheckInExamTicketCommandValidator()).Handle(
            new CheckInExamTicketCommand(studentId, ticketId, "127.0.0.1", DateTime.UtcNow, "PG16-DEVICE-00001", "1.0.0"),
            default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;
        var started = await new StartExamTicketCommandHandler(ctx1).Handle(
            new StartExamTicketCommand(studentId, ticketId, DateTime.UtcNow, "PG16-DEVICE-00001", token),
            default);
        started.IsSuccess.Should().BeTrue(started.Error);
        started.Value.ActiveSectionId.Should().Be(sec1Id);

        // 2. Complete Section 1 -> 2-phase SaveChanges transitions sec1 -> COMPLETED and sec2 -> IN_PROGRESS without 23505
        // Luật v4.1: đồng hồ cấp Section cứng tuyệt đối -> carry-over giữa các Section luôn = 0
        await using var ctx2 = database.CreateContext();
        var complete = await new CompleteTicketSectionCommandHandler(ctx2).Handle(
            new CompleteTicketSectionCommand(studentId, ticketId, sec1Id, SectionCompletionReason.ManualNext, true, "PG16-DEVICE-00001", token),
            default);
        complete.IsSuccess.Should().BeTrue(complete.Error);
        complete.Value.ActiveSectionId.Should().Be(sec2Id);
        complete.Value.UnusedSecondsCarriedOver.Should().Be(0);

        // 3. Simulate Section 2 deadline elapsed -> CheckIn fast-forward closes sec2 -> TIMED_OUT and opens sec3 -> IN_PROGRESS on real PG16
        await using (var expireCtx = database.CreateContext())
        {
            var s2 = await expireCtx.TicketSectionStates.SingleAsync(s => s.TicketId == ticketId && s.SectionId == sec2Id);
            s2.DeadlineUtc = DateTime.UtcNow.AddSeconds(-20);
            await expireCtx.SaveChangesAsync();
        }

        await using var ctx3 = database.CreateContext();
        var resumed = await new CheckInExamTicketCommandHandler(ctx3, new CheckInExamTicketCommandValidator()).Handle(
            new CheckInExamTicketCommand(studentId, ticketId, "127.0.0.1", DateTime.UtcNow, "PG16-DEVICE-00001", "1.0.0"),
            default);
        resumed.IsSuccess.Should().BeTrue(resumed.Error);
        resumed.Value.ActiveSectionId.Should().Be(sec3Id);
        resumed.Value.SectionStates!.Single(s => s.SectionId == sec2Id).Status.Should().Be(TicketSectionStatus.TimedOut);
        resumed.Value.SectionStates!.Single(s => s.SectionId == sec3Id).Status.Should().Be(TicketSectionStatus.InProgress);

        // 4. Direct invalid SQL state violating ck_ticket_section_states_machine MUST throw PostgresException 23514
        await using var badCtx = database.CreateContext();
        var invalidMachine = async () => await badCtx.Database.ExecuteSqlRawAsync(
            """
            UPDATE ticket_section_states
            SET unused_seconds_carried_out = 50
            WHERE ticket_id = {0} AND section_id = {1};
            """,
            ticketId, sec2Id);
        var checkEx = await invalidMachine.Should().ThrowAsync<PostgresException>();
        checkEx.Which.SqlState.Should().Be("23514");
    }

    private sealed class CapturingOfficialExamQueue : IOfficialExamGradingQueue
    {
        public ConcurrentBag<OfficialExamGradingTask> Items { get; } = [];
        public int Count => Items.Count;
        public int Capacity => 1000;

        public ValueTask EnqueueAsync(OfficialExamGradingTask task, CancellationToken cancellationToken = default)
        {
            Items.Add(task);
            return ValueTask.CompletedTask;
        }

        public async IAsyncEnumerable<OfficialExamGradingTask> ReadAllAsync(
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            await Task.CompletedTask;
            yield break;
        }
    }

    [Fact]
    public async Task OfficialExamGradingDispatcher_PostgresSkipLocked_ClaimsJobsAtomicallyWithoutDuplicates()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var jobIds = new List<Guid>();

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "T", Name = "Lý thuyết", DisplayOrder = 1, IsActive = true, CreatedBy = academic.Lecturer.Id };
            var structure = new ExamStructure { CourseId = academic.Course.Id, Name = "S1", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 15, CreatedBy = academic.Lecturer.Id, IsActive = true };
            var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "P1", DurationMinutes = 15 };
            var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
            var q = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Structure = structure, Title = "Q1", Content = "Content 1" };
            var set = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "DISP-SET", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "Disp Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
            var ss = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set, Structure = structure, HandedOverBy = academic.Lecturer.Id };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddMinutes(-5), EndTime = DateTime.UtcNow.AddMinutes(55), Status = "in_progress", IsExamPublished = true };

            seed.AddRange(qType, structure, sec, slot, q, set, session, ss, shift);

            for (var i = 0; i < 6; i++)
            {
                var st = new User { Email = $"disp-st-{i}-{Guid.NewGuid():N}@test.local", FullName = $"SV {i}", StudentCode = $"SE{99000 + i}", Role = UserRole.Student, IsActive = true };
                var cand = new OfficialExamCandidate { Session = session, Student = st, ImportedBy = academic.Lecturer.Id };
                var ticket = new StudentExamTicket { Shift = shift, Student = st, Candidate = cand, SeatNumber = i + 1, Status = ExamTicketStatus.Submitted };
                var sub = new ExamQuestionSubmission { Ticket = ticket, ExamQuestion = q, IsFollowUp = false, FollowUpIndex = 0, TranscriptWhisper = "Ans", GradingStatus = "pending" };
                var job = new GradingJob { Submission = sub, Status = "pending", AttemptCount = 0, NextAttemptAt = DateTime.UtcNow.AddSeconds(-5) };
                seed.AddRange(st, cand, ticket, sub, job);
                jobIds.Add(job.Id);
            }

            await seed.SaveChangesAsync();
        }

        var services = new ServiceCollection();
        services.AddScoped(_ => database.CreateContext());
        await using var provider = services.BuildServiceProvider();
        var scopeFactory = provider.GetRequiredService<IServiceScopeFactory>();

        var queue1 = new CapturingOfficialExamQueue();
        var queue2 = new CapturingOfficialExamQueue();
        var disp1 = new OfficialExamGradingDispatcher(scopeFactory, queue1, NullLogger<OfficialExamGradingDispatcher>.Instance);
        var disp2 = new OfficialExamGradingDispatcher(scopeFactory, queue2, NullLogger<OfficialExamGradingDispatcher>.Instance);

        await Task.WhenAll(disp1.DispatchBatchAsync(default), disp2.DispatchBatchAsync(default));

        var allClaimed = queue1.Items.Concat(queue2.Items).ToList();
        allClaimed.Select(x => x.JobId).Should().OnlyHaveUniqueItems();
        allClaimed.Select(x => x.JobId).Should().BeEquivalentTo(jobIds);
        allClaimed.Should().OnlyContain(x => x.ClaimedAttemptCount == 1);

        await using var verifyCtx = database.CreateContext();
        var persistedJobs = await verifyCtx.GradingJobs.AsNoTracking().Where(j => jobIds.Contains(j.Id)).ToListAsync();
        persistedJobs.Should().OnlyContain(j => j.Status == "processing" && j.AttemptCount == 1 && j.LockedUntil > DateTime.UtcNow);
    }

    [Fact]
    public async Task OfficialBlueprintUpgrade_AndExamSetSlotSwap_SucceedOnPostgres16Without23505Or23503()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid headId;
        Guid lecturerId;
        Guid courseId;
        Guid cloId;
        Guid qTypeId;
        Guid q1Id;
        Guid q2Id;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User { Email = $"head-{Guid.NewGuid():N}@test.local", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
            seed.Users.Add(head);
            academic.Course.DepartmentHeadUserId = head.Id;

            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "ORAL", Name = "Vấn đáp", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var q1 = new ExamQuestion { CourseId = academic.Course.Id, CloId = academic.Clo.Id, QuestionType = qType, RubricId = academic.Rubric.Id, Title = "Q1", Content = "Content Q1", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, SubmittedBy = academic.Lecturer.Id, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
            var q2 = new ExamQuestion { CourseId = academic.Course.Id, CloId = academic.Clo.Id, QuestionType = qType, RubricId = academic.Rubric.Id, Title = "Q2", Content = "Content Q2", SampleAnswer = new string('B', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, SubmittedBy = academic.Lecturer.Id, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
            seed.AddRange(qType, q1, q2);
            seed.CourseLecturers.Add(new CourseLecturer { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, LecturerUserId = academic.Lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
            await seed.SaveChangesAsync();

            headId = head.Id;
            lecturerId = academic.Lecturer.Id;
            courseId = academic.Course.Id;
            cloId = academic.Clo.Id;
            qTypeId = qType.Id;
            q1Id = q1.Id;
            q2Id = q2.Id;
        }

        // 1. Tạo Blueprint v1 (2 slots, sum = 10.00)
        await using var ctx1 = database.CreateContext();
        var v1 = await new SaveOfficialBlueprintCommandHandler(ctx1).Handle(new SaveOfficialBlueprintCommand(courseId, new SaveOfficialBlueprintRequest
        {
            Name = "PG16 BP v1",
            RequiredSetCount = 2,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1",
                    DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qTypeId, CloId = cloId, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m, TranscriptBufferSeconds = 60 }]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 2,
                    Title = "Phần 2",
                    DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qTypeId, CloId = cloId, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m, TranscriptBufferSeconds = 60 }]
                }
            ]
        }, headId, UserRole.DepartmentHead), default);
        v1.IsSuccess.Should().BeTrue(v1.Error);
        var v1Id = v1.Value.Blueprint.Id;
        var slot1Id = v1.Value.Blueprint.Sections[0].Slots[0].Id;
        var slot2Id = v1.Value.Blueprint.Sections[1].Slots[0].Id;

        // 2. Tạo ExamSet gán Q1->Slot1, Q2->Slot2
        await using var ctx2 = database.CreateContext();
        var createdSet = await new CreateExamSetCommandHandler(ctx2).Handle(new CreateExamSetCommand(
            v1Id, courseId, null, "PG16-SWAP-01", [], lecturerId, UserRole.Lecturer, null, false, null,
            SlotAssignments:
            [
                new ExamSetSlotAssignmentInput(slot1Id, q1Id),
                new ExamSetSlotAssignmentInput(slot2Id, q2Id)
            ]), default);
        createdSet.IsSuccess.Should().BeTrue(createdSet.Error);
        var setId = createdSet.Value.Id;

        // 3. Hoán đổi vị trí Slot1 <-> Slot2 trên real PG16 (Pha 1 + Pha 2 KHÔNG lỗi 23505!)
        await using var ctx3 = database.CreateContext();
        var swapped = await new UpdateExamSetCommandHandler(ctx3).Handle(new UpdateExamSetCommand(
            setId, null, null, lecturerId, UserRole.Lecturer, null,
            SlotAssignments:
            [
                new ExamSetSlotAssignmentInput(slot1Id, q2Id),
                new ExamSetSlotAssignmentInput(slot2Id, q1Id)
            ]), default);
        swapped.IsSuccess.Should().BeTrue(swapped.Error);
        swapped.Value.Questions.OrderBy(q => q.OrderIndex).Select(q => q.SourceQuestionId).Should().Equal(q2Id, q1Id);

        // 4. Nâng cấp Blueprint v1 -> v2 trên real PG16 khi v1 đã có ExamSet (KHÔNG 23503 hay 403 OneWayLock!)
        await using var ctx4 = database.CreateContext();
        var v2 = await new SaveOfficialBlueprintCommandHandler(ctx4).Handle(new SaveOfficialBlueprintCommand(courseId, new SaveOfficialBlueprintRequest
        {
            Name = "PG16 BP v2",
            RequiredSetCount = 2,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1 v2",
                    DurationMinutes = 25,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qTypeId, CloId = cloId, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m, TranscriptBufferSeconds = 60 }]
                }
            ]
        }, headId, UserRole.DepartmentHead), default);
        v2.IsSuccess.Should().BeTrue(v2.Error);
        v2.Value.CreatedNewVersion.Should().BeTrue();
        v2.Value.Blueprint.Version.Should().Be(2);
        v2.Value.Blueprint.ParentStructureId.Should().Be(v1Id);
    }

    [Fact]
    public async Task CheckInExamTicket_AndLogAntiCheatEvent_ConcurrentOnSameShift_ZeroDeadlock40P01()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid shiftId;
        Guid student1Id;
        Guid ticket1Id;
        Guid student2Id;
        Guid ticket2Id;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var st2 = new User { Email = $"st2-{Guid.NewGuid():N}@test.local", FullName = "SV 2", StudentCode = "SE99882", Role = UserRole.Student, IsActive = true };
            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "DL", Name = "Vấn đáp DL", DisplayOrder = 1, IsActive = true, CreatedBy = academic.Lecturer.Id };
            var structure = new ExamStructure { CourseId = academic.Course.Id, Name = "DL BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = academic.Lecturer.Id, IsActive = true };
            var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
            var q = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Structure = structure, Title = "Q", Content = "Content" };
            var set1 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "DL-1", Status = ExamSetStatus.Official, IsActive = true };
            var set2 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "DL-2", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "DL Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
            var ss1 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set1, Structure = structure, HandedOverBy = academic.Lecturer.Id };
            var ss2 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set2, Structure = structure, HandedOverBy = academic.Lecturer.Id };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca DL", RoomLab = "L9", StartTime = DateTime.UtcNow.AddMinutes(-2), EndTime = DateTime.UtcNow.AddMinutes(58), Status = "in_progress", IsExamPublished = true };
            var cand1 = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var cand2 = new OfficialExamCandidate { Session = session, Student = st2, ImportedBy = academic.Lecturer.Id };
            var t1 = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = cand1, SessionSet = ss1, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
            var t2 = new StudentExamTicket { Shift = shift, Student = st2, Candidate = cand2, SessionSet = ss2, SeatNumber = 2, Status = ExamTicketStatus.Scheduled };

            seed.AddRange(st2, qType, structure, sec, slot, q, set1, set2, session, ss1, ss2, shift, cand1, cand2, t1, t2,
                new ExamSetQuestion { ExamSet = set1, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 },
                new ExamSetQuestion { ExamSet = set2, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 });
            await seed.SaveChangesAsync();

            shiftId = shift.Id;
            student1Id = academic.Student.Id;
            ticket1Id = t1.Id;
            student2Id = st2.Id;
            ticket2Id = t2.Id;
        }

        // Check in Student 2 first so Student 2 has an active session token for LogAntiCheatEvent
        string token2;
        await using (var initCtx = database.CreateContext())
        {
            var ci2 = await new CheckInExamTicketCommandHandler(initCtx, new CheckInExamTicketCommandValidator()).Handle(
                new CheckInExamTicketCommand(student2Id, ticket2Id, "127.0.0.1", DateTime.UtcNow, "PG16-DL-DEV-00002", "1.0.0"), default);
            ci2.IsSuccess.Should().BeTrue(ci2.Error);
            token2 = ci2.Value.ActiveSessionToken!;
        }

        // Run concurrent CheckIn (Student 1 -> Shift FOR UPDATE -> Tickets FOR UPDATE) vs LogAntiCheatEvent (Student 2 -> Shift FOR KEY SHARE -> Ticket FOR UPDATE -> FK INSERT on shift_id)
        var tasks = new List<Task>();
        for (var i = 0; i < 6; i++)
        {
            var idx = i;
            tasks.Add(Task.Run(async () =>
            {
                await using var ctxA = database.CreateContext();
                var resA = await new CheckInExamTicketCommandHandler(ctxA, new CheckInExamTicketCommandValidator()).Handle(
                    new CheckInExamTicketCommand(student1Id, ticket1Id, "127.0.0.1", DateTime.UtcNow, "PG16-DL-DEV-00001", "1.0.0"), default);
                resA.IsSuccess.Should().BeTrue(resA.Error);
            }));
            tasks.Add(Task.Run(async () =>
            {
                await using var ctxB = database.CreateContext();
                var resB = await new LogAntiCheatEventCommandHandler(ctxB).Handle(
                    new LogAntiCheatEventCommand(student2Id, ticket2Id, shiftId, student2Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.Low, $"Event {idx}", $"dl-evt-{idx}", "PG16-DL-DEV-00002", token2), default);
                resB.IsSuccess.Should().BeTrue(resB.Error);
            }));
        }

        await Task.WhenAll(tasks);

        await using var verifyCtx = database.CreateContext();
        (await verifyCtx.ExamAntiCheatLogs.CountAsync(l => l.TicketId == ticket2Id)).Should().Be(6);
    }

    [Fact]
    public async Task DeleteCourseQuestionType_WithSoftDeletedPaperCopy_ReturnsConflict409InsteadOf23503()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid headId;
        Guid courseId;
        Guid qTypeId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User { Email = $"qt-head-{Guid.NewGuid():N}@test.local", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
            seed.Users.Add(head);
            academic.Course.DepartmentHeadUserId = head.Id;

            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "SOFT", Name = "Loại SoftDeleted", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var retiredCopy = new ExamQuestion
            {
                CourseId = academic.Course.Id, CloId = academic.Clo.Id, QuestionType = qType, RubricId = academic.Rubric.Id,
                Title = "Retired", Content = "Retired content", SampleAnswer = new string('X', 60),
                Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, SubmittedBy = academic.Lecturer.Id,
                ApprovalStatus = ApprovalStatus.Draft, IsPaperCopy = true, IsActive = false, IsDeleted = true
            };
            seed.AddRange(qType, retiredCopy);
            await seed.SaveChangesAsync();

            headId = head.Id;
            courseId = academic.Course.Id;
            qTypeId = qType.Id;
        }

        await using var ctx = database.CreateContext();
        var res = await new DeleteCourseQuestionTypeCommandHandler(ctx).Handle(
            new DeleteCourseQuestionTypeCommand(courseId, qTypeId, headId, UserRole.DepartmentHead), default);
        res.IsSuccess.Should().BeFalse();
        res.Error.Should().Contain("QUESTION_TYPE_IN_USE");
    }

    [Fact]
    public async Task RevokeHandedOverSessionSet_AndAssignExamTicket_ConcurrentMutualExclusion_ExactlyOneWinsOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid headId;
        Guid officerId;
        Guid studentId;
        Guid sessionId;
        Guid shiftId;
        Guid examSetId;
        Guid sessionSetId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User { Email = $"rv-head-{Guid.NewGuid():N}@test.local", FullName = "TBM", Role = UserRole.DepartmentHead, IsActive = true };
            var officer = new User { Email = $"rv-eo-{Guid.NewGuid():N}@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            seed.Users.AddRange(head, officer);
            academic.Course.DepartmentHeadUserId = head.Id;

            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "RV", Name = "Vấn đáp RV", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var structure = new ExamStructure { CourseId = academic.Course.Id, Name = "RV BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = head.Id, IsActive = true };
            var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
            var q = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Structure = structure, Title = "Q", Content = "Content" };
            var set = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "RV-SET-1", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "RV Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow), Status = "scheduled", HandedOverAt = DateTime.UtcNow, HandedOverBy = head.Id };
            var ss = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set, Structure = structure, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca RV", RoomLab = "L1", StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(1), ProctorUserId = officer.Id, ExaminerUserId = academic.Lecturer.Id, MaxSeats = 24, Status = "scheduled", IsExamPublished = false };
            var cand = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = officer.Id };

            seed.AddRange(qType, structure, sec, slot, q, set, session, ss, shift, cand,
                new ExamSetQuestion { ExamSet = set, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 });
            await seed.SaveChangesAsync();

            headId = head.Id;
            officerId = officer.Id;
            studentId = academic.Student.Id;
            sessionId = session.Id;
            shiftId = shift.Id;
            examSetId = set.Id;
            sessionSetId = ss.Id;
        }

        // Chạy đua thật giữa Revoke (thu hồi bộ đề duy nhất) và AssignExamTicket (AllowWithoutExamSet = false):
        // Cả 2 đều thành công nếu chạy đơn lẻ -> dưới khóa phân cấp phải xảy ra loại trừ tương hỗ chặt (XOR: đúng 1 trong 2 thắng).
        using var gate = new ManualResetEventSlim(false);
        var tRevoke = Task.Run(async () =>
        {
            gate.Wait();
            await using var ctxR = database.CreateContext();
            return await new RevokeHandedOverSessionSetCommandHandler(ctxR).Handle(
                new RevokeHandedOverSessionSetCommand(sessionId, examSetId, "Thu hồi đồng thời", headId, UserRole.DepartmentHead), default);
        });
        var tAssign = Task.Run(async () =>
        {
            gate.Wait();
            await using var ctxA = database.CreateContext();
            return await new AssignExamTicketCommandHandler(ctxA, new AssignExamTicketCommandValidator()).Handle(
                new AssignExamTicketCommand(officerId, shiftId, studentId, 1, null, AllowWithoutExamSet: false), default);
        });

        gate.Set();
        await Task.WhenAll(tRevoke, tAssign);
        var revRes = await tRevoke;
        var assignRes = await tAssign;

        // XOR chặt: bắt buộc đúng 1 giao dịch thắng (chặn cả 2 cùng thắng lẫn cả 2 cùng fail ngầm)
        (revRes.IsSuccess ^ assignRes.IsSuccess).Should().BeTrue(
            $"Expected strict mutual exclusion (XOR), got revoke={revRes.IsSuccess} ({revRes.Error}), assign={assignRes.IsSuccess} ({assignRes.Error})");

        await using var verifyCtx = database.CreateContext();
        var tickets = await verifyCtx.StudentExamTickets.AsNoTracking().Where(t => t.ShiftId == shiftId).ToListAsync();
        var finalSs = await verifyCtx.OfficialExamSessionSets.AsNoTracking().SingleAsync(ss => ss.Id == sessionSetId);
        if (assignRes.IsSuccess)
        {
            tickets.Should().ContainSingle(t => t.SessionSetId == sessionSetId);
            finalSs.RevokedAt.Should().BeNull();
            revRes.Error.Should().Contain("EXAM_SET_IN_USE_BY_TICKET");
        }
        else
        {
            tickets.Should().BeEmpty();
            finalSs.RevokedAt.Should().NotBeNull();
            assignRes.Error.Should().StartWith("UNPROCESSABLE:");
        }
    }

    [Fact]
    public async Task RevokeUnusedSecondSet_AndPublishExamShift_Concurrent_ZeroDeadlockAndDbInvariantHeld()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid headId;
        Guid officerId;
        Guid sessionId;
        Guid shiftId;
        Guid set1Id;
        Guid set2Id;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User { Email = $"rp-head-{Guid.NewGuid():N}@test.local", FullName = "TBM", Role = UserRole.DepartmentHead, IsActive = true };
            var officer = new User { Email = $"rp-eo-{Guid.NewGuid():N}@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var proctor = new User { Email = $"rp-proctor-{Guid.NewGuid():N}@test.local", FullName = "Giám thị RP", Role = UserRole.Proctor, IsActive = true };
            seed.Users.AddRange(head, officer, proctor);
            academic.Course.DepartmentHeadUserId = head.Id;

            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "RP", Name = "Vấn đáp RP", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var structure = new ExamStructure { CourseId = academic.Course.Id, Name = "RP BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = head.Id, IsActive = true };
            var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
            var q = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Structure = structure, Title = "Q", Content = "Content" };
            var set1 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "RP-SET-1", Status = ExamSetStatus.Official, IsActive = true };
            var set2 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "RP-SET-2", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "RP Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow), Status = "scheduled", HandedOverAt = DateTime.UtcNow, HandedOverBy = head.Id };
            var ss1 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set1, Structure = structure, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };
            var ss2 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set2, Structure = structure, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca RP", RoomLab = "L2", StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = academic.Lecturer.Id, MaxSeats = 24, Status = "scheduled", IsExamPublished = false };
            var cand = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = officer.Id };
            var ticket = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = cand, SessionSet = ss1, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

            seed.AddRange(qType, structure, sec, slot, q, set1, set2, session, ss1, ss2, shift, cand, ticket,
                new ExamSetQuestion { ExamSet = set1, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 },
                new ExamSetQuestion { ExamSet = set2, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 });
            await seed.SaveChangesAsync();

            headId = head.Id;
            officerId = officer.Id;
            sessionId = session.Id;
            shiftId = shift.Id;
            set1Id = set1.Id;
            set2Id = set2.Id;
        }

        using var gate = new ManualResetEventSlim(false);
        var tRevoke = Task.Run(async () =>
        {
            gate.Wait();
            await using var ctxR = database.CreateContext();
            return await new RevokeHandedOverSessionSetCommandHandler(ctxR).Handle(
                new RevokeHandedOverSessionSetCommand(sessionId, set2Id, "Thu hồi bộ dự phòng", headId, UserRole.DepartmentHead), default);
        });
        var tPublish = Task.Run(async () =>
        {
            gate.Wait();
            await using var ctxP = database.CreateContext();
            return await new PublishExamShiftCommandHandler(ctxP).Handle(
                new PublishExamShiftCommand(shiftId, officerId, UserRole.ExaminationOfficer), default);
        });

        gate.Set();
        await Task.WhenAll(tRevoke, tPublish);
        var revRes = await tRevoke;
        var pubRes = await tPublish;

        // Publish luôn hợp lệ (vé đã gắn ss1, không bị deadlock 40P01)
        pubRes.IsSuccess.Should().BeTrue(pubRes.Error);

        await using var verifyCtx = database.CreateContext();
        var finalSs1 = await verifyCtx.OfficialExamSessionSets.AsNoTracking().SingleAsync(ss => ss.SessionId == sessionId && ss.ExamSetId == set1Id);
        var finalSs2 = await verifyCtx.OfficialExamSessionSets.AsNoTracking().SingleAsync(ss => ss.SessionId == sessionId && ss.ExamSetId == set2Id);
        finalSs1.RevokedAt.Should().BeNull();
        if (revRes.IsSuccess)
        {
            finalSs2.RevokedAt.Should().NotBeNull();
        }
        else
        {
            finalSs2.RevokedAt.Should().BeNull();
            revRes.Error.Should().StartWith("CONFLICT:");
        }
    }

    [Fact]
    public async Task CreateAppeal_AndAutoAllocateSessionStudents_ConcurrentOnSameSession_ZeroDeadlock40P01()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId;
        Guid student1Id;
        Guid student2Id;
        Guid sessionId;
        Guid shift2Id;
        Guid ticket1Id;
        Guid submission1Id;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User { Email = $"ap-head-{Guid.NewGuid():N}@test.local", FullName = "TBM", Role = UserRole.DepartmentHead, IsActive = true };
            var officer = new User { Email = $"ap-eo-{Guid.NewGuid():N}@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var student2 = new User { Email = $"ap-sv2-{Guid.NewGuid():N}@test.local", FullName = "SV2", StudentCode = $"SE{Guid.NewGuid():N}"[..10].ToUpperInvariant(), Role = UserRole.Student, IsActive = true };
            seed.Users.AddRange(head, officer, student2);
            academic.Course.DepartmentHeadUserId = head.Id;

            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "AP", Name = "Vấn đáp AP", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var structure = new ExamStructure { CourseId = academic.Course.Id, Name = "AP BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = head.Id, IsActive = true };
            var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
            var q = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Structure = structure, Title = "Q-AP", Content = "Explain ACID." };
            var set1 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "AP-SET-1", Status = ExamSetStatus.Official, IsActive = true };
            var set2 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "AP-SET-2", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "AP Concurrent Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow), Status = "in_progress", HandedOverAt = DateTime.UtcNow, HandedOverBy = head.Id };
            var ss1 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set1, Structure = structure, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };
            var ss2 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set2, Structure = structure, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };
            var shift1 = new RealExamSessionShift { Session = session, ShiftName = "Ca 1 Hoàn tất", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), ProctorUserId = officer.Id, ExaminerUserId = academic.Lecturer.Id, MaxSeats = 24, Status = "completed", IsExamPublished = true };
            var shift2 = new RealExamSessionShift { Session = session, ShiftName = "Ca 2 Chờ xếp", RoomLab = "L2", StartTime = DateTime.UtcNow.AddHours(2), EndTime = DateTime.UtcNow.AddHours(3), ProctorUserId = officer.Id, ExaminerUserId = academic.Lecturer.Id, MaxSeats = 24, Status = "scheduled", IsExamPublished = false };
            var cand1 = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = officer.Id };
            var cand2 = new OfficialExamCandidate { Session = session, StudentId = student2.Id, ImportedBy = officer.Id };
            var ticket1 = new StudentExamTicket
            {
                Shift = shift1,
                StudentId = academic.Student.Id,
                Candidate = cand1,
                SessionSet = ss1,
                SeatNumber = 1,
                Status = ExamTicketStatus.Published,
                StudentAcknowledgementStatus = StudentAcknowledgementStatus.Pending,
                IsLocked = true,
                GradesPublishedAt = DateTime.UtcNow.AddMinutes(-15)
            };
            var sub1 = new ExamQuestionSubmission { Ticket = ticket1, ExamQuestion = q, AiScore = 6.5m, FinalScore = 6.5m, GradingStatus = "audited" };
            var audit1 = new LecturerAudit { Ticket = ticket1, LecturerId = academic.Lecturer.Id, OriginalAiScore = 6.5m, AuditedScore = 6.5m, OverrideReason = "OK", IsLocked = true };

            seed.AddRange(
                qType, structure, sec, slot, q, set1, set2, session, ss1, ss2, shift1, shift2, cand1, cand2, ticket1, sub1, audit1,
                new ExamSetQuestion { ExamSet = set1, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 },
                new ExamSetQuestion { ExamSet = set2, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 });
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            student1Id = academic.Student.Id;
            student2Id = student2.Id;
            sessionId = session.Id;
            shift2Id = shift2.Id;
            ticket1Id = ticket1.Id;
            submission1Id = sub1.Id;
        }

        using var gate = new ManualResetEventSlim(false);
        var tAppeal = Task.Run(async () =>
        {
            gate.Wait();
            await using var ctxA = database.CreateContext();
            return await new CreateAppealCommandHandler(ctxA).Handle(
                new CreateAppealCommand(student1Id, ticket1Id, submission1Id, "Đề nghị phúc khảo câu 1."), default);
        });
        var tAlloc = Task.Run(async () =>
        {
            gate.Wait();
            await using var ctxB = database.CreateContext();
            return await new AutoAllocateSessionStudentsCommandHandler(ctxB).Handle(
                new AutoAllocateSessionStudentsCommand(officerId, sessionId, new[] { shift2Id }, AssignHandedOverExamSets: true), default);
        });

        gate.Set();
        await Task.WhenAll(tAppeal, tAlloc);
        var appealRes = await tAppeal;
        var allocRes = await tAlloc;

        appealRes.IsSuccess.Should().BeTrue(appealRes.Error);
        allocRes.IsSuccess.Should().BeTrue(allocRes.Error);

        await using var verifyCtx = database.CreateContext();
        (await verifyCtx.AppealRequests.CountAsync(a => a.TicketId == ticket1Id && a.SessionId == sessionId)).Should().Be(1);
        (await verifyCtx.StudentExamTickets.AnyAsync(t => t.ShiftId == shift2Id && t.StudentId == student2Id && t.SessionSetId != null)).Should().BeTrue();
    }

    [Fact]
    public async Task CommitExamRosterImport_AndAutoAllocateSessionStudents_ConcurrentOnSameSession_ZeroDeadlock40P01()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId;
        Guid sessionId;
        Guid shift1Id;
        Guid shift2Id;
        Guid importStudentId;
        Guid allocStudentId;
        string importStudentCode;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User { Email = $"bi-head-{Guid.NewGuid():N}@test.local", FullName = "TBM", Role = UserRole.DepartmentHead, IsActive = true };
            var officer = new User { Email = $"bi-eo-{Guid.NewGuid():N}@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            importStudentCode = $"SE{Guid.NewGuid():N}"[..10].ToUpperInvariant();
            var stImport = new User { Email = $"bi-imp-{Guid.NewGuid():N}@test.local", FullName = "SV Import", StudentCode = importStudentCode, Role = UserRole.Student, IsActive = true };
            var stAlloc = new User { Email = $"bi-all-{Guid.NewGuid():N}@test.local", FullName = "SV Alloc", StudentCode = $"SE{Guid.NewGuid():N}"[..10].ToUpperInvariant(), Role = UserRole.Student, IsActive = true };
            seed.Users.AddRange(head, officer, stImport, stAlloc);
            academic.Course.DepartmentHeadUserId = head.Id;

            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "BI", Name = "Vấn đáp BI", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var structure = new ExamStructure { CourseId = academic.Course.Id, Name = "BI BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = head.Id, IsActive = true };
            var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
            var q = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Structure = structure, Title = "Q-BI", Content = "Explain MVCC." };
            var set1 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "BI-SET-1", Status = ExamSetStatus.Official, IsActive = true };
            var set2 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "BI-SET-2", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "BI Concurrent Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow), Status = "scheduled", HandedOverAt = DateTime.UtcNow, HandedOverBy = head.Id };
            var ss1 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set1, Structure = structure, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };
            var ss2 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set2, Structure = structure, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };
            var shift1 = new RealExamSessionShift { Session = session, ShiftName = "Ca Import", RoomLab = "L1", StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(1), ProctorUserId = officer.Id, ExaminerUserId = academic.Lecturer.Id, MaxSeats = 24, Status = "scheduled", IsExamPublished = false };
            var shift2 = new RealExamSessionShift { Session = session, ShiftName = "Ca AutoAlloc", RoomLab = "L2", StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(1), ProctorUserId = officer.Id, ExaminerUserId = academic.Lecturer.Id, MaxSeats = 24, Status = "scheduled", IsExamPublished = false };
            var candAlloc = new OfficialExamCandidate { Session = session, StudentId = stAlloc.Id, ImportedBy = officer.Id };

            seed.AddRange(
                qType, structure, sec, slot, q, set1, set2, session, ss1, ss2, shift1, shift2, candAlloc,
                new ExamSetQuestion { ExamSet = set1, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 },
                new ExamSetQuestion { ExamSet = set2, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 });
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            sessionId = session.Id;
            shift1Id = shift1.Id;
            shift2Id = shift2.Id;
            importStudentId = stImport.Id;
            allocStudentId = stAlloc.Id;
        }

        using var gate = new ManualResetEventSlim(false);
        var tImport = Task.Run(async () =>
        {
            gate.Wait();
            await using var ctxI = database.CreateContext();
            return await new CommitExamRosterImportCommandHandler(ctxI).Handle(
                new CommitExamRosterImportCommand(officerId, shift1Id, new[] { new BulkExamTicketImportRow(2, importStudentCode, 1, "") }), default);
        });
        var tAlloc = Task.Run(async () =>
        {
            gate.Wait();
            await using var ctxA = database.CreateContext();
            return await new AutoAllocateSessionStudentsCommandHandler(ctxA).Handle(
                new AutoAllocateSessionStudentsCommand(officerId, sessionId, new[] { shift2Id }, AssignHandedOverExamSets: true), default);
        });

        gate.Set();
        await Task.WhenAll(tImport, tAlloc);
        var importRes = await tImport;
        var allocRes = await tAlloc;

        importRes.IsSuccess.Should().BeTrue(importRes.Error);
        allocRes.IsSuccess.Should().BeTrue(allocRes.Error);

        await using var verifyCtx = database.CreateContext();
        (await verifyCtx.OfficialExamCandidates.CountAsync(c => c.SessionId == sessionId)).Should().Be(2);
        (await verifyCtx.StudentExamTickets.AnyAsync(t => t.ShiftId == shift1Id && t.StudentId == importStudentId)).Should().BeTrue();
        (await verifyCtx.StudentExamTickets.AnyAsync(t => t.ShiftId == shift2Id && t.StudentId == allocStudentId)).Should().BeTrue();
    }

    [Fact]
    public async Task ExamPaperProtection_OneWayLockCascadeDelete_AndTransactionLockScopeRollback_EnforcedOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officialSetId;
        Guid draftSetId;
        Guid officialSetQuestionId;
        Guid mockStructId;
        Guid lockedShiftId;
        Guid lockedTicketId;
        Guid studentId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User { Email = $"pg-head-{Guid.NewGuid():N}@test.local", FullName = "TBM", Role = UserRole.DepartmentHead, IsActive = true };
            seed.Users.Add(head);

            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "PG", Name = "Vấn đáp PG", DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var officialStruct = new ExamStructure { CourseId = academic.Course.Id, Name = "PG Official BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = head.Id, IsActive = true };
            var mockStruct = new ExamStructure { CourseId = academic.Course.Id, Name = "PG Mock BP", StructureKind = ExamStructureKind.Mock, Version = 1, TotalQuestions = 5, DurationMinutes = 30, CreatedBy = head.Id, IsActive = true };
            var sec = new ExamStructureSection { Structure = officialStruct, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Structure = officialStruct, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
            var q = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Structure = officialStruct, Title = "Q-PG", Content = "Content PG", IsPaperCopy = true };
            var officialSet = new ExamSet { CourseId = academic.Course.Id, Structure = officialStruct, SetCode = "PG-OFF-1", Status = ExamSetStatus.Official, IsSampleSet = false, IsActive = true };
            var draftSet = new ExamSet { CourseId = academic.Course.Id, Structure = officialStruct, SetCode = "PG-DRF-1", Status = ExamSetStatus.Draft, IsSampleSet = false, IsActive = true };
            var esq = new ExamSetQuestion { ExamSet = officialSet, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 };

            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = officialStruct, Title = "PG Lock Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow), Status = "concluded" };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "PG Locked Shift", RoomLab = "L9", StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1), Status = "completed" };
            var cand = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = head.Id };
            var ticket = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = cand, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };

            seed.AddRange(qType, officialStruct, mockStruct, sec, slot, q, officialSet, draftSet, esq, session, shift, cand, ticket);
            await seed.SaveChangesAsync();

            officialSetId = officialSet.Id;
            draftSetId = draftSet.Id;
            officialSetQuestionId = esq.Id;
            mockStructId = mockStruct.Id;
            lockedShiftId = shift.Id;
            lockedTicketId = ticket.Id;
            studentId = academic.Student.Id;
        }

        // 1. ExamPaperProtection §6: re-parent ExamSetQuestion từ OFFICIAL -> DRAFT bị chặn
        await using (var ctxReparent = database.CreateContext())
        {
            var esq = await ctxReparent.ExamSetQuestions.SingleAsync(x => x.Id == officialSetQuestionId);
            esq.ExamSetId = draftSetId;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxReparent.SaveChangesAsync());
        }

        // 2. ExamPaperProtection §5: hạ cấp Status OFFICIAL -> DRAFT & lật IsSampleSet bị chặn
        await using (var ctxDowngrade = database.CreateContext())
        {
            var set = await ctxDowngrade.ExamSets.SingleAsync(x => x.Id == officialSetId);
            set.Status = ExamSetStatus.Draft;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxDowngrade.SaveChangesAsync());
        }

        await using (var ctxSampleFlip = database.CreateContext())
        {
            var set = await ctxSampleFlip.ExamSets.SingleAsync(x => x.Id == officialSetId);
            set.IsSampleSet = true;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxSampleFlip.SaveChangesAsync());
        }

        // 3. ExamPaperProtection §3: đổi StructureKind MOCK -> OFFICIAL bị chặn
        await using (var ctxKindFlip = database.CreateContext())
        {
            var mock = await ctxKindFlip.ExamStructures.SingleAsync(x => x.Id == mockStructId);
            mock.StructureKind = ExamStructureKind.Official;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxKindFlip.SaveChangesAsync());
        }

        // 4. OneWayLockInterceptor: xóa RealExamSessionShift chưa load vé khóa & chèn ExamAntiCheatLog lên vé khóa đều bị chặn
        await using (var ctxCascade = database.CreateContext())
        {
            var shift = await ctxCascade.RealExamSessionShifts.SingleAsync(s => s.Id == lockedShiftId);
            ctxCascade.RealExamSessionShifts.Remove(shift);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxCascade.SaveChangesAsync());
        }

        await using (var ctxAntiCheat = database.CreateContext())
        {
            ctxAntiCheat.ExamAntiCheatLogs.Add(new ExamAntiCheatLog
            {
                TicketId = lockedTicketId,
                ShiftId = lockedShiftId,
                StudentId = studentId,
                EventType = AntiCheatEventType.WindowBlur,
                Severity = AntiCheatSeverity.Low,
                Details = "Post-lock tamper attempt"
            });
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxAntiCheat.SaveChangesAsync());
        }

        // 5. TransactionLockScope: DisposeAsync KHÔNG được auto-commit khi chưa CommitTransactionAsync tường minh
        var probeKey = $"SWARM_LOCK_ROLLBACK_{Guid.NewGuid():N}";
        await using (var ctxRollback = database.CreateContext())
        {
            await using (await ctxRollback.BeginShiftAllocationLockScopeAsync(lockedShiftId))
            {
                ctxRollback.SystemConfigs.Add(new SystemConfig
                {
                    Key = probeKey,
                    Value = "must_be_rolled_back",
                    Description = "Verify TransactionLockScope rolls back on dispose without explicit commit"
                });
                await ctxRollback.SaveChangesAsync();
                // Thoát scope mà không gọi Database.CommitTransactionAsync() (mô phỏng exception / early return)
            }
        }

        await using var verifyCtx = database.CreateContext();
        (await verifyCtx.SystemConfigs.AsNoTracking().AnyAsync(c => c.Key == probeKey))
            .Should().BeFalse("TransactionLockScope.DisposeAsync phải Rollback thay vì Commit transaction chưa chốt");
    }

    [Fact]
    public async Task ExamTicketCodeAllocator_SingleStatementCollisionInsideTransaction_RecoversViaSavepointWithout25P02()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        const string prefix = "PRN231-FA26-CA1-FE";
        const string collidingCode = "PRN231-FA26-CA1-FE-012345";
        Guid shiftId;
        Guid candidate2Id;
        Guid student2Id;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var st2 = new User
            {
                Email = $"sv-sp-{Guid.NewGuid():N}@test.local",
                FullName = "SV Savepoint",
                StudentCode = "SE99881",
                Role = UserRole.Student,
                IsActive = true
            };
            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "SP", Name = "Vấn đáp SP", DisplayOrder = 1, IsActive = true, CreatedBy = academic.Lecturer.Id };
            var structure = new ExamStructure { CourseId = academic.Course.Id, Name = "SP BP", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, DurationMinutes = 20, CreatedBy = academic.Lecturer.Id, IsActive = true };
            var sec = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "P1", DurationMinutes = 20 };
            var slot = new ExamStructureSlot { Structure = structure, Section = sec, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
            var set1 = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "SP-SET-1", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "SP Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
            var ss1 = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set1, Structure = structure, HandedOverBy = academic.Lecturer.Id };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(1), Status = "scheduled" };
            var cand1 = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var cand2 = new OfficialExamCandidate { Session = session, Student = st2, ImportedBy = academic.Lecturer.Id };
            var existingTicket = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = cand1, SessionSet = ss1, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
            existingTicket.AssignExamCode(collidingCode);

            seed.AddRange(st2, qType, structure, sec, slot, set1, session, ss1, shift, cand1, cand2, existingTicket);
            await seed.SaveChangesAsync();

            shiftId = shift.Id;
            candidate2Id = cand2.Id;
            student2Id = st2.Id;
        }

        // Chạy bên trong ExecuteShiftMutationAsync (transaction mở sẵn) với đúng 1 lệnh INSERT vào student_exam_tickets:
        // trước đây thiếu SAVEPOINT nên 23505 đẩy PG16 sang 25P02 aborted transaction và crash ngay lần retry đầu tiên.
        await using var ctx = database.CreateContext();
        var newTicket = await ctx.ExecuteShiftMutationAsync(shiftId, isOfficial: true, async ct =>
        {
            var ticket = new StudentExamTicket
            {
                ShiftId = shiftId,
                StudentId = student2Id,
                CandidateId = candidate2Id,
                SeatNumber = 2,
                Status = ExamTicketStatus.Scheduled
            };
            ticket.AssignExamCode(collidingCode);
            ctx.StudentExamTickets.Add(ticket);

            await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(
                ctx,
                [(ticket, prefix)],
                ct);
            return ticket;
        });

        newTicket.ExamCode.Should().NotBeNullOrWhiteSpace();
        newTicket.ExamCode.Should().NotBe(collidingCode);
        newTicket.ExamCode.Should().StartWith(prefix + "-");

        await using var verify = database.CreateContext();
        var persisted = await verify.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == newTicket.Id);
        persisted.ExamCode.Should().Be(newTicket.ExamCode);
    }
}
