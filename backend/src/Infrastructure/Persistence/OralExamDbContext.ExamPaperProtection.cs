using Microsoft.EntityFrameworkCore;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        var detectChanges = ChangeTracker.AutoDetectChangesEnabled;
        if (detectChanges)
        {
            ChangeTracker.DetectChanges();
            ChangeTracker.AutoDetectChangesEnabled = false;
        }

        try
        {
            ProtectExamPapersAsync(CancellationToken.None).GetAwaiter().GetResult();
            return base.SaveChanges(acceptAllChangesOnSuccess);
        }
        finally
        {
            ChangeTracker.AutoDetectChangesEnabled = detectChanges;
        }
    }

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        var detectChanges = ChangeTracker.AutoDetectChangesEnabled;
        if (detectChanges)
        {
            ChangeTracker.DetectChanges();
            ChangeTracker.AutoDetectChangesEnabled = false;
        }

        try
        {
            await ProtectExamPapersAsync(cancellationToken);
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        }
        finally
        {
            ChangeTracker.AutoDetectChangesEnabled = detectChanges;
        }
    }

    private async Task ProtectExamPapersAsync(CancellationToken ct)
    {
        var detectChanges = ChangeTracker.AutoDetectChangesEnabled;
        ChangeTracker.AutoDetectChangesEnabled = false;
        try
        {
            if (detectChanges) ChangeTracker.DetectChanges();

            if (!ChangeTracker.Entries().Any(e => e.Entity is ExamQuestion or ExamQuestionItem or Rubric or RubricCriterion or
                    CourseQuestionType or ExamStructure or ExamStructureSection or ExamStructureSlot or ExamSet or ExamSetQuestion or
                    StudentExamTicket or TicketSectionState or TicketSlotState or ExamAuthoringAssignment or AuditLog
                    || (e.Entity is ExamQuestionSubmission sub && sub.QuestionItemId.HasValue)))
                return;

            var changedExamCodeTickets = ChangeTracker.Entries<StudentExamTicket>()
                .Where(entry => entry.State == EntityState.Modified
                    && entry.Property(nameof(StudentExamTicket.ExamCode)).IsModified)
                .ToList();
            if (changedExamCodeTickets.Count > 0)
            {
                var ticketIds = changedExamCodeTickets.Select(entry => entry.Entity.Id).ToList();
                var persistedCodes = await StudentExamTickets.AsNoTracking()
                    .Where(ticket => ticketIds.Contains(ticket.Id) && ticket.ExamCode != null)
                    .Select(ticket => new
                    {
                        ticket.Id,
                        ticket.ExamCode,
                        ticket.ShiftId,
                        ticket.Status,
                        ticket.IsLocked,
                        ticket.ExamStartedAt,
                        ticket.DeviceId,
                        ticket.DeviceLockedAt
                    })
                    .ToDictionaryAsync(ticket => ticket.Id, ct);
                var sameShiftIds = changedExamCodeTickets
                    .Select(entry => entry.Entity.ShiftId)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                var unpublishedScheduledShiftIds = sameShiftIds.Count == 0
                    ? new HashSet<Guid>()
                    : (await RealExamSessionShifts.AsNoTracking()
                        .Where(sh => sameShiftIds.Contains(sh.Id)
                            && !sh.IsExamPublished
                            && sh.PublishedAt == null
                            && sh.Status.ToLower() == "scheduled")
                        .Select(sh => sh.Id)
                        .ToListAsync(ct))
                        .ToHashSet();
                foreach (var trackedShift in ChangeTracker.Entries<RealExamSessionShift>())
                {
                    if (trackedShift.State != EntityState.Deleted
                        && (trackedShift.Entity.IsExamPublished
                            || trackedShift.Entity.PublishedAt.HasValue
                            || !string.Equals(trackedShift.Entity.Status, "scheduled", StringComparison.OrdinalIgnoreCase)))
                    {
                        unpublishedScheduledShiftIds.Remove(trackedShift.Entity.Id);
                    }
                }

                if (changedExamCodeTickets.Any(entry =>
                    persistedCodes.TryGetValue(entry.Entity.Id, out var persisted)
                    && !string.Equals(persisted.ExamCode, entry.Entity.ExamCode, StringComparison.Ordinal)
                    && ((persisted.ShiftId == entry.Entity.ShiftId
                            && !(entry.Entity.ExamCode is null
                                && entry.Entity.SessionSetId is null
                                && unpublishedScheduledShiftIds.Contains(entry.Entity.ShiftId)))
                        || persisted.Status != ExamTicketStatus.Scheduled
                        || entry.Entity.Status != ExamTicketStatus.Scheduled
                        || persisted.IsLocked
                        || entry.Entity.IsLocked
                        || persisted.ExamStartedAt.HasValue
                        || entry.Entity.ExamStartedAt.HasValue
                        || persisted.DeviceId is not null
                        || entry.Entity.DeviceId is not null
                        || persisted.DeviceLockedAt.HasValue
                        || entry.Entity.DeviceLockedAt.HasValue)))
                {
                    throw new OneWayLockException("Mã đề thi đã cấp cho thí sinh là bất biến.");
                }
            }

            // 0. Lịch sử phiên bản Bộ đề lưu trong audit_logs (EntityName == "ExamSet") là append-only, cấm sửa/xóa (chống detached stub)
            var mutatedAuditEntries = ChangeTracker.Entries<AuditLog>()
                .Where(e => e.State is EntityState.Modified or EntityState.Deleted)
                .ToList();
            if (mutatedAuditEntries.Count > 0)
            {
                if (mutatedAuditEntries.Any(e =>
                    string.Equals(e.OriginalValues.GetValue<string>(nameof(AuditLog.EntityName)), "ExamSet", StringComparison.Ordinal)))
                {
                    throw Locked();
                }

                var mutatedAuditIds = mutatedAuditEntries
                    .Select(e => e.Entity.Id)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                if (mutatedAuditIds.Count > 0
                    && await AuditLogs.AsNoTracking().AnyAsync(a => mutatedAuditIds.Contains(a.Id) && a.EntityName == "ExamSet", ct))
                {
                    throw Locked();
                }
            }

            // 0b. Khóa persistence CourseQuestionType: cấm xóa hoặc đổi ArchetypeCode/CourseId khi đang được ExamQuestion hoặc ExamStructureSlot tham chiếu (chống detached stub)
            var mutatedQuestionTypeEntries = ChangeTracker.Entries<CourseQuestionType>()
                .Where(e => e.State is EntityState.Modified or EntityState.Deleted)
                .ToList();
            if (mutatedQuestionTypeEntries.Count > 0)
            {
                var mutatedQuestionTypeIds = mutatedQuestionTypeEntries
                    .Select(e => e.Entity.Id)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                var dbQuestionTypesById = mutatedQuestionTypeIds.Count == 0
                    ? new Dictionary<Guid, (string ArchetypeCode, Guid CourseId)>()
                    : await CourseQuestionTypes.AsNoTracking()
                        .Where(qt => mutatedQuestionTypeIds.Contains(qt.Id))
                        .Select(qt => new { qt.Id, qt.ArchetypeCode, qt.CourseId })
                        .ToDictionaryAsync(qt => qt.Id, qt => (qt.ArchetypeCode, qt.CourseId), ct);

                var protectedQuestionTypeIds = new HashSet<Guid>();
                foreach (var qtEntry in mutatedQuestionTypeEntries)
                {
                    if (qtEntry.Entity.Id == Guid.Empty)
                        continue;

                    if (qtEntry.State == EntityState.Deleted)
                    {
                        protectedQuestionTypeIds.Add(qtEntry.Entity.Id);
                        continue;
                    }

                    var archetypeModified = qtEntry.Property(nameof(CourseQuestionType.ArchetypeCode)).IsModified;
                    var courseIdModified = qtEntry.Property(nameof(CourseQuestionType.CourseId)).IsModified;
                    var hasDbQt = dbQuestionTypesById.TryGetValue(qtEntry.Entity.Id, out var dbQt);
                    var persistedArchetype = hasDbQt
                        ? dbQt.ArchetypeCode
                        : qtEntry.OriginalValues.GetValue<string>(nameof(CourseQuestionType.ArchetypeCode));
                    var currentArchetype = qtEntry.CurrentValues.GetValue<string>(nameof(CourseQuestionType.ArchetypeCode));
                    var persistedCourseId = hasDbQt
                        ? dbQt.CourseId
                        : qtEntry.OriginalValues.GetValue<Guid>(nameof(CourseQuestionType.CourseId));
                    var currentCourseId = qtEntry.CurrentValues.GetValue<Guid>(nameof(CourseQuestionType.CourseId));

                    if ((archetypeModified && !string.Equals(persistedArchetype, currentArchetype, StringComparison.Ordinal))
                        || (courseIdModified && persistedCourseId != currentCourseId))
                    {
                        protectedQuestionTypeIds.Add(qtEntry.Entity.Id);
                    }
                }

                if (protectedQuestionTypeIds.Count > 0)
                {
                    var protectedTypeList = protectedQuestionTypeIds.ToList();
                    var inUseTracked = ChangeTracker.Entries<ExamQuestion>()
                            .Any(q => q.State != EntityState.Deleted && protectedQuestionTypeIds.Contains(q.Entity.QuestionTypeId))
                        || ChangeTracker.Entries<ExamStructureSlot>()
                            .Any(s => s.State != EntityState.Deleted && protectedQuestionTypeIds.Contains(s.Entity.QuestionTypeId));
                    if (inUseTracked
                        || await ExamQuestions.AsNoTracking().AnyAsync(q => protectedTypeList.Contains(q.QuestionTypeId), ct)
                        || await ExamStructureSlots.AsNoTracking().AnyAsync(s => protectedTypeList.Contains(s.QuestionTypeId), ct))
                    {
                        throw Locked();
                    }
                }
            }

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

            // 1. Bảo vệ bản sao câu hỏi trong bộ đề (Paper Copy immutability — chống detached stub)
            var mutatedQuestionEntries = ChangeTracker.Entries<ExamQuestion>()
                .Where(e => e.State is EntityState.Modified or EntityState.Deleted)
                .ToList();
            var dbQuestionsById = new Dictionary<Guid, (bool IsPaperCopy, string ApprovalStatus)>();
            if (mutatedQuestionEntries.Count > 0)
            {
                var mutatedQuestionIds = mutatedQuestionEntries
                    .Select(e => e.Entity.Id)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                if (mutatedQuestionIds.Count > 0)
                {
                    dbQuestionsById = await ExamQuestions.AsNoTracking()
                        .Where(q => mutatedQuestionIds.Contains(q.Id))
                        .Select(q => new { q.Id, q.IsPaperCopy, q.ApprovalStatus })
                        .ToDictionaryAsync(q => q.Id, q => (q.IsPaperCopy, q.ApprovalStatus), ct);
                }
            }

            var authorizedSoftRetiredPaperCopyIds = new HashSet<Guid>();
            foreach (var entry in mutatedQuestionEntries)
            {
                var hasDbQuestion = dbQuestionsById.TryGetValue(entry.Entity.Id, out var dbQuestion);
                var isPersistedPaperCopy = (hasDbQuestion && dbQuestion.IsPaperCopy)
                    || entry.OriginalValues.GetValue<bool>(nameof(ExamQuestion.IsPaperCopy));
                if (!isPersistedPaperCopy)
                    continue;

                if (entry.State == EntityState.Deleted) throw Locked();
                if (entry.Property(nameof(ExamQuestion.IsPaperCopy)).IsModified
                    && !entry.CurrentValues.GetValue<bool>(nameof(ExamQuestion.IsPaperCopy))) throw Locked();

                var modifiedProps = entry.Properties.Where(p => p.IsModified).Select(p => p.Metadata.Name).ToList();
                if (modifiedProps.Count == 0) continue;

                var originalApprovalStatus = hasDbQuestion
                    ? dbQuestion.ApprovalStatus
                    : entry.OriginalValues.GetValue<string>(nameof(ExamQuestion.ApprovalStatus));
                var onlyApprovalChanges = originalApprovalStatus != ApprovalStatus.Approved
                    && modifiedProps.All(name =>
                        name is nameof(ExamQuestion.ApprovalStatus) or nameof(ExamQuestion.ApprovedBy) or nameof(ExamQuestion.ApprovedAt)
                            or nameof(ExamQuestion.ReviewNotes) or nameof(ExamQuestion.IsActive) or nameof(ExamQuestion.SubmittedBy));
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
                authorizedSoftRetiredPaperCopyIds.Add(entry.Entity.Id);
            }

            // 1b. Bảo vệ bất biến ExamQuestionItem của câu IsPaperCopy == true (cấm thêm/sửa/xóa sau khi tạo PaperCopy,
            // chỉ cho tạo cùng lúc với ExamQuestion mới hoặc khi câu PaperCopy bị soft-retire không còn link)
            var mutatedQuestionItems = ChangeTracker.Entries<ExamQuestionItem>()
                .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                .ToList();
            if (mutatedQuestionItems.Count > 0)
            {
                var newlyAddedExamQuestionIds = ChangeTracker.Entries<ExamQuestion>()
                    .Where(e => e.State == EntityState.Added)
                    .Select(e => e.Entity.Id)
                    .ToHashSet();

                var candidatePaperQuestionIds = new HashSet<Guid>();
                var persistedItemIds = new List<Guid>();
                foreach (var itemEntry in mutatedQuestionItems)
                {
                    if (itemEntry.Entity.ExamQuestionId != Guid.Empty)
                    {
                        candidatePaperQuestionIds.Add(itemEntry.Entity.ExamQuestionId);
                    }

                    if (itemEntry.State is EntityState.Modified or EntityState.Deleted)
                    {
                        var originalQuestionId = itemEntry.OriginalValues.GetValue<Guid>(nameof(ExamQuestionItem.ExamQuestionId));
                        if (originalQuestionId != Guid.Empty)
                        {
                            candidatePaperQuestionIds.Add(originalQuestionId);
                        }

                        if (itemEntry.Entity.Id != Guid.Empty)
                        {
                            persistedItemIds.Add(itemEntry.Entity.Id);
                        }
                    }
                }

                if (persistedItemIds.Count > 0)
                {
                    var dbItemQuestionIds = await ExamQuestionItems.AsNoTracking()
                        .Where(i => persistedItemIds.Contains(i.Id))
                        .Select(i => i.ExamQuestionId)
                        .Distinct()
                        .ToListAsync(ct);
                    candidatePaperQuestionIds.UnionWith(dbItemQuestionIds);
                }

                var protectedCandidateIds = candidatePaperQuestionIds
                    .Where(id => !newlyAddedExamQuestionIds.Contains(id) && !authorizedSoftRetiredPaperCopyIds.Contains(id))
                    .ToList();

                if (protectedCandidateIds.Count > 0)
                {
                    var hasTrackedProtectedPaperCopy = ChangeTracker.Entries<ExamQuestion>()
                        .Any(q => q.State != EntityState.Added
                            && protectedCandidateIds.Contains(q.Entity.Id)
                            && (q.OriginalValues.GetValue<bool>(nameof(ExamQuestion.IsPaperCopy)) || q.Entity.IsPaperCopy));

                    if (hasTrackedProtectedPaperCopy
                        || await ExamQuestions.AsNoTracking().AnyAsync(q => q.IsPaperCopy && protectedCandidateIds.Contains(q.Id), ct))
                    {
                        throw Locked();
                    }
                }
            }

            // 2. Bảo vệ Rubric gắn với Paper Copy (chống detached stub trên RubricCriterion)
            var mutatedCriterionEntries = ChangeTracker.Entries<RubricCriterion>()
                .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                .ToList();
            var rubricIdSet = ChangeTracker.Entries<Rubric>()
                .Where(e => e.State is EntityState.Modified or EntityState.Deleted)
                .Select(e => e.Entity.Id)
                .Where(id => id != Guid.Empty)
                .ToHashSet();

            var persistedCriterionIds = new List<Guid>();
            foreach (var critEntry in mutatedCriterionEntries)
            {
                if (critEntry.Entity.RubricId != Guid.Empty)
                {
                    rubricIdSet.Add(critEntry.Entity.RubricId);
                }

                if (critEntry.State is EntityState.Modified or EntityState.Deleted)
                {
                    var originalRubricId = critEntry.OriginalValues.GetValue<Guid>(nameof(RubricCriterion.RubricId));
                    if (originalRubricId != Guid.Empty)
                    {
                        rubricIdSet.Add(originalRubricId);
                    }

                    if (critEntry.Entity.Id != Guid.Empty)
                    {
                        persistedCriterionIds.Add(critEntry.Entity.Id);
                    }
                }
            }

            if (persistedCriterionIds.Count > 0)
            {
                var dbCriterionRubricIds = await RubricCriteria.AsNoTracking()
                    .Where(c => persistedCriterionIds.Contains(c.Id))
                    .Select(c => c.RubricId)
                    .Distinct()
                    .ToListAsync(ct);
                rubricIdSet.UnionWith(dbCriterionRubricIds);
            }

            var rubricIds = rubricIdSet.ToList();
            if (rubricIds.Count > 0)
            {
                if (await ExamQuestions.AsNoTracking().AnyAsync(q => q.IsPaperCopy && rubricIds.Contains(q.RubricId), ct))
                    throw Locked();

                var referencedBlueprintIds = await ExamStructureSections.AsNoTracking()
                    .Where(sec => sec.RubricId.HasValue && rubricIds.Contains(sec.RubricId.Value))
                    .Select(sec => sec.StructureId)
                    .Union(ExamStructureSlots.AsNoTracking()
                        .Where(sl => sl.RubricId.HasValue && rubricIds.Contains(sl.RubricId.Value))
                        .Select(sl => sl.StructureId))
                    .Distinct()
                    .ToListAsync(ct);

                foreach (var blueprintId in referencedBlueprintIds)
                {
                    if (await IsOfficialBlueprintReferencedAsync(blueprintId, ct))
                        throw Locked();
                }
            }

            // 3. Bảo vệ Khung đề OFFICIAL (cho phép hạ v1.IsActive = false khi sinh đúng 1 v2 kế nhiệm trong cùng transaction — chống detached stub)
            var addedOfficialStructures = ChangeTracker.Entries<ExamStructure>()
                .Where(e => e.State == EntityState.Added
                    && string.Equals(e.Entity.StructureKind, ExamStructureKind.Official, StringComparison.Ordinal))
                .Select(e => e.Entity)
                .ToList();

            // Khóa chuỗi phiên bản tương đương ck_exam_struct_version_chain ngay cả trên InMemory provider
            // (đồng thời chặn EF Core 1-1 relationship fixup âm thầm xóa ParentStructureId khi thêm >= 2 successor cùng parent).
            if (addedOfficialStructures.Any(s =>
                    (s.Version > 1 && !s.ParentStructureId.HasValue)
                    || (s.Version == 1 && s.ParentStructureId.HasValue)))
            {
                throw Locked();
            }

            var addedSuccessorsByParent = addedOfficialStructures
                .Where(s => s.ParentStructureId.HasValue && s.IsActive)
                .GroupBy(s => s.ParentStructureId!.Value)
                .ToDictionary(g => g.Key, g => g.Select(x => (x.CourseId, x.BlueprintGroupId, x.Version)).ToList());

            var addedActiveOfficialCountByCourse = addedOfficialStructures
                .Where(s => s.IsActive)
                .GroupBy(s => s.CourseId)
                .ToDictionary(g => g.Key, g => g.Count());

            var mutatedStructureEntries = ChangeTracker.Entries<ExamStructure>()
                .Where(e => e.State is EntityState.Modified or EntityState.Deleted)
                .ToList();
            var dbStructuresById = new Dictionary<Guid, (string StructureKind, int Version, Guid CourseId, Guid BlueprintGroupId, Guid CreatedBy, Guid? ParentStructureId, bool IsActive)>();
            if (mutatedStructureEntries.Count > 0)
            {
                var mutatedStructureIds = mutatedStructureEntries
                    .Select(e => e.Entity.Id)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                if (mutatedStructureIds.Count > 0)
                {
                    dbStructuresById = await ExamStructures.AsNoTracking()
                        .Where(s => mutatedStructureIds.Contains(s.Id))
                        .Select(s => new { s.Id, s.StructureKind, s.Version, s.CourseId, s.BlueprintGroupId, s.CreatedBy, s.ParentStructureId, s.IsActive })
                        .ToDictionaryAsync(s => s.Id, s => (s.StructureKind, s.Version, s.CourseId, s.BlueprintGroupId, s.CreatedBy, s.ParentStructureId, s.IsActive), ct);
                }
            }

            foreach (var entry in mutatedStructureEntries)
            {
                var hasDbStruct = dbStructuresById.TryGetValue(entry.Entity.Id, out var dbStruct);
                var origKind = hasDbStruct
                    ? dbStruct.StructureKind
                    : entry.OriginalValues.GetValue<string>(nameof(ExamStructure.StructureKind));
                var currKind = entry.CurrentValues.GetValue<string>(nameof(ExamStructure.StructureKind));

                // Cấm đổi StructureKind giữa MOCK <-> OFFICIAL (cả 2 chiều, kể cả qua detached stub) để chống lách ValidateBlueprintTotalsAsync & bảo vệ bất biến
                if (entry.State == EntityState.Modified
                    && entry.Property(nameof(ExamStructure.StructureKind)).IsModified
                    && !string.Equals(origKind, currKind, StringComparison.Ordinal)
                    && (string.Equals(origKind, ExamStructureKind.Official, StringComparison.Ordinal)
                        || string.Equals(currKind, ExamStructureKind.Official, StringComparison.Ordinal)))
                {
                    throw Locked();
                }

                if (!string.Equals(origKind, ExamStructureKind.Official, StringComparison.Ordinal))
                    continue;
                if (entry.State == EntityState.Deleted)
                    throw Locked();

                var modifiedProps = entry.Properties.Where(p => p.IsModified).Select(p => p.Metadata.Name).ToList();
                var origVersion = hasDbStruct ? dbStruct.Version : entry.OriginalValues.GetValue<int>(nameof(ExamStructure.Version));
                var origCourseId = hasDbStruct ? dbStruct.CourseId : entry.OriginalValues.GetValue<Guid>(nameof(ExamStructure.CourseId));
                var origBlueprintGroupId = hasDbStruct ? dbStruct.BlueprintGroupId : entry.OriginalValues.GetValue<Guid>(nameof(ExamStructure.BlueprintGroupId));
                var origCreatedBy = hasDbStruct ? dbStruct.CreatedBy : entry.OriginalValues.GetValue<Guid>(nameof(ExamStructure.CreatedBy));
                var origParentStructureId = hasDbStruct ? dbStruct.ParentStructureId : entry.OriginalValues.GetValue<Guid?>(nameof(ExamStructure.ParentStructureId));
                var currIsActive = entry.CurrentValues.GetValue<bool>(nameof(ExamStructure.IsActive));

                var isAuthorizedActivationSwitch = _allowOfficialBlueprintActivationSwitch
                    && modifiedProps.Count == 1
                    && modifiedProps[0] == nameof(ExamStructure.IsActive)
                    && (!entry.Property(nameof(ExamStructure.CourseId)).IsModified || entry.Entity.CourseId == origCourseId);
                if (isAuthorizedActivationSwitch)
                    continue;

                var isDirectSuccessorSupersede = addedSuccessorsByParent.TryGetValue(entry.Entity.Id, out var nextVersions)
                    && nextVersions.Count == 1
                    && nextVersions[0].CourseId == origCourseId
                    && nextVersions[0].BlueprintGroupId == origBlueprintGroupId
                    && nextVersions[0].Version == origVersion + 1;

                var isHeadContinuationSupersede = false;
                var isIndependentCreationSupersede = false;
                if (!isDirectSuccessorSupersede
                    && modifiedProps.Count == 1
                    && modifiedProps[0] == nameof(ExamStructure.IsActive)
                    && !currIsActive
                    && addedActiveOfficialCountByCourse.TryGetValue(origCourseId, out var courseAddedCount)
                    && courseAddedCount == 1)
                {
                    var addedHead = addedOfficialStructures.Single(s => s.CourseId == origCourseId && s.IsActive);
                    if (addedHead.ParentStructureId.HasValue)
                    {
                        var latestExisting = await ExamStructures.AsNoTracking()
                            .Where(s => s.CourseId == origCourseId && s.BlueprintGroupId == addedHead.BlueprintGroupId && s.StructureKind == ExamStructureKind.Official)
                            .OrderByDescending(s => s.Version)
                            .Select(s => new { s.Id, s.Version })
                            .FirstOrDefaultAsync(ct);
                        isHeadContinuationSupersede = latestExisting is not null
                            && addedHead.ParentStructureId == latestExisting.Id
                            && addedHead.Version == latestExisting.Version + 1;
                    }
                    else if (addedHead.Version == 1
                        && (addedHead.BlueprintGroupId != origBlueprintGroupId || origBlueprintGroupId == Guid.Empty))
                    {
                        isIndependentCreationSupersede = true;
                    }
                }

                var isAuthorizedVersionSupersede = modifiedProps.Count == 1
                    && modifiedProps[0] == nameof(ExamStructure.IsActive)
                    && !currIsActive
                    && (!entry.Property(nameof(ExamStructure.CourseId)).IsModified || entry.Entity.CourseId == origCourseId)
                    && addedActiveOfficialCountByCourse.TryGetValue(origCourseId, out var addedActiveForCourse)
                    && addedActiveForCourse == 1
                    && (isDirectSuccessorSupersede || isHeadContinuationSupersede || isIndependentCreationSupersede);
                if (isAuthorizedVersionSupersede)
                    continue;

                var hasImmutableStructureMutation =
                    (entry.Property(nameof(ExamStructure.CourseId)).IsModified && entry.Entity.CourseId != origCourseId)
                    || (entry.Property(nameof(ExamStructure.CreatedBy)).IsModified && entry.Entity.CreatedBy != origCreatedBy)
                    || (entry.Property(nameof(ExamStructure.StructureKind)).IsModified && !string.Equals(currKind, origKind, StringComparison.Ordinal))
                    || (entry.Property(nameof(ExamStructure.Version)).IsModified && entry.Entity.Version != origVersion)
                    || (entry.Property(nameof(ExamStructure.ParentStructureId)).IsModified && entry.Entity.ParentStructureId != origParentStructureId)
                    || (entry.Property(nameof(ExamStructure.IsActive)).IsModified && !currIsActive);
                if (hasImmutableStructureMutation)
                    throw Locked();

                if (await IsOfficialBlueprintReferencedAsync(entry.Entity.Id, ct))
                    throw Locked();
            }

            // 4. Bảo vệ Sections & Slots khi Khung đề đã bị tham chiếu + khóa cứng tổng trọng số = 10.00 & tổng thời lượng (chống detached stub)
            var mutatedSectionEntries = ChangeTracker.Entries<ExamStructureSection>()
                .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                .ToList();
            var mutatedSectionStructureIds = new HashSet<Guid>();
            var persistedSectionIds = new List<Guid>();
            foreach (var secEntry in mutatedSectionEntries)
            {
                if (secEntry.Entity.StructureId != Guid.Empty)
                {
                    mutatedSectionStructureIds.Add(secEntry.Entity.StructureId);
                }

                if (secEntry.State is EntityState.Modified or EntityState.Deleted)
                {
                    var origStructId = secEntry.OriginalValues.GetValue<Guid>(nameof(ExamStructureSection.StructureId));
                    if (origStructId != Guid.Empty)
                    {
                        mutatedSectionStructureIds.Add(origStructId);
                    }

                    if (secEntry.Entity.Id != Guid.Empty)
                    {
                        persistedSectionIds.Add(secEntry.Entity.Id);
                    }
                }
            }

            if (persistedSectionIds.Count > 0)
            {
                var dbSectionStructureById = await ExamStructureSections.AsNoTracking()
                    .Where(s => persistedSectionIds.Contains(s.Id))
                    .Select(s => new { s.Id, s.StructureId })
                    .ToDictionaryAsync(s => s.Id, s => s.StructureId, ct);
                mutatedSectionStructureIds.UnionWith(dbSectionStructureById.Values);

                foreach (var secEntry in mutatedSectionEntries.Where(e => e.State == EntityState.Modified))
                {
                    if (secEntry.Property(nameof(ExamStructureSection.StructureId)).IsModified
                        && dbSectionStructureById.TryGetValue(secEntry.Entity.Id, out var dbStructId)
                        && dbStructId != secEntry.Entity.StructureId)
                    {
                        throw Locked();
                    }
                }
            }

            var mutatedSlotEntries = ChangeTracker.Entries<ExamStructureSlot>()
                .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                .ToList();
            var mutatedSlotStructureIds = new HashSet<Guid>();
            var persistedSlotIds = new List<Guid>();
            foreach (var slotEntry in mutatedSlotEntries)
            {
                if (slotEntry.Entity.StructureId != Guid.Empty)
                {
                    mutatedSlotStructureIds.Add(slotEntry.Entity.StructureId);
                }

                if (slotEntry.State is EntityState.Modified or EntityState.Deleted)
                {
                    var origStructId = slotEntry.OriginalValues.GetValue<Guid>(nameof(ExamStructureSlot.StructureId));
                    if (origStructId != Guid.Empty)
                    {
                        mutatedSlotStructureIds.Add(origStructId);
                    }

                    if (slotEntry.Entity.Id != Guid.Empty)
                    {
                        persistedSlotIds.Add(slotEntry.Entity.Id);
                    }
                }
            }

            if (persistedSlotIds.Count > 0)
            {
                var dbSlotStructureById = await ExamStructureSlots.AsNoTracking()
                    .Where(sl => persistedSlotIds.Contains(sl.Id))
                    .Select(sl => new { sl.Id, sl.StructureId })
                    .ToDictionaryAsync(sl => sl.Id, sl => sl.StructureId, ct);
                mutatedSlotStructureIds.UnionWith(dbSlotStructureById.Values);

                foreach (var slotEntry in mutatedSlotEntries.Where(e => e.State == EntityState.Modified))
                {
                    if (slotEntry.Property(nameof(ExamStructureSlot.StructureId)).IsModified
                        && dbSlotStructureById.TryGetValue(slotEntry.Entity.Id, out var dbStructId)
                        && dbStructId != slotEntry.Entity.StructureId)
                    {
                        throw Locked();
                    }
                }
            }

            var addedStructureIds = ChangeTracker.Entries<ExamStructure>()
                .Where(e => e.State == EntityState.Added)
                .Select(e => e.Entity.Id)
                .ToHashSet();

            var modifiedOfficialDurationStructureIds = mutatedStructureEntries
                .Where(e => e.State == EntityState.Modified
                    && string.Equals(
                        dbStructuresById.TryGetValue(e.Entity.Id, out var dbSt)
                            ? dbSt.StructureKind
                            : e.OriginalValues.GetValue<string>(nameof(ExamStructure.StructureKind)),
                        ExamStructureKind.Official,
                        StringComparison.Ordinal)
                    && e.Property(nameof(ExamStructure.DurationMinutes)).IsModified)
                .Select(e => e.Entity.Id)
                .Distinct()
                .ToList();

            var affectedBlueprintStructureIds = mutatedSectionStructureIds
                .Concat(mutatedSlotStructureIds)
                .Concat(modifiedOfficialDurationStructureIds)
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();

            foreach (var structureId in affectedBlueprintStructureIds)
            {
                if (!addedStructureIds.Contains(structureId) && await IsOfficialBlueprintReferencedAsync(structureId, ct))
                    throw Locked();

                await ValidateBlueprintTotalsAsync(structureId, addedStructureIds.Contains(structureId), ct);
            }

            // 5. Bảo vệ ExamSet (cả được phân công lẫn GV chủ động tạo — chống detached stub)
            var deletedAssignmentIds = ChangeTracker.Entries<ExamAuthoringAssignment>()
                .Where(e => e.State == EntityState.Deleted)
                .Select(e => e.Entity.Id)
                .ToHashSet();

            var mutatedSetEntries = ChangeTracker.Entries<ExamSet>()
                .Where(e => e.State is EntityState.Modified or EntityState.Deleted)
                .ToList();
            var dbSetsById = new Dictionary<Guid, (Guid? AssignmentId, string Status, bool IsActive, bool IsSampleSet, Guid CourseId, Guid StructureId, Guid? CreatedBy, string SetCode)>();
            if (mutatedSetEntries.Count > 0)
            {
                var mutatedSetIds = mutatedSetEntries
                    .Select(e => e.Entity.Id)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                if (mutatedSetIds.Count > 0)
                {
                    dbSetsById = await ExamSets.AsNoTracking()
                        .Where(s => mutatedSetIds.Contains(s.Id))
                        .Select(s => new { s.Id, s.AssignmentId, s.Status, s.IsActive, s.IsSampleSet, s.CourseId, s.StructureId, s.CreatedBy, s.SetCode })
                        .ToDictionaryAsync(
                            s => s.Id,
                            s => (s.AssignmentId, s.Status, s.IsActive, s.IsSampleSet, s.CourseId, s.StructureId, s.CreatedBy, s.SetCode),
                            ct);
                }
            }

            foreach (var entry in mutatedSetEntries)
            {
                var hasDbSet = dbSetsById.TryGetValue(entry.Entity.Id, out var dbSet);
                var originalAssignmentId = hasDbSet ? dbSet.AssignmentId : entry.OriginalValues.GetValue<Guid?>(nameof(ExamSet.AssignmentId));
                var originalStatus = hasDbSet ? dbSet.Status : entry.OriginalValues.GetValue<string>(nameof(ExamSet.Status));
                var originalIsActive = hasDbSet ? dbSet.IsActive : entry.OriginalValues.GetValue<bool>(nameof(ExamSet.IsActive));
                var originalIsSample = hasDbSet ? dbSet.IsSampleSet : entry.OriginalValues.GetValue<bool>(nameof(ExamSet.IsSampleSet));
                var originalCourseId = hasDbSet ? dbSet.CourseId : entry.OriginalValues.GetValue<Guid>(nameof(ExamSet.CourseId));
                var originalStructureId = hasDbSet ? dbSet.StructureId : entry.OriginalValues.GetValue<Guid>(nameof(ExamSet.StructureId));
                var originalCreatedBy = hasDbSet ? dbSet.CreatedBy : entry.OriginalValues.GetValue<Guid?>(nameof(ExamSet.CreatedBy));
                var originalSetCode = hasDbSet ? dbSet.SetCode : entry.OriginalValues.GetValue<string>(nameof(ExamSet.SetCode));

                // Khóa cứng IsSampleSet bất biến (cả false -> true lẫn true -> false, kể cả qua detached stub)
                if (entry.State == EntityState.Modified
                    && entry.Property(nameof(ExamSet.IsSampleSet)).IsModified
                    && entry.CurrentValues.GetValue<bool>(nameof(ExamSet.IsSampleSet)) != originalIsSample)
                {
                    throw Locked();
                }

                if (originalIsSample) continue;

                var modifiedProps = entry.Properties.Where(p => p.IsModified).Select(p => p.Metadata.Name).ToList();
                var isDraftSessionForceCleanup = ChangeTracker.Entries<OfficialExamSession>()
                    .Any(e => e.State == EntityState.Deleted);
                var isRestoringHandedOverToOfficialOnCleanup = isDraftSessionForceCleanup
                    && entry.State == EntityState.Modified
                    && string.Equals(originalStatus, ExamSetStatus.HandedOver, StringComparison.OrdinalIgnoreCase)
                    && string.Equals(entry.CurrentValues.GetValue<string>(nameof(ExamSet.Status)), ExamSetStatus.Official, StringComparison.Ordinal)
                    && modifiedProps.All(p => p is nameof(ExamSet.Status) or nameof(ExamSet.AssignmentId))
                    && (!entry.Property(nameof(ExamSet.AssignmentId)).IsModified
                        || (!entry.CurrentValues.GetValue<Guid?>(nameof(ExamSet.AssignmentId)).HasValue
                            && originalAssignmentId.HasValue
                            && deletedAssignmentIds.Contains(originalAssignmentId.Value)));
                if (isRestoringHandedOverToOfficialOnCleanup) continue;

                var isDetachingForDeletedDraftSessionAssignment = isDraftSessionForceCleanup
                    && originalAssignmentId.HasValue
                    && entry.State == EntityState.Modified
                    && modifiedProps.Count == 1
                    && modifiedProps[0] == nameof(ExamSet.AssignmentId)
                    && !entry.CurrentValues.GetValue<Guid?>(nameof(ExamSet.AssignmentId)).HasValue
                    && deletedAssignmentIds.Contains(originalAssignmentId.Value);
                if (isDetachingForDeletedDraftSessionAssignment) continue;

                var isDetachingArchivedForAssignmentDelete = originalAssignmentId.HasValue
                    && entry.State == EntityState.Modified
                    && !originalIsActive
                    && (!entry.Property(nameof(ExamSet.IsActive)).IsModified || !entry.CurrentValues.GetValue<bool>(nameof(ExamSet.IsActive)))
                    && originalStatus != ExamSetStatus.Official
                    && modifiedProps.Count == 1
                    && modifiedProps[0] == nameof(ExamSet.AssignmentId)
                    && !entry.CurrentValues.GetValue<Guid?>(nameof(ExamSet.AssignmentId)).HasValue
                    && deletedAssignmentIds.Contains(originalAssignmentId.Value)
                    && !await OfficialExamSessionSets.AsNoTracking().AnyAsync(ss => ss.ExamSetId == entry.Entity.Id, ct);
                if (isDetachingArchivedForAssignmentDelete) continue;

                var isReferencedBySessionSet = await OfficialExamSessionSets.AsNoTracking()
                    .AnyAsync(ss => ss.ExamSetId == entry.Entity.Id, ct);

                var canEditSetCode = !isReferencedBySessionSet
                    && !originalAssignmentId.HasValue
                    && originalStatus is ExamSetStatus.Draft or ExamSetStatus.NeedsRevision or ExamSetStatus.Rejected;

                // Cấm hạ cấp Status từ OFFICIAL sang trạng thái khác kể cả khi chưa gắn SessionSet (chống detached stub)
                var isDowngradingOfficialStatus = entry.State == EntityState.Modified
                    && entry.Property(nameof(ExamSet.Status)).IsModified
                    && string.Equals(originalStatus, ExamSetStatus.Official, StringComparison.Ordinal)
                    && !string.Equals(entry.CurrentValues.GetValue<string>(nameof(ExamSet.Status)), ExamSetStatus.Official, StringComparison.Ordinal);

                // Assignment can change in the same write that submits an unpublished draft.
                var canChangeAssignmentOnSubmit = hasDbSet && !isReferencedBySessionSet &&
                    originalIsActive && entry.Entity.IsActive &&
                    originalStatus is (ExamSetStatus.Draft or ExamSetStatus.NeedsRevision) &&
                    entry.Entity.Status == ExamSetStatus.SubmittedForReview &&
                    entry.Entity.SubmittedAt.HasValue &&
                    modifiedProps.All(p => p is nameof(ExamSet.AssignmentId) or nameof(ExamSet.Status)
                        or nameof(ExamSet.SubmittedAt) or nameof(ExamSet.ReviewNotes));

                var hasImmutableSetMutation = entry.State == EntityState.Modified && (
                    (!canChangeAssignmentOnSubmit && entry.Property(nameof(ExamSet.AssignmentId)).IsModified && entry.Entity.AssignmentId != originalAssignmentId)
                    || (entry.Property(nameof(ExamSet.CourseId)).IsModified && entry.Entity.CourseId != originalCourseId)
                    || (entry.Property(nameof(ExamSet.StructureId)).IsModified && entry.Entity.StructureId != originalStructureId)
                    || (entry.Property(nameof(ExamSet.CreatedBy)).IsModified && entry.Entity.CreatedBy != originalCreatedBy)
                    || (entry.Property(nameof(ExamSet.IsSampleSet)).IsModified && entry.Entity.IsSampleSet != originalIsSample)
                    || (!canEditSetCode && entry.Property(nameof(ExamSet.SetCode)).IsModified && !string.Equals(entry.Entity.SetCode, originalSetCode, StringComparison.Ordinal)));

                if (entry.State == EntityState.Deleted
                    || isDowngradingOfficialStatus
                    || (isReferencedBySessionSet && !modifiedProps.All(p => p == nameof(ExamSet.ReviewNotes)))
                    || hasImmutableSetMutation)
                {
                    throw Locked();
                }
            }

            // 6. Cấm sửa/chuyển bộ đề (re-parent) câu hỏi bên trong ExamSet khi đang chờ duyệt hoặc đã OFFICIAL (cả phân công & chủ động)
            var changedSetQuestionEntries = ChangeTracker.Entries<ExamSetQuestion>()
                .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                .ToList();
            if (changedSetQuestionEntries.Count > 0)
            {
                var changedSetIds = new HashSet<Guid>();
                var persistedLinkIds = new List<Guid>();
                foreach (var e in changedSetQuestionEntries)
                {
                    if (e.Entity.ExamSetId != Guid.Empty)
                    {
                        changedSetIds.Add(e.Entity.ExamSetId);
                    }

                    if (e.State is EntityState.Modified or EntityState.Deleted)
                    {
                        var originalSetId = e.OriginalValues.GetValue<Guid>(nameof(ExamSetQuestion.ExamSetId));
                        if (originalSetId != Guid.Empty)
                        {
                            changedSetIds.Add(originalSetId);
                        }

                        if (e.Entity.Id != Guid.Empty)
                        {
                            persistedLinkIds.Add(e.Entity.Id);
                        }
                    }
                }

                if (persistedLinkIds.Count > 0)
                {
                    var dbSetIds = await ExamSetQuestions.AsNoTracking()
                        .Where(esq => persistedLinkIds.Contains(esq.Id))
                        .Select(esq => esq.ExamSetId)
                        .Distinct()
                        .ToListAsync(ct);
                    changedSetIds.UnionWith(dbSetIds);
                }

                var newlyAddedSetIds = ChangeTracker.Entries<ExamSet>()
                    .Where(e => e.State == EntityState.Added)
                    .Select(e => e.Entity.Id)
                    .ToHashSet();
                var persistedSetIds = changedSetIds.Where(id => !newlyAddedSetIds.Contains(id)).ToList();
                if (persistedSetIds.Count > 0 && await ExamSets.AsNoTracking().AnyAsync(
                        s => persistedSetIds.Contains(s.Id) && !s.IsSampleSet &&
                             (s.Status == ExamSetStatus.SubmittedForReview || s.Status == ExamSetStatus.Official), ct))
                {
                    throw Locked();
                }
            }
            // 7. Toàn vẹn liên bảng (Cross-Course / Cross-Structure / Cross-Session)
            await ValidateCrossTableIntegrityAsync(ct);
        }
        finally
        {
            ChangeTracker.AutoDetectChangesEnabled = detectChanges;
        }
    }

    private async Task ValidateCrossTableIntegrityAsync(CancellationToken ct)
    {
        // 7a. ExamStructureSlot.QuestionTypeId, CloId và RubricId phải cùng CourseId với ExamStructure
        var mutatedSlots = ChangeTracker.Entries<ExamStructureSlot>()
            .Where(e => e.State is EntityState.Added
                || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && p.Metadata.Name is
                    nameof(ExamStructureSlot.StructureId) or nameof(ExamStructureSlot.QuestionTypeId) or nameof(ExamStructureSlot.CloId) or nameof(ExamStructureSlot.RubricId))))
            .Select(e => e.Entity)
            .ToList();

        var mutatedSectionsWithRubric = ChangeTracker.Entries<ExamStructureSection>()
            .Where(e => e.Entity.RubricId.HasValue
                && (e.State is EntityState.Added
                    || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && p.Metadata.Name is
                        nameof(ExamStructureSection.StructureId) or nameof(ExamStructureSection.RubricId)))))
            .Select(e => e.Entity)
            .ToList();

        if (mutatedSlots.Count > 0 || mutatedSectionsWithRubric.Count > 0)
        {
            var trackedStructureCourseMap = ChangeTracker.Entries<ExamStructure>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.CourseId);
            var missingStructureIds = mutatedSlots.Select(s => s.StructureId)
                .Concat(mutatedSectionsWithRubric.Select(s => s.StructureId))
                .Distinct()
                .Where(id => !trackedStructureCourseMap.ContainsKey(id)).ToList();
            if (missingStructureIds.Count > 0)
            {
                var dbStructures = await ExamStructures.AsNoTracking()
                    .Where(s => missingStructureIds.Contains(s.Id))
                    .Select(s => new { s.Id, s.CourseId })
                    .ToListAsync(ct);
                foreach (var item in dbStructures) trackedStructureCourseMap[item.Id] = item.CourseId;
            }

            var trackedTypeCourseMap = ChangeTracker.Entries<CourseQuestionType>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.CourseId);
            var missingTypeIds = mutatedSlots.Select(s => s.QuestionTypeId).Distinct()
                .Where(id => !trackedTypeCourseMap.ContainsKey(id)).ToList();
            if (missingTypeIds.Count > 0)
            {
                var dbTypes = await CourseQuestionTypes.AsNoTracking()
                    .Where(qt => missingTypeIds.Contains(qt.Id))
                    .Select(qt => new { qt.Id, qt.CourseId })
                    .ToListAsync(ct);
                foreach (var item in dbTypes) trackedTypeCourseMap[item.Id] = item.CourseId;
            }

            var trackedCloCourseMap = ChangeTracker.Entries<CourseClo>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.CourseId);
            var missingCloIds = mutatedSlots.Where(s => s.CloId.HasValue).Select(s => s.CloId!.Value).Distinct()
                .Where(id => !trackedCloCourseMap.ContainsKey(id)).ToList();
            if (missingCloIds.Count > 0)
            {
                var dbClos = await CourseClos.AsNoTracking()
                    .Where(c => missingCloIds.Contains(c.Id))
                    .Select(c => new { c.Id, c.CourseId })
                    .ToListAsync(ct);
                foreach (var item in dbClos) trackedCloCourseMap[item.Id] = item.CourseId;
            }

            var trackedRubricCourseMap = ChangeTracker.Entries<Rubric>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.CourseId);
            var missingRubricIds = mutatedSlots.Where(s => s.RubricId.HasValue).Select(s => s.RubricId!.Value)
                .Concat(mutatedSectionsWithRubric.Select(s => s.RubricId!.Value))
                .Distinct()
                .Where(id => !trackedRubricCourseMap.ContainsKey(id)).ToList();
            if (missingRubricIds.Count > 0)
            {
                var dbRubrics = await Rubrics.AsNoTracking()
                    .Where(r => missingRubricIds.Contains(r.Id))
                    .Select(r => new { r.Id, r.CourseId })
                    .ToListAsync(ct);
                foreach (var item in dbRubrics) trackedRubricCourseMap[item.Id] = item.CourseId;
            }

            foreach (var slot in mutatedSlots)
            {
                if (!trackedStructureCourseMap.TryGetValue(slot.StructureId, out var structureCourseId))
                    continue;
                if (trackedTypeCourseMap.TryGetValue(slot.QuestionTypeId, out var typeCourseId) && typeCourseId != structureCourseId)
                {
                    throw new InvalidOperationException(
                        "CROSS_COURSE_SLOT_QUESTION_TYPE: Loại câu hỏi của Slot không thuộc cùng môn học với Khung đề.");
                }
                if (slot.CloId.HasValue && trackedCloCourseMap.TryGetValue(slot.CloId.Value, out var cloCourseId) && cloCourseId != structureCourseId)
                {
                    throw new InvalidOperationException(
                        "CROSS_COURSE_SLOT_CLO: CLO của Slot không thuộc cùng môn học với Khung đề.");
                }
                if (slot.RubricId.HasValue && trackedRubricCourseMap.TryGetValue(slot.RubricId.Value, out var slotRubricCourseId) && slotRubricCourseId != structureCourseId)
                {
                    throw new InvalidOperationException(
                        "CROSS_COURSE_SLOT_RUBRIC: Barem Rubric của Slot không thuộc cùng môn học với Khung đề.");
                }
            }

            foreach (var section in mutatedSectionsWithRubric)
            {
                if (!trackedStructureCourseMap.TryGetValue(section.StructureId, out var structureCourseId))
                    continue;
                if (section.RubricId.HasValue && trackedRubricCourseMap.TryGetValue(section.RubricId.Value, out var secRubricCourseId) && secRubricCourseId != structureCourseId)
                {
                    throw new InvalidOperationException(
                        "CROSS_COURSE_SECTION_RUBRIC: Barem Rubric của Phần thi không thuộc cùng môn học với Khung đề.");
                }
            }
        }

        // 7b. ExamSetQuestion.StructureSlotId phải cùng StructureId với ExamSet
        var mutatedSetQuestions = ChangeTracker.Entries<ExamSetQuestion>()
            .Where(e => e.Entity.StructureSlotId.HasValue
                && (e.State == EntityState.Added
                    || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && p.Metadata.Name is
                        nameof(ExamSetQuestion.ExamSetId) or nameof(ExamSetQuestion.StructureSlotId)))))
            .Select(e => e.Entity)
            .ToList();

        if (mutatedSetQuestions.Count > 0)
        {
            var trackedSetStructureMap = ChangeTracker.Entries<ExamSet>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.StructureId);
            var missingSetIds = mutatedSetQuestions.Select(x => x.ExamSetId).Distinct()
                .Where(id => !trackedSetStructureMap.ContainsKey(id)).ToList();
            if (missingSetIds.Count > 0)
            {
                var dbSets = await ExamSets.AsNoTracking()
                    .Where(s => missingSetIds.Contains(s.Id))
                    .Select(s => new { s.Id, s.StructureId })
                    .ToListAsync(ct);
                foreach (var item in dbSets) trackedSetStructureMap[item.Id] = item.StructureId;
            }

            var trackedSlotStructureMap = ChangeTracker.Entries<ExamStructureSlot>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.StructureId);
            var missingSlotIds = mutatedSetQuestions.Select(x => x.StructureSlotId!.Value).Distinct()
                .Where(id => !trackedSlotStructureMap.ContainsKey(id)).ToList();
            if (missingSlotIds.Count > 0)
            {
                var dbSlots = await ExamStructureSlots.AsNoTracking()
                    .Where(sl => missingSlotIds.Contains(sl.Id))
                    .Select(sl => new { sl.Id, sl.StructureId })
                    .ToListAsync(ct);
                foreach (var item in dbSlots) trackedSlotStructureMap[item.Id] = item.StructureId;
            }

            foreach (var link in mutatedSetQuestions)
            {
                if (trackedSetStructureMap.TryGetValue(link.ExamSetId, out var setStructureId)
                    && trackedSlotStructureMap.TryGetValue(link.StructureSlotId!.Value, out var slotStructureId)
                    && setStructureId != slotStructureId)
                {
                    throw new InvalidOperationException(
                        "CROSS_STRUCTURE_EXAM_SET_SLOT: StructureSlotId trên ExamSetQuestion không thuộc cùng Khung đề với ExamSet.");
                }
            }
        }

        // 7c. StudentExamTicket: ShiftId, CandidateId và SessionSetId phải cùng một OfficialExamSession
        var mutatedTickets = ChangeTracker.Entries<StudentExamTicket>()
            .Where(e => e.State == EntityState.Added
                || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && p.Metadata.Name is
                    nameof(StudentExamTicket.ShiftId) or nameof(StudentExamTicket.CandidateId) or nameof(StudentExamTicket.SessionSetId))))
            .Select(e => e.Entity)
            .ToList();

        if (mutatedTickets.Count > 0)
        {
            var trackedShiftSessionMap = ChangeTracker.Entries<RealExamSessionShift>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.SessionId);
            var missingShiftIds = mutatedTickets.Select(t => t.ShiftId).Distinct()
                .Where(id => !trackedShiftSessionMap.ContainsKey(id)).ToList();
            if (missingShiftIds.Count > 0)
            {
                var dbShifts = await RealExamSessionShifts.AsNoTracking()
                    .Where(sh => missingShiftIds.Contains(sh.Id))
                    .Select(sh => new { sh.Id, sh.SessionId })
                    .ToListAsync(ct);
                foreach (var item in dbShifts) trackedShiftSessionMap[item.Id] = item.SessionId;
            }

            var trackedCandidateSessionMap = ChangeTracker.Entries<OfficialExamCandidate>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.SessionId);
            var missingCandidateIds = mutatedTickets.Select(t => t.CandidateId).Distinct()
                .Where(id => !trackedCandidateSessionMap.ContainsKey(id)).ToList();
            if (missingCandidateIds.Count > 0)
            {
                var dbCandidates = await OfficialExamCandidates.AsNoTracking()
                    .Where(c => missingCandidateIds.Contains(c.Id))
                    .Select(c => new { c.Id, c.SessionId })
                    .ToListAsync(ct);
                foreach (var item in dbCandidates) trackedCandidateSessionMap[item.Id] = item.SessionId;
            }

            var trackedSessionSetSessionMap = ChangeTracker.Entries<OfficialExamSessionSet>()
                .Where(e => e.State != EntityState.Deleted)
                .ToDictionary(e => e.Entity.Id, e => e.Entity.SessionId);
            var missingSessionSetIds = mutatedTickets.Where(t => t.SessionSetId.HasValue).Select(t => t.SessionSetId!.Value).Distinct()
                .Where(id => !trackedSessionSetSessionMap.ContainsKey(id)).ToList();
            if (missingSessionSetIds.Count > 0)
            {
                var dbSessionSets = await OfficialExamSessionSets.AsNoTracking()
                    .Where(ss => missingSessionSetIds.Contains(ss.Id))
                    .Select(ss => new { ss.Id, ss.SessionId })
                    .ToListAsync(ct);
                foreach (var item in dbSessionSets) trackedSessionSetSessionMap[item.Id] = item.SessionId;
            }

            foreach (var ticket in mutatedTickets)
            {
                if (!trackedShiftSessionMap.TryGetValue(ticket.ShiftId, out var shiftSessionId))
                    continue;
                if (trackedCandidateSessionMap.TryGetValue(ticket.CandidateId, out var candidateSessionId) && candidateSessionId != shiftSessionId)
                {
                    throw new InvalidOperationException(
                        "CROSS_SESSION_TICKET_CANDIDATE: Thí sinh (CandidateId) không thuộc cùng kỳ thi với ca thi (ShiftId).");
                }
                if (ticket.SessionSetId.HasValue
                    && trackedSessionSetSessionMap.TryGetValue(ticket.SessionSetId.Value, out var sessionSetSessionId)
                    && sessionSetSessionId != shiftSessionId)
                {
                    throw new InvalidOperationException(
                        "CROSS_SESSION_TICKET_SESSION_SET: Bộ đề bàn giao (SessionSetId) không thuộc cùng kỳ thi với ca thi (ShiftId).");
                }
            }
        }

        // 7d. TicketSectionState: Section.StructureId phải khớp với Ticket.SessionSet.StructureId
        var mutatedSectionStates = ChangeTracker.Entries<TicketSectionState>()
            .Where(e => e.State == EntityState.Added
                || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && p.Metadata.Name is
                    nameof(TicketSectionState.TicketId) or nameof(TicketSectionState.SectionId))))
            .Select(e => e.Entity)
            .ToList();

        if (mutatedSectionStates.Count > 0)
        {
            var trackedSectionStructureMap = ChangeTracker.Entries<ExamStructureSection>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => g.First().Entity.StructureId);
            var missingSectionIds = mutatedSectionStates.Select(s => s.SectionId).Distinct()
                .Where(id => !trackedSectionStructureMap.ContainsKey(id)).ToList();
            if (missingSectionIds.Count > 0)
            {
                var dbSections = await ExamStructureSections.AsNoTracking()
                    .Where(s => missingSectionIds.Contains(s.Id))
                    .Select(s => new { s.Id, s.StructureId })
                    .ToListAsync(ct);
                foreach (var item in dbSections) trackedSectionStructureMap[item.Id] = item.StructureId;
            }

            var trackedTicketSessionSetMap = ChangeTracker.Entries<StudentExamTicket>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => g.First().Entity.SessionSetId);
            var missingTicketIds = mutatedSectionStates.Select(s => s.TicketId).Distinct()
                .Where(id => !trackedTicketSessionSetMap.ContainsKey(id)).ToList();
            if (missingTicketIds.Count > 0)
            {
                var dbTickets = await StudentExamTickets.AsNoTracking()
                    .Where(t => missingTicketIds.Contains(t.Id))
                    .Select(t => new { t.Id, t.SessionSetId })
                    .ToListAsync(ct);
                foreach (var item in dbTickets) trackedTicketSessionSetMap[item.Id] = item.SessionSetId;
            }

            var trackedSessionSetStructureMap = ChangeTracker.Entries<OfficialExamSessionSet>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => g.First().Entity.StructureId);
            var missingSessionSetIds = mutatedSectionStates
                .Select(s => trackedTicketSessionSetMap.TryGetValue(s.TicketId, out var ssId) ? ssId : null)
                .Where(id => id.HasValue)
                .Select(id => id!.Value)
                .Distinct()
                .Where(id => !trackedSessionSetStructureMap.ContainsKey(id))
                .ToList();
            if (missingSessionSetIds.Count > 0)
            {
                var dbSessionSets = await OfficialExamSessionSets.AsNoTracking()
                    .Where(ss => missingSessionSetIds.Contains(ss.Id))
                    .Select(ss => new { ss.Id, ss.StructureId })
                    .ToListAsync(ct);
                foreach (var item in dbSessionSets) trackedSessionSetStructureMap[item.Id] = item.StructureId;
            }

            foreach (var state in mutatedSectionStates)
            {
                if (!trackedSectionStructureMap.TryGetValue(state.SectionId, out var sectionStructureId))
                    continue;
                if (!trackedTicketSessionSetMap.TryGetValue(state.TicketId, out var sessionSetId) || !sessionSetId.HasValue)
                    continue;
                if (trackedSessionSetStructureMap.TryGetValue(sessionSetId.Value, out var ticketStructureId)
                    && sectionStructureId != ticketStructureId)
                {
                    throw new InvalidOperationException(
                        "CROSS_STRUCTURE_TICKET_SECTION_STATE: SectionId trên TicketSectionState không thuộc cùng Khung đề với bộ đề của vé thi.");
                }
            }
        }

        // 7e. ExamAuthoringAssignment: SessionId (nếu có) và StructureId phải cùng CourseId với Assignment
        var mutatedAssignments = ChangeTracker.Entries<ExamAuthoringAssignment>()
            .Where(e => e.State == EntityState.Added
                || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && p.Metadata.Name is
                    nameof(ExamAuthoringAssignment.CourseId) or nameof(ExamAuthoringAssignment.SessionId) or nameof(ExamAuthoringAssignment.StructureId))))
            .Select(e => e.Entity)
            .ToList();

        if (mutatedAssignments.Count > 0)
        {
            var trackedSessionCourseMap = ChangeTracker.Entries<OfficialExamSession>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => g.First().Entity.CourseId);
            var missingSessionIds = mutatedAssignments
                .Where(a => a.SessionId.HasValue)
                .Select(a => a.SessionId!.Value)
                .Distinct()
                .Where(id => !trackedSessionCourseMap.ContainsKey(id))
                .ToList();
            if (missingSessionIds.Count > 0)
            {
                var dbSessions = await OfficialExamSessions.AsNoTracking()
                    .Where(s => missingSessionIds.Contains(s.Id))
                    .Select(s => new { s.Id, s.CourseId })
                    .ToListAsync(ct);
                foreach (var item in dbSessions) trackedSessionCourseMap[item.Id] = item.CourseId;
            }

            var trackedStructCourseMap = ChangeTracker.Entries<ExamStructure>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => g.First().Entity.CourseId);
            var missingStructIds = mutatedAssignments
                .Select(a => a.StructureId)
                .Distinct()
                .Where(id => !trackedStructCourseMap.ContainsKey(id))
                .ToList();
            if (missingStructIds.Count > 0)
            {
                var dbStructs = await ExamStructures.AsNoTracking()
                    .Where(s => missingStructIds.Contains(s.Id))
                    .Select(s => new { s.Id, s.CourseId })
                    .ToListAsync(ct);
                foreach (var item in dbStructs) trackedStructCourseMap[item.Id] = item.CourseId;
            }

            foreach (var assignment in mutatedAssignments)
            {
                if (assignment.SessionId.HasValue
                    && trackedSessionCourseMap.TryGetValue(assignment.SessionId.Value, out var sessionCourseId)
                    && sessionCourseId != assignment.CourseId)
                {
                    throw new InvalidOperationException(
                        "CROSS_COURSE_AUTHORING_ASSIGNMENT_SESSION: Kỳ thi (SessionId) trên ExamAuthoringAssignment không thuộc cùng môn học (CourseId).");
                }

                if (trackedStructCourseMap.TryGetValue(assignment.StructureId, out var structCourseId)
                    && structCourseId != assignment.CourseId)
                {
                    throw new InvalidOperationException(
                        "CROSS_COURSE_AUTHORING_ASSIGNMENT_STRUCTURE: Khung đề (StructureId) trên ExamAuthoringAssignment không thuộc cùng môn học (CourseId).");
                }
            }
        }

        // 7f. TicketSlotState: SectionState phải cùng TicketId, Slot phải cùng SectionId & cùng StructureId với Ticket
        var mutatedSlotStates = ChangeTracker.Entries<TicketSlotState>()
            .Where(e => e.State == EntityState.Added
                || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && p.Metadata.Name is
                    nameof(TicketSlotState.TicketId) or nameof(TicketSlotState.SectionStateId) or nameof(TicketSlotState.SlotId))))
            .Select(e => e.Entity)
            .ToList();

        if (mutatedSlotStates.Count > 0)
        {
            var trackedSectionStateMap = ChangeTracker.Entries<TicketSectionState>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => (g.First().Entity.TicketId, g.First().Entity.SectionId));
            var missingSectionStateIds = mutatedSlotStates.Select(s => s.SectionStateId).Distinct()
                .Where(id => !trackedSectionStateMap.ContainsKey(id)).ToList();
            if (missingSectionStateIds.Count > 0)
            {
                var dbSectionStates = await TicketSectionStates.AsNoTracking()
                    .Where(s => missingSectionStateIds.Contains(s.Id))
                    .Select(s => new { s.Id, s.TicketId, s.SectionId })
                    .ToListAsync(ct);
                foreach (var item in dbSectionStates) trackedSectionStateMap[item.Id] = (item.TicketId, item.SectionId);
            }

            var trackedSlotMetaMap = ChangeTracker.Entries<ExamStructureSlot>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => (g.First().Entity.SectionId, g.First().Entity.StructureId));
            var missingSlotIds = mutatedSlotStates.Select(s => s.SlotId).Distinct()
                .Where(id => !trackedSlotMetaMap.ContainsKey(id)).ToList();
            if (missingSlotIds.Count > 0)
            {
                var dbSlots = await ExamStructureSlots.AsNoTracking()
                    .Where(sl => missingSlotIds.Contains(sl.Id))
                    .Select(sl => new { sl.Id, sl.SectionId, sl.StructureId })
                    .ToListAsync(ct);
                foreach (var item in dbSlots) trackedSlotMetaMap[item.Id] = (item.SectionId, item.StructureId);
            }

            foreach (var slotState in mutatedSlotStates)
            {
                if (trackedSectionStateMap.TryGetValue(slotState.SectionStateId, out var sectionStateMeta))
                {
                    if (sectionStateMeta.TicketId != slotState.TicketId)
                    {
                        throw new InvalidOperationException(
                            "CROSS_TICKET_SLOT_STATE: SectionStateId trên TicketSlotState không thuộc cùng vé thi (TicketId).");
                    }

                    if (trackedSlotMetaMap.TryGetValue(slotState.SlotId, out var slotMeta)
                        && slotMeta.SectionId != sectionStateMeta.SectionId)
                    {
                        throw new InvalidOperationException(
                            "CROSS_SECTION_TICKET_SLOT_STATE: SlotId trên TicketSlotState không thuộc cùng Phần thi (SectionId) với SectionStateId.");
                    }
                }
            }
        }

        // 7g. ExamQuestionSubmission.QuestionItemId phải thuộc đúng ExamQuestionId (Composite FK #10 parity trên InMemory)
        var mutatedItemSubmissions = ChangeTracker.Entries<ExamQuestionSubmission>()
            .Where(e => e.Entity.QuestionItemId.HasValue
                && (e.State == EntityState.Added
                    || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && p.Metadata.Name is
                        nameof(ExamQuestionSubmission.QuestionItemId) or nameof(ExamQuestionSubmission.ExamQuestionId)))))
            .Select(e => e.Entity)
            .ToList();

        if (mutatedItemSubmissions.Count > 0)
        {
            var trackedItemQuestionMap = ChangeTracker.Entries<ExamQuestionItem>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => g.First().Entity.ExamQuestionId);
            var missingItemIds = mutatedItemSubmissions.Select(s => s.QuestionItemId!.Value).Distinct()
                .Where(id => !trackedItemQuestionMap.ContainsKey(id)).ToList();
            if (missingItemIds.Count > 0)
            {
                var dbItems = await ExamQuestionItems.AsNoTracking()
                    .Where(i => missingItemIds.Contains(i.Id))
                    .Select(i => new { i.Id, i.ExamQuestionId })
                    .ToListAsync(ct);
                foreach (var item in dbItems) trackedItemQuestionMap[item.Id] = item.ExamQuestionId;
            }

            foreach (var sub in mutatedItemSubmissions)
            {
                if (trackedItemQuestionMap.TryGetValue(sub.QuestionItemId!.Value, out var itemQuestionId)
                    && itemQuestionId != sub.ExamQuestionId)
                {
                    throw new InvalidOperationException(
                        "CROSS_QUESTION_SUBMISSION_ITEM: QuestionItemId trên ExamQuestionSubmission không thuộc đúng ExamQuestionId.");
                }
            }
        }
    }

    private async Task ValidateBlueprintTotalsAsync(Guid structureId, bool isNewStructure, CancellationToken ct)
    {
        var trackedStructure = ChangeTracker.Entries<ExamStructure>()
            .FirstOrDefault(e => e.Entity.Id == structureId && e.State != EntityState.Deleted)?.Entity;
        var structure = trackedStructure ?? await ExamStructures.AsNoTracking().FirstOrDefaultAsync(s => s.Id == structureId, ct);
        if (structure is null || !string.Equals(structure.StructureKind, ExamStructureKind.Official, StringComparison.Ordinal))
            return;

        // Tổng hợp danh sách Section hiệu lực (DB - Deleted - Modified + Added + Modified)
        var deletedSectionIds = ChangeTracker.Entries<ExamStructureSection>()
            .Where(e => e.State == EntityState.Deleted)
            .Select(e => e.Entity.Id)
            .ToHashSet();
        var trackedSections = ChangeTracker.Entries<ExamStructureSection>()
            .Where(e => e.State != EntityState.Deleted && e.Entity.StructureId == structureId)
            .Select(e => e.Entity)
            .ToList();
        var trackedSectionIds = trackedSections.Select(s => s.Id).ToHashSet();

        var persistedSections = isNewStructure
            ? []
            : await ExamStructureSections.AsNoTracking()
                .Where(s => s.StructureId == structureId && !deletedSectionIds.Contains(s.Id) && !trackedSectionIds.Contains(s.Id))
                .ToListAsync(ct);

        var effectiveSections = persistedSections.Concat(trackedSections).ToList();
        if (effectiveSections.Count > 0)
        {
            var totalDuration = effectiveSections.Sum(s => s.DurationMinutes);
            if (totalDuration != structure.DurationMinutes)
            {
                throw new InvalidOperationException(
                    $"BLUEPRINT_DURATION_MISMATCH: Tổng thời lượng các Phần ({totalDuration} phút) không khớp thời lượng Khung đề ({structure.DurationMinutes} phút).");
            }

            foreach (var section in effectiveSections)
            {
                if (!section.HasStrictSlotTimers && section.AllowSlotCarryOver)
                {
                    throw new InvalidOperationException(
                        "SLOT_CARRY_OVER_REQUIRES_STRICT_TIMERS: Không thể bật chuyển thời gian dư giữa Slot khi Phần thi chưa bật đồng hồ cứng cho từng Slot.");
                }
            }
        }

        // Tổng hợp danh sách Slot hiệu lực -> kiểm định tổng trọng số = 10.00 + các bất biến MF-04 v4.1
        var deletedSlotIds = ChangeTracker.Entries<ExamStructureSlot>()
            .Where(e => e.State == EntityState.Deleted)
            .Select(e => e.Entity.Id)
            .ToHashSet();
        var trackedSlots = ChangeTracker.Entries<ExamStructureSlot>()
            .Where(e => e.State != EntityState.Deleted && e.Entity.StructureId == structureId)
            .Select(e => e.Entity)
            .ToList();
        var trackedSlotIds = trackedSlots.Select(s => s.Id).ToHashSet();

        var persistedSlots = isNewStructure
            ? []
            : await ExamStructureSlots.AsNoTracking()
                .Where(s => s.StructureId == structureId && !deletedSlotIds.Contains(s.Id) && !trackedSlotIds.Contains(s.Id))
                .ToListAsync(ct);

        var effectiveSlots = persistedSlots.Concat(trackedSlots).ToList();
        if (effectiveSlots.Count > 0)
        {
            var totalPoints = effectiveSlots.Sum(s => s.MaxPoints);
            if (totalPoints != 10.00m)
            {
                throw new InvalidOperationException(
                    $"BLUEPRINT_POINTS_SUM_INVALID: Tổng điểm tối đa các Slot ({totalPoints:0.00}) phải bằng đúng 10.00.");
            }

            var sectionById = effectiveSections
                .GroupBy(s => s.Id)
                .ToDictionary(g => g.Key, g => g.First());

            // Kiểm định strict slot timers theo từng Phần: SUM(duration_seconds) <= duration_minutes * 60
            foreach (var section in effectiveSections)
            {
                var sectionSlots = effectiveSlots.Where(sl => sl.SectionId == section.Id).ToList();
                if (section.HasStrictSlotTimers)
                {
                    if (sectionSlots.Any(sl => !sl.DurationSeconds.HasValue || sl.DurationSeconds.Value < 15))
                    {
                        throw new InvalidOperationException(
                            "SLOT_TIMER_REQUIRED: Khi bật đồng hồ cứng theo Slot, mọi Slot trong Phần phải có duration_seconds >= 15.");
                    }

                    var totalSlotSeconds = sectionSlots.Sum(sl => sl.DurationSeconds!.Value);
                    if (totalSlotSeconds > section.DurationMinutes * 60)
                    {
                        throw new InvalidOperationException(
                            $"SLOT_TIMER_EXCEEDS_SECTION_DURATION: Tổng thời lượng các Slot ({totalSlotSeconds}s) vượt quá thời lượng Phần ({section.DurationMinutes * 60}s).");
                    }
                }
                else if (sectionSlots.Any(sl => sl.DurationSeconds.HasValue))
                {
                    throw new InvalidOperationException(
                        "SLOT_TIMER_FORBIDDEN_WHEN_SECTION_UNTIMED: Không được cấu hình duration_seconds trên Slot khi Phần thi chưa bật đồng hồ cứng theo Slot.");
                }
            }

            // Giải mã archetype_code cho từng QuestionTypeId
            var archetypeByQuestionTypeId = ChangeTracker.Entries<CourseQuestionType>()
                .Where(e => e.State != EntityState.Deleted)
                .GroupBy(e => e.Entity.Id)
                .ToDictionary(g => g.Key, g => g.First().Entity.ArchetypeCode);
            var missingQuestionTypeIds = effectiveSlots.Select(sl => sl.QuestionTypeId).Distinct()
                .Where(id => !archetypeByQuestionTypeId.ContainsKey(id))
                .ToList();
            if (missingQuestionTypeIds.Count > 0)
            {
                var dbTypes = await CourseQuestionTypes.AsNoTracking()
                    .Where(qt => missingQuestionTypeIds.Contains(qt.Id))
                    .Select(qt => new { qt.Id, qt.ArchetypeCode })
                    .ToListAsync(ct);
                foreach (var item in dbTypes) archetypeByQuestionTypeId[item.Id] = item.ArchetypeCode;
            }

            var slotById = effectiveSlots
                .GroupBy(sl => sl.Id)
                .ToDictionary(g => g.Key, g => g.First());

            foreach (var slot in effectiveSlots)
            {
                if (slot.MinSubItems < 0 || slot.MaxSubItems < slot.MinSubItems || slot.MaxSubItems > 20)
                {
                    throw new InvalidOperationException(
                        "INVALID_SUB_ITEMS_CORRIDOR: Hành lang số câu hỏi con phải thỏa 0 <= min_sub_items <= max_sub_items <= 20.");
                }

                if (slot.PrepSeconds.HasValue && (slot.PrepSeconds.Value < 0 || slot.PrepSeconds.Value > 600))
                {
                    throw new InvalidOperationException(
                        "INVALID_PREP_SECONDS: Thời gian chuẩn bị (prep_seconds) phải nằm trong khoảng 0..600 giây.");
                }

                if (slot.MaxReRecordings is < 0 or > 2)
                {
                    throw new InvalidOperationException(
                        "INVALID_MAX_RE_RECORDINGS: Số lần ghi âm lại phải nằm trong khoảng 0 đến 2.");
                }

                if (slot.MaxAudioPlays.HasValue && (slot.MaxAudioPlays.Value < 1 || slot.MaxAudioPlays.Value > 5))
                {
                    throw new InvalidOperationException(
                        "INVALID_MAX_AUDIO_PLAYS: Số lần nghe Audio tối đa (max_audio_plays) phải nằm trong khoảng 1..5.");
                }

                if (!SlotGradingMode.IsValid(slot.GradingMode))
                {
                    throw new InvalidOperationException(
                        $"ARCHETYPE_GRADING_MODE_MISMATCH: Chế độ chấm '{slot.GradingMode}' không hợp lệ.");
                }

                if (slot.ContextSourceSlotId.HasValue)
                {
                    if (slot.ContextSourceSlotId.Value == slot.Id
                        || !slotById.TryGetValue(slot.ContextSourceSlotId.Value, out var sourceSlot)
                        || sourceSlot.GlobalOrderIndex >= slot.GlobalOrderIndex)
                    {
                        throw new InvalidOperationException(
                            "SLOT_DAG_CYCLE_OR_BACKWARD_REF: Vị trí nguồn đối chiếu (context_source_slot_id) phải thuộc cùng Khung đề và có GlobalOrderIndex nhỏ hơn Vị trí hiện tại.");
                    }
                }

                if (slot.GradingMode == SlotGradingMode.CrossBlockCheck && !slot.ContextSourceSlotId.HasValue)
                {
                    throw new InvalidOperationException(
                        "CONTEXT_SOURCE_SLOT_REQUIRED: Chế độ chấm CROSS_BLOCK_CHECK bắt buộc phải chỉ định context_source_slot_id.");
                }

                if (archetypeByQuestionTypeId.TryGetValue(slot.QuestionTypeId, out var archetypeCode))
                {
                    if (!QuestionArchetype.IsValid(archetypeCode)
                        || !QuestionArchetype.IsCompatibleWithGradingMode(archetypeCode, slot.GradingMode))
                    {
                        throw new InvalidOperationException(
                            $"ARCHETYPE_GRADING_MODE_MISMATCH: Kiểu bài '{archetypeCode}' không tương thích với chế độ chấm '{slot.GradingMode}'.");
                    }

                    if (archetypeCode == QuestionArchetype.TextWriting
                        && (slot.HasFollowUp || slot.MaxFollowUpQuestions > 0))
                    {
                        throw new InvalidOperationException(
                            "ARCHETYPE_GRADING_MODE_MISMATCH: Kiểu bài TEXT_WRITING không được bật AI Follow-up.");
                    }

                    if (archetypeCode == QuestionArchetype.OralReproduction && !slot.ContextSourceSlotId.HasValue)
                    {
                        throw new InvalidOperationException(
                            "CONTEXT_SOURCE_SLOT_REQUIRED: Kiểu bài ORAL_REPRODUCTION bắt buộc phải chỉ định context_source_slot_id.");
                    }

                    if (archetypeCode is QuestionArchetype.StimulusMultiOral or QuestionArchetype.AudioPromptOral
                        && slot.MinSubItems < 1)
                    {
                        throw new InvalidOperationException(
                            $"INVALID_SUB_ITEMS_CORRIDOR: Kiểu bài '{archetypeCode}' bắt buộc min_sub_items >= 1.");
                    }
                }

                // Nếu Slot thuộc Section không tìm thấy trong effectiveSections nhưng có duration_seconds thì vẫn giữ an toàn
                if (sectionById.TryGetValue(slot.SectionId, out var parentSec)
                    && parentSec.HasStrictSlotTimers
                    && slot.DurationSeconds.HasValue
                    && slot.DurationSeconds.Value > parentSec.DurationMinutes * 60)
                {
                    throw new InvalidOperationException(
                        "SLOT_TIMER_EXCEEDS_SECTION_DURATION: Thời lượng Slot vượt quá thời lượng Phần thi.");
                }
            }
        }
    }

    private async Task<bool> IsOfficialBlueprintReferencedAsync(Guid structureId, CancellationToken ct) =>
        await ExamSets.AsNoTracking().AnyAsync(
            s => s.StructureId == structureId && !s.IsSampleSet && (s.IsActive || s.SessionSets.Any()), ct)
        || await OfficialExamSessionSets.AsNoTracking().AnyAsync(ss => ss.StructureId == structureId, ct)
        || await ExamSetQuestions.AsNoTracking().AnyAsync(
            esq => esq.StructureSlotId.HasValue
                && esq.StructureSlot != null
                && esq.StructureSlot.StructureId == structureId
                && (esq.ExamSet == null || !esq.ExamSet.IsSampleSet), ct)
        || await TicketSectionStates.AsNoTracking().AnyAsync(
            ts => ts.Section != null && ts.Section.StructureId == structureId, ct)
        || await TicketSlotStates.AsNoTracking().AnyAsync(
            ts => ts.Slot != null && ts.Slot.StructureId == structureId, ct);

    private static OneWayLockException Locked() =>
        new("Đề thi và khung đề đã phát hành được bảo vệ bất biến. Hãy tạo phiên bản khung đề mới hoặc bộ đề mới.");
}
