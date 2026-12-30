using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class Ct1EnglishPracticeBankPostgresTests(PostgresFixture fixture)
{
    [Fact]
    public async Task Migration34_PassesAllReconcilerProbes_AndEnforcesNullsNotDistinctAndCompositeFks()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid courseId;
        Guid otherCourseId;
        Guid rubricId;
        Guid cloId;
        Guid studentId;
        Guid lecturerId;
        Guid validTypeId;
        Guid otherCourseTypeId;
        Guid multiItemQuestionId;
        Guid otherQuestionId;
        Guid item1Id;
        Guid item2Id;
        Guid otherQuestionItemId;
        Guid practiceSessionId;
        Guid mockSessionId;
        Guid inClassShiftId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            courseId = academic.Course.Id;
            rubricId = academic.Rubric.Id;
            cloId = academic.Clo.Id;
            studentId = academic.Student.Id;
            lecturerId = academic.Lecturer.Id;

            var otherCourse = new Course
            {
                Code = "CT1OTH",
                Name = "Other Course",
                SemesterId = academic.Course.SemesterId,
                IsActive = true
            };
            seed.Courses.Add(otherCourse);
            await seed.SaveChangesAsync();
            otherCourseId = otherCourse.Id;

            var validType = new CourseQuestionType
            {
                CourseId = courseId,
                Code = "READ_ALOUD_CLOZE",
                Name = "Read Aloud Cloze",
                ArchetypeCode = QuestionArchetype.OralClozeReadAloud,
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = lecturerId
            };
            var otherType = new CourseQuestionType
            {
                CourseId = otherCourseId,
                Code = "OTHER_TYPE",
                Name = "Other Course Type",
                ArchetypeCode = QuestionArchetype.OralStandard,
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = lecturerId
            };
            seed.CourseQuestionTypes.AddRange(validType, otherType);
            await seed.SaveChangesAsync();
            validTypeId = validType.Id;
            otherCourseTypeId = otherType.Id;

            var q1 = new PracticeQuestion
            {
                CourseId = courseId,
                CloId = cloId,
                QuestionTypeId = validTypeId,
                RubricId = rubricId,
                Title = "Cloze Multi Item",
                Content = "Passage",
                AudioObjectKey = $"exam-media/questions/{courseId:D}/sample.mp3",
                AuthoringConfigJson = "{\"partLabel\":\"Part 1\"}",
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            var q2 = new PracticeQuestion
            {
                CourseId = courseId,
                CloId = cloId,
                QuestionTypeId = validTypeId,
                RubricId = rubricId,
                Title = "Other Practice Question",
                Content = "Other Passage",
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            seed.PracticeQuestions.AddRange(q1, q2);
            await seed.SaveChangesAsync();
            multiItemQuestionId = q1.Id;
            otherQuestionId = q2.Id;

            var item1 = new PracticeQuestionItem
            {
                PracticeQuestionId = multiItemQuestionId,
                OrderIndex = 1,
                PromptText = "Blank 1",
                ExpectedAnswer = "routine",
                InternalWeight = 1.0000m
            };
            var item2 = new PracticeQuestionItem
            {
                PracticeQuestionId = multiItemQuestionId,
                OrderIndex = 2,
                PromptText = "Blank 2",
                ExpectedAnswer = "focus",
                InternalWeight = 1.0000m
            };
            var otherItem = new PracticeQuestionItem
            {
                PracticeQuestionId = otherQuestionId,
                OrderIndex = 1,
                PromptText = "Other Blank 1",
                ExpectedAnswer = "access",
                InternalWeight = 1.0000m
            };
            seed.PracticeQuestionItems.AddRange(item1, item2, otherItem);

            var pSession = new PracticeSession
            {
                CourseId = courseId,
                StudentId = studentId,
                PracticeMode = PracticeMode.PerQuestion,
                SelectedQuestionTypeIdsJson = $"[\"{validTypeId:D}\"]"
            };
            var mSession = new MockExamSession
            {
                CourseId = courseId,
                StudentId = studentId,
                ExpiresAt = DateTime.UtcNow.AddMinutes(20)
            };
            var cls = new Class
            {
                CourseId = courseId,
                SemesterId = academic.Course.SemesterId,
                LecturerId = lecturerId,
                Code = "CT1-CLS",
                Name = "CT1 Class",
                JoinCode = "CT1JOIN",
                IsActive = true
            };
            seed.Classes.Add(cls);
            var shift = new InClassExamShift
            {
                Class = cls,
                LecturerId = lecturerId,
                ShiftName = "CT1 Question Types Shift",
                QuestionPoolMode = "QUESTION_TYPES",
                TotalQuestionsPerStudent = 2,
                StartTime = DateTime.UtcNow.AddMinutes(-5),
                EndTime = DateTime.UtcNow.AddMinutes(30),
                TotpSecretKey = "U0VDUkVU",
                Status = "IN_PROGRESS"
            };
            seed.PracticeSessions.Add(pSession);
            seed.MockExamSessions.Add(mSession);
            seed.InClassExamShifts.Add(shift);
            seed.InClassShiftParticipants.Add(new InClassShiftParticipant
            {
                Shift = shift,
                StudentId = studentId,
                Status = "JOINED"
            });
            seed.InClassShiftTypeAllocations.Add(new InClassShiftTypeAllocation
            {
                Shift = shift,
                QuestionTypeId = validTypeId,
                QuestionCount = 2
            });
            seed.InClassShiftSelectedQuestions.Add(new InClassShiftSelectedQuestion
            {
                Shift = shift,
                PracticeQuestionId = multiItemQuestionId
            });
            await seed.SaveChangesAsync();

            item1Id = item1.Id;
            item2Id = item2.Id;
            otherQuestionItemId = otherItem.Id;
            practiceSessionId = pSession.Id;
            mockSessionId = mSession.Id;
            inClassShiftId = shift.Id;
        }

        // 1. Reconciler probes pass on live PG16
        await using (var probeCtx = database.CreateContext())
        {
            await PostgresSchemaReconciler.ReconcilePostMigrationAsync(probeCtx);
            await PostgresSchemaReconciler.VerifyEnglishPracticeBankSchemaInvariantsAsync(probeCtx);
        }

        // 2. Composite FK rejects cross-course QuestionTypeId on practice_questions (23503)
        await using (var crossCourseCtx = database.CreateContext())
        {
            crossCourseCtx.PracticeQuestions.Add(new PracticeQuestion
            {
                CourseId = courseId,
                CloId = cloId,
                QuestionTypeId = otherCourseTypeId,
                RubricId = rubricId,
                Title = "Invalid Cross Course Type",
                Content = "Content"
            });
            var act = () => crossCourseCtx.SaveChangesAsync();
            var ex = await act.Should().ThrowAsync<DbUpdateException>();
            ex.Which.InnerException.Should().BeOfType<PostgresException>()
                .Which.ConstraintName.Should().Be("fk_practice_questions_question_type_course");
        }

        // 3. Composite FK rejects cross-question QuestionItemId on practice_answers (23503)
        await using (var crossItemCtx = database.CreateContext())
        {
            crossItemCtx.PracticeAnswers.Add(new PracticeAnswer
            {
                SessionId = practiceSessionId,
                QuestionId = multiItemQuestionId,
                QuestionItemId = otherQuestionItemId,
                StudentId = studentId,
                AnswerText = "routine",
                InputModality = "TEXT"
            });
            var act = () => crossItemCtx.SaveChangesAsync();
            var ex = await act.Should().ThrowAsync<DbUpdateException>();
            ex.Which.InnerException.Should().BeOfType<PostgresException>()
                .Which.ConstraintName.Should().Be("fk_practice_answers_question_item_question");
        }

        // 4. PG16 NULLS NOT DISTINCT on practice_answers: allows distinct items, blocks duplicate NULL item
        await using (var paCtx = database.CreateContext())
        {
            paCtx.PracticeAnswers.AddRange(
                new PracticeAnswer
                {
                    SessionId = practiceSessionId,
                    QuestionId = multiItemQuestionId,
                    QuestionItemId = item1Id,
                    StudentId = studentId,
                    OrderIndex = 1,
                    AnswerText = "routine",
                    InputModality = "TEXT"
                },
                new PracticeAnswer
                {
                    SessionId = practiceSessionId,
                    QuestionId = multiItemQuestionId,
                    QuestionItemId = item2Id,
                    StudentId = studentId,
                    OrderIndex = 2,
                    AnswerText = "focus",
                    InputModality = "TEXT"
                },
                new PracticeAnswer
                {
                    SessionId = practiceSessionId,
                    QuestionId = otherQuestionId,
                    QuestionItemId = null,
                    StudentId = studentId,
                    OrderIndex = 3,
                    AnswerText = "whole question voice",
                    InputModality = "VOICE"
                });
            await paCtx.SaveChangesAsync();
        }

        await using (var paDupNullCtx = database.CreateContext())
        {
            paDupNullCtx.PracticeAnswers.Add(new PracticeAnswer
            {
                SessionId = practiceSessionId,
                QuestionId = otherQuestionId,
                QuestionItemId = null,
                StudentId = studentId,
                OrderIndex = 4,
                AnswerText = "duplicate null item",
                InputModality = "VOICE"
            });
            var act = () => paDupNullCtx.SaveChangesAsync();
            var ex = await act.Should().ThrowAsync<DbUpdateException>();
            var pg = ex.Which.InnerException.Should().BeOfType<PostgresException>().Subject;
            pg.SqlState.Should().Be("23505");
            pg.ConstraintName.Should().Be("uq_practice_answers_session_question_main");
        }

        // 5. PG16 NULLS NOT DISTINCT on mock_exam_answers + follow-up filter compatibility
        await using (var maCtx = database.CreateContext())
        {
            var mainNull = new MockExamAnswer
            {
                SessionId = mockSessionId,
                QuestionId = otherQuestionId,
                QuestionItemId = null,
                OrderIndex = 1,
                AnswerText = "main voice",
                InputModality = "VOICE"
            };
            maCtx.MockExamAnswers.AddRange(
                mainNull,
                new MockExamAnswer
                {
                    SessionId = mockSessionId,
                    QuestionId = multiItemQuestionId,
                    QuestionItemId = item1Id,
                    OrderIndex = 2,
                    AnswerText = "item 1",
                    InputModality = "VOICE"
                },
                new MockExamAnswer
                {
                    SessionId = mockSessionId,
                    QuestionId = multiItemQuestionId,
                    QuestionItemId = item2Id,
                    OrderIndex = 3,
                    AnswerText = "item 2",
                    InputModality = "VOICE"
                });
            await maCtx.SaveChangesAsync();

            // SE follow-up sharing (session_id, question_id, NULL) MUST be allowed because filter is is_follow_up = false AND parent_answer_id IS NULL
            maCtx.MockExamAnswers.Add(new MockExamAnswer
            {
                SessionId = mockSessionId,
                QuestionId = otherQuestionId,
                QuestionItemId = null,
                OrderIndex = 4,
                IsFollowUp = true,
                ParentAnswerId = mainNull.Id,
                PromptText = "Follow up",
                AnswerText = "follow up voice",
                InputModality = "VOICE"
            });
            await maCtx.SaveChangesAsync();
        }

        await using (var maDupNullCtx = database.CreateContext())
        {
            maDupNullCtx.MockExamAnswers.Add(new MockExamAnswer
            {
                SessionId = mockSessionId,
                QuestionId = otherQuestionId,
                QuestionItemId = null,
                OrderIndex = 5,
                AnswerText = "dup main null",
                InputModality = "VOICE"
            });
            var act = () => maDupNullCtx.SaveChangesAsync();
            var ex = await act.Should().ThrowAsync<DbUpdateException>();
            var pg = ex.Which.InnerException.Should().BeOfType<PostgresException>().Subject;
            pg.SqlState.Should().Be("23505");
            pg.ConstraintName.Should().Be("uq_mock_exam_answers_session_question_item");
        }

        // 6. Hot-path SQL LoadInClassSubmissionSnapshotAsync + PersistInClassSubmissionAtomicAsync with question_item_id + input_modality
        await using (var icCtx = database.CreateContext())
        {
            var snapBefore = await icCtx.LoadInClassSubmissionSnapshotAsync(
                inClassShiftId,
                studentId,
                multiItemQuestionId,
                followUpIndex: 0,
                questionItemId: item1Id,
                CancellationToken.None);
            snapBefore.Should().NotBeNull();
            snapBefore!.ExistingSubmission.Should().BeNull();

            await using var tx = await icCtx.Database.BeginTransactionAsync();
            await icCtx.PersistInClassSubmissionAtomicAsync(
                new InClassExamSubmission
                {
                    ShiftId = inClassShiftId,
                    StudentId = studentId,
                    QuestionId = multiItemQuestionId,
                    QuestionItemId = item1Id,
                    InputModality = "TEXT",
                    Transcript = "routine",
                    Status = "SUBMITTED"
                },
                snapBefore.Participant!,
                "IN_PROGRESS",
                CancellationToken.None);
            await tx.CommitAsync();

            var snapAfterItem1 = await icCtx.LoadInClassSubmissionSnapshotAsync(
                inClassShiftId,
                studentId,
                multiItemQuestionId,
                followUpIndex: 0,
                questionItemId: item1Id,
                CancellationToken.None);
            snapAfterItem1!.ExistingSubmission.Should().NotBeNull();
            snapAfterItem1.ExistingSubmission!.QuestionItemId.Should().Be(item1Id);
            snapAfterItem1.ExistingSubmission.InputModality.Should().Be("TEXT");

            var snapItem2 = await icCtx.LoadInClassSubmissionSnapshotAsync(
                inClassShiftId,
                studentId,
                multiItemQuestionId,
                followUpIndex: 0,
                questionItemId: item2Id,
                CancellationToken.None);
            snapItem2!.ExistingSubmission.Should().BeNull("item2 has not been submitted yet");
        }

        // 7. DevelopmentDataSeeder.SeedAsync runs idempotently on PostgreSQL 16
        await using (var seedCtx = database.CreateContext())
        {
            await DevelopmentDataSeeder.SeedAsync(seedCtx);
            await DevelopmentDataSeeder.SeedAsync(seedCtx);

            var ent001 = await seedCtx.Courses.SingleAsync(c => c.Code == "ENT001");
            var clozeCount = await seedCtx.PracticeQuestions
                .CountAsync(q => q.CourseId == ent001.Id && q.QuestionType != null && q.QuestionType.Code == "READ_ALOUD_CLOZE");
            clozeCount.Should().BeGreaterThanOrEqualTo(2);
        }
    }
}
