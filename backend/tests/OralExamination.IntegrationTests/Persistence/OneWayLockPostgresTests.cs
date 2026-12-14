using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

/// <summary>
/// Exercises the registered SaveChanges interceptor against migrated PostgreSQL.
/// This is not a claim that raw SQL/ExecuteUpdate is protected by that interceptor.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class OneWayLockPostgresTests(PostgresFixture fixture)
{
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task LockedTicket_UpdateOrDeleteIsRejected_AndOriginalPersists(bool asyncSave, bool delete)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid ticketId;
        await using (var seedContext = database.CreateContext())
        {
            ticketId = (await TestData.OfficialAsync(seedContext, locked: true)).Ticket.Id;
        }

        await using (var writeContext = database.CreateContext())
        {
            var ticket = await writeContext.StudentExamTickets.SingleAsync(item => item.Id == ticketId);
            if (delete) writeContext.StudentExamTickets.Remove(ticket);
            else ticket.SeatNumber = 2;

            await AssertRejectedAsync(writeContext, asyncSave);
        }

        await using var verify = database.CreateContext();
        var persisted = await verify.StudentExamTickets.SingleAsync(item => item.Id == ticketId);
        persisted.IsLocked.Should().BeTrue();
        persisted.SeatNumber.Should().Be(1);
        persisted.Status.Should().Be("LOCKED");
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task LockedAudit_UpdateOrDeleteIsRejected_AndScorePersists(bool asyncSave, bool delete)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid auditId;
        await using (var seedContext = database.CreateContext())
        {
            var official = await TestData.OfficialAsync(seedContext, locked: false);
            var audit = new LecturerAudit
            {
                TicketId = official.Ticket.Id, LecturerId = official.Academic.Lecturer.Id,
                OriginalAiScore = 7m, AuditedScore = 7m, OverrideReason = "Original audit", IsLocked = true
            };
            official.Ticket.Status = "LOCKED";
            official.Ticket.IsLocked = true;
            seedContext.LecturerAudits.Add(audit);
            await seedContext.SaveChangesAsync();
            auditId = audit.Id;
        }

        await using (var writeContext = database.CreateContext())
        {
            var audit = await writeContext.LecturerAudits.SingleAsync(item => item.Id == auditId);
            if (delete) writeContext.LecturerAudits.Remove(audit);
            else audit.AuditedScore = 9m;

            await AssertRejectedAsync(writeContext, asyncSave);
        }

        await using var verify = database.CreateContext();
        var persisted = await verify.LecturerAudits.SingleAsync(item => item.Id == auditId);
        persisted.IsLocked.Should().BeTrue();
        persisted.AuditedScore.Should().Be(7m);
        persisted.OverrideReason.Should().Be("Original audit");
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task LockedInClassShift_UpdateOrDeleteIsRejected_AndAggregatePersists(bool asyncSave, bool delete)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        InClassData data;
        await using (var seedContext = database.CreateContext())
        {
            data = await SeedInClassAsync(seedContext);
        }

        await using (var writeContext = database.CreateContext())
        {
            var shift = await writeContext.InClassExamShifts.SingleAsync(item => item.Id == data.ShiftId);
            if (delete) writeContext.InClassExamShifts.Remove(shift);
            else shift.Description = "Unauthorized change";

            await AssertRejectedAsync(writeContext, asyncSave);
        }

        await using var verify = database.CreateContext();
        var persisted = await verify.InClassExamShifts.SingleAsync(item => item.Id == data.ShiftId);
        persisted.IsLocked.Should().BeTrue();
        persisted.Status.Should().Be("FINALIZED");
        persisted.Description.Should().Be("Original locked shift");
        (await verify.InClassExamSubmissions.AnyAsync(item => item.Id == data.SubmissionId)).Should().BeTrue();
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task SubmissionOfLockedInClassShift_UpdateOrDeleteIsRejected_WithoutLoadingParent(bool asyncSave, bool delete)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        InClassData data;
        await using (var seedContext = database.CreateContext())
        {
            data = await SeedInClassAsync(seedContext);
        }

        await using (var writeContext = database.CreateContext())
        {
            var submission = await writeContext.InClassExamSubmissions.SingleAsync(item => item.Id == data.SubmissionId);
            writeContext.ChangeTracker.Entries<InClassExamShift>().Should().BeEmpty();
            if (delete) writeContext.InClassExamSubmissions.Remove(submission);
            else submission.FinalScore = 9m;

            await AssertRejectedAsync(writeContext, asyncSave);
        }

        await using var verify = database.CreateContext();
        var persisted = await verify.InClassExamSubmissions.SingleAsync(item => item.Id == data.SubmissionId);
        persisted.FinalScore.Should().Be(7m);
        persisted.Transcript.Should().Be("Original submitted answer");
        (await verify.InClassExamShifts.SingleAsync(item => item.Id == data.ShiftId)).IsLocked.Should().BeTrue();
    }

    [Fact]
    public async Task LockedInClassShift_AtomicSubmissionPersist_IsRejected_AndPersistsNothing()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid shiftId;
        Guid studentId;
        Guid questionId;
        Guid participantId;

        await using (var seedContext = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seedContext);
            var suffix = Guid.NewGuid().ToString("N")[..8];
            var examClass = new Class
            {
                Code = "IT-ALOCK-" + suffix, Name = "Atomic lock class", JoinCode = "AL" + suffix,
                CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId,
                LecturerId = academic.Lecturer.Id
            };
            var question = new PracticeQuestion
            {
                CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id,
                Title = "Atomic lock question", Content = "Explain atomic OneWayLock."
            };
            var shift = new InClassExamShift
            {
                Class = examClass, LecturerId = academic.Lecturer.Id, ShiftName = "Locked atomic shift",
                TotpSecretKey = "ATOMIC-LOCK-TEST", StartTime = DateTime.UtcNow.AddHours(-1),
                EndTime = DateTime.UtcNow, Status = "FINALIZED", IsLocked = true, FinalizedAt = DateTime.UtcNow
            };
            var participant = new InClassShiftParticipant
            {
                Shift = shift, StudentId = academic.Student.Id, AssignedQuestion = question,
                AssignedQuestionIdsJson = $"[\"{question.Id}\"]", Status = "JOINED"
            };
            seedContext.InClassShiftParticipants.Add(participant);
            await seedContext.SaveChangesAsync();
            shiftId = shift.Id;
            studentId = academic.Student.Id;
            questionId = question.Id;
            participantId = participant.Id;
        }

        await using (var writeContext = database.CreateContext())
        {
            var submission = new InClassExamSubmission
            {
                Id = Guid.NewGuid(),
                ShiftId = shiftId,
                StudentId = studentId,
                QuestionId = questionId,
                Transcript = "Unauthorized atomic submit after lock",
                Status = "SUBMITTED",
                SubmittedAt = DateTime.UtcNow
            };
            var participantStub = new InClassShiftParticipant
            {
                Id = participantId,
                ShiftId = shiftId,
                StudentId = studentId,
                Status = "JOINED"
            };

            var act = () => writeContext.ExecuteInClassSubmissionAsync(
                shiftId,
                studentId,
                async ct =>
                {
                    await writeContext.PersistInClassSubmissionAtomicAsync(submission, participantStub, "SUBMITTED", ct);
                    return true;
                });

            await act.Should().ThrowAsync<OneWayLockException>();
        }

        await using var verify = database.CreateContext();
        (await verify.InClassExamSubmissions.CountAsync(s => s.ShiftId == shiftId)).Should().Be(0);
        (await verify.InClassShiftParticipants.SingleAsync(p => p.Id == participantId)).Status.Should().Be("JOINED");
    }

    [Fact]
    public async Task ConcurrentFinalizeLock_BlocksAtomicSubmissionWithoutStatusUpdate_ViaEvalPlanQual()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid shiftId;
        Guid studentId;
        Guid questionId;
        Guid participantId;

        await using (var seedContext = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seedContext);
            var suffix = Guid.NewGuid().ToString("N")[..8];
            var examClass = new Class
            {
                Code = "IT-EPQ-" + suffix, Name = "EPQ lock class", JoinCode = "EP" + suffix,
                CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId,
                LecturerId = academic.Lecturer.Id
            };
            var question = new PracticeQuestion
            {
                CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id,
                Title = "EPQ lock question", Content = "Verify FOR SHARE OF s + EPQ lock."
            };
            var shift = new InClassExamShift
            {
                Class = examClass, LecturerId = academic.Lecturer.Id, ShiftName = "Concurrent finalize shift",
                TotpSecretKey = "EPQ-LOCK-TEST", StartTime = DateTime.UtcNow.AddHours(-1),
                EndTime = DateTime.UtcNow.AddHours(1), Status = "CLOSED", IsLocked = false
            };
            var participant = new InClassShiftParticipant
            {
                Shift = shift, StudentId = academic.Student.Id, AssignedQuestion = question,
                AssignedQuestionIdsJson = $"[\"{question.Id}\"]", Status = "IN_PROGRESS"
            };
            seedContext.InClassShiftParticipants.Add(participant);
            await seedContext.SaveChangesAsync();
            shiftId = shift.Id;
            studentId = academic.Student.Id;
            questionId = question.Id;
            participantId = participant.Id;
        }

        // Connection 1 simulates FinalizeInClassShiftGrades: acquires FOR UPDATE on in_class_exam_shifts and sets is_locked = true (uncommitted).
        await using var finalizeConn = new Npgsql.NpgsqlConnection(database.ConnectionString);
        await finalizeConn.OpenAsync();
        await using var finalizeTx = await finalizeConn.BeginTransactionAsync();
        await using (var lockCmd = new Npgsql.NpgsqlCommand(
            "UPDATE in_class_exam_shifts SET is_locked = TRUE, status = 'FINALIZED' WHERE id = @id",
            finalizeConn,
            finalizeTx))
        {
            lockCmd.Parameters.AddWithValue("id", shiftId);
            (await lockCmd.ExecuteNonQueryAsync()).Should().Be(1);
        }

        // Connection 2 attempts atomic follow-up submission with updatedParticipantStatus = null (insert-only batch) while Connection 1 holds FOR UPDATE.
        var submitTask = Task.Run(async () =>
        {
            await using var writeContext = database.CreateContext();
            var submission = new InClassExamSubmission
            {
                Id = Guid.NewGuid(),
                ShiftId = shiftId,
                StudentId = studentId,
                QuestionId = questionId,
                IsFollowUp = true,
                FollowUpIndex = 1,
                Transcript = "Concurrent follow-up racing finalize",
                Status = "SUBMITTED",
                SubmittedAt = DateTime.UtcNow
            };
            var participantStub = new InClassShiftParticipant
            {
                Id = participantId,
                ShiftId = shiftId,
                StudentId = studentId,
                Status = "IN_PROGRESS"
            };

            await writeContext.ExecuteInClassSubmissionAsync(
                shiftId,
                studentId,
                async ct =>
                {
                    await writeContext.PersistInClassSubmissionAtomicAsync(submission, participantStub, updatedParticipantStatus: null, ct);
                    return true;
                });
        });

        // Give Connection 2 time to hit FOR SHARE OF s and block behind Connection 1's FOR UPDATE row lock.
        await Task.Delay(250);
        submitTask.IsCompleted.Should().BeFalse("FOR SHARE OF s must block behind Finalize's FOR UPDATE row lock");

        await finalizeTx.CommitAsync();

        var act = async () => await submitTask.WaitAsync(TimeSpan.FromSeconds(15));
        await act.Should().ThrowAsync<OneWayLockException>(
            "after Finalize commits is_locked=true, PostgreSQL EPQ must re-evaluate NOT s.is_locked and reject the insert");

        await using var verify = database.CreateContext();
        (await verify.InClassExamSubmissions.CountAsync(s => s.ShiftId == shiftId)).Should().Be(0);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ParticipantOfLockedInClassShift_DetachedStubWithUnlockedShiftId_IsRejected(bool asyncSave)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid lockedShiftId;
        Guid unlockedShiftId;
        Guid participantId;
        Guid studentId;

        await using (var seedContext = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seedContext);
            var suffix = Guid.NewGuid().ToString("N")[..8];
            var examClass = new Class
            {
                Code = "IT-STUB-" + suffix, Name = "Detached stub class", JoinCode = "ST" + suffix,
                CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId,
                LecturerId = academic.Lecturer.Id
            };
            var lockedShift = new InClassExamShift
            {
                Class = examClass, LecturerId = academic.Lecturer.Id, ShiftName = "Locked shift",
                TotpSecretKey = "STUB-LOCKED", StartTime = DateTime.UtcNow.AddHours(-2),
                EndTime = DateTime.UtcNow.AddHours(-1), Status = "FINALIZED", IsLocked = true, FinalizedAt = DateTime.UtcNow
            };
            var unlockedShift = new InClassExamShift
            {
                Class = examClass, LecturerId = academic.Lecturer.Id, ShiftName = "Unlocked shift",
                TotpSecretKey = "STUB-OPEN", StartTime = DateTime.UtcNow.AddMinutes(-10),
                EndTime = DateTime.UtcNow.AddHours(1), Status = "IN_PROGRESS", IsLocked = false
            };
            var participant = new InClassShiftParticipant
            {
                Shift = lockedShift, StudentId = academic.Student.Id, Status = "SUBMITTED",
                AssignedQuestionIdsJson = "[]"
            };
            seedContext.InClassExamShifts.AddRange(lockedShift, unlockedShift);
            seedContext.InClassShiftParticipants.Add(participant);
            await seedContext.SaveChangesAsync();
            lockedShiftId = lockedShift.Id;
            unlockedShiftId = unlockedShift.Id;
            participantId = participant.Id;
            studentId = academic.Student.Id;
        }

        // Detached stub spoofs ShiftId = unlockedShiftId while DB row belongs to lockedShiftId (tests OneWayLockInterceptor Concat fast-path).
        await using (var writeContext = database.CreateContext())
        {
            var spoofedStub = new InClassShiftParticipant
            {
                Id = participantId,
                ShiftId = unlockedShiftId,
                StudentId = studentId,
                Status = "JOINED",
                AssignedQuestionIdsJson = "[]"
            };
            writeContext.Attach(spoofedStub);
            writeContext.Entry(spoofedStub).Property(p => p.Status).IsModified = true;

            await AssertRejectedAsync(writeContext, asyncSave);
        }

        await using var verify = database.CreateContext();
        var persisted = await verify.InClassShiftParticipants.SingleAsync(p => p.Id == participantId);
        persisted.ShiftId.Should().Be(lockedShiftId);
        persisted.Status.Should().Be("SUBMITTED");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task LockedTicket_PendingToAcknowledgedIsAllowed_WithoutUnlockingOrChangingGrade(bool asyncSave)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid ticketId;
        await using (var seedContext = database.CreateContext())
        {
            ticketId = (await TestData.OfficialAsync(seedContext, locked: true)).Ticket.Id;
        }

        await using (var writeContext = database.CreateContext())
        {
            var ticket = await writeContext.StudentExamTickets.SingleAsync(item => item.Id == ticketId);
            ticket.StudentAcknowledgementStatus.Should().Be("PENDING");
            ticket.StudentAcknowledgementStatus = "ACKNOWLEDGED";
            if (asyncSave) await writeContext.SaveChangesAsync();
            else writeContext.SaveChanges();
        }

        await using var verify = database.CreateContext();
        var persisted = await verify.StudentExamTickets.SingleAsync(item => item.Id == ticketId);
        persisted.StudentAcknowledgementStatus.Should().Be("ACKNOWLEDGED");
        persisted.IsLocked.Should().BeTrue();
        persisted.Status.Should().Be("LOCKED");
        persisted.SeatNumber.Should().Be(1);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task DirectLecturerAppealApproval_UnlocksLockedGradeAggregate_AndRejectsSpoofedTransitions(bool asyncSave)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid ticketId;
        Guid submissionId;
        Guid auditId;
        Guid assignedAppealId;
        Guid unassignedAppealId;
        Guid lecturerId;
        Guid otherLecturerId;
        Guid sessionId;

        await using (var seed = database.CreateContext())
        {
            var official = await TestData.OfficialAsync(seed, locked: false);
            lecturerId = official.Academic.Lecturer.Id;
            sessionId = official.Ticket.Shift.SessionId;

            var otherLecturer = new User
            {
                Email = $"{Guid.NewGuid():N}@other.example.test",
                FullName = "Other Lecturer",
                Role = UserRole.Lecturer,
                IsActive = true
            };
            var submission = new ExamQuestionSubmission
            {
                TicketId = official.Ticket.Id,
                ExamQuestionId = official.Question.Id,
                AiScore = 6m,
                FinalScore = 6m,
                GradingStatus = "audited"
            };
            var audit = new LecturerAudit
            {
                TicketId = official.Ticket.Id,
                LecturerId = lecturerId,
                OriginalAiScore = 6m,
                AuditedScore = 6m,
                OverrideReason = "Initial locked audit",
                IsLocked = true
            };
            official.Ticket.Status = ExamTicketStatus.Locked;
            official.Ticket.IsLocked = true;

            var assignedAppeal = new AppealRequest
            {
                TicketId = official.Ticket.Id,
                StudentId = official.Academic.Student.Id,
                SessionId = sessionId,
                Submission = submission,
                Reason = "Assigned 3-step appeal",
                Status = AppealStatus.AssignedToLecturer,
                AssignedTo = lecturerId,
                OriginalScore = 6m
            };
            var unassignedAppeal = new AppealRequest
            {
                TicketId = official.Ticket.Id,
                StudentId = official.Academic.Student.Id,
                SessionId = sessionId,
                Submission = submission,
                Reason = "Unassigned appeal spoof",
                Status = AppealStatus.SubmittedToExamOffice,
                AssignedTo = null,
                OriginalScore = 6m
            };

            seed.Users.Add(otherLecturer);
            seed.ExamQuestionSubmissions.Add(submission);
            seed.LecturerAudits.Add(audit);
            seed.AppealRequests.AddRange(assignedAppeal, unassignedAppeal);
            await seed.SaveChangesAsync();

            ticketId = official.Ticket.Id;
            submissionId = submission.Id;
            auditId = audit.Id;
            assignedAppealId = assignedAppeal.Id;
            unassignedAppealId = unassignedAppeal.Id;
            otherLecturerId = otherLecturer.Id;
        }

        // 1. Spoof: SUBMITTED_TO_EXAM_OFFICE -> APPROVED must be rejected
        await using (var spoofUnassigned = database.CreateContext())
        {
            var appeal = await spoofUnassigned.AppealRequests.SingleAsync(a => a.Id == unassignedAppealId);
            var sub = await spoofUnassigned.ExamQuestionSubmissions.SingleAsync(s => s.Id == submissionId);
            appeal.AssignedTo = lecturerId;
            appeal.Status = AppealStatus.Approved;
            appeal.Decision = AppealStatus.Approved;
            appeal.ProposedScore = 9m;
            appeal.ReviewNotes = "Spoofed from submitted";
            sub.FinalScore = 9m;
            await AssertRejectedAsync(spoofUnassigned, asyncSave);
        }

        // 2. Spoof: Modifying AssignedTo during ASSIGNED_TO_LECTURER -> APPROVED must be rejected
        await using (var spoofReassign = database.CreateContext())
        {
            var appeal = await spoofReassign.AppealRequests.SingleAsync(a => a.Id == assignedAppealId);
            var sub = await spoofReassign.ExamQuestionSubmissions.SingleAsync(s => s.Id == submissionId);
            appeal.AssignedTo = otherLecturerId;
            appeal.Status = AppealStatus.Approved;
            appeal.Decision = AppealStatus.Approved;
            appeal.ProposedScore = 9m;
            appeal.ReviewNotes = "Tampered assignee";
            sub.FinalScore = 9m;
            await AssertRejectedAsync(spoofReassign, asyncSave);
        }

        // 3. Spoof: Empty ReviewNotes during ASSIGNED_TO_LECTURER -> APPROVED must be rejected
        await using (var spoofEmptyNotes = database.CreateContext())
        {
            var appeal = await spoofEmptyNotes.AppealRequests.SingleAsync(a => a.Id == assignedAppealId);
            var sub = await spoofEmptyNotes.ExamQuestionSubmissions.SingleAsync(s => s.Id == submissionId);
            appeal.Status = AppealStatus.Approved;
            appeal.Decision = AppealStatus.Approved;
            appeal.ProposedScore = 9m;
            appeal.ReviewNotes = "   ";
            sub.FinalScore = 9m;
            await AssertRejectedAsync(spoofEmptyNotes, asyncSave);
        }

        // 4. Spoof: Detached non-existent AppealRequest stub must be rejected
        await using (var spoofDetached = database.CreateContext())
        {
            var fakeAppeal = new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticketId,
                StudentId = Guid.NewGuid(),
                SessionId = sessionId,
                SubmissionId = submissionId,
                Status = AppealStatus.AssignedToLecturer,
                AssignedTo = lecturerId
            };
            spoofDetached.Attach(fakeAppeal);
            fakeAppeal.Status = AppealStatus.Approved;
            fakeAppeal.Decision = AppealStatus.Approved;
            fakeAppeal.ProposedScore = 9.5m;
            fakeAppeal.ReviewNotes = "Detached spoof";

            var sub = await spoofDetached.ExamQuestionSubmissions.SingleAsync(s => s.Id == submissionId);
            sub.FinalScore = 9.5m;
            await AssertRejectedAsync(spoofDetached, asyncSave);
        }

        // Verify none of the 4 spoof attempts altered persisted scores
        await using (var checkUntouched = database.CreateContext())
        {
            (await checkUntouched.ExamQuestionSubmissions.SingleAsync(s => s.Id == submissionId)).FinalScore.Should().Be(6m);
            (await checkUntouched.LecturerAudits.SingleAsync(a => a.Id == auditId)).AuditedScore.Should().Be(6m);
        }

        // 5. Legitimate 3-step ASSIGNED_TO_LECTURER -> APPROVED unlocks locked submission & audit
        await using (var validContext = database.CreateContext())
        {
            var appeal = await validContext.AppealRequests.SingleAsync(a => a.Id == assignedAppealId);
            var sub = await validContext.ExamQuestionSubmissions.SingleAsync(s => s.Id == submissionId);
            var audit = await validContext.LecturerAudits.SingleAsync(a => a.Id == auditId);

            appeal.Status = AppealStatus.Approved;
            appeal.Decision = AppealStatus.Approved;
            appeal.ProposedScore = 8.5m;
            appeal.ReviewNotes = "Verified regrade by assigned lecturer.";
            sub.FinalScore = 8.5m;
            sub.GradingStatus = "audited";
            audit.AuditedScore = 8.5m;
            audit.OverrideReason = "Verified regrade by assigned lecturer.";

            if (asyncSave) await validContext.SaveChangesAsync();
            else validContext.SaveChanges();
        }

        await using var verify = database.CreateContext();
        (await verify.ExamQuestionSubmissions.SingleAsync(s => s.Id == submissionId)).FinalScore.Should().Be(8.5m);
        (await verify.LecturerAudits.SingleAsync(a => a.Id == auditId)).AuditedScore.Should().Be(8.5m);
        (await verify.AppealRequests.SingleAsync(a => a.Id == assignedAppealId)).Status.Should().Be(AppealStatus.Approved);
    }

    private static async Task AssertRejectedAsync(OralExamDbContext context, bool asyncSave)
    {
        if (asyncSave)
            await Assert.ThrowsAsync<OneWayLockException>(() => context.SaveChangesAsync());
        else
            Assert.Throws<OneWayLockException>(() => context.SaveChanges());
    }

    private static async Task<InClassData> SeedInClassAsync(OralExamDbContext context)
    {
        var academic = await TestData.AcademicAsync(context);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var examClass = new Class
        {
            Code = "IT-LOCK-" + suffix, Name = "Lock test class", JoinCode = "LOCK" + suffix,
            CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId,
            LecturerId = academic.Lecturer.Id
        };
        var question = new PracticeQuestion
        {
            CourseId = academic.Course.Id, RubricId = academic.Rubric.Id, CloId = academic.Clo.Id,
            Title = "Integration lock question", Content = "Explain the lock boundary."
        };
        var shift = new InClassExamShift
        {
            Class = examClass, LecturerId = academic.Lecturer.Id, ShiftName = "Locked MF05 shift",
            Description = "Original locked shift", TotpSecretKey = "INTEGRATION-LOCK-TEST",
            StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow,
            Status = "FINALIZED", IsLocked = true, FinalizedAt = DateTime.UtcNow
        };
        var submission = new InClassExamSubmission
        {
            Shift = shift, StudentId = academic.Student.Id, Question = question,
            Transcript = "Original submitted answer", Status = "AUDITED", AiScore = 7m, FinalScore = 7m
        };
        context.InClassExamSubmissions.Add(submission);
        await context.SaveChangesAsync();
        return new(shift.Id, submission.Id);
    }

    private sealed record InClassData(Guid ShiftId, Guid SubmissionId);
}
