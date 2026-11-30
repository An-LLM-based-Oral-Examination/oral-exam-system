using Microsoft.EntityFrameworkCore;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        ProtectExamPapersAsync(CancellationToken.None).GetAwaiter().GetResult();
        return base.SaveChanges(acceptAllChangesOnSuccess);
    }

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        await ProtectExamPapersAsync(cancellationToken);
        return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
    }

    private async Task ProtectExamPapersAsync(CancellationToken ct)
    {
        // Inspect tracked types without DetectChanges: unrelated exam/practice writes keep their original save path.
        var detectChanges = ChangeTracker.AutoDetectChangesEnabled;
        ChangeTracker.AutoDetectChangesEnabled = false;
        try
        {
            if (!ChangeTracker.Entries().Any(e => e.Entity is ExamSetRevision or ExamQuestion or Rubric or RubricCriterion or
                    ExamStructure or ExamStructureClo or ExamSet or ExamSetQuestion)) return;
            if (detectChanges) ChangeTracker.DetectChanges();
            foreach (var entry in ChangeTracker.Entries<ExamSetRevision>())
                if (entry.State is EntityState.Modified or EntityState.Deleted) throw Locked();
            var removedExamSetQuestionIds = ChangeTracker.Entries<ExamSetQuestion>()
                .Where(e => e.State == EntityState.Deleted)
                .Select(e => e.Entity.Id)
                .ToHashSet();
            var survivingTrackedExamQuestionIds = ChangeTracker.Entries<ExamSetQuestion>()
                .Where(e => e.State != EntityState.Deleted)
                .Select(e => e.Entity.ExamQuestionId)
                .ToHashSet();
            var trackedSubmissionExamQuestionIds = ChangeTracker.Entries<ExamQuestionSubmission>()
                .Where(e => e.State != EntityState.Deleted)
                .Select(e => e.Entity.ExamQuestionId)
                .ToHashSet();
            foreach (var entry in ChangeTracker.Entries<ExamQuestion>())
                if (entry.State is EntityState.Modified or EntityState.Deleted && entry.OriginalValues.GetValue<bool>(nameof(ExamQuestion.IsPaperCopy)))
                {
                    if (entry.State == EntityState.Deleted) throw Locked();
                    var modifiedProps = entry.Properties.Where(p => p.IsModified).Select(p => p.Metadata.Name).ToList();
                    var onlyApprovalChanges = modifiedProps.All(name => name is nameof(ExamQuestion.ApprovalStatus) or nameof(ExamQuestion.ApprovedBy) or nameof(ExamQuestion.ApprovedAt));
                    if (onlyApprovalChanges) continue;

                    var onlySoftRetire = modifiedProps.Count > 0
                        && modifiedProps.All(name => name is nameof(ExamQuestion.IsActive) or nameof(ExamQuestion.IsDeleted))
                        && !entry.CurrentValues.GetValue<bool>(nameof(ExamQuestion.IsActive))
                        && entry.CurrentValues.GetValue<bool>(nameof(ExamQuestion.IsDeleted));
                    if (!onlySoftRetire) throw Locked();

                    var hasRemainingLink = survivingTrackedExamQuestionIds.Contains(entry.Entity.Id)
                        || trackedSubmissionExamQuestionIds.Contains(entry.Entity.Id)
                        || await ExamSetQuestions.AsNoTracking().AnyAsync(
                            esq => esq.ExamQuestionId == entry.Entity.Id && !removedExamSetQuestionIds.Contains(esq.Id), ct)
                        || await ExamQuestionSubmissions.AsNoTracking().AnyAsync(
                            s => s.ExamQuestionId == entry.Entity.Id, ct);
                    if (hasRemainingLink) throw Locked();
                }
            var rubricIds = ChangeTracker.Entries<Rubric>().Where(e => e.State is EntityState.Modified or EntityState.Deleted).Select(e => e.Entity.Id)
                .Concat(ChangeTracker.Entries<RubricCriterion>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted).Select(e => e.Entity.RubricId)).Distinct().ToList();
            if (rubricIds.Count > 0 && await ExamQuestions.AsNoTracking().AnyAsync(q => q.IsPaperCopy && rubricIds.Contains(q.RubricId), ct)) throw Locked();
            var modifiedOrDeletedStructures = ChangeTracker.Entries<ExamStructure>()
                .Where(e => e.State is EntityState.Modified or EntityState.Deleted)
                .ToList();
            foreach (var entry in modifiedOrDeletedStructures)
            {
                if (!await ExamStructureClos.AsNoTracking().AnyAsync(x => x.StructureId == entry.Entity.Id, ct))
                    continue;
                if (entry.State == EntityState.Deleted)
                    throw Locked();
                if (entry.Properties.Any(p => p.IsModified && p.Metadata.Name is nameof(ExamStructure.CourseId) or nameof(ExamStructure.CreatedBy)) ||
                    (entry.Property(nameof(ExamStructure.IsActive)).IsModified && !entry.CurrentValues.GetValue<bool>(nameof(ExamStructure.IsActive))))
                    throw Locked();
                if (await IsPreparationStructureLockedAsync(entry.Entity.Id, ct))
                    throw Locked();
            }

            var changedStructureClos = ChangeTracker.Entries<ExamStructureClo>()
                .Where(e => e.State is EntityState.Modified or EntityState.Deleted)
                .ToList();
            if (changedStructureClos.Count > 0)
            {
                if (changedStructureClos.Any(e => e.State == EntityState.Modified))
                    throw Locked();

                var addedCloStructureIds = ChangeTracker.Entries<ExamStructureClo>()
                    .Where(e => e.State == EntityState.Added)
                    .Select(e => e.Entity.StructureId)
                    .ToHashSet();

                foreach (var group in changedStructureClos.GroupBy(e => e.Entity.StructureId))
                {
                    var structureId = group.Key;
                    if (!await ExamStructures.AsNoTracking().AnyAsync(x => x.Id == structureId, ct))
                        continue;
                    if (await IsPreparationStructureLockedAsync(structureId, ct))
                        throw Locked();
                    if (!addedCloStructureIds.Contains(structureId))
                    {
                        var deletedCloIds = group.Select(e => e.Entity.CloId).ToHashSet();
                        var hasRemainingClo = await ExamStructureClos.AsNoTracking()
                            .AnyAsync(x => x.StructureId == structureId && !deletedCloIds.Contains(x.CloId), ct);
                        if (!hasRemainingClo)
                            throw Locked();
                    }
                }
            }

            var deletedAssignmentIds = ChangeTracker.Entries<ExamAuthoringAssignment>()
                .Where(e => e.State == EntityState.Deleted)
                .Select(e => e.Entity.Id)
                .ToHashSet();
            foreach (var entry in ChangeTracker.Entries<ExamSet>().Where(e => e.State is EntityState.Modified or EntityState.Deleted))
            {
                var originalAssignmentId = entry.OriginalValues.GetValue<Guid?>(nameof(ExamSet.AssignmentId));
                if (!originalAssignmentId.HasValue) continue;
                var originalStatus = entry.OriginalValues.GetValue<string>(nameof(ExamSet.Status));
                var originalIsActive = entry.OriginalValues.GetValue<bool>(nameof(ExamSet.IsActive));
                var modifiedProps = entry.Properties.Where(p => p.IsModified).Select(p => p.Metadata.Name).ToList();
                var isDetachingArchivedForAssignmentDelete = entry.State == EntityState.Modified
                    && !originalIsActive
                    && !entry.CurrentValues.GetValue<bool>(nameof(ExamSet.IsActive))
                    && originalStatus != ExamSetStatus.HandedOver
                    && originalStatus != ExamSetStatus.Official
                    && modifiedProps.Count == 1
                    && modifiedProps[0] == nameof(ExamSet.AssignmentId)
                    && !entry.CurrentValues.GetValue<Guid?>(nameof(ExamSet.AssignmentId)).HasValue
                    && deletedAssignmentIds.Contains(originalAssignmentId.Value)
                    && !await StudentExamTickets.AsNoTracking().AnyAsync(t => t.ExamSetId == entry.Entity.Id, ct);
                if (isDetachingArchivedForAssignmentDelete) continue;
                if (entry.State == EntityState.Deleted || originalStatus == ExamSetStatus.HandedOver ||
                    entry.Properties.Any(p => p.IsModified && p.Metadata.Name is nameof(ExamSet.SessionId) or nameof(ExamSet.AssignmentId) or
                        nameof(ExamSet.CourseId) or nameof(ExamSet.StructureId) or nameof(ExamSet.CreatedBy) or nameof(ExamSet.SetCode))) throw Locked();
            }
            var changedSetIds = ChangeTracker.Entries<ExamSetQuestion>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                .Select(e => e.Entity.ExamSetId).Distinct().ToList();
            if (changedSetIds.Count > 0 && await ExamSets.AsNoTracking().AnyAsync(s => changedSetIds.Contains(s.Id) && s.AssignmentId != null &&
                    (s.Status == ExamSetStatus.SubmittedForReview || s.Status == ExamSetStatus.Official || s.Status == ExamSetStatus.HandedOver), ct)) throw Locked();
        }
        finally
        {
            ChangeTracker.AutoDetectChangesEnabled = detectChanges;
        }
    }

    private async Task<bool> IsPreparationStructureLockedAsync(Guid structureId, CancellationToken ct) =>
        await ExamSets.AsNoTracking().AnyAsync(
            s => s.StructureId == structureId && !s.IsSampleSet &&
                 ((s.IsActive && s.Status != ExamSetStatus.Rejected) || s.Status == ExamSetStatus.HandedOver || s.StudentExamTickets.Any()),
            ct)
        || await ExamPreparations.AsNoTracking().AnyAsync(
            p => p.Session.ExamStructureId == structureId && p.HandedOverAt != null,
            ct);

    private static OneWayLockException Locked() => new("Đề thi và lịch sử đã lưu được bảo vệ. Hãy tạo bản nháp/phiên bản mới qua luồng soạn đề.");
}
