using FluentAssertions;
using OralExamination.Application.Features.InClassShifts.Commands.MarkInClassParticipantAbsent;
using OralExamination.Application.Features.InClassShifts.Commands.SetInClassParticipantHold;
using OralExamination.Infrastructure.Services;
using OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.DeleteInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.UpdateInClassShift;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.InClassShifts;

public class InClassShiftMutationTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Suspension_RequiresJoinedStudentAndReason_PreservesEvidenceAndZeroOnFinalize(bool holdFirst)
    {
        var (db, shift, actor) = await Seed();
        await using var context = db;
        shift.Status = "IN_PROGRESS";
        var student = new User { Email = "student@test.local", FullName = "Student", Role = UserRole.Student, IsActive = true };
        db.ClassEnrollments.Add(new ClassEnrollment { Class = shift.Class, Student = student });
        await db.SaveChangesAsync();
        var monitor = new InClassShiftSecurityMonitor();
        var handler = new MarkInClassParticipantAbsentCommandHandler(db, monitor);
        var absent = new MarkInClassParticipantAbsentCommand(actor.Id, shift.Id, student.Id);
        var suspend = absent with { Suspend = true, Reason = "  Vi phạm quy chế  " };
        (await handler.Handle(suspend, default)).IsSuccess.Should().BeFalse();
        var participant = new InClassShiftParticipant { Shift = shift, Student = student };
        db.InClassShiftParticipants.Add(participant);
        await db.SaveChangesAsync();
        (await handler.Handle(absent, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(suspend with { Reason = " " }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(suspend with { ActorUserId = student.Id }, default)).IsSuccess.Should().BeFalse();
        db.InClassExamSubmissions.Add(new InClassExamSubmission {
            Shift = shift, Student = student, QuestionId = Guid.NewGuid(), Transcript = "Evidence"
        });
        await db.SaveChangesAsync();
        if (holdFirst)
        {
            var hold = await new SetInClassParticipantHoldCommandHandler(db, monitor)
                .Handle(new SetInClassParticipantHoldCommand(actor.Id, shift.Id, student.Id, true, "Kiểm tra"), default);
            hold.IsSuccess.Should().BeTrue(hold.Error);
            monitor.IsParticipantOnHold(shift.Id, student.Id, out _).Should().BeTrue();
        }
        var result = await handler.Handle(suspend, default);
        result.IsSuccess.Should().BeTrue(result.Error);
        (await handler.Handle(suspend, default)).IsSuccess.Should().BeFalse();
        var audit = await db.AuditLogs.SingleAsync(a => a.Action == "IN_CLASS_PARTICIPANT_SUSPENDED");
        audit.EntityId.Should().Be(participant.Id);
        audit.UserId.Should().Be(actor.Id);
        monitor.IsParticipantOnHold(shift.Id, student.Id, out _).Should().BeFalse();
        var release = await new SetInClassParticipantHoldCommandHandler(db, monitor)
            .Handle(new SetInClassParticipantHoldCommand(actor.Id, shift.Id, student.Id, false), default);
        release.IsSuccess.Should().BeFalse();
        release.Error.Should().Contain("đình chỉ");
        participant.SuspensionReason.Should().Be("Vi phạm quy chế");
        participant.SuspendedBy.Should().Be(actor.Id);
        participant.SuspendedAt.Should().NotBeNull();
        shift.Status = "CLOSED";
        await db.SaveChangesAsync();
        var finalized = await new FinalizeInClassShiftGradesCommandHandler(db)
            .Handle(new FinalizeInClassShiftGradesCommand(actor.Id, shift.Id), default);
        finalized.IsSuccess.Should().BeTrue(finalized.Error);
        participant.Status.Should().Be("SUSPENDED");
        participant.TotalFinalScore.Should().Be(0m);
        db.InClassExamSubmissions.Single().Transcript.Should().Be("Evidence");
        (await handler.Handle(suspend, default)).IsSuccess.Should().BeFalse();
    }

    private static async Task<(OralExamDbContext Db, InClassExamShift Shift, User Actor)> Seed()
    {
        var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var actor = new User { Email = "owner@test.local", FullName = "Owner", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Code = "C", Name = "Course", IsActive = true };
        var cls = new Class { Code = "CL", Name = "Class", Course = course, CourseId = course.Id, LecturerId = actor.Id, IsActive = true };
        var shift = new InClassExamShift { Class = cls, ClassId = cls.Id, LecturerId = actor.Id,
            ShiftName = "Before", TotpSecretKey = "preserve-secret", StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(1) };
        db.Users.Add(actor);
        db.InClassExamShifts.Add(shift);
        await db.SaveChangesAsync();
        return (db, shift, actor);
    }

    [Fact]
    public async Task Delete_EmptyFutureScheduledShift_RemovesIt()
    {
        var (db, shift, actor) = await Seed();
        await using var dispose = db;
        var result = await new DeleteInClassShiftCommandHandler(db).Handle(new(actor.Id, shift.Id), default);
        result.IsSuccess.Should().BeTrue();
        (await db.InClassExamShifts.AnyAsync()).Should().BeFalse();
    }

    [Fact]
    public async Task Delete_EmptyScheduledShiftWithPastStartTime_RemovesIt()
    {
        var (db, shift, actor) = await Seed();
        await using var dispose = db;
        shift.StartTime = DateTime.UtcNow.AddMinutes(-1);
        await db.SaveChangesAsync();

        var result = await new DeleteInClassShiftCommandHandler(db).Handle(new(actor.Id, shift.Id), default);
        result.IsSuccess.Should().BeTrue(result.Error);
        (await db.InClassExamShifts.AnyAsync(x => x.Id == shift.Id)).Should().BeFalse();
    }

    [Theory]
    [InlineData("status")]
    [InlineData("locked")]
    [InlineData("finalized")]
    [InlineData("participant")]
    [InlineData("password")]
    [InlineData("submission")]
    public async Task Delete_ProtectedShift_ReportsSpecificReasonAndPreservesData(string scenario)
    {
        var (db, shift, actor) = await Seed();
        await using var dispose = db;
        var expected = scenario switch
        {
            "status" => ShiftMutationErrors.NotScheduled,
            "locked" => ShiftMutationErrors.Locked,
            "finalized" => ShiftMutationErrors.Finalized,
            "participant" => ShiftMutationErrors.HasParticipants,
            "password" => ShiftMutationErrors.HasPasswords,
            _ => ShiftMutationErrors.HasSubmissions
        };
        switch (scenario)
        {
            case "status": shift.Status = "IN_PROGRESS"; break;
            case "locked": shift.IsLocked = true; break;
            case "finalized": shift.FinalizedAt = DateTime.UtcNow; break;
            case "participant": db.InClassShiftParticipants.Add(new() { ShiftId = shift.Id, StudentId = actor.Id }); break;
            case "password": db.InClassShiftPasswords.Add(new() { ShiftId = shift.Id, PlainCode = "123456", PasswordHash = "hash" }); break;
            case "submission": db.InClassExamSubmissions.Add(new() { ShiftId = shift.Id, StudentId = actor.Id, Transcript = "answer" }); break;
        }
        await db.SaveChangesAsync();
        var result = await new DeleteInClassShiftCommandHandler(db).Handle(new(actor.Id, shift.Id), default);
        result.Error.Should().Be(expected);
        (await db.InClassExamShifts.AnyAsync(x => x.Id == shift.Id)).Should().BeTrue();
    }

    [Theory]
    [InlineData(UserRole.Student, true)]
    [InlineData(UserRole.Lecturer, false)]
    [InlineData(UserRole.DepartmentHead, true)]
    public async Task Delete_UnauthorizedActor_IsRejected(string role, bool active)
    {
        var (db, shift, actor) = await Seed();
        await using var dispose = db;
        actor.Role = role;
        actor.IsActive = active;
        await db.SaveChangesAsync();
        var result = await new DeleteInClassShiftCommandHandler(db).Handle(new(actor.Id, shift.Id), default);
        result.Error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);
    }

    [Fact]
    public async Task Update_SelectedApprovedQuestion_PreservesIdentityAndSecret()
    {
        var (db, shift, actor) = await Seed();
        await using var dispose = db;
        var question = new PracticeQuestion { CourseId = shift.Class.CourseId, Title = "Title", Content = "Question", Difficulty = QuestionDifficulty.Easy, IsActive = true, ApprovalStatus = ApprovalStatus.Approved };
        db.PracticeQuestions.Add(question);
        await db.SaveChangesAsync();
        var result = await new UpdateInClassShiftCommandHandler(db).Handle(new(actor.Id, shift.Id,
            "After", shift.StartTime.AddHours(1), shift.EndTime.AddHours(1), QuestionPoolMode: "ALL_COURSE_BANK"), default);
        result.IsSuccess.Should().BeTrue();
        shift.ShiftName.Should().Be("After");
        shift.LecturerId.Should().Be(actor.Id);
        shift.TotpSecretKey.Should().Be("preserve-secret");
    }

    [Fact]
    public async Task Update_InvalidQuestion_DoesNotChangeShift()
    {
        var (db, shift, actor) = await Seed();
        await using var dispose = db;
        var result = await new UpdateInClassShiftCommandHandler(db).Handle(new(actor.Id, shift.Id,
            "After", shift.StartTime, shift.EndTime, QuestionPoolMode: "SELECTED_POOL", SelectedQuestionIds: [Guid.NewGuid()]), default);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(InClassShiftErrors.InvalidPoolMode);
        shift.ShiftName.Should().Be("Before");
    }

    [Fact]
    public async Task Update_ExistingParticipant_PreservesConfig()
    {
        var (db, shift, actor) = await Seed();
        await using var dispose = db;
        db.InClassShiftParticipants.Add(new() { ShiftId = shift.Id, StudentId = actor.Id });
        await db.SaveChangesAsync();
        var result = await new UpdateInClassShiftCommandHandler(db).Handle(new(actor.Id, shift.Id,
            "After", shift.StartTime, shift.EndTime), default);
        result.Error.Should().Be(ShiftMutationErrors.HasParticipants);
        shift.ShiftName.Should().Be("Before");
    }

    [Fact]
    public async Task Update_NewStartInPast_IsRejectedWithoutChanges()
    {
        var (db, shift, actor) = await Seed();
        await using var dispose = db;
        var result = await new UpdateInClassShiftCommandHandler(db).Handle(new(actor.Id, shift.Id,
            "After", DateTime.UtcNow.AddMinutes(-1), shift.EndTime), default);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("tương lai");
        shift.ShiftName.Should().Be("Before");
    }
}
