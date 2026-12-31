using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;
using OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class Mf04V4SchemaAndResiliencePostgresTests(PostgresFixture fixture)
{
    [Fact]
    public async Task SchemaV4_Has57Tables_PassesReconciler_Has12CompositeFks_AndFillfactor80()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var context = database.CreateContext();

        // 1. Fail-closed PostgresSchemaReconciler PASS trên lược đồ 60 bảng v4.1 + CT-1
        await PostgresSchemaReconciler.VerifyOfficialExamSchemaInvariantsAsync(context);
        await PostgresSchemaReconciler.VerifyEnglishPracticeBankSchemaInvariantsAsync(context);

        var conn = context.Database.GetDbConnection();
        await conn.OpenAsync();

        // 2. Đếm chính xác 60 bảng người dùng trong schema public
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT COUNT(*)
                FROM information_schema.tables
                WHERE table_schema = 'public'
                  AND table_type = 'BASE TABLE'
                  AND table_name <> '__EFMigrationsHistory';
                """;
            var tableCount = Convert.ToInt32(await cmd.ExecuteScalarAsync());
            tableCount.Should().Be(60);
        }

        // 3. Kiểm chứng đủ 12 Composite Foreign Keys đã validated (conkey >= 2 cột)
        var expectedCompositeFks = new[]
        {
            "fk_exam_questions_clo_course",
            "fk_exam_questions_question_type_course",
            "fk_exam_structure_slots_section_structure",
            "fk_exam_structure_slots_context_source_structure",
            "fk_exam_authoring_assignments_structure_course",
            "fk_exam_sets_assignment_structure",
            "fk_exam_sets_structure_course",
            "fk_session_sets_exam_set_structure_course",
            "fk_session_sets_session_semester_course",
            "fk_tickets_candidate_student",
            "fk_ticket_slot_states_section_state_ticket",
            "fk_exam_submissions_question_item_question"
        };

        var foundCompositeFks = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT conname
                FROM pg_constraint
                WHERE contype = 'f'
                  AND connamespace = 'public'::regnamespace
                  AND convalidated = true
                  AND array_length(conkey, 1) >= 2;
                """;
            await using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                foundCompositeFks.Add(reader.GetString(0));
            }
        }

        foundCompositeFks.Should().Contain(expectedCompositeFks);
        foundCompositeFks.Count.Should().BeGreaterThanOrEqualTo(12);

        // 4. Kiểm chứng fillfactor = 80 trên cả ticket_slot_states và exam_question_submissions
        var relOptionsByTable = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT c.relname, COALESCE(array_to_string(c.reloptions, ','), '')
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public'
                  AND c.relname IN ('ticket_slot_states', 'exam_question_submissions');
                """;
            await using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                relOptionsByTable[reader.GetString(0)] = reader.GetString(1);
            }
        }

        relOptionsByTable.Should().ContainKey("ticket_slot_states")
            .WhoseValue.Should().Contain("fillfactor=80");
        relOptionsByTable.Should().ContainKey("exam_question_submissions")
            .WhoseValue.Should().Contain("fillfactor=80");

        // 5. Kiểm chứng PG 16 NULLS NOT DISTINCT trên uq_exam_submissions_ticket_question_item_followup
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT ix.indnullsnotdistinct
                FROM pg_index ix
                JOIN pg_class i ON i.oid = ix.indexrelid
                JOIN pg_namespace n ON n.oid = i.relnamespace
                WHERE n.nspname = 'public'
                  AND i.relname = 'uq_exam_submissions_ticket_question_item_followup';
                """;
            var nullsNotDistinct = Convert.ToBoolean(await cmd.ExecuteScalarAsync());
            nullsNotDistinct.Should().BeTrue();
        }
    }

    [Fact]
    public async Task NullsNotDistinct_BlocksDuplicateNullItemSubmission_AndAllowsMultipleDistinctSubItems()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid ticketId;
        Guid singleQuestionId;
        Guid multiQuestionId;
        Guid item1Id;
        Guid item2Id;

        await using (var seed = database.CreateContext())
        {
            var official = await TestData.OfficialAsync(seed);
            var multiType = new CourseQuestionType
            {
                CourseId = official.Academic.Course.Id,
                Code = "MULTI",
                Name = "Đa câu hỏi con",
                ArchetypeCode = QuestionArchetype.StimulusMultiOral,
                DisplayOrder = 2,
                IsActive = true,
                CreatedBy = official.Academic.Lecturer.Id
            };
            var multiQuestion = new ExamQuestion
            {
                CourseId = official.Academic.Course.Id,
                RubricId = official.Academic.Rubric.Id,
                CloId = official.Academic.Clo.Id,
                QuestionType = multiType,
                Title = "Multi Q",
                Content = "Read stimulus"
            };
            var item1 = new ExamQuestionItem { ExamQuestion = multiQuestion, OrderIndex = 1, PromptText = "Sub 1", InternalWeight = 1.00m };
            var item2 = new ExamQuestionItem { ExamQuestion = multiQuestion, OrderIndex = 2, PromptText = "Sub 2", InternalWeight = 1.00m };

            seed.AddRange(multiType, multiQuestion, item1, item2);
            await seed.SaveChangesAsync();

            ticketId = official.Ticket.Id;
            singleQuestionId = official.Question.Id;
            multiQuestionId = multiQuestion.Id;
            item1Id = item1.Id;
            item2Id = item2.Id;
        }

        // 1. Chèn lần 1 với QuestionItemId = NULL -> thành công
        await using (var ctx1 = database.CreateContext())
        {
            ctx1.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                TicketId = ticketId,
                ExamQuestionId = singleQuestionId,
                QuestionItemId = null,
                IsFollowUp = false,
                FollowUpIndex = 0,
                TranscriptWhisper = "First single answer",
                GradingStatus = "pending"
            });
            await ctx1.SaveChangesAsync();
        }

        // 2. Chèn trùng (ticket, question, NULL, 0) -> PG16 NULLS NOT DISTINCT bắt buộc ném 23505!
        await using (var ctxDupNull = database.CreateContext())
        {
            ctxDupNull.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                TicketId = ticketId,
                ExamQuestionId = singleQuestionId,
                QuestionItemId = null,
                IsFollowUp = false,
                FollowUpIndex = 0,
                TranscriptWhisper = "Duplicate NULL item answer",
                GradingStatus = "pending"
            });
            var act = () => ctxDupNull.SaveChangesAsync();
            var ex = await act.Should().ThrowAsync<DbUpdateException>();
            var pgEx = ex.Which.InnerException.Should().BeOfType<PostgresException>().Subject;
            pgEx.SqlState.Should().Be("23505");
            pgEx.ConstraintName.Should().Be("uq_exam_submissions_ticket_question_item_followup");
        }

        // 3. Cho phép nhiều submission cùng (ticket, multiQuestion, followUpIndex = 0) với item1 / item2 khác nhau
        await using (var ctxItems = database.CreateContext())
        {
            ctxItems.ExamQuestionSubmissions.AddRange(
                new ExamQuestionSubmission
                {
                    TicketId = ticketId,
                    ExamQuestionId = multiQuestionId,
                    QuestionItemId = item1Id,
                    IsFollowUp = false,
                    FollowUpIndex = 0,
                    TranscriptWhisper = "Sub-item 1 answer",
                    GradingStatus = "pending"
                },
                new ExamQuestionSubmission
                {
                    TicketId = ticketId,
                    ExamQuestionId = multiQuestionId,
                    QuestionItemId = item2Id,
                    IsFollowUp = false,
                    FollowUpIndex = 0,
                    TranscriptWhisper = "Sub-item 2 answer",
                    GradingStatus = "pending"
                });
            await ctxItems.SaveChangesAsync();
        }

        // 4. Chèn trùng cùng item1 -> bị chặn 23505
        await using (var ctxDupItem = database.CreateContext())
        {
            ctxDupItem.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                TicketId = ticketId,
                ExamQuestionId = multiQuestionId,
                QuestionItemId = item1Id,
                IsFollowUp = false,
                FollowUpIndex = 0,
                TranscriptWhisper = "Duplicate item1 answer",
                GradingStatus = "pending"
            });
            var act = () => ctxDupItem.SaveChangesAsync();
            var ex = await act.Should().ThrowAsync<DbUpdateException>();
            var pgEx = ex.Which.InnerException.Should().BeOfType<PostgresException>().Subject;
            pgEx.SqlState.Should().Be("23505");
            pgEx.ConstraintName.Should().Be("uq_exam_submissions_ticket_question_item_followup");
        }
    }

    [Fact]
    public async Task ThreeNewCompositeForeignKeys_RejectCrossParentRowsDirectlyInPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid ticket1Id;
        Guid ticket2SectionStateId;
        Guid q1Id;
        Guid itemOfQ2Id;
        Guid structureAId;
        Guid sectionAId;
        Guid slot1AId;
        Guid slotOfStructureBId;
        Guid qTypeId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var student2 = new User
            {
                Email = $"fk-sv2-{Guid.NewGuid():N}@test.local",
                FullName = "SV 2",
                StudentCode = $"SE{Guid.NewGuid():N}"[..10].ToUpperInvariant(),
                Role = UserRole.Student,
                IsActive = true
            };
            var qType = new CourseQuestionType
            {
                CourseId = academic.Course.Id,
                Code = "FKTYPE",
                Name = "Loại FK Test",
                ArchetypeCode = QuestionArchetype.StimulusMultiOral,
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = academic.Lecturer.Id
            };
            var structureA = new ExamStructure
            {
                Id = Guid.NewGuid(),
                CourseId = academic.Course.Id,
                Name = "BP A",
                StructureKind = ExamStructureKind.Official,
                Version = 1,
                TotalQuestions = 1,
                DurationMinutes = 20,
                CreatedBy = academic.Lecturer.Id,
                IsActive = false
            };
            var structureB = new ExamStructure
            {
                Id = Guid.NewGuid(),
                CourseId = academic.Course.Id,
                Name = "BP B",
                StructureKind = ExamStructureKind.Official,
                Version = 2,
                ParentStructureId = structureA.Id,
                ParentStructure = structureA,
                TotalQuestions = 1,
                DurationMinutes = 20,
                CreatedBy = academic.Lecturer.Id,
                IsActive = true
            };
            var sectionA = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structureA.Id, Structure = structureA, OrderIndex = 1, Title = "Sec A", DurationMinutes = 20 };
            var sectionB = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structureB.Id, Structure = structureB, OrderIndex = 1, Title = "Sec B", DurationMinutes = 20 };
            var slot1A = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structureA.Id, Structure = structureA, SectionId = sectionA.Id, Section = sectionA, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m, MinSubItems = 1, MaxSubItems = 3 };
            var slotB = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structureB.Id, Structure = structureB, SectionId = sectionB.Id, Section = sectionB, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m, MinSubItems = 1, MaxSubItems = 3 };

            var q1 = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Title = "Q1", Content = "Content 1" };
            var q2 = new ExamQuestion { CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id, QuestionType = qType, Title = "Q2", Content = "Content 2" };
            var itemOfQ2 = new ExamQuestionItem { ExamQuestion = q2, OrderIndex = 1, PromptText = "Belongs to Q2", InternalWeight = 1.00m };

            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structureA, Title = "FK Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow) };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca FK", RoomLab = "L1", StartTime = DateTime.UtcNow.AddMinutes(-5), EndTime = DateTime.UtcNow.AddMinutes(55), Status = "in_progress" };
            var cand1 = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var cand2 = new OfficialExamCandidate { Session = session, Student = student2, ImportedBy = academic.Lecturer.Id };
            var ticket1 = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = cand1, SeatNumber = 1, Status = ExamTicketStatus.InProgress };
            var ticket2 = new StudentExamTicket { Shift = shift, Student = student2, Candidate = cand2, SeatNumber = 2, Status = ExamTicketStatus.InProgress };
            var secState2 = new TicketSectionState
            {
                Ticket = ticket2,
                Section = sectionA,
                SectionOrderIndex = 1,
                Status = TicketSectionStatus.InProgress,
                AllocatedSeconds = 1200,
                StartedAt = DateTime.UtcNow.AddMinutes(-1),
                DeadlineUtc = DateTime.UtcNow.AddMinutes(19)
            };

            seed.AddRange(student2, qType, structureA, structureB, sectionA, sectionB, slot1A, slotB, q1, q2, itemOfQ2, session, shift, cand1, cand2, ticket1, ticket2, secState2);
            await seed.SaveChangesAsync();

            ticket1Id = ticket1.Id;
            ticket2SectionStateId = secState2.Id;
            q1Id = q1.Id;
            itemOfQ2Id = itemOfQ2.Id;
            structureAId = structureA.Id;
            sectionAId = sectionA.Id;
            slot1AId = slot1A.Id;
            slotOfStructureBId = slotB.Id;
            qTypeId = qType.Id;
        }

        // FK #10: exam_question_submissions (question_item_id, exam_question_id) -> exam_question_items (id, exam_question_id)
        await using (var ctx10 = database.CreateContext())
        {
            var act10 = () => ctx10.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO exam_question_submissions (
                    id, ticket_id, exam_question_id, question_item_id, is_follow_up, follow_up_index,
                    draft_version, time_spent_seconds, grading_status, is_suspicious, submitted_at
                ) VALUES (
                    {Guid.NewGuid()}, {ticket1Id}, {q1Id}, {itemOfQ2Id}, false, 0,
                    0, 0, 'pending', false, {DateTime.UtcNow}
                );
                """);
            var ex10 = await act10.Should().ThrowAsync<PostgresException>();
            ex10.Which.SqlState.Should().Be("23503");
            ex10.Which.ConstraintName.Should().Be("fk_exam_submissions_question_item_question");
        }

        // FK #11: exam_structure_slots (context_source_slot_id, structure_id) -> exam_structure_slots (id, structure_id)
        await using (var ctx11 = database.CreateContext())
        {
            var act11 = () => ctx11.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO exam_structure_slots (
                    id, section_id, structure_id, slot_order_in_section, global_order_index,
                    question_type_id, difficulty, max_points, input_mode, transcript_buffer_seconds,
                    has_follow_up, max_follow_up_questions, min_sub_items, max_sub_items,
                    context_source_slot_id, grading_mode, allow_notepad, keep_stimulus_visible
                ) VALUES (
                    {Guid.NewGuid()}, {sectionAId}, {structureAId}, 2, 2,
                    {qTypeId}, 'medium', 5.00, 'VoiceWithTranscriptEdit', 60,
                    false, 0, 0, 0,
                    {slotOfStructureBId}, 'TRANSCRIPT_RUBRIC', false, true
                );
                """);
            var ex11 = await act11.Should().ThrowAsync<PostgresException>();
            ex11.Which.SqlState.Should().Be("23503");
            ex11.Which.ConstraintName.Should().Be("fk_exam_structure_slots_context_source_structure");
        }

        // FK #12: ticket_slot_states (section_state_id, ticket_id) -> ticket_section_states (id, ticket_id)
        await using (var ctx12 = database.CreateContext())
        {
            var act12 = () => ctx12.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO ticket_slot_states (
                    id, ticket_id, section_state_id, slot_id, slot_order_in_section,
                    status, allocated_seconds, carry_over_seconds, unused_seconds_carried_out, audio_play_count
                ) VALUES (
                    {Guid.NewGuid()}, {ticket1Id}, {ticket2SectionStateId}, {slot1AId}, 1,
                    'NOT_STARTED', NULL, 0, 0, 0
                );
                """);
            var ex12 = await act12.Should().ThrowAsync<PostgresException>();
            ex12.Which.SqlState.Should().Be("23503");
            ex12.Which.ConstraintName.Should().Be("fk_ticket_slot_states_section_state_ticket");
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ConsumeSlotAudioPlay_FiveConcurrentRequestsWithMax2_CountsDistinctAttemptsOnly(bool retrySameAttempt)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        const string deviceId = "PG16-AUDIO-RACE-DEV-0001";
        const string sessionToken = "pg16-audio-race-token-1234567890abcdef";
        Guid studentId;
        Guid ticketId;
        Guid slotId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var now = DateTime.UtcNow;
            var qType = new CourseQuestionType
            {
                CourseId = academic.Course.Id,
                Code = "STIMULUS",
                Name = "Ngữ liệu Audio Race",
                ArchetypeCode = QuestionArchetype.StimulusMultiOral,
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = academic.Lecturer.Id
            };
            var structure = new ExamStructure
            {
                CourseId = academic.Course.Id,
                Name = "BP Audio Race",
                StructureKind = ExamStructureKind.Official,
                Version = 1,
                TotalQuestions = 1,
                DurationMinutes = 20,
                CreatedBy = academic.Lecturer.Id,
                IsActive = true
            };
            var section = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Part Audio", DurationMinutes = 20 };
            var slot = new ExamStructureSlot
            {
                Structure = structure,
                Section = section,
                SlotOrderInSection = 1,
                GlobalOrderIndex = 1,
                QuestionType = qType,
                CloId = academic.Clo.Id,
                Difficulty = QuestionDifficulty.Medium,
                MaxPoints = 10.00m,
                MinSubItems = 1,
                MaxSubItems = 3,
                GradingMode = SlotGradingMode.TranscriptRubric,
                MaxAudioPlays = 2
            };
            var question = new ExamQuestion
            {
                CourseId = academic.Course.Id,
                RubricId = academic.Rubric.Id,
                CloId = academic.Clo.Id,
                QuestionType = qType,
                Structure = structure,
                Title = "Audio Stimulus Q",
                Content = "Listen and answer",
                AudioObjectKey = $"exam-media/questions/{academic.Course.Id:D}/000000000000000000000000000000b1.mp3"
            };
            var item1 = new ExamQuestionItem { ExamQuestion = question, OrderIndex = 1, PromptText = "Sub Q1", InternalWeight = 1.00m };
            var set = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "AUDIO-RACE-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "Audio Race Session", ExamDate = DateOnly.FromDateTime(now) };
            var sessionSet = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set, Structure = structure, HandedOverBy = academic.Lecturer.Id, HandedOverAt = now };
            var candidate = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca Audio Race", RoomLab = "Lab 1", StartTime = now.AddMinutes(-5), EndTime = now.AddMinutes(55), Status = "in_progress", IsExamPublished = true };
            var ticket = new StudentExamTicket
            {
                Shift = shift,
                StudentId = academic.Student.Id,
                Candidate = candidate,
                SessionSet = sessionSet,
                SeatNumber = 1,
                Status = ExamTicketStatus.InProgress,
                DeviceId = deviceId,
                DeviceLockedAt = now.AddMinutes(-2),
                DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken),
                ExamStartedAt = now.AddMinutes(-2),
                ExamDeadlineUtc = now.AddMinutes(18)
            };
            var sectionState = new TicketSectionState
            {
                Ticket = ticket,
                Section = section,
                SectionOrderIndex = 1,
                Status = TicketSectionStatus.InProgress,
                AllocatedSeconds = 1200,
                StartedAt = now.AddMinutes(-2),
                DeadlineUtc = now.AddMinutes(18)
            };
            var slotState = new TicketSlotState
            {
                Ticket = ticket,
                SectionState = sectionState,
                Slot = slot,
                SlotOrderInSection = 1,
                Status = TicketSlotStatus.InProgress,
                AllocatedSeconds = null,
                CarryOverSeconds = 0,
                StartedAt = now.AddMinutes(-2),
                DeadlineUtc = null,
                UnusedSecondsCarriedOut = 0,
                AudioPlayCount = 0,
                MaxAudioPlays = 2
            };

            seed.AddRange(qType, structure, section, slot, question, item1, set, session, sessionSet, candidate, shift, ticket, sectionState, slotState,
                new ExamSetQuestion { ExamSet = set, ExamQuestion = question, StructureSlot = slot, OrderIndex = 1 });
            await seed.SaveChangesAsync();

            studentId = academic.Student.Id;
            ticketId = ticket.Id;
            slotId = slot.Id;
        }

        var attemptId = Guid.NewGuid();
        using var gate = new ManualResetEventSlim(false);
        var tasks = Enumerable.Range(0, 5).Select(_ => Task.Run(async () =>
        {
            gate.Wait();
            await using var ctx = database.CreateContext();
            return await new ConsumeSlotAudioPlayCommandHandler(ctx).Handle(
                new ConsumeSlotAudioPlayCommand(studentId, ticketId, slotId, retrySameAttempt ? attemptId : Guid.NewGuid(), deviceId, sessionToken),
                CancellationToken.None);
        })).ToArray();

        gate.Set();
        var results = await Task.WhenAll(tasks);

        results.Count(r => r.IsSuccess).Should().Be(retrySameAttempt ? 5 : 2);
        results.Count(r => !r.IsSuccess && r.Error.Contains("AUDIO_PLAY_LIMIT_EXCEEDED", StringComparison.Ordinal))
            .Should().Be(retrySameAttempt ? 0 : 3);
        if (retrySameAttempt)
        {
            results.Should().OnlyContain(r => r.Value.AudioPlayCount == 1 && r.Value.RemainingAudioPlays == 1);
        }

        await using var verifyCtx = database.CreateContext();
        var persistedState = await verifyCtx.TicketSlotStates.AsNoTracking()
            .SingleAsync(s => s.TicketId == ticketId && s.SlotId == slotId);
        persistedState.AudioPlayCount.Should().Be(retrySameAttempt ? 1 : 2);
        persistedState.LastAudioPlayedAt.Should().NotBeNull();

        if (retrySameAttempt)
        {
            // Two local journals racing for the final play must not each receive an allowance.
            var grants = await Task.WhenAll(Enumerable.Range(0, 2).Select(async _ =>
            {
                await using var ctx = database.CreateContext();
                return await new OfflineAudioCommandHandler(ctx).Handle(
                    new(studentId, ticketId, new(Guid.NewGuid(), []), deviceId, sessionToken), default);
            }));
            var granted = grants.Single(r => r.IsSuccess).Value;
            grants.Single(r => !r.IsSuccess).Error.Should().Contain("AUDIO_LEASE_CONFLICT");
            granted.Slots.Single().Should().Be(new OfflineAudioCounter(slotId, 1, 2, 1));
            var reports = await Task.WhenAll(Enumerable.Range(0, 3).Select(async _ =>
            {
                await using var ctx = database.CreateContext();
                return await new OfflineAudioCommandHandler(ctx).Handle(
                    new(studentId, ticketId, new(granted.LeaseId, [new(slotId, 2)]), deviceId, sessionToken), default);
            }));
            reports.Should().OnlyContain(r => r.IsSuccess && r.Value.Slots.Single().RemainingAudioPlays == 0);
            (await verifyCtx.AuditLogs.CountAsync(a => a.EntityId == persistedState.Id &&
                a.Action == "KIOSK_SLOT_AUDIO_RECONCILED")).Should().Be(1);
        }
    }

    [Fact]
    public async Task SaveWritingDraft_OptimisticLock_RejectsStaleDraftVersion2AfterVersion3_AndPreservesVersion3()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        const string deviceId = "PG16-WRITING-DEV-0001";
        const string sessionToken = "pg16-writing-draft-token-1234567890abcd";
        Guid studentId;
        Guid ticketId;
        Guid questionId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var now = DateTime.UtcNow;
            var writingType = new CourseQuestionType
            {
                CourseId = academic.Course.Id,
                Code = "WRITING",
                Name = "Tự luận PG16",
                ArchetypeCode = QuestionArchetype.TextWriting,
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = academic.Lecturer.Id
            };
            var structure = new ExamStructure
            {
                CourseId = academic.Course.Id,
                Name = "BP Writing PG16",
                StructureKind = ExamStructureKind.Official,
                Version = 1,
                TotalQuestions = 1,
                DurationMinutes = 30,
                CreatedBy = academic.Lecturer.Id,
                IsActive = true
            };
            var section = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Writing Section", DurationMinutes = 30 };
            var slot = new ExamStructureSlot
            {
                Structure = structure,
                Section = section,
                SlotOrderInSection = 1,
                GlobalOrderIndex = 1,
                QuestionType = writingType,
                CloId = academic.Clo.Id,
                Difficulty = QuestionDifficulty.Medium,
                MaxPoints = 10.00m,
                GradingMode = SlotGradingMode.TextRubric,
                HasFollowUp = false,
                MaxFollowUpQuestions = 0
            };
            var question = new ExamQuestion
            {
                CourseId = academic.Course.Id,
                RubricId = academic.Rubric.Id,
                CloId = academic.Clo.Id,
                QuestionType = writingType,
                Structure = structure,
                Title = "Writing Essay",
                Content = "Write 150-300 words.",
                AuthoringConfigJson = "{\"minWords\":150,\"maxWords\":300}"
            };
            var set = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "WR-PG16-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "Writing Session", ExamDate = DateOnly.FromDateTime(now) };
            var sessionSet = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set, Structure = structure, HandedOverBy = academic.Lecturer.Id, HandedOverAt = now };
            var candidate = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca Writing", RoomLab = "Lab 2", StartTime = now.AddMinutes(-5), EndTime = now.AddMinutes(55), Status = "in_progress", IsExamPublished = true };
            var ticket = new StudentExamTicket
            {
                Shift = shift,
                StudentId = academic.Student.Id,
                Candidate = candidate,
                SessionSet = sessionSet,
                SeatNumber = 1,
                Status = ExamTicketStatus.InProgress,
                DeviceId = deviceId,
                DeviceLockedAt = now.AddMinutes(-2),
                DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken),
                ExamStartedAt = now.AddMinutes(-2),
                ExamDeadlineUtc = now.AddMinutes(28)
            };
            var sectionState = new TicketSectionState
            {
                Ticket = ticket,
                Section = section,
                SectionOrderIndex = 1,
                Status = TicketSectionStatus.InProgress,
                AllocatedSeconds = 1800,
                StartedAt = now.AddMinutes(-2),
                DeadlineUtc = now.AddMinutes(28)
            };

            seed.AddRange(writingType, structure, section, slot, question, set, session, sessionSet, candidate, shift, ticket, sectionState,
                new ExamSetQuestion { ExamSet = set, ExamQuestion = question, StructureSlot = slot, OrderIndex = 1 });
            await seed.SaveChangesAsync();

            studentId = academic.Student.Id;
            ticketId = ticket.Id;
            questionId = question.Id;
        }

        // 1. Lưu bản nháp version 3 -> thành công
        await using (var ctxV3 = database.CreateContext())
        {
            var resV3 = await new SaveWritingDraftCommandHandler(ctxV3).Handle(
                new SaveWritingDraftCommand(studentId, ticketId, questionId, null, "Authoritative draft version 3 text.", 3, 180, null, deviceId, sessionToken),
                CancellationToken.None);
            resV3.IsSuccess.Should().BeTrue(resV3.Error);
            resV3.Value.DraftVersion.Should().Be(3);
            resV3.Value.IdempotentReplay.Should().BeFalse();
        }

        // 2. Gửi bản cũ version 2 -> 409 STALE_DRAFT_VERSION và bảo toàn nguyên vẹn bản 3
        await using (var ctxV2 = database.CreateContext())
        {
            var resV2 = await new SaveWritingDraftCommandHandler(ctxV2).Handle(
                new SaveWritingDraftCommand(studentId, ticketId, questionId, null, "Stale version 2 text MUST NOT overwrite.", 2, 120, null, deviceId, sessionToken),
                CancellationToken.None);
            resV2.IsSuccess.Should().BeFalse();
            resV2.Error.Should().Contain("STALE_DRAFT_VERSION");
            resV2.Error.Should().Contain("currentDraftVersion=3");
        }

        // Xác minh bản 3 vẫn nguyên vẹn trong PostgreSQL 16
        await using (var verifyV3 = database.CreateContext())
        {
            var persisted = await verifyV3.ExamQuestionSubmissions.AsNoTracking()
                .SingleAsync(s => s.TicketId == ticketId && s.ExamQuestionId == questionId && s.QuestionItemId == null);
            persisted.DraftVersion.Should().Be(3);
            persisted.WrittenAnswerText.Should().Be("Authoritative draft version 3 text.");
            persisted.GradingStatus.Should().Be("draft");
            persisted.AudioObjectKey.Should().BeNull();
        }

        // 3. Gửi lại đúng version 3 -> idempotent replay 200 OK
        await using (var ctxReplay = database.CreateContext())
        {
            var replay = await new SaveWritingDraftCommandHandler(ctxReplay).Handle(
                new SaveWritingDraftCommand(studentId, ticketId, questionId, null, "Authoritative draft version 3 text.", 3, 180, null, deviceId, sessionToken),
                CancellationToken.None);
            replay.IsSuccess.Should().BeTrue(replay.Error);
            replay.Value.IdempotentReplay.Should().BeTrue();
            replay.Value.DraftVersion.Should().Be(3);
        }

        // 4. Gửi version 4 mới hơn -> SQL nguyên tử WHERE draft_version < 4 cập nhật sạch
        await using (var ctxV4 = database.CreateContext())
        {
            var resV4 = await new SaveWritingDraftCommandHandler(ctxV4).Handle(
                new SaveWritingDraftCommand(studentId, ticketId, questionId, null, "Updated version 4 essay text.", 4, 240, null, deviceId, sessionToken),
                CancellationToken.None);
            resV4.IsSuccess.Should().BeTrue(resV4.Error);
            resV4.Value.DraftVersion.Should().Be(4);
            resV4.Value.IdempotentReplay.Should().BeFalse();
        }

        await using (var verifyV4 = database.CreateContext())
        {
            var persisted = await verifyV4.ExamQuestionSubmissions.AsNoTracking()
                .SingleAsync(s => s.TicketId == ticketId && s.ExamQuestionId == questionId && s.QuestionItemId == null);
            persisted.DraftVersion.Should().Be(4);
            persisted.WrittenAnswerText.Should().Be("Updated version 4 essay text.");
        }
    }

    [Fact]
    public async Task OneWayLockInterceptor_BlocksModifyDeleteAndInsertOnTicketSlotState_WhenTicketIsLockedOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid ticketId;
        Guid sectionStateId;
        Guid slot1Id;
        Guid slot2Id;
        Guid slotStateId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var now = DateTime.UtcNow;
            var qType = new CourseQuestionType { CourseId = academic.Course.Id, Code = "OWL", Name = "OneWayLock Slot", DisplayOrder = 1, IsActive = true, CreatedBy = academic.Lecturer.Id };
            var structure = new ExamStructure { CourseId = academic.Course.Id, Name = "BP OWL", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 2, DurationMinutes = 20, CreatedBy = academic.Lecturer.Id, IsActive = true };
            var section = new ExamStructureSection { Structure = structure, OrderIndex = 1, Title = "Part 1", DurationMinutes = 20, HasStrictSlotTimers = true };
            var slot1 = new ExamStructureSlot { Structure = structure, Section = section, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m, DurationSeconds = 600, MaxAudioPlays = 2 };
            var slot2 = new ExamStructureSlot { Structure = structure, Section = section, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionType = qType, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m, DurationSeconds = 600, MaxAudioPlays = 2 };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "OWL Session", ExamDate = DateOnly.FromDateTime(now) };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca OWL", RoomLab = "L9", StartTime = now.AddHours(-2), EndTime = now.AddHours(-1), Status = "completed" };
            var cand = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = academic.Lecturer.Id };
            var ticket = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = cand, SeatNumber = 1, Status = ExamTicketStatus.Submitted, IsLocked = false };
            var secState = new TicketSectionState
            {
                Ticket = ticket,
                Section = section,
                SectionOrderIndex = 1,
                Status = TicketSectionStatus.Completed,
                AllocatedSeconds = 1200,
                StartedAt = now.AddHours(-2),
                DeadlineUtc = now.AddHours(-1).AddMinutes(-40),
                CompletedAt = now.AddHours(-1).AddMinutes(-45),
                CompletionReason = SectionCompletionReason.ExamSubmitted
            };
            var slotState = new TicketSlotState
            {
                Ticket = ticket,
                SectionState = secState,
                Slot = slot1,
                SlotOrderInSection = 1,
                Status = TicketSlotStatus.Completed,
                AllocatedSeconds = 600,
                StartedAt = now.AddHours(-2),
                DeadlineUtc = now.AddHours(-1).AddMinutes(-50),
                CompletedAt = now.AddHours(-1).AddMinutes(-52),
                CompletionReason = SlotCompletionReason.ExamSubmitted,
                AudioPlayCount = 1,
                MaxAudioPlays = 2
            };

            seed.AddRange(qType, structure, section, slot1, slot2, session, shift, cand, ticket, secState, slotState);
            await seed.SaveChangesAsync();

            // Niêm phong khóa một chiều (One-Way Lock) trên vé
            ticket.Status = ExamTicketStatus.Published;
            ticket.IsLocked = true;
            await seed.SaveChangesAsync();

            ticketId = ticket.Id;
            sectionStateId = secState.Id;
            slot1Id = slot1.Id;
            slot2Id = slot2.Id;
            slotStateId = slotState.Id;
        }

        // 1. Sửa TicketSlotState của vé đã khóa -> OneWayLockException
        await using (var ctxUpdate = database.CreateContext())
        {
            var tracked = await ctxUpdate.TicketSlotStates.SingleAsync(s => s.Id == slotStateId);
            tracked.AudioPlayCount = 2;
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxUpdate.SaveChangesAsync());
        }

        // 2. Xóa TicketSlotState của vé đã khóa -> OneWayLockException
        await using (var ctxDelete = database.CreateContext())
        {
            var tracked = await ctxDelete.TicketSlotStates.SingleAsync(s => s.Id == slotStateId);
            ctxDelete.TicketSlotStates.Remove(tracked);
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxDelete.SaveChangesAsync());
        }

        // 3. Chèn mới TicketSlotState lên vé đã khóa -> OneWayLockException
        await using (var ctxInsert = database.CreateContext())
        {
            ctxInsert.TicketSlotStates.Add(new TicketSlotState
            {
                TicketId = ticketId,
                SectionStateId = sectionStateId,
                SlotId = slot2Id,
                SlotOrderInSection = 2,
                Status = TicketSlotStatus.NotStarted,
                AllocatedSeconds = 600,
                MaxAudioPlays = 2
            });
            await Assert.ThrowsAsync<OneWayLockException>(() => ctxInsert.SaveChangesAsync());
        }

        // 4. Xác minh trạng thái gốc vẫn bất biến trong PG16
        await using var verifyCtx = database.CreateContext();
        var preserved = await verifyCtx.TicketSlotStates.AsNoTracking().SingleAsync(s => s.Id == slotStateId);
        preserved.AudioPlayCount.Should().Be(1);
        preserved.SlotId.Should().Be(slot1Id);
    }
}
