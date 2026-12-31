using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.ApproveExamSet;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSets;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class DuplicateQuestionAndExamSetTests
{
    [Fact]
    public async Task BankAvailabilityIncludesOwnDraftsInThisSessionAndExcludesTheOpenDraftOnly()
    {
        await using var s = new Scenario(); await s.Initialize(2);
        s.Source.IsActive = true; s.Source.ApprovalStatus = ApprovalStatus.Approved;
        var open = await s.Create("OPEN");
        var own = await s.Create("OWN");
        var otherSession = new OfficialExamSession { CourseId = s.Course.Id, SemesterId = s.Session.SemesterId, Title = "Other Session", ExamDate = new(2026, 12, 21) };
        var otherAssignment = new ExamAuthoringAssignment { CourseId = s.Course.Id, SessionId = otherSession.Id, StructureId = s.StructureId, LecturerId = s.Author.Id, AssignedBy = s.Head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        s.Db.OfficialExamSessions.Add(otherSession);
        s.Db.ExamAuthoringAssignments.Add(otherAssignment);
        ExamSet Add(string code, ExamQuestion? target = null) {
            var q = target ?? s.Source;
            var set = new ExamSet { SetCode = code, CourseId = s.Course.Id, StructureId = s.StructureId,
                AssignmentId = s.AssignmentId, CreatedBy = s.Author.Id, Status = ExamSetStatus.Draft };
            set.ExamSetQuestions.Add(new() { ExamSetId = set.Id, ExamSet = set, ExamQuestionId = q.Id,
                ExamQuestion = q, SourceQuestionId = q.Id, OrderIndex = 1 });
            s.Db.ExamSets.Add(set); return set;
        }
        var sampleOnlyId = await s.NewSource();
        var sampleOnly = await s.Db.ExamQuestions.SingleAsync(x => x.Id == sampleOnlyId);
        sampleOnly.IsActive = true; sampleOnly.ApprovalStatus = ApprovalStatus.Approved;
        Add("FOREIGN").CreatedBy = Guid.NewGuid();
        Add("OTHER-SESSION").AssignmentId = otherAssignment.Id;
        Add("INACTIVE").IsActive = false;
        var sampleSet = Add("SAMPLE", sampleOnly);
        sampleSet.AssignmentId = null;
        sampleSet.IsSampleSet = true;
        Add("REJECTED").Status = ExamSetStatus.Rejected;
        await s.Db.SaveChangesAsync();
        var query = new OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions.GetAvailableExamSetQuestionsQueryHandler(s.Db);
        var result = await query.Handle(new(s.StructureId, s.Author.Id, s.Author.Role,
            SessionId: s.Session.Id, ExcludeExamSetId: open.Id), default);
        result.IsSuccess.Should().BeTrue(result.Error);
        // P0-4 Mức 2: IsSampleSet đã ngừng hỗ trợ nên không còn ẩn câu hỏi khỏi kho chọn
        result.Value.Items.Should().Contain(x => x.QuestionId == sampleOnly.Id);
        var row = result.Value.Items.Single(x => x.QuestionId == s.Source.Id);
        row.UsedCount.Should().Be(1); row.CanSelect.Should().BeFalse();
        (await ExamReuseRules.SessionOnlyCountsAsync(s.Db, s.Session.Id, default)).Should().BeEmpty();
        var withoutExclusion = await query.Handle(new(s.StructureId, s.Author.Id, s.Author.Role, SessionId: s.Session.Id), default);
        withoutExclusion.Value.Items.Single(x => x.QuestionId == s.Source.Id).UsedCount.Should().Be(2);
        (await s.Submit(own)).IsSuccess.Should().BeTrue();
        // The exclusion only applies to drafts; submitted use cannot be hidden by its ID.
        var committed = await query.Handle(new(s.StructureId, s.Author.Id, s.Author.Role,
            SessionId: s.Session.Id, ExcludeExamSetId: own.Id), default);
        committed.Value.Items.Single(x => x.QuestionId == s.Source.Id).UsedCount.Should().Be(2);
    }

    [Fact]
    public async Task HeadOnlySeesSubmittedPapers_AndLosesAccessWhileAuthorEditsDraft()
    {
        await using var s = new Scenario(); await s.Initialize();
        var paper = await s.Create();
        var list = new GetExamSetsQueryHandler(s.Db);
        var detail = new GetExamSetByIdQueryHandler(s.Db);
        async Task AssertHidden()
        {
            var hidden = await list.Handle(new(s.Course.Id, s.Session.Id, ActorUserId: s.Head.Id, ActorRole: s.Head.Role, IncludeInactive: true), default);
            hidden.IsSuccess.Should().BeTrue(); hidden.Value.Should().BeEmpty();
            (await detail.Handle(new(paper.Id, s.Head.Id, s.Head.Role, true), default)).Error.Should().Be(OfficialExamErrors.Forbidden);
            foreach (var kind in new[] { "similarity", "bank" })
                (await new ExamPaperAnalysisQueryHandler(s.Db).Handle(new(paper.Id, s.Head.Id, s.Head.Role, kind), default)).IsSuccess.Should().BeFalse();
            foreach (var duplicates in new[] { false, true })
                (await new GetExamPreparationQueryHandler(s.Db).Handle(new(null, s.Head.Id, s.Head.Role, paper.Id, duplicates), default)).IsSuccess.Should().BeFalse();
            (await detail.Handle(new(paper.Id, s.Author.Id, s.Author.Role), default)).IsSuccess.Should().BeTrue();
        }
        await AssertHidden();
        (await s.Submit(paper)).IsSuccess.Should().BeTrue();
        (await detail.Handle(new(paper.Id, s.Head.Id, s.Head.Role), default)).IsSuccess.Should().BeTrue();
        var visible = await list.Handle(new(s.Course.Id, s.Session.Id, ActorUserId: s.Head.Id, ActorRole: s.Head.Role), default);
        visible.Value.Should().ContainSingle(x => x.Id == paper.Id);
        (await s.Workflow.Handle(new(paper.Id, s.Head.Id, s.Head.Role, PreparationAction.RequestChanges, Review: new("Revise answer")), default)).IsSuccess.Should().BeTrue();
        (await detail.Handle(new(paper.Id, s.Head.Id, s.Head.Role), default)).IsSuccess.Should().BeTrue();
        (await s.Workflow.Handle(new(paper.Id, s.Author.Id, s.Author.Role, PreparationAction.SaveDraft, Draft: new([s.Source.Id])), default)).IsSuccess.Should().BeTrue();
        await AssertHidden();
    }
    [Fact]
    public async Task ReuseQuota_CountsBatchAndReleasesWhenChangesRequested()
    {
        await using var s = new Scenario(); await s.Initialize(2, assignmentCount: 2);
        s.Source.IsActive = true; s.Source.ApprovalStatus = ApprovalStatus.Approved; s.Source.BankCurationStatus = BankCurationStatus.BankReady; await s.Db.SaveChangesAsync();
        var one = await s.Create(); var two = await s.Create("REUSE02");
        var batch = await new SubmitExamAssignmentCommandHandler(s.Db).Handle(new(s.AssignmentId, [one.Id, two.Id], s.Author.Id, s.Author.Role), default);
        batch.IsSuccess.Should().BeFalse(); batch.Error.Should().Contain("vượt giới hạn");
        batch.Error.Should().Contain(one.SetCode).And.Contain(two.SetCode);
        one.Status.Should().Be(ExamSetStatus.Draft); two.Status.Should().Be(ExamSetStatus.Draft);
        var alternate = await s.Create("OTHER", [await s.NewSource()]);
        await s.SubmitPair(one, alternate);
        (await s.Submit(two)).Error.Should().Contain("đã nhận đủ");
        (await s.Workflow.Handle(new(one.Id, s.Head.Id, s.Head.Role, PreparationAction.RequestChanges, Review: new("Change answer")), default)).IsSuccess.Should().BeTrue();
        (await s.Submit(two)).IsSuccess.Should().BeTrue();
        (await ExamReuseRules.SessionOnlyCountsAsync(s.Db, s.Session.Id, default))[s.Source.Id].Should().Be(1);
        var available = await new OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions.GetAvailableExamSetQuestionsQueryHandler(s.Db)
            .Handle(new(s.StructureId, s.Author.Id, s.Author.Role, SessionId: s.Session.Id), default);
        available.IsSuccess.Should().BeTrue(available.Error);
        var row = available.Value.Items.Single(x => x.QuestionId == s.Source.Id);
        row.CanSelect.Should().BeFalse(); row.UsedCount.Should().Be(1); row.MaxUses.Should().Be(1);
    }

    [Fact]
    public async Task Similarity_RecognizesSameSourceAndSimilarContentAcrossDifferentStructures()
    {
        await using var s = new Scenario(); await s.Initialize(10);
        var first = await s.Create(); await s.Approve(first);
        var same = await s.Create("SAME");
        var sameReport = await ExamSimilarityRules.Report(s.Db, same.Id, default);
        sameReport.SimilarityPercent.Should().Be(100);
        sameReport.Questions.Single().Matches.First().SameSource.Should().BeTrue();
        var otherId = await s.NewSource();
        var other = await s.Db.ExamQuestions.SingleAsync(q => q.Id == otherId);
        other.Title = s.Source.Title; other.Content = s.Source.Content; await s.Db.SaveChangesAsync();
        var differentSource = await s.Create("TEXT", [otherId]);
        var report = await ExamSimilarityRules.Report(s.Db, differentSource.Id, default);
        report.Questions.Single().Percent.Should().Be(100);
        report.Questions.Single().Matches.First().SameSource.Should().BeFalse();
        var denied = await new ExamPaperAnalysisQueryHandler(s.Db).Handle(new(differentSource.Id, s.Author.Id, s.Author.Role, "similarity"), default);
        denied.IsSuccess.Should().BeFalse();
    }

    [Fact]
    public async Task Capacity_PreviewsShortageAndDoesNotPersistConfiguration()
    {
        await using var s = new Scenario(); await s.Initialize(10);
        s.Source.IsActive = true; s.Source.ApprovalStatus = ApprovalStatus.Approved; s.Source.BankCurationStatus = BankCurationStatus.BankReady; await s.Db.SaveChangesAsync();
        var result = await new ExamPaperAnalysisQueryHandler(s.Db).Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, "capacity",
            new("Preview", 1, 30, 0, 1, 0, [s.Clo.Id], 30)), default);
        result.IsSuccess.Should().BeTrue(result.Error);
        var capacity = (ExamCapacityReport)result.Value;
        capacity.MaxUses.Should().Be(3);
        capacity.AdditionalQuestionsRequired.Should().Be(3);
        capacity.Warning.Should().Contain("thiếu ít nhất 3 câu hỏi");
        System.Text.Json.JsonSerializer.Serialize(capacity).Should().NotContain("Difficulties");
        capacity.SuggestedReusePercent.Should().BeNull();
        var mixed = await new ExamPaperAnalysisQueryHandler(s.Db).Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, "capacity",
            new("Preview", 3, 30, 1, 1, 1, [s.Clo.Id], 30)), default);
        ((ExamCapacityReport)mixed.Value).AdditionalQuestionsRequired.Should().Be(11);
        (await s.Db.OfficialExamSessions.SingleAsync(x => x.Id == s.Session.Id)).ReusePercent.Should().Be(30);
    }

    [Fact]
    public async Task Promotion_IsIdempotentCopiesFullRubricAndPreservesCanonicalSource()
    {
        await using var s = new Scenario(); await s.Initialize();
        var paper = await s.Create(); await s.Approve(paper);
        var item = paper.ExamSetQuestions.Single();
        (await PaperBankRules.Candidates(s.Db, paper.Id, default)).Should().ContainSingle();
        var handler = new PromotePaperQuestionsCommandHandler(s.Db);
        var command = new PromotePaperQuestionsCommand(paper.Id, [item.ExamQuestionId], s.Head.Id, s.Head.Role);
        (await handler.Handle(command, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(command, default)).IsSuccess.Should().BeTrue();
        var bank = await s.Db.ExamQuestions.Include(q => q.Rubric).ThenInclude(r => r.Criteria).SingleAsync(q => q.OriginQuestionId == s.Source.Id);
        bank.IsPaperCopy.Should().BeFalse(); bank.IsActive.Should().BeTrue();
        bank.RubricId.Should().NotBe(item.ExamQuestion.RubricId); bank.Rubric.Criteria.Should().HaveCount(2);
        bank.SampleAnswer.Should().Be(item.ExamQuestion.SampleAnswer);
        var next = await s.Create("BANK", [bank.Id]);
        next.ExamSetQuestions.Single().SourceQuestionId.Should().Be(s.Source.Id);
        (await PaperBankRules.Candidates(s.Db, paper.Id, default)).Should().BeEmpty();
        (await s.Submit(next)).IsSuccess.Should().BeFalse();
    }

    [Fact]
    public async Task ReuseConfiguration_RejectsReductionBelowOccupiedUsage()
    {
        await using var s = new Scenario(); await s.Initialize(10, assignmentCount: 2);
        var first = await s.Create(); var second = await s.Create("SECOND");
        await s.SubmitPair(first, second);
        var reduction = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.Configure,
            Blueprint: new("New", 1, 30, 0, 1, 0, [s.Clo.Id], 10)), default);
        reduction.IsSuccess.Should().BeFalse();
        (await s.Db.OfficialExamSessions.SingleAsync(x => x.Id == s.Session.Id)).ReusePercent.Should().Be(30);
        var original = s.Session.ExamStructureId;
        var updated = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.UpdateReuse, ReusePercent: 40), default);
        updated.IsSuccess.Should().BeTrue(updated.Error);
        s.Session.ExamStructureId.Should().Be(original);
        (await s.Db.OfficialExamSessions.SingleAsync(x => x.Id == s.Session.Id)).ReusePercent.Should().Be(40);
    }

    private sealed class Scenario : IAsyncDisposable
    {
        public OralExamDbContext Db { get; } = new(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        public User Head { get; } = new() { Email = "head@test.local", FullName = "Head", Role = UserRole.DepartmentHead };
        public User Author { get; } = new() { Email = "author@test.local", FullName = "Author", Role = UserRole.Lecturer };
        public User Officer { get; } = new() { Email = "officer@test.local", FullName = "Officer", Role = UserRole.ExaminationOfficer };
        public Course Course { get; private set; } = null!;
        public OfficialExamSession Session { get; private set; } = null!;
        public CourseClo Clo { get; private set; } = null!;
        public CourseQuestionType QuestionType { get; private set; } = null!;
        public ExamQuestion Source { get; private set; } = null!;
        public Guid StructureId { get; private set; }
        public Guid AssignmentId { get; private set; }
        public ExamPreparationCommandHandler Workflow => new(Db);
        public async Task Initialize(int quota = 1, int assignmentCount = 1)
        {
            Db.Users.AddRange(Head, Author, Officer);
            var semester = new Semester { Code = "FA26", Name = "Fall", StartDate = new(2026,9,1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)) };
            Db.Semesters.Add(semester);
            Course = new Course { Code = "PRN231", Name = "Development", SemesterId = semester.Id, DepartmentHeadUserId = Head.Id };
            Db.Courses.Add(Course);
            Clo = new CourseClo { CourseId = Course.Id, CloCode = "CLO1", Description = "Analyze services", BloomLevel = "Analyze" };
            Db.CourseClos.Add(Clo);
            QuestionType = new CourseQuestionType { CourseId = Course.Id, Code = "ORAL", Name = "Vấn đáp chuẩn", IsActive = true, CreatedBy = Head.Id };
            Db.CourseQuestionTypes.Add(QuestionType);
            Db.CourseLecturers.Add(new CourseLecturer { CourseId = Course.Id, SemesterId = semester.Id, LecturerUserId = Author.Id, AssignedByUserId = Head.Id });
            Session = new OfficialExamSession { CourseId = Course.Id, SemesterId = semester.Id, Title = "Final", ExamDate = new(2026,12,20) };
            Db.OfficialExamSessions.Add(Session);
            Db.RealExamSessionShifts.Add(new RealExamSessionShift
            {
                SessionId = Session.Id,
                ShiftName = "Ca 1",
                RoomLab = "Lab 201",
                StartTime = DateTime.UtcNow.AddDays(10),
                EndTime = DateTime.UtcNow.AddDays(10).AddHours(2),
                ProctorUserId = Officer.Id,
                MaxSeats = 24,
                Status = ExamShiftWindow.Scheduled
            });
            var rubric = new Rubric { CourseId = Course.Id, Name = "Rubric", Description = "Complete grading", Criteria = [
                new RubricCriterion { CriterionName = "Concept", Description = "Explain the concept", MaxScore = 6, Weight = .6m },
                new RubricCriterion { CriterionName = "Example", Description = "Give examples", MaxScore = 4, Weight = .4m, OrderIndex = 2 }] };
            Source = new ExamQuestion { CourseId = Course.Id, CloId = Clo.Id, QuestionTypeId = QuestionType.Id, Title = "Question", Content = "Explain dependency injection",
                SampleAnswer = "A complete model answer with practical examples and a clear explanation.", Rubric = rubric, RubricId = rubric.Id,
                Difficulty = "medium", BloomLevel = "Apply", SubmittedBy = Author.Id, BankCurationStatus = BankCurationStatus.PendingCuration, IsActive = false };
            Db.ExamQuestions.Add(Source);
            await Db.SaveChangesAsync();
            (await Workflow.Handle(new(Session.Id, Officer.Id, Officer.Role, PreparationAction.Request,
                Request: new(quota, DateTime.UtcNow.AddDays(10))), default)).IsSuccess.Should().BeTrue();
            (await Workflow.Handle(new(Session.Id, Head.Id, Head.Role, PreparationAction.Configure,
                Blueprint: new("Blueprint", 1, 30, 0, 1, 0, [Clo.Id])), default)).IsSuccess.Should().BeTrue();
            StructureId = Session.ExamStructureId!.Value;
            (await Workflow.Handle(new(Session.Id, Head.Id, Head.Role, PreparationAction.Assign,
                Assignment: new(StructureId, Author.Id, assignmentCount, DateTime.UtcNow.AddDays(5))), default)).IsSuccess.Should().BeTrue();
            AssignmentId = await Db.ExamAuthoringAssignments.Select(x => x.Id).SingleAsync();
        }
        public async Task<ExamSet> Create(string code = "SET01", List<Guid>? ids = null)
        {
            var result = await new CreateExamSetCommandHandler(Db).Handle(new(StructureId, Course.Id, Session.Id, code, ids ?? [Source.Id], Author.Id, Author.Role, AssignmentId), default);
            result.IsSuccess.Should().BeTrue(result.Error);
            return await Db.ExamSets.Include(x => x.ExamSetQuestions).ThenInclude(x => x.ExamQuestion).ThenInclude(x => x.Rubric).ThenInclude(x => x.Criteria).SingleAsync(x => x.Id == result.Value.Id);
        }
        public Task<OralExamination.Application.Common.Models.Result> Submit(ExamSet s) => new SubmitExamSetForReviewCommandHandler(Db).Handle(new(s.Id, Author.Id, Author.Role), default);
        public async Task<Guid> NewSource()
        {
            var q = new ExamQuestion { CourseId = Source.CourseId, CloId = Source.CloId, QuestionTypeId = Source.QuestionTypeId, Title = "Another question", Content = "Explain service lifetimes",
                SampleAnswer = Source.SampleAnswer, RubricId = Source.RubricId, Difficulty = Source.Difficulty, BloomLevel = Source.BloomLevel,
                SubmittedBy = Author.Id, BankCurationStatus = BankCurationStatus.PendingCuration, IsActive = false };
            Db.ExamQuestions.Add(q); await Db.SaveChangesAsync(); return q.Id;
        }
        public async Task SubmitPair(ExamSet first, ExamSet second)
        {
            var result = await new SubmitExamAssignmentCommandHandler(Db).Handle(
                new(AssignmentId, [first.Id, second.Id], Author.Id, Author.Role), default);
            result.IsSuccess.Should().BeTrue(result.Error);
        }

        public async Task Approve(ExamSet s)
        {
            if (s.Status == ExamSetStatus.Draft)
                (await Submit(s)).IsSuccess.Should().BeTrue();
            s.Status.Should().Be(ExamSetStatus.SubmittedForReview);
            var result = await new ApproveExamSetCommandHandler(Db).Handle(new(s.Id, "Approved", Head.Id, Head.Role), default);
            result.IsSuccess.Should().BeTrue(result.Error);
        }
        public ValueTask DisposeAsync() => Db.DisposeAsync();
    }

    [Fact]
    public async Task BatchAssignment_ValidatesAllRowsBeforeSaving_AndPreservesExistingAssignments()
    {
        await using var s = new Scenario(); await s.Initialize();
        var second = new User { Email = "second@test.local", FullName = "Second", Role = UserRole.Lecturer };
        var third = new User { Email = "third@test.local", FullName = "Third", Role = UserRole.Lecturer };
        s.Db.Users.AddRange(second, third);
        foreach (var user in new[] { second, third })
            s.Db.CourseLecturers.Add(new CourseLecturer { CourseId = s.Course.Id, SemesterId = s.Session.SemesterId, LecturerUserId = user.Id, AssignedByUserId = s.Head.Id });
        await s.Db.SaveChangesAsync();
        var invalid = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.AssignBatch,
            Assignments: new(s.StructureId, [new(second.Id, 2), new(Guid.NewGuid(), 1)], DateTime.UtcNow.AddDays(3))), default);
        invalid.IsSuccess.Should().BeFalse();
        (await s.Db.ExamAuthoringAssignments.CountAsync()).Should().Be(1);
        var valid = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.AssignBatch,
            Assignments: new(s.StructureId, [new(second.Id, 2), new(third.Id, 3)], DateTime.UtcNow.AddDays(3), "Shared notes")), default);
        valid.IsSuccess.Should().BeTrue(valid.Error);
        (await s.Db.ExamAuthoringAssignments.CountAsync()).Should().Be(3);
        var repeated = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.AssignBatch,
            Assignments: new(s.StructureId, [new(second.Id, 4)], DateTime.UtcNow.AddDays(3))), default);
        repeated.IsSuccess.Should().BeFalse();
        (await s.Db.ExamAuthoringAssignments.SingleAsync(x => x.LecturerId == second.Id)).SetCount.Should().Be(2);
    }

    [Fact]
    public async Task FullWorkflow_PreservesDraftsRevisionsAndRequiresExactHandover()
    {
        await using var s = new Scenario(); await s.Initialize(2, assignmentCount: 2);
        var one = await s.Create(); var two = await s.Create("SET02", [await s.NewSource()]);
        one.AssignmentId.Should().Be(s.AssignmentId);
        (await s.Db.ExamAuthoringAssignments.AsNoTracking().SingleAsync(x => x.Id == one.AssignmentId)).SessionId.Should().Be(s.Session.Id);
        one.ExamSetQuestions.Single().ExamQuestionId.Should().NotBe(s.Source.Id);
        await s.SubmitPair(one, two);
        (await s.Workflow.Handle(new(one.Id, s.Head.Id, s.Head.Role, PreparationAction.RequestChanges, Review: new("Clarify the answer")), default)).IsSuccess.Should().BeTrue();
        (await s.Submit(one)).IsSuccess.Should().BeFalse();
        (await s.Workflow.Handle(new(one.Id, s.Author.Id, s.Author.Role, PreparationAction.SaveDraft, Draft: new([s.Source.Id])), default)).IsSuccess.Should().BeTrue();
        one.Status.Should().Be(ExamSetStatus.Draft); one.ReviewNotes.Should().BeNull();
        (await ExamPaperRules.ReturnedAssignmentsAsync(s.Db, [s.AssignmentId], default)).Should().Contain(s.AssignmentId);
        await s.Approve(one);
        var partial = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.HandOver, Delivery: new([one.Id])), default);
        partial.IsSuccess.Should().BeFalse();
        partial.Error.Should().Contain("đúng 2 bộ đề");
        (await s.Db.OfficialExamSessionSets.CountAsync()).Should().Be(0);
        await s.Approve(two);
        var complete = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.HandOver, Delivery: new([one.Id, two.Id])), default);
        complete.IsSuccess.Should().BeTrue(complete.Error);
        var duplicateHandOver = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.HandOver, Delivery: new([one.Id])), default);
        duplicateHandOver.IsSuccess.Should().BeFalse();
        duplicateHandOver.Error.Should().Contain("EXAM_SET_ALREADY_USED_IN_SEMESTER");
        one.Status.Should().Be(ExamSetStatus.Official); two.Status.Should().Be(ExamSetStatus.Official);
        (await s.Db.OfficialExamSessionSets.CountAsync(x => x.SessionId == s.Session.Id && x.RevokedAt == null)).Should().Be(2);
        (await s.Db.OfficialExamSessions.SingleAsync(x => x.Id == s.Session.Id)).HandedOverAt.Should().NotBeNull();
        var events = (await s.Db.AuditLogs.AsNoTracking().Where(x => x.EntityName == "ExamSet" && x.EntityId == one.Id).ToListAsync())
            .OrderBy(x => System.Text.Json.JsonDocument.Parse(x.NewValues!).RootElement.GetProperty("Sequence").GetInt32())
            .ToList();
        events.Select(x => x.Action).Should().ContainInOrder(
            "EXAM_SET_CREATED", "EXAM_SET_SUBMITTED_FOR_REVIEW", "EXAM_SET_NEEDS_REVISION",
            "EXAM_SET_DRAFT_SAVED", "EXAM_SET_SUBMITTED_FOR_REVIEW", "EXAM_SET_OFFICIAL", "EXAM_SET_HANDED_OVER");
        events.Should().Contain(x => x.NewValues != null && x.NewValues.Contains("Clarify the answer"));
        events.Last().NewValues.Should().Contain("BANK-").And.Contain("Blueprint").And.Contain("Question");
    }

    [Fact]
    public async Task DraftCanBeEmpty_ButSubmissionNeedsCompleteBlueprint()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create(ids: []);
        (await s.Submit(set)).IsSuccess.Should().BeFalse();
        (await s.Workflow.Handle(new(set.Id, s.Author.Id, s.Author.Role, PreparationAction.SaveDraft, Draft: new([s.Source.Id])), default)).IsSuccess.Should().BeTrue();
        (await s.Submit(set)).IsSuccess.Should().BeTrue();
    }

    [Theory]
    [InlineData("difficulty")]
    [InlineData("answer")]
    [InlineData("rubric")]
    [InlineData("clo")]
    public async Task InvalidCompositionCannotSubmit(string invalid)
    {
        await using var s = new Scenario(); await s.Initialize();
        if (invalid == "difficulty") s.Source.Difficulty = "hard";
        if (invalid == "answer") s.Source.SampleAnswer = "";
        if (invalid == "rubric") s.Source.Rubric.Criteria.First().MaxScore = 3;
        if (invalid == "clo") s.Source.CloId = null;
        await s.Db.SaveChangesAsync();
        var set = await s.Create();
        (await s.Submit(set)).IsSuccess.Should().BeFalse(); set.Status.Should().Be(ExamSetStatus.Draft);
    }

    [Fact]
    public async Task SubmitWithExpiredTargetKeepsDraftAndOriginalAssignment()
    {
        await using var s = new Scenario();
        await s.Initialize();
        var set = await s.Create();
        var assignment = await s.Db.ExamAuthoringAssignments.SingleAsync();
        assignment.Deadline = DateTime.UtcNow.AddMinutes(-1);
        await s.Db.SaveChangesAsync();

        var handler = new SubmitExamSetForReviewCommandHandler(s.Db);
        var result = await handler.Handle(new(set.Id, s.Author.Id, s.Author.Role, true, assignment.Id), default);

        result.IsSuccess.Should().BeFalse();
        var persisted = await s.Db.ExamSets.AsNoTracking().SingleAsync(p => p.Id == set.Id);
        persisted.AssignmentId.Should().Be(assignment.Id);
        persisted.Status.Should().Be(ExamSetStatus.Draft);
    }

    [Fact]
    public async Task SubmitWithoutRequestDetachesAssignmentOnSuccess()
    {
        await using var s = new Scenario();
        await s.Initialize();
        var set = await s.Create();

        var handler = new SubmitExamSetForReviewCommandHandler(s.Db);
        var result = await handler.Handle(new(set.Id, s.Author.Id, s.Author.Role, true), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        var persisted = await s.Db.ExamSets.AsNoTracking().SingleAsync(p => p.Id == set.Id);
        persisted.AssignmentId.Should().BeNull();
        persisted.Status.Should().Be(ExamSetStatus.SubmittedForReview);
    }

    [Fact]
    public async Task BloomIsIndependentOfDifficultyAndCloTarget()
    {
        await using var s = new Scenario(); await s.Initialize();
        var set = await s.Create();
        set.ExamSetQuestions.Single().ExamQuestion.BloomLevel.Should().Be("Apply");
        s.Clo.BloomLevel.Should().Be("Analyze");
        (await s.Submit(set)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task CopiesAndRubricsRemainUnchangedWhenBankChanges_AndCopiesAreProtected()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create();
        var copy = set.ExamSetQuestions.Single().ExamQuestion;
        s.Source.Title = "Edited bank title"; s.Source.Rubric.Name = "Edited rubric";
        await s.Db.SaveChangesAsync();
        copy.Title.Should().Be("Question"); copy.Rubric.Name.Should().Be("Rubric");
        copy.Content = "Unexpected mutation";
        await s.Db.Invoking(x => x.SaveChangesAsync()).Should().ThrowAsync<OneWayLockException>();
    }

    [Fact]
    public async Task CannotApproveDraft_OrEditOrResubmitRejected()
    {
        await using var s = new Scenario(); await s.Initialize();
        var set = await s.Create();
        (await new ApproveExamSetCommandHandler(s.Db).Handle(new(set.Id, null, s.Head.Id, s.Head.Role), default)).IsSuccess.Should().BeFalse();
        (await s.Submit(set)).IsSuccess.Should().BeTrue();
        (await s.Workflow.Handle(new(set.Id, s.Head.Id, s.Head.Role, PreparationAction.Reject, Review: new("Wrong scope")), default)).IsSuccess.Should().BeTrue();
        (await s.Submit(set)).IsSuccess.Should().BeFalse();
        (await s.Workflow.Handle(new(set.Id, s.Author.Id, s.Author.Role, PreparationAction.SaveDraft, Draft: new([s.Source.Id])), default)).IsSuccess.Should().BeFalse();
        set.Status.Should().Be(ExamSetStatus.Rejected);
        set.ReviewNotes.Should().Be("Wrong scope");
    }

    [Fact]
    public async Task AuthoringIsScopedToAssignment_AndAllowsExtraDrafts()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create();
        var foreign = new User { Email = "foreign@test.local", FullName = "Foreign", Role = UserRole.Lecturer }; s.Db.Users.Add(foreign); await s.Db.SaveChangesAsync();
        (await new SubmitExamSetForReviewCommandHandler(s.Db).Handle(new(set.Id, foreign.Id, foreign.Role), default)).IsSuccess.Should().BeFalse();
        (await s.Workflow.Handle(new(set.Id, foreign.Id, foreign.Role, PreparationAction.SaveDraft, Draft: new([])), default)).IsSuccess.Should().BeFalse();
        (await new GetExamPreparationQueryHandler(s.Db).Handle(new(null, foreign.Id, foreign.Role, set.Id), default)).IsSuccess.Should().BeFalse();
        await s.Create("SET02");
        (await new CreateExamSetCommandHandler(s.Db).Handle(new(s.StructureId, s.Course.Id, s.Session.Id, "SET03", [], s.Author.Id, s.Author.Role, s.AssignmentId), default)).IsSuccess.Should().BeTrue();
        (await new CreateExamSetCommandHandler(s.Db).Handle(new(s.StructureId, s.Course.Id, s.Session.Id, "SET04-BAD", [], s.Author.Id, s.Author.Role, Guid.NewGuid()), default)).IsSuccess.Should().BeFalse();
        // v3: GV được phép soạn bộ đề chủ động (AssignmentId == null) theo Khung đề OFFICIAL đang hoạt động
        var proactive = await new CreateExamSetCommandHandler(s.Db).Handle(new(s.StructureId, s.Course.Id, null, "SET04", [], s.Author.Id, s.Author.Role), default);
        proactive.IsSuccess.Should().BeTrue(proactive.Error);
        proactive.Value.AssignmentId.Should().BeNull();
    }

    [Fact]
    public async Task BatchSubmission_RequiresQuota_AndPublishesAllSelectedDraftsAtomically()
    {
        await using var s = new Scenario(); await s.Initialize(assignmentCount: 2);
        var one = await s.Create();
        var handler = new SubmitExamAssignmentCommandHandler(s.Db);
        var insufficient = await handler.Handle(new(s.AssignmentId, [one.Id], s.Author.Id, s.Author.Role), default);
        insufficient.IsSuccess.Should().BeFalse();
        insufficient.Error.Should().Contain("còn thiếu 2 bộ đề");
        one.Status.Should().Be(ExamSetStatus.Draft);
        var incomplete = await s.Create("EMPTY", []);
        (await handler.Handle(new(s.AssignmentId, [one.Id, incomplete.Id], s.Author.Id, s.Author.Role), default)).IsSuccess.Should().BeFalse();
        one.Status.Should().Be(ExamSetStatus.Draft);
        var two = await s.Create("SET02", [await s.NewSource()]);
        var success = await handler.Handle(new(s.AssignmentId, [one.Id, two.Id], s.Author.Id, s.Author.Role), default);
        success.IsSuccess.Should().BeTrue(success.Error);
        one.Status.Should().Be(ExamSetStatus.SubmittedForReview);
        two.Status.Should().Be(ExamSetStatus.SubmittedForReview);
        incomplete.Status.Should().Be(ExamSetStatus.Draft);
        (await handler.Handle(new(s.AssignmentId, [one.Id, two.Id], s.Author.Id, s.Author.Role), default)).IsSuccess.Should().BeFalse();
    }

    [Fact]
    public async Task BatchSubmission_ReassignsProactivePapersOnlyWhenTheyFillTheRequest()
    {
        await using var s = new Scenario();
        await s.Initialize(assignmentCount: 2);
        var creator = new CreateExamSetCommandHandler(s.Db);
        var first = await creator.Handle(new(s.StructureId, s.Course.Id, null, "FREE01", [s.Source.Id], s.Author.Id, s.Author.Role), default);
        var second = await creator.Handle(new(s.StructureId, s.Course.Id, null, "FREE02", [await s.NewSource()], s.Author.Id, s.Author.Role), default);
        first.IsSuccess.Should().BeTrue(first.Error);
        second.IsSuccess.Should().BeTrue(second.Error);

        var handler = new SubmitExamAssignmentCommandHandler(s.Db);
        var insufficient = await handler.Handle(new(s.AssignmentId, [first.Value.Id], s.Author.Id, s.Author.Role, true), default);
        insufficient.IsSuccess.Should().BeFalse();
        (await s.Db.ExamSets.AsNoTracking().SingleAsync(p => p.Id == first.Value.Id)).AssignmentId.Should().BeNull();

        var ids = new[] { first.Value.Id, second.Value.Id };
        var submitted = await handler.Handle(new(s.AssignmentId, [.. ids], s.Author.Id, s.Author.Role, true), default);
        submitted.IsSuccess.Should().BeTrue(submitted.Error);
        var papers = await s.Db.ExamSets.AsNoTracking().Where(p => ids.Contains(p.Id)).ToListAsync();
        papers.Should().OnlyContain(p => p.AssignmentId == s.AssignmentId && p.Status == ExamSetStatus.SubmittedForReview);
    }

    [Fact]
    public async Task BatchSubmission_RejectsForeignActor_AndAllowsResubmissionWithAlreadyApprovedCredit()
    {
        await using var s = new Scenario(); await s.Initialize(assignmentCount: 2); var one=await s.Create(); var two=await s.Create("SET02", [await s.NewSource()]);
        var handler = new SubmitExamAssignmentCommandHandler(s.Db);
        (await handler.Handle(new(s.AssignmentId, [one.Id,two.Id], s.Head.Id, s.Head.Role), default)).IsSuccess.Should().BeFalse();
        await s.SubmitPair(one, two);
        await s.Approve(one);
        (await s.Workflow.Handle(new(two.Id, s.Head.Id, s.Head.Role, PreparationAction.RequestChanges, Review: new("Clarify answer")), default)).IsSuccess.Should().BeTrue();
        (await s.Workflow.Handle(new(two.Id, s.Author.Id, s.Author.Role, PreparationAction.SaveDraft, Draft: new([two.ExamSetQuestions.Single().SourceQuestionId!.Value])), default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new(s.AssignmentId,[two.Id],s.Author.Id,s.Author.Role),default)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task BankOriginIsStable_WhenSourceChangesAndTheDraftIsSavedAgain()
    {
        await using var s = new Scenario(); await s.Initialize();
        s.Source.ApprovalStatus=ApprovalStatus.Approved; s.Source.IsActive=true; await s.Db.SaveChangesAsync();
        var paper=await s.Create();
        var member=paper.ExamSetQuestions.Single();
        member.IsBankQuestion.Should().BeTrue();
        s.Source.ApprovalStatus=ApprovalStatus.Rejected; await s.Db.SaveChangesAsync();
        var saved=await s.Workflow.Handle(new(paper.Id,s.Author.Id,s.Author.Role,PreparationAction.SaveDraft,Draft:new([member.ExamQuestionId])),default);
        saved.IsSuccess.Should().BeTrue(saved.Error);
        paper.ExamSetQuestions.Single().IsBankQuestion.Should().BeTrue();
    }

    [Fact]
    public async Task BlueprintVersionsDoNotChangeExistingAssignments()
    {
        await using var s = new Scenario(); await s.Initialize(); var original = s.StructureId;
        var standaloneRes = await new CreateExamSetCommandHandler(s.Db).Handle(
            new(original, s.Course.Id, null, "BANK-V1", [await s.NewSource()], s.Author.Id, s.Author.Role), default);
        standaloneRes.IsSuccess.Should().BeTrue(standaloneRes.Error);
        var standaloneSet = await s.Db.ExamSets.SingleAsync(x => x.Id == standaloneRes.Value!.Id);

        var preSwitchDraft = await s.Create("V1-PRE");

        (await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.Configure,
            Blueprint: new("Version two", 2, 40, 1, 1, 0, [s.Clo.Id])), default)).IsSuccess.Should().BeTrue();
        s.Session.ExamStructureId.Should().NotBe(original);
        (await s.Db.ExamAuthoringAssignments.SingleAsync()).StructureId.Should().Be(original);

        // P1-1: Khi kỳ thi đã chuyển sang v2, tạo nháp mới hoặc nộp nháp có sẵn từ phân công v1 cũ đều bị chặn với ASSIGNMENT_BLUEPRINT_OUTDATED
        var postSwitchCreate = await new CreateExamSetCommandHandler(s.Db).Handle(
            new(original, s.Course.Id, s.Session.Id, "V1-POST", [await s.NewSource()], s.Author.Id, s.Author.Role, s.AssignmentId), default);
        postSwitchCreate.IsSuccess.Should().BeFalse();
        postSwitchCreate.Error.Should().Contain("ASSIGNMENT_BLUEPRINT_OUTDATED:");

        var outdatedSubmit = await s.Submit(preSwitchDraft);
        outdatedSubmit.IsSuccess.Should().BeFalse();
        outdatedSubmit.Error.Should().Contain("ASSIGNMENT_BLUEPRINT_OUTDATED:");

        // Bộ đề chủ động (AssignmentId = null) thuộc v1 vẫn nộp, duyệt và bàn giao được cho kỳ thi chưa cấu hình khung đề
        (await s.Submit(standaloneSet)).IsSuccess.Should().BeTrue();
        (await new ApproveExamSetCommandHandler(s.Db).Handle(new(standaloneSet.Id, null, s.Head.Id, s.Head.Role), default)).IsSuccess.Should().BeTrue();
        var mismatchedDelivery = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.HandOver, Delivery: new([standaloneSet.Id])), default);
        mismatchedDelivery.IsSuccess.Should().BeFalse();
        mismatchedDelivery.Error.Should().Contain("MIXED_BLUEPRINT_SETS");

        var matchingSession = new OfficialExamSession
        {
            CourseId = s.Course.Id,
            SemesterId = s.Session.SemesterId,
            Title = "Unconfigured Session Accepting v1",
            ExamDate = new(2026, 12, 22),
            PreparationRequestedAt = DateTime.UtcNow,
            RequiredSetCount = 1,
            PreparationDeadline = DateTime.UtcNow.AddDays(10)
        };
        s.Db.OfficialExamSessions.Add(matchingSession);
        await s.Db.SaveChangesAsync();

        var delivered = await s.Workflow.Handle(new(matchingSession.Id, s.Head.Id, s.Head.Role, PreparationAction.HandOver, Delivery: new([standaloneSet.Id])), default);
        delivered.IsSuccess.Should().BeTrue(delivered.Error);
        (await s.Db.OfficialExamSessionSets.AsNoTracking().SingleAsync(x => x.SessionId == matchingSession.Id && x.ExamSetId == standaloneSet.Id)).StructureId.Should().Be(original);
    }

    [Fact]
    public async Task DuplicateScopeIncludesAllCurrentEventsAndNearestPreviousSemesterOnly()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create();
        var previous = new Semester { Code = "SU26", Name = "Summer", StartDate = new(2026,5,1), EndDate = new(2026,8,31) };
        var old = new Semester { Code = "SP26", Name = "Spring", StartDate = new(2026,1,1), EndDate = new(2026,4,30) };
        s.Db.Semesters.AddRange(previous, old);
        foreach (var (code, semester, status, sample) in new[] {
            ("CURRENT_FE", s.Session.SemesterId, ExamSetStatus.Official, false),
            ("CURRENT_RE", s.Session.SemesterId, ExamSetStatus.Official, false),
            ("PREVIOUS", previous.Id, ExamSetStatus.Official, false),
            ("OLD", old.Id, ExamSetStatus.Official, false),
            ("PENDING", s.Session.SemesterId, ExamSetStatus.SubmittedForReview, false),
            ("SAMPLE", s.Session.SemesterId, ExamSetStatus.Official, true) })
        {
            var session = new OfficialExamSession { CourseId = s.Course.Id, SemesterId = semester, Title = code, ExamAttemptType = code == "CURRENT_RE" ? "RE" : "FE" };
            s.Db.OfficialExamSessions.Add(session);
            var seededSet = new ExamSet { CourseId = s.Course.Id, StructureId = s.StructureId, SetCode = code, Status = status, IsSampleSet = sample,
                ExamSetQuestions = [new ExamSetQuestion { ExamQuestionId = s.Source.Id, SourceQuestionId = s.Source.Id }] };
            s.Db.ExamSets.Add(seededSet);
            if (!sample && status == ExamSetStatus.Official)
            {
                s.Db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
                {
                    SessionId = session.Id,
                    SemesterId = semester,
                    CourseId = s.Course.Id,
                    ExamSetId = seededSet.Id,
                    StructureId = s.StructureId,
                    SourceType = SessionSetSourceType.FromBank,
                    HandedOverBy = s.Head.Id,
                    HandedOverAt = DateTime.UtcNow
                });
            }
        }
        await s.Db.SaveChangesAsync();
        var duplicates = await ExamPaperRules.Duplicates(s.Db, set, default);
        // P0-4 Mức 2: ExamPaperRules.Duplicates quét toàn bộ Ngân hàng bộ đề OFFICIAL của môn học (không lọc IsSampleSet)
        duplicates.Select(x => x.SetCode).Should().BeEquivalentTo("CURRENT_FE", "CURRENT_RE", "PREVIOUS", "OLD", "SAMPLE");
        duplicates.Should().Contain(x => x.SemesterCode == "SU26" && x.SessionTitle == "PREVIOUS");
        var similarity = await ExamSimilarityRules.Report(s.Db, set.Id, default);
        similarity.ComparedPaper!.SetCode.Should().Be("CURRENT_FE");
        similarity.Questions.Single().Matches.Should().ContainSingle();
        var seededSample = await s.Db.ExamSets.SingleAsync(x => x.CourseId == s.Course.Id && x.IsSampleSet);
        seededSample.IsActive = false;
        await s.Db.SaveChangesAsync();
        var blocked = await s.Submit(set);
        blocked.Error.Should().Contain("FE_RE_QUESTION_CONFLICT");
        // Retracting the RE delivery releases the source. Other FE sessions have independent quotas.
        var previousRe = await s.Db.OfficialExamSessionSets.SingleAsync(x => x.Session.Title == "CURRENT_RE");
        previousRe.RevokedAt = DateTime.UtcNow;
        await s.Db.SaveChangesAsync();
        await s.Approve(set); set.Status.Should().Be(ExamSetStatus.Official);
    }

    [Fact]
    public async Task HistoryAndHandedOverPaperAreImmutable()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create(); await s.Approve(set);
        (await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.HandOver, Delivery: new([set.Id])), default)).IsSuccess.Should().BeTrue();
        (await s.Workflow.Handle(new(set.Id, s.Author.Id, s.Author.Role, PreparationAction.SaveDraft, Draft: new([])), default)).IsSuccess.Should().BeFalse();
        set.SetCode = "MUTATED";
        await s.Db.Invoking(x => x.SaveChangesAsync()).Should().ThrowAsync<OneWayLockException>();
    }
    [Fact]
    public async Task PrivatePaperQuestionsAndRubricsAreExcludedFromBankEndpoints()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create();
        var copy = set.ExamSetQuestions.Single().ExamQuestion;
        var rubrics = await new OralExamination.Application.Features.QuestionBank.Queries.GetRubrics.GetRubricsQueryHandler(s.Db)
            .Handle(new(s.Course.Id, ActorUserId: s.Author.Id, ActorRole: s.Author.Role), default);
        rubrics.IsSuccess.Should().BeTrue();
        rubrics.Value.Should().NotContain(x => x.Id == copy.RubricId);
        var questions = await new OralExamination.Application.Features.QuestionBank.Queries.GetQuestions.GetQuestionsQueryHandler(s.Db)
            .Handle(new(CourseId: s.Course.Id, ActorId: s.Author.Id, ActorRole: s.Author.Role, UsageScope: "exam"), default);
        questions.IsSuccess.Should().BeTrue();
        questions.Value.Items.Should().NotContain(x => x.Id == copy.Id);
        var history = await new GetExamPreparationQueryHandler(s.Db).Handle(new(null, s.Author.Id, s.Author.Role, set.Id), default);
        history.IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task MixedSessionDeliveryFailsWithoutChangingApprovedPapers()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create(); await s.Approve(set);
        var otherSession = new OfficialExamSession { CourseId = s.Course.Id, SemesterId = s.Session.SemesterId, Title = "Retake", ExamAttemptType = "RE" };
        var other = new ExamSet { CourseId = s.Course.Id, StructureId = s.StructureId, SetCode = "FOREIGN", Status = ExamSetStatus.Official };
        s.Db.OfficialExamSessions.Add(otherSession);
        s.Db.ExamSets.Add(other);
        s.Db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
        {
            SessionId = otherSession.Id,
            SemesterId = s.Session.SemesterId,
            CourseId = s.Course.Id,
            ExamSetId = other.Id,
            StructureId = s.StructureId,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = s.Head.Id,
            HandedOverAt = DateTime.UtcNow
        });
        await s.Db.SaveChangesAsync();
        var result = await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.HandOver, Delivery: new([set.Id, other.Id])), default);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("EXAM_SET_ALREADY_USED_IN_SEMESTER");
        set.Status.Should().Be(ExamSetStatus.Official);
        (await s.Db.OfficialExamSessions.SingleAsync(x => x.Id == s.Session.Id)).HandedOverAt.Should().BeNull();
        (await s.Db.OfficialExamSessionSets.CountAsync(x => x.SessionId == s.Session.Id)).Should().Be(0);
    }

    [Fact]
    public async Task StartedSessionCannotChangeItsPapersOrBlueprint()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create();
        s.Session.Status = "in_progress"; await s.Db.SaveChangesAsync();
        (await s.Submit(set)).IsSuccess.Should().BeFalse();
        (await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.Configure,
            Blueprint: new("Changed", 1, 30, 0, 1, 0, [s.Clo.Id])), default)).IsSuccess.Should().BeFalse();
    }

    [Theory]
    [InlineData(2000, true)]
    [InlineData(2001, false)]
    public async Task ApprovalNotesRespectDatabaseLimit(int length, bool success)
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create();
        (await s.Submit(set)).IsSuccess.Should().BeTrue();
        var result = await new ApproveExamSetCommandHandler(s.Db).Handle(new(set.Id, new string('x', length), s.Head.Id, s.Head.Role), default);
        result.IsSuccess.Should().Be(success);
        set.Status.Should().Be(success ? ExamSetStatus.Official : ExamSetStatus.SubmittedForReview);
    }

    [Fact]
    public async Task CompletedPreparationRejectsFurtherDecisionsOnExtraPapers()
    {
        await using var s = new Scenario(); await s.Initialize(assignmentCount: 2);
        var selected = await s.Create(); var extra = await s.Create("EXTRA", [await s.NewSource()]);
        await s.SubmitPair(selected, extra);
        await s.Approve(selected);
        (await s.Workflow.Handle(new(s.Session.Id, s.Head.Id, s.Head.Role, PreparationAction.HandOver, Delivery: new([selected.Id])), default)).IsSuccess.Should().BeTrue();
        (await s.Db.OfficialExamSessionSets.AsNoTracking().Where(x => x.SessionId == s.Session.Id).Select(x => x.ExamSetId).ToListAsync())
            .Should().ContainSingle().Which.Should().Be(selected.Id);
        // Khi kỳ thi chuyển sang cancelled, mọi quyết định duyệt / yêu cầu sửa bộ đề gắn phân công kỳ đó đều bị từ chối
        s.Session.Status = "cancelled";
        await s.Db.SaveChangesAsync();
        (await new ApproveExamSetCommandHandler(s.Db).Handle(new(extra.Id, null, s.Head.Id, s.Head.Role), default)).IsSuccess.Should().BeFalse();
        (await s.Workflow.Handle(new(extra.Id, s.Head.Id, s.Head.Role, PreparationAction.RequestChanges, Review: new("Review again")), default)).IsSuccess.Should().BeFalse();
        extra.Status.Should().Be(ExamSetStatus.SubmittedForReview);
    }

    [Fact]
    public async Task SavedHistoryCannotBeRewritten()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create();
        (await s.Db.AuditLogs.SingleAsync(x => x.EntityName == "ExamSet" && x.EntityId == set.Id)).NewValues = "{}";
        await s.Db.Invoking(x => x.SaveChangesAsync()).Should().ThrowAsync<OneWayLockException>();
    }

    [Fact]
    public async Task PrivateRubricCriteriaCannotBeRewritten()
    {
        await using var s = new Scenario(); await s.Initialize(); var set = await s.Create();
        set.ExamSetQuestions.Single().ExamQuestion.Rubric.Criteria.First().Description = "Unexpected edit";
        await s.Db.Invoking(x => x.SaveChangesAsync()).Should().ThrowAsync<OneWayLockException>();
    }

    [Fact]
    public async Task LegacyMutationRoutesCannotBypassAssignedPaperHistory()
    {
        await using var s = new Scenario(); await s.Initialize(); var paper = await s.Create();
        var update = await new OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet.UpdateExamSetCommandHandler(s.Db)
            .Handle(new(paper.Id, "CHANGED", [s.Source.Id], s.Author.Id, s.Author.Role), default);
        update.IsSuccess.Should().BeFalse(); paper.SetCode.Should().StartWith("BANK-");
        (await s.Submit(paper)).IsSuccess.Should().BeTrue();
        var revisions = await s.Db.AuditLogs.CountAsync(x => x.EntityName == "ExamSet" && x.EntityId == paper.Id);
        var returned = await new OralExamination.Application.Features.OfficialExams.Commands.ReturnExamSetForRevision.ReturnExamSetForRevisionCommandHandler(s.Db)
            .Handle(new(paper.Id, "Revise explanation", s.Head.Id, s.Head.Role), default);
        returned.IsSuccess.Should().BeFalse(); paper.Status.Should().Be(ExamSetStatus.SubmittedForReview);
        (await s.Db.AuditLogs.CountAsync(x => x.EntityName == "ExamSet" && x.EntityId == paper.Id)).Should().Be(revisions);
    }

    [Fact]
    public async Task MissingAssignmentCannotFallBackToLegacyCreationForConfiguredSession()
    {
        await using var s = new Scenario(); await s.Initialize();
        var legacyStructure = new ExamStructure { CourseId = s.Course.Id, Name = "Legacy" };
        s.Db.ExamStructures.Add(legacyStructure); await s.Db.SaveChangesAsync();
        var result = await new CreateExamSetCommandHandler(s.Db).Handle(new(legacyStructure.Id, s.Course.Id,
            s.Session.Id, "BYPASS", [s.Source.Id], s.Author.Id, s.Author.Role), default);
        result.IsSuccess.Should().BeFalse();
        (await s.Db.ExamSets.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task StructureReadContractPreservesDifficultyCloAndNewLegacyFields()
    {
        await using var s = new Scenario(); await s.Initialize();
        var result = await new OralExamination.Application.Features.OfficialExams.Queries.GetExamStructures.GetExamStructuresQueryHandler(s.Db)
            .Handle(new(CourseId:s.Course.Id, ActorUserId:s.Head.Id, ActorRole:s.Head.Role), default);
        result.IsSuccess.Should().BeTrue(result.Error);
        var dto = result.Value.Single();
        dto.EasyCount.Should().Be(0); dto.MediumCount.Should().Be(1); dto.HardCount.Should().Be(0);
        dto.CloIds.Should().ContainSingle().Which.Should().Be(s.Clo.Id);
        dto.RequiredSetCount.Should().Be(1); dto.SlotDefinitions.Should().Be("[]");
    }

}
