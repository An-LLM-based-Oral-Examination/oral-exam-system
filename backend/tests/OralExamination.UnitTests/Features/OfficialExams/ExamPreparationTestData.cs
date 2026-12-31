using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.UnitTests.Features.OfficialExams;

internal static class ExamPreparationTestData
{
    public static async Task AttachAsync(OralExamDbContext db, ExamSet set, Guid? author = null, bool persistSet = false)
    {
        var course = await db.Courses.FirstAsync(x => x.Id == set.CourseId);
        var lecturer = author ?? set.CreatedBy ?? Guid.NewGuid();
        if (!await db.Users.AnyAsync(x => x.Id == lecturer)) db.Users.Add(new User { Id = lecturer, Email = $"{lecturer:N}@exam.test", FullName = "Author", Role = UserRole.Lecturer });
        var semester = await db.Semesters.FirstOrDefaultAsync(x => x.Id == course.SemesterId);
        if (semester is null)
        {
            semester = new Semester { Code = "FA26", Name = "Fall", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)) };
            db.Semesters.Add(semester);
            course.SemesterId = semester.Id;
        }
        var session = await db.OfficialExamSessions.FirstOrDefaultAsync(x => x.CourseId == course.Id && x.Status == "scheduled")
            ?? await db.OfficialExamSessions.FirstOrDefaultAsync(x => x.CourseId == course.Id);
        if (session is null)
        {
            session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "Final exam", ExamDate = new DateOnly(2026, 12, 20) };
            db.OfficialExamSessions.Add(session);
        }
        if (session.SemesterId == Guid.Empty) session.SemesterId = semester.Id;
        session.RequiredSetCount ??= 1;
        session.PreparationDeadline ??= DateTime.UtcNow.AddDays(10);
        session.PreparationRequestedBy ??= lecturer;
        session.PreparationRequestedAt ??= DateTime.UtcNow;

        var structure = await db.ExamStructures.FirstOrDefaultAsync(x => x.Id == set.StructureId);
        if (structure is null)
        {
            structure = new ExamStructure
            {
                Id = set.StructureId,
                CourseId = course.Id,
                CreatedBy = lecturer,
                Name = "Blueprint",
                StructureKind = ExamStructureKind.Official
            };
            db.ExamStructures.Add(structure);
        }
        else
        {
            structure.StructureKind = ExamStructureKind.Official;
            if (structure.CreatedBy == Guid.Empty) structure.CreatedBy = lecturer;
        }

        var clo = await db.CourseClos.FirstOrDefaultAsync(x => x.CourseId == course.Id);
        if (clo is null) { clo = new CourseClo { CourseId = course.Id, CloCode = "CLO1", Description = "Outcome", BloomLevel = "Apply" }; db.CourseClos.Add(clo); }

        var questionType = await db.CourseQuestionTypes.FirstOrDefaultAsync(x => x.CourseId == course.Id && x.IsActive);
        if (questionType is null)
        {
            questionType = new CourseQuestionType
            {
                CourseId = course.Id,
                Code = "CONCEPT",
                Name = "Lý thuyết trọng tâm",
                DisplayOrder = 1,
                IsActive = true,
                CreatedBy = lecturer
            };
            db.CourseQuestionTypes.Add(questionType);
        }

        if (!await db.CourseLecturers.AnyAsync(x => x.CourseId == course.Id && x.LecturerUserId == lecturer))
            db.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, SemesterId = semester.Id, LecturerUserId = lecturer, AssignedByUserId = lecturer });

        var existingLinks = set.ExamSetQuestions.ToList();
        if (existingLinks.Count == 0 && db.Entry(set).State != EntityState.Detached)
        {
            existingLinks = await db.ExamSetQuestions.Where(x => x.ExamSetId == set.Id).ToListAsync();
        }
        var sourceIds = existingLinks.Select(x => x.SourceQuestionId ?? x.ExamQuestionId).ToList();
        if (sourceIds.Count == 0)
        {
            var q = new ExamQuestion
            {
                CourseId = course.Id,
                QuestionTypeId = questionType.Id,
                Title = "Question",
                Content = "Explain",
                SubmittedBy = lecturer,
                RubricId = Guid.NewGuid()
            };
            db.ExamQuestions.Add(q);
            sourceIds.Add(q.Id);
        }

        var trackedSources = db.ChangeTracker.Entries<ExamQuestion>()
            .Where(e => e.State != EntityState.Deleted && sourceIds.Contains(e.Entity.Id))
            .Select(e => e.Entity)
            .ToList();
        var missingSourceIds = sourceIds.Where(id => trackedSources.All(q => q.Id != id)).ToList();
        var dbSources = missingSourceIds.Count == 0
            ? []
            : await db.ExamQuestions.Where(x => missingSourceIds.Contains(x.Id)).ToListAsync();
        var sourceMap = trackedSources.Concat(dbSources).ToDictionary(x => x.Id);
        var sources = sourceIds.Where(sourceMap.ContainsKey).Select(id => sourceMap[id]).ToList();
        foreach (var q in sources)
        {
            // Recreate the author-owned source draft before snapshotting a pre-seeded pending paper.
            if (q.ApprovalStatus == ApprovalStatus.SubmittedForReview && (q.SubmittedBy is null || q.SubmittedBy == lecturer))
                q.ApprovalStatus = ApprovalStatus.Draft;
            q.CloId = clo.Id;
            if (q.QuestionTypeId == Guid.Empty) q.QuestionTypeId = questionType.Id;
            q.SubmittedBy ??= lecturer;
            if (string.IsNullOrWhiteSpace(q.SampleAnswer) || q.SampleAnswer.Trim().Length < 50)
                q.SampleAnswer = "A complete model answer explaining the concept and examples.";
            if (!await db.Rubrics.AnyAsync(x => x.Id == q.RubricId))
            {
                var rubric = new Rubric
                {
                    Id = q.RubricId,
                    CourseId = course.Id,
                    Name = "Rubric",
                    TotalMaxScore = 10.00m,
                    IsActive = true,
                    Criteria =
                    [
                        new RubricCriterion { CriterionName = "Explanation", MaxScore = 6, Weight = .6m },
                        new RubricCriterion { CriterionName = "Example", MaxScore = 4, Weight = .4m, OrderIndex = 2 }
                    ]
                };
                db.Rubrics.Add(rubric);
            }
        }
        structure.TotalQuestions = sources.Count;
        structure.EasyCount = sources.Count(x => x.Difficulty == "easy");
        structure.MediumCount = sources.Count(x => x.Difficulty == "medium");
        structure.HardCount = sources.Count(x => x.Difficulty == "hard");
        await db.SaveChangesAsync();

        if (!await db.ExamStructureSlots.AnyAsync(x => x.StructureId == structure.Id)
            && !await db.ExamSets.AsNoTracking().AnyAsync(x => x.StructureId == structure.Id && !x.IsSampleSet))
        {
            var section = await db.ExamStructureSections.FirstOrDefaultAsync(x => x.StructureId == structure.Id);
            if (section is null)
            {
                section = new ExamStructureSection
                {
                    StructureId = structure.Id,
                    OrderIndex = 1,
                    Title = "Phần 1",
                    DurationMinutes = Math.Clamp(structure.DurationMinutes, 1, 180)
                };
                db.ExamStructureSections.Add(section);
            }

            var count = Math.Max(sources.Count, 1);
            var basePoints = Math.Round(10.00m / count, 2, MidpointRounding.AwayFromZero);
            var accumulated = 0m;
            for (var i = 0; i < sources.Count; i++)
            {
                var src = sources[i];
                var pts = i == sources.Count - 1 ? 10.00m - accumulated : basePoints;
                accumulated += pts;
                db.ExamStructureSlots.Add(new ExamStructureSlot
                {
                    SectionId = section.Id,
                    StructureId = structure.Id,
                    SlotOrderInSection = i + 1,
                    GlobalOrderIndex = i + 1,
                    QuestionTypeId = src.QuestionTypeId,
                    CloId = src.CloId,
                    Difficulty = src.Difficulty,
                    BloomLevel = src.BloomLevel,
                    MaxPoints = pts,
                    InputMode = ExamInputMode.VoiceWithTranscriptEdit,
                    TranscriptBufferSeconds = 60,
                    HasFollowUp = false,
                    MaxFollowUpQuestions = 0
                });
            }
            await db.SaveChangesAsync();
        }

        var assignment = await db.ExamAuthoringAssignments.FirstOrDefaultAsync(x =>
            x.SessionId == session.Id && x.LecturerId == lecturer && x.StructureId == structure.Id);
        if (assignment is null)
        {
            assignment = new ExamAuthoringAssignment
            {
                CourseId = course.Id,
                SessionId = session.Id,
                StructureId = structure.Id,
                LecturerId = lecturer,
                AssignedBy = lecturer,
                SetCount = 2,
                Deadline = DateTime.UtcNow.AddDays(5)
            };
            db.ExamAuthoringAssignments.Add(assignment);
        }

        set.CreatedBy = lecturer;
        set.AssignmentId = assignment.Id;
        session.ExamStructureId = structure.Id;

        if (db.Entry(set).State == EntityState.Detached)
        {
            set.ExamSetQuestions.Clear();
        }
        else if (existingLinks.Count > 0)
        {
            var nonPaperLinks = existingLinks
                .Where(l => !sourceMap.TryGetValue(l.ExamQuestionId, out var linkedQ) || !linkedQ.IsPaperCopy)
                .ToList();
            if (nonPaperLinks.Count > 0)
            {
                db.ExamSetQuestions.RemoveRange(nonPaperLinks);
                foreach (var link in nonPaperLinks)
                {
                    set.ExamSetQuestions.Remove(link);
                }
                await db.SaveChangesAsync();
            }
        }

        var error = await ExamPaperRules.SetQuestions(db, set, sourceIds, lecturer, default);
        if (error is not null) throw new InvalidOperationException(error);
        if (persistSet && db.Entry(set).State == EntityState.Detached)
        {
            db.ExamSets.Add(set);
        }
        await db.SaveChangesAsync();
    }
}
