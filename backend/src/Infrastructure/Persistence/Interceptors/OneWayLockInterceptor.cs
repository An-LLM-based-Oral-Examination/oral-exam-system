using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Metadata;
using OralExamination.Domain.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using OralExamination.Infrastructure.Persistence;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.Infrastructure.Persistence.Interceptors;

public class OneWayLockInterceptor : SaveChangesInterceptor
{
    private static readonly ConditionalWeakTable<IModel, Func<OralExamDbContext, Guid, Guid, CancellationToken, Task<bool>>>
        HasLockedInClassShiftAsyncByModel = new();

    private static readonly ConditionalWeakTable<IModel, Func<OralExamDbContext, Guid, Guid, bool>>
        HasLockedInClassShiftSyncByModel = new();

    private static Func<OralExamDbContext, Guid, Guid, CancellationToken, Task<bool>> GetHasLockedInClassShiftAsync(OralExamDbContext context) =>
        HasLockedInClassShiftAsyncByModel.GetValue(
            context.Model,
            static _ => EF.CompileAsyncQuery(
                (OralExamDbContext ctx, Guid shiftId, Guid participantId, CancellationToken ct) =>
                    ctx.InClassExamShifts.AsNoTracking()
                        .Where(shift => shift.Id == shiftId && shift.IsLocked)
                        .Select(shift => shift.Id)
                        .Concat(
                            ctx.InClassShiftParticipants.AsNoTracking()
                                .Where(part => part.Id == participantId && part.Shift != null && part.Shift.IsLocked)
                                .Select(part => part.ShiftId))
                        .Any()));

    private static Func<OralExamDbContext, Guid, Guid, bool> GetHasLockedInClassShiftSync(OralExamDbContext context) =>
        HasLockedInClassShiftSyncByModel.GetValue(
            context.Model,
            static _ => EF.CompileQuery(
                (OralExamDbContext ctx, Guid shiftId, Guid participantId) =>
                    ctx.InClassExamShifts.AsNoTracking()
                        .Where(shift => shift.Id == shiftId && shift.IsLocked)
                        .Select(shift => shift.Id)
                        .Concat(
                            ctx.InClassShiftParticipants.AsNoTracking()
                                .Where(part => part.Id == participantId && part.Shift != null && part.Shift.IsLocked)
                                .Select(part => part.ShiftId))
                        .Any()));

    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        EnforceLock(eventData.Context);
        return base.SavingChanges(eventData, result);
    }

    public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData,
        InterceptionResult<int> result,
        CancellationToken cancellationToken = default)
    {
        await EnforceLockAsync(eventData.Context, cancellationToken);
        return await base.SavingChangesAsync(eventData, result, cancellationToken);
    }

    private static void EnforceLock(DbContext? context)
    {
        if (context is null)
        {
            return;
        }

        // EF Core gọi SavingChanges TRƯỚC DetectChanges(): chạy đúng 1 lần rồi tắt tạm để các vòng quét Entries() không chạy lại 17 lần.
        var autoDetectChanges = context.ChangeTracker.AutoDetectChangesEnabled;
        context.ChangeTracker.AutoDetectChangesEnabled = false;
        try
        {
            if (autoDetectChanges)
            {
                context.ChangeTracker.DetectChanges();
            }

            if (TryEnforceFastPathSync(context))
            {
                return;
            }

            ValidateLockableEntities(context);
            var plan = BuildAggregateLockPlan(context);
            EnforceLockedAggregateChildrenSync(context, plan);
        }
        finally
        {
            context.ChangeTracker.AutoDetectChangesEnabled = autoDetectChanges;
        }
    }

    private static async Task EnforceLockAsync(DbContext? context, CancellationToken cancellationToken)
    {
        if (context is null)
        {
            return;
        }

        // EF Core gọi SavingChangesAsync TRƯỚC DetectChanges(): chạy đúng 1 lần rồi tắt tạm để các vòng quét Entries() không chạy lại 17 lần.
        var autoDetectChanges = context.ChangeTracker.AutoDetectChangesEnabled;
        context.ChangeTracker.AutoDetectChangesEnabled = false;
        try
        {
            if (autoDetectChanges)
            {
                context.ChangeTracker.DetectChanges();
            }

            if (await TryEnforceFastPathAsync(context, cancellationToken))
            {
                return;
            }

            ValidateLockableEntities(context);
            var plan = BuildAggregateLockPlan(context);
            await EnforceLockedAggregateChildrenAsync(context, plan, cancellationToken);
        }
        finally
        {
            context.ChangeTracker.AutoDetectChangesEnabled = autoDetectChanges;
        }
    }

    private static bool TryExtractInClassChildOnlyScope(
        DbContext context,
        out bool hasAnyDirtyEntries,
        out Guid singleShiftId,
        out Guid singleParticipantId,
        out bool isSingleShiftSingleParticipant,
        out HashSet<Guid>? shiftIds,
        out HashSet<Guid>? subIds,
        out HashSet<Guid>? partIds)
    {
        hasAnyDirtyEntries = false;
        singleShiftId = Guid.Empty;
        singleParticipantId = Guid.Empty;
        isSingleShiftSingleParticipant = false;
        shiftIds = null;
        subIds = null;
        partIds = null;

        var hasSingleShift = false;
        var hasSinglePart = false;
        var hasMultipleOrComplex = false;

        foreach (var entry in context.ChangeTracker.Entries())
        {
            if (entry.State is not (EntityState.Added or EntityState.Modified or EntityState.Deleted))
            {
                continue;
            }

            hasAnyDirtyEntries = true;

            if (entry.Entity is InClassExamSubmission sub)
            {
                if (!hasSingleShift)
                {
                    singleShiftId = sub.ShiftId;
                    hasSingleShift = true;
                }
                else if (singleShiftId != sub.ShiftId)
                {
                    hasMultipleOrComplex = true;
                }

                if (entry.State is EntityState.Modified or EntityState.Deleted)
                {
                    hasMultipleOrComplex = true;
                    shiftIds ??= new HashSet<Guid> { singleShiftId };
                    shiftIds.Add(sub.ShiftId);
                    if (entry.Property(nameof(InClassExamSubmission.ShiftId)).OriginalValue is Guid originalShiftId)
                    {
                        shiftIds.Add(originalShiftId);
                    }

                    if (sub.Id != Guid.Empty)
                    {
                        subIds ??= new HashSet<Guid>();
                        subIds.Add(sub.Id);
                    }
                }
                else if (hasMultipleOrComplex)
                {
                    shiftIds ??= new HashSet<Guid> { singleShiftId };
                    shiftIds.Add(sub.ShiftId);
                }

                continue;
            }

            if (entry.Entity is InClassShiftParticipant part)
            {
                if (!hasSingleShift)
                {
                    singleShiftId = part.ShiftId;
                    hasSingleShift = true;
                }
                else if (singleShiftId != part.ShiftId)
                {
                    hasMultipleOrComplex = true;
                }

                if (entry.State is EntityState.Modified or EntityState.Deleted)
                {
                    var originalShiftId = entry.Property(nameof(InClassShiftParticipant.ShiftId)).OriginalValue is Guid orig
                        ? orig
                        : part.ShiftId;
                    if (originalShiftId != singleShiftId)
                    {
                        hasMultipleOrComplex = true;
                    }

                    if (part.Id != Guid.Empty)
                    {
                        if (!hasSinglePart)
                        {
                            singleParticipantId = part.Id;
                            hasSinglePart = true;
                        }
                        else if (singleParticipantId != part.Id)
                        {
                            hasMultipleOrComplex = true;
                        }
                    }

                    if (hasMultipleOrComplex)
                    {
                        shiftIds ??= new HashSet<Guid> { singleShiftId };
                        shiftIds.Add(part.ShiftId);
                        shiftIds.Add(originalShiftId);
                        if (hasSinglePart)
                        {
                            partIds ??= new HashSet<Guid> { singleParticipantId };
                        }
                        if (part.Id != Guid.Empty)
                        {
                            partIds ??= new HashSet<Guid>();
                            partIds.Add(part.Id);
                        }
                    }
                }
                else if (hasMultipleOrComplex)
                {
                    shiftIds ??= new HashSet<Guid> { singleShiftId };
                    shiftIds.Add(part.ShiftId);
                }

                continue;
            }

            return false;
        }

        if (!hasAnyDirtyEntries)
        {
            return true;
        }

        if (!hasMultipleOrComplex && hasSingleShift && hasSinglePart)
        {
            isSingleShiftSingleParticipant = true;
            return true;
        }

        if (hasSingleShift)
        {
            shiftIds ??= new HashSet<Guid> { singleShiftId };
        }
        if (hasSinglePart)
        {
            partIds ??= new HashSet<Guid> { singleParticipantId };
        }

        return true;
    }

    private static bool TryEnforceFastPathSync(DbContext context)
    {
        if (!TryExtractInClassChildOnlyScope(
            context,
            out var hasAnyDirtyEntries,
            out var singleShiftId,
            out var singleParticipantId,
            out var isSingleShiftSingleParticipant,
            out var shiftIdsSet,
            out var subIdsSet,
            out var partIdsSet))
        {
            return false;
        }

        if (!hasAnyDirtyEntries)
        {
            return true;
        }

        if (isSingleShiftSingleParticipant)
        {
            var hasLockedSingle = context is OralExamDbContext oralCtx && oralCtx.Database.IsRelational()
                ? GetHasLockedInClassShiftSync(oralCtx)(oralCtx, singleShiftId, singleParticipantId)
                : context.Set<InClassExamShift>()
                    .AsNoTracking()
                    .Any(shift => shift.IsLocked && (
                        shift.Id == singleShiftId
                        || context.Set<InClassShiftParticipant>().Any(part => part.Id == singleParticipantId && part.ShiftId == shift.Id)));

            if (hasLockedSingle)
            {
                throw CreateLockException("in-class exam grade aggregate");
            }

            return true;
        }

        var hasShiftCheck = shiftIdsSet is { Count: > 0 };
        var hasSubCheck = subIdsSet is { Count: > 0 };
        var hasPartCheck = partIdsSet is { Count: > 0 };
        var shiftIds = hasShiftCheck ? shiftIdsSet!.ToList() : new List<Guid>();
        var subIds = hasSubCheck ? subIdsSet!.ToList() : new List<Guid>();
        var partIds = hasPartCheck ? partIdsSet!.ToList() : new List<Guid>();

        var hasLocked = context.Set<InClassExamShift>()
            .AsNoTracking()
            .Any(shift => shift.IsLocked && (
                (hasShiftCheck && shiftIds.Contains(shift.Id))
                || (hasSubCheck && context.Set<InClassExamSubmission>().Any(sub => subIds.Contains(sub.Id) && sub.ShiftId == shift.Id))
                || (hasPartCheck && context.Set<InClassShiftParticipant>().Any(part => partIds.Contains(part.Id) && part.ShiftId == shift.Id))));

        if (hasLocked)
        {
            throw CreateLockException("in-class exam grade aggregate");
        }

        return true;
    }

    private static async Task<bool> TryEnforceFastPathAsync(DbContext context, CancellationToken cancellationToken)
    {
        if (!TryExtractInClassChildOnlyScope(
            context,
            out var hasAnyDirtyEntries,
            out var singleShiftId,
            out var singleParticipantId,
            out var isSingleShiftSingleParticipant,
            out var shiftIdsSet,
            out var subIdsSet,
            out var partIdsSet))
        {
            return false;
        }

        if (!hasAnyDirtyEntries)
        {
            return true;
        }

        if (isSingleShiftSingleParticipant)
        {
            var hasLockedSingle = context is OralExamDbContext oralCtx && oralCtx.Database.IsRelational()
                ? await GetHasLockedInClassShiftAsync(oralCtx)(oralCtx, singleShiftId, singleParticipantId, cancellationToken)
                : await context.Set<InClassExamShift>()
                    .AsNoTracking()
                    .AnyAsync(shift => shift.IsLocked && (
                        shift.Id == singleShiftId
                        || context.Set<InClassShiftParticipant>().Any(part => part.Id == singleParticipantId && part.ShiftId == shift.Id)),
                        cancellationToken);

            if (hasLockedSingle)
            {
                throw CreateLockException("in-class exam grade aggregate");
            }

            return true;
        }

        var hasShiftCheck = shiftIdsSet is { Count: > 0 };
        var hasSubCheck = subIdsSet is { Count: > 0 };
        var hasPartCheck = partIdsSet is { Count: > 0 };
        var shiftIds = hasShiftCheck ? shiftIdsSet!.ToList() : new List<Guid>();
        var subIds = hasSubCheck ? subIdsSet!.ToList() : new List<Guid>();
        var partIds = hasPartCheck ? partIdsSet!.ToList() : new List<Guid>();

        var hasLocked = await context.Set<InClassExamShift>()
            .AsNoTracking()
            .AnyAsync(shift => shift.IsLocked && (
                (hasShiftCheck && shiftIds.Contains(shift.Id))
                || (hasSubCheck && context.Set<InClassExamSubmission>().Any(sub => subIds.Contains(sub.Id) && sub.ShiftId == shift.Id))
                || (hasPartCheck && context.Set<InClassShiftParticipant>().Any(part => partIds.Contains(part.Id) && part.ShiftId == shift.Id))),
                cancellationToken);

        if (hasLocked)
        {
            throw CreateLockException("in-class exam grade aggregate");
        }

        return true;
    }

    private static void ValidateLockableEntities(DbContext context)
    {
        var entries = context.ChangeTracker.Entries<ILockableEntity>();

        foreach (var entry in entries)
        {
            // Nếu Entity đang có cờ IsLocked trong CSDL (Original values) thì KHÔNG CHO PHÉP Update hoặc Delete trái phép
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                var wasLocked = entry.Property(x => x.IsLocked).OriginalValue is true;

                if (wasLocked)
                {
                    if (entry.State == EntityState.Modified && IsAuthorizedLockedEntityUpdate(context, entry))
                    {
                        continue;
                    }

                    // Chặn cập nhật/xóa khi đã khóa
                    // Trong thực tế, exception này sẽ được Middleware (hoặc ExceptionFilter) chụp lại và trả về HTTP 403.
                    throw CreateLockException(entry.Entity.GetType().Name);
                }
            }
        }
    }

    private static bool IsAuthorizedLockedEntityUpdate(DbContext context, EntityEntry<ILockableEntity> entry)
    {
        // Không bao giờ cho phép gỡ khóa IsLocked về false
        if (!entry.Entity.IsLocked)
        {
            return false;
        }

        // Trường hợp 1: Phê duyệt đơn phúc khảo (AppealRequest APPROVED) mở đường cập nhật LecturerAudit.AuditedScore
        if (entry.Entity is LecturerAudit lockedAudit)
        {
            if (entry.Property(nameof(LecturerAudit.TicketId)).IsModified)
            {
                return false;
            }

            if (HasApprovedAppealForAudit(context, lockedAudit.TicketId, lockedAudit.AuditedScore))
            {
                var modifiedProps = GetModifiedPropertyNames(entry);

                return modifiedProps.All(name =>
                    name == nameof(LecturerAudit.AuditedScore) ||
                    name == nameof(LecturerAudit.OverrideReason) ||
                    name == nameof(LecturerAudit.AuditedAt) ||
                    name == nameof(LecturerAudit.LecturerId));
            }
        }

        // Trường hợp 2 & 3: Cập nhật được kiểm soát trên StudentExamTicket đã khóa
        if (entry.Entity is StudentExamTicket ticket)
        {
            var modifiedProps = GetModifiedPropertyNames(entry);

            // Trường hợp 2: Sinh viên xác nhận đã xem điểm trên Student Portal (StudentAcknowledgementStatus = ACKNOWLEDGED)
            var originalAcknowledgement = entry.Property(nameof(StudentExamTicket.StudentAcknowledgementStatus)).OriginalValue as string;
            if (modifiedProps.Count == 1
                && modifiedProps[0] == nameof(StudentExamTicket.StudentAcknowledgementStatus)
                && string.Equals(originalAcknowledgement, "PENDING", StringComparison.OrdinalIgnoreCase)
                && string.Equals(ticket.StudentAcknowledgementStatus, "ACKNOWLEDGED", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            // Trường hợp 3: PublishGrades nâng cấp vé đã khóa tay (LOCKED, GradesPublishedAt == null) -> PUBLISHED (GradesPublishedAt != null)
            if (IsAuthorizedPublishGradeTicketUpgrade(entry, ticket, modifiedProps))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsAuthorizedPublishGradeTicketUpgrade(
        EntityEntry entry,
        StudentExamTicket ticket,
        IReadOnlyList<string> modifiedProps)
    {
        if (entry.State != EntityState.Modified || !ticket.IsLocked)
        {
            return false;
        }

        if (modifiedProps.Count == 0
            || !modifiedProps.All(name => name is nameof(StudentExamTicket.Status) or nameof(StudentExamTicket.GradesPublishedAt)))
        {
            return false;
        }

        var originalStatus = entry.Property(nameof(StudentExamTicket.Status)).OriginalValue as string;
        var originalPublishedAt = entry.Property(nameof(StudentExamTicket.GradesPublishedAt)).OriginalValue;

        return string.Equals(originalStatus, ExamTicketStatus.Locked, StringComparison.OrdinalIgnoreCase)
            && originalPublishedAt is null
            && string.Equals(ticket.Status, ExamTicketStatus.Published, StringComparison.OrdinalIgnoreCase)
            && ticket.GradesPublishedAt.HasValue;
    }

    private static bool HasApprovedAppealForAudit(DbContext context, Guid ticketId, decimal auditedScore) =>
        context.ChangeTracker
            .Entries<AppealRequest>()
            .Any(a => IsAuthorizedApprovedAppealTransition(a)
                && a.Entity.TicketId == ticketId
                && (a.Entity.SubmissionId.HasValue || a.Entity.TargetQuestionId.HasValue || a.Entity.ProposedScore!.Value == auditedScore));

    private static bool IsAuthorizedApprovedAppealTransition(EntityEntry<AppealRequest> appealEntry) =>
        IsLegacyOfficerApprovedAppealTransition(appealEntry)
        || IsDirectLecturerApprovedAppealTransition(appealEntry);

    private static bool IsLegacyOfficerApprovedAppealTransition(EntityEntry<AppealRequest> appealEntry) =>
        appealEntry.State == EntityState.Modified
        && !appealEntry.Property(nameof(AppealRequest.TicketId)).IsModified
        && !appealEntry.Property(nameof(AppealRequest.SubmissionId)).IsModified
        && !appealEntry.Property(nameof(AppealRequest.TargetQuestionId)).IsModified
        && !appealEntry.Property(nameof(AppealRequest.TargetItemId)).IsModified
        && !appealEntry.Property(nameof(AppealRequest.ProposedScore)).IsModified
        && appealEntry.Property(nameof(AppealRequest.Status)).OriginalValue is string origStatus
        && string.Equals(origStatus, AppealStatus.RegradedByLecturer, StringComparison.OrdinalIgnoreCase)
        && string.Equals(appealEntry.Entity.Decision, AppealStatus.Approved, StringComparison.OrdinalIgnoreCase)
        && string.Equals(appealEntry.Entity.Status, AppealStatus.Approved, StringComparison.OrdinalIgnoreCase)
        && appealEntry.Entity.ProposedScore.HasValue;

    private static bool IsDirectLecturerApprovedAppealTransition(EntityEntry<AppealRequest> appealEntry) =>
        appealEntry.State == EntityState.Modified
        && !appealEntry.Property(nameof(AppealRequest.TicketId)).IsModified
        && !appealEntry.Property(nameof(AppealRequest.SubmissionId)).IsModified
        && !appealEntry.Property(nameof(AppealRequest.TargetQuestionId)).IsModified
        && !appealEntry.Property(nameof(AppealRequest.TargetItemId)).IsModified
        && !appealEntry.Property(nameof(AppealRequest.AssignedTo)).IsModified
        && appealEntry.Entity.AssignedTo.HasValue
        && appealEntry.Entity.AssignedTo.Value != Guid.Empty
        && appealEntry.Property(nameof(AppealRequest.Status)).OriginalValue is string origStatus
        && string.Equals(origStatus, AppealStatus.AssignedToLecturer, StringComparison.OrdinalIgnoreCase)
        && string.Equals(appealEntry.Entity.Decision, AppealStatus.Approved, StringComparison.OrdinalIgnoreCase)
        && string.Equals(appealEntry.Entity.Status, AppealStatus.Approved, StringComparison.OrdinalIgnoreCase)
        && appealEntry.Entity.ProposedScore is >= 0m and <= 10m
        && !string.IsNullOrWhiteSpace(appealEntry.Entity.ReviewNotes);

    private static AggregateLockPlan BuildAggregateLockPlan(DbContext context)
    {
        var plan = new AggregateLockPlan();
        var candidateApprovedAppealTicketIds = new HashSet<Guid>();

        foreach (var appealEntry in context.ChangeTracker.Entries<AppealRequest>())
        {
            var isDirectLecturerApproval = IsDirectLecturerApprovedAppealTransition(appealEntry);
            if (isDirectLecturerApproval || IsLegacyOfficerApprovedAppealTransition(appealEntry))
            {
                candidateApprovedAppealTicketIds.Add(appealEntry.Entity.TicketId);
                plan.ApprovedAppealChecks.Add(new ApprovedAppealCheck(
                    appealEntry.Entity.Id,
                    appealEntry.Entity.TicketId,
                    appealEntry.Entity.SubmissionId,
                    appealEntry.Entity.TargetQuestionId,
                    appealEntry.Entity.TargetItemId,
                    appealEntry.Entity.ProposedScore!.Value,
                    isDirectLecturerApproval,
                    appealEntry.Entity.AssignedTo, isDirectLecturerApproval ? appealEntry.Entity.ReadAnswerScores() : []));
            }
        }

        foreach (var ticketEntry in context.ChangeTracker.Entries<StudentExamTicket>())
        {
            if (ticketEntry.State is not (EntityState.Modified or EntityState.Deleted))
            {
                continue;
            }

            if (ticketEntry.State == EntityState.Modified)
            {
                var modifiedProps = GetModifiedPropertyNames(ticketEntry);
                var isPublishUpgrade = ticketEntry.Property(x => x.IsLocked).OriginalValue is true
                    && IsAuthorizedPublishGradeTicketUpgrade(ticketEntry, ticketEntry.Entity, modifiedProps);
                if (isPublishUpgrade)
                {
                    plan.PublishingLockedTicketIds.Add(ticketEntry.Entity.Id);
                    continue;
                }

                var originalAcknowledgement = ticketEntry.Property(nameof(StudentExamTicket.StudentAcknowledgementStatus)).OriginalValue as string;
                var isValidAcknowledgement = ticketEntry.Entity.IsLocked
                    && modifiedProps.Count == 1
                    && modifiedProps[0] == nameof(StudentExamTicket.StudentAcknowledgementStatus)
                    && string.Equals(originalAcknowledgement, "PENDING", StringComparison.OrdinalIgnoreCase)
                    && string.Equals(ticketEntry.Entity.StudentAcknowledgementStatus, "ACKNOWLEDGED", StringComparison.OrdinalIgnoreCase);
                if (isValidAcknowledgement)
                {
                    if (ticketEntry.Entity.Id != Guid.Empty)
                    {
                        plan.AcknowledgingLockedTicketIds.Add(ticketEntry.Entity.Id);
                    }
                    continue;
                }
            }

            // Chặn Update()/Remove() bằng stub tách rời (detached) với IsLocked mặc định false lên vé đã khóa trong DB
            if (ticketEntry.Entity.Id != Guid.Empty)
            {
                plan.CandidateTicketIds.Add(ticketEntry.Entity.Id);
            }
        }

        foreach (var officialShiftEntry in context.ChangeTracker.Entries<RealExamSessionShift>())
        {
            if (officialShiftEntry.State == EntityState.Deleted && officialShiftEntry.Entity.Id != Guid.Empty)
            {
                plan.DeletedOfficialShiftIds.Add(officialShiftEntry.Entity.Id);
            }
        }

        foreach (var officialSessionEntry in context.ChangeTracker.Entries<OfficialExamSession>())
        {
            if (officialSessionEntry.State == EntityState.Deleted && officialSessionEntry.Entity.Id != Guid.Empty)
            {
                plan.DeletedOfficialSessionIds.Add(officialSessionEntry.Entity.Id);
            }
        }

        foreach (var classEntry in context.ChangeTracker.Entries<Class>())
        {
            if (classEntry.State == EntityState.Deleted && classEntry.Entity.Id != Guid.Empty)
            {
                plan.DeletedClassIds.Add(classEntry.Entity.Id);
            }
        }

        foreach (var shiftEntry in context.ChangeTracker.Entries<InClassExamShift>())
        {
            if (shiftEntry.State is EntityState.Modified or EntityState.Deleted && shiftEntry.Entity.Id != Guid.Empty)
            {
                // Chặn Update()/Remove() bằng stub tách rời lên ca thi MF-05 đã khóa trong DB
                plan.CandidateInClassShiftIds.Add(shiftEntry.Entity.Id);
            }
        }

        var trackedAddedAuditTickets = new Dictionary<Guid, Guid>();
        foreach (var auditEntry in context.ChangeTracker.Entries<LecturerAudit>().Where(IsAddedModifiedOrDeleted))
        {
            if (auditEntry.State == EntityState.Added)
            {
                if (auditEntry.Entity.Id != Guid.Empty)
                {
                    trackedAddedAuditTickets[auditEntry.Entity.Id] = auditEntry.Entity.TicketId;
                }

                var isAuthorizedAppealInsert = auditEntry.Entity.IsLocked
                    && HasApprovedAppealForAudit(context, auditEntry.Entity.TicketId, auditEntry.Entity.AuditedScore);
                if (isAuthorizedAppealInsert)
                {
                    plan.AppealWhitelistedAddedAudits.Add(new AddedAuditAppealCheck(
                        auditEntry.Entity.TicketId,
                        auditEntry.Entity.AuditedScore));
                }
                else
                {
                    plan.CandidateTicketIds.Add(auditEntry.Entity.TicketId);
                }

                continue;
            }

            if (auditEntry.State == EntityState.Modified)
            {
                var modifiedProps = GetModifiedPropertyNames(auditEntry);
                var isAuthorizedPublishAuditLock = plan.PublishingLockedTicketIds.Contains(auditEntry.Entity.TicketId)
                    && !auditEntry.Property(nameof(LecturerAudit.TicketId)).IsModified
                    && modifiedProps.Count == 1
                    && modifiedProps[0] == nameof(LecturerAudit.IsLocked)
                    && auditEntry.Entity.IsLocked;

                var isAuthorizedAppealAuditUpdate = auditEntry.Entity.IsLocked
                    && !auditEntry.Property(nameof(LecturerAudit.TicketId)).IsModified
                    && HasApprovedAppealForAudit(context, auditEntry.Entity.TicketId, auditEntry.Entity.AuditedScore)
                    && modifiedProps.All(name =>
                        name == nameof(LecturerAudit.AuditedScore) ||
                        name == nameof(LecturerAudit.OverrideReason) ||
                        name == nameof(LecturerAudit.AuditedAt) ||
                        name == nameof(LecturerAudit.LecturerId));

                if (isAuthorizedPublishAuditLock || isAuthorizedAppealAuditUpdate)
                {
                    plan.WhitelistedModifiedAudits.Add(new WhitelistedAuditCheck(
                        auditEntry.Entity.Id,
                        auditEntry.Entity.TicketId,
                        auditEntry.Entity.AuditedScore,
                        isAuthorizedPublishAuditLock,
                        isAuthorizedAppealAuditUpdate));
                    continue;
                }
            }

            plan.CandidateTicketIds.Add(auditEntry.Entity.TicketId);
            if (auditEntry.Property(nameof(LecturerAudit.TicketId)).OriginalValue is Guid originalAuditTicketId)
            {
                plan.CandidateTicketIds.Add(originalAuditTicketId);
            }

            if (auditEntry.Entity.Id != Guid.Empty)
            {
                plan.MutatedAuditIds.Add(auditEntry.Entity.Id);
                plan.MutatedAuditLockCheckIds.Add(auditEntry.Entity.Id);
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<TicketSectionState>().Where(IsAddedModifiedOrDeleted))
        {
            plan.CandidateTicketIds.Add(entry.Entity.TicketId);
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(TicketSectionState.TicketId)).OriginalValue is Guid originalSectionTicketId)
                {
                    plan.CandidateTicketIds.Add(originalSectionTicketId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedTicketSectionStateIds.Add(entry.Entity.Id);
                }
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<TicketSlotState>().Where(IsAddedModifiedOrDeleted))
        {
            plan.CandidateTicketIds.Add(entry.Entity.TicketId);
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(TicketSlotState.TicketId)).OriginalValue is Guid originalSlotTicketId)
                {
                    plan.CandidateTicketIds.Add(originalSlotTicketId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedTicketSlotStateIds.Add(entry.Entity.Id);
                }
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<ExamAntiCheatLog>().Where(IsAddedModifiedOrDeleted))
        {
            plan.CandidateTicketIds.Add(entry.Entity.TicketId);
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(ExamAntiCheatLog.TicketId)).OriginalValue is Guid originalAntiCheatTicketId)
                {
                    plan.CandidateTicketIds.Add(originalAntiCheatTicketId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedAntiCheatLogIds.Add(entry.Entity.Id);
                }
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<ExamRecoveryIncident>().Where(IsAddedModifiedOrDeleted))
        {
            plan.CandidateTicketIds.Add(entry.Entity.TicketId);
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(ExamRecoveryIncident.TicketId)).OriginalValue is Guid originalIncidentTicketId)
                {
                    plan.CandidateTicketIds.Add(originalIncidentTicketId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedRecoveryIncidentIds.Add(entry.Entity.Id);
                }
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<ExamQuestionSubmission>().Where(IsAddedModifiedOrDeleted))
        {
            if (entry.State == EntityState.Modified)
            {
                var isPublishSync = IsAuthorizedPublishGradeSubmissionSync(entry, plan.PublishingLockedTicketIds);
                var isAppealUpdate = IsAuthorizedAppealSubmissionUpdate(
                    context,
                    entry,
                    out var hasFinalScoreChange,
                    out var hasGradingStatusChange);
                if (isPublishSync || isAppealUpdate)
                {
                    plan.WhitelistedModifiedSubmissions.Add(new WhitelistedSubmissionCheck(
                        entry.Entity.Id,
                        entry.Entity.TicketId,
                        entry.Entity.FinalScore!.Value,
                        isPublishSync,
                        isAppealUpdate,
                        hasFinalScoreChange,
                        hasGradingStatusChange));
                    continue;
                }
            }

            plan.CandidateTicketIds.Add(entry.Entity.TicketId);
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(ExamQuestionSubmission.TicketId)).OriginalValue is Guid originalTicketId)
                {
                    plan.CandidateTicketIds.Add(originalTicketId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedOfficialSubmissionIds.Add(entry.Entity.Id);
                }
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<PronunciationAssessment>().Where(IsAddedModifiedOrDeleted))
        {
            if (entry.Entity.ExamSubmissionId != Guid.Empty)
            {
                plan.CandidateOfficialSubmissionIds.Add(entry.Entity.ExamSubmissionId);
            }

            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(PronunciationAssessment.ExamSubmissionId)).OriginalValue is Guid originalSubmissionId
                    && originalSubmissionId != Guid.Empty)
                {
                    plan.CandidateOfficialSubmissionIds.Add(originalSubmissionId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedPronunciationAssessmentIds.Add(entry.Entity.Id);
                }
            }
        }

        // Lượt ghi âm là chứng cứ chấm điểm: không cho thêm/sửa/xóa khi vé đã One-Way Lock trong CSDL.
        // Luồng hợp lệ (RecordingPolicy.Seal lúc khóa vé/chốt ca) chạy cùng SaveChanges với IsLocked = true,
        // lúc đó CSDL vẫn chưa khóa nên không bị chặn.
        foreach (var entry in context.ChangeTracker.Entries<RecordingTake>().Where(IsAddedModifiedOrDeleted))
        {
            if (entry.Entity.SubmissionId != Guid.Empty)
            {
                plan.CandidateOfficialSubmissionIds.Add(entry.Entity.SubmissionId);
            }

            if (entry.State is EntityState.Modified or EntityState.Deleted
                && entry.Property(nameof(RecordingTake.SubmissionId)).OriginalValue is Guid originalTakeSubmissionId
                && originalTakeSubmissionId != Guid.Empty)
            {
                plan.CandidateOfficialSubmissionIds.Add(originalTakeSubmissionId);
            }
        }

        // Hàng đợi xóa R2: chặn XẾP MỚI hoặc ĐỔI ObjectKey sang/từ khóa thuộc vé đã khóa
        // (key dạng official-exams/{shiftId}/{ticketId}/...). Sửa riêng DeleteAfterUtc (gia hạn ca, claim lease, backoff)
        // và xóa dòng sau khi R2 đã dọn (RecordingCleanupWorker) là luồng hợp lệ nên không bị chặn.
        foreach (var entry in context.ChangeTracker.Entries<PendingRecordingDeletion>())
        {
            if (entry.State == EntityState.Added)
            {
                if (TryExtractTicketIdFromRecordingKey(entry.Entity.ObjectKey, out var recordingTicketId))
                {
                    plan.CandidateTicketIds.Add(recordingTicketId);
                }
            }
            else if (entry.State == EntityState.Modified
                && entry.Property(nameof(PendingRecordingDeletion.ObjectKey)).IsModified)
            {
                if (TryExtractTicketIdFromRecordingKey(entry.Entity.ObjectKey, out var currentKeyTicketId))
                {
                    plan.CandidateTicketIds.Add(currentKeyTicketId);
                }

                if (entry.Property(nameof(PendingRecordingDeletion.ObjectKey)).OriginalValue is string originalObjectKey
                    && TryExtractTicketIdFromRecordingKey(originalObjectKey, out var originalKeyTicketId))
                {
                    plan.CandidateTicketIds.Add(originalKeyTicketId);
                }
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<LecturerAuditDetail>().Where(IsAddedModifiedOrDeleted))
        {
            if (entry.State == EntityState.Added)
            {
                if (trackedAddedAuditTickets.TryGetValue(entry.Entity.AuditId, out var addedAuditTicketId))
                {
                    if (candidateApprovedAppealTicketIds.Contains(addedAuditTicketId))
                    {
                        plan.AppealAwareAddedDetailTicketIds.Add(addedAuditTicketId);
                    }
                    else
                    {
                        plan.CandidateTicketIds.Add(addedAuditTicketId);
                    }
                }
                else if (candidateApprovedAppealTicketIds.Count > 0)
                {
                    plan.AppealAwareAuditIds.Add(entry.Entity.AuditId);
                }
                else
                {
                    plan.CandidateAuditIds.Add(entry.Entity.AuditId);
                }

                continue;
            }

            var auditIdModified = entry.Property(nameof(LecturerAuditDetail.AuditId)).IsModified;
            var modifiedProps = GetModifiedPropertyNames(entry);
            var isWhitelistedAppealDetailUpdate = entry.State == EntityState.Modified
                && !auditIdModified
                && candidateApprovedAppealTicketIds.Count > 0
                && modifiedProps.Count > 0
                && modifiedProps.All(name =>
                    name == nameof(LecturerAuditDetail.AuditedScore) ||
                    name == nameof(LecturerAuditDetail.LecturerComment));
            if (isWhitelistedAppealDetailUpdate)
            {
                plan.AppealAwareAuditIds.Add(entry.Entity.AuditId);
                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.AppealAwareMutatedAuditDetailIds.Add(entry.Entity.Id);
                }
            }
            else
            {
                plan.CandidateAuditIds.Add(entry.Entity.AuditId);
                if (entry.Property(nameof(LecturerAuditDetail.AuditId)).OriginalValue is Guid originalAuditId)
                {
                    plan.CandidateAuditIds.Add(originalAuditId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedAuditDetailIds.Add(entry.Entity.Id);
                }
            }
        }

        var trackedAddedEvaluationSubmissions = new Dictionary<Guid, (Guid? ExamSubmissionId, Guid? InClassSubmissionId)>();
        foreach (var entry in context.ChangeTracker.Entries<AiEvaluation>().Where(IsAddedModifiedOrDeleted))
        {
            if (entry.State == EntityState.Added && entry.Entity.Id != Guid.Empty)
            {
                trackedAddedEvaluationSubmissions[entry.Entity.Id] = (entry.Entity.ExamSubmissionId, entry.Entity.InClassSubmissionId);
            }

            if (entry.Entity.ExamSubmissionId.HasValue)
            {
                plan.CandidateOfficialSubmissionIds.Add(entry.Entity.ExamSubmissionId.Value);
            }

            if (entry.Entity.InClassSubmissionId.HasValue)
            {
                plan.CandidateInClassSubmissionIds.Add(entry.Entity.InClassSubmissionId.Value);
            }

            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(AiEvaluation.ExamSubmissionId)).OriginalValue is Guid originalSubmissionId)
                {
                    plan.CandidateOfficialSubmissionIds.Add(originalSubmissionId);
                }

                if (entry.Property(nameof(AiEvaluation.InClassSubmissionId)).OriginalValue is Guid originalInClassSubmissionId)
                {
                    plan.CandidateInClassSubmissionIds.Add(originalInClassSubmissionId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedAiEvaluationIds.Add(entry.Entity.Id);
                }
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<AiEvaluationDetail>().Where(IsAddedModifiedOrDeleted))
        {
            if (entry.State == EntityState.Added)
            {
                if (trackedAddedEvaluationSubmissions.TryGetValue(entry.Entity.EvaluationId, out var linkedSubmissions))
                {
                    if (linkedSubmissions.ExamSubmissionId.HasValue)
                    {
                        plan.CandidateOfficialSubmissionIds.Add(linkedSubmissions.ExamSubmissionId.Value);
                    }

                    if (linkedSubmissions.InClassSubmissionId.HasValue)
                    {
                        plan.CandidateInClassSubmissionIds.Add(linkedSubmissions.InClassSubmissionId.Value);
                    }
                }
                else
                {
                    plan.CandidateEvaluationIds.Add(entry.Entity.EvaluationId);
                }

                continue;
            }

            plan.CandidateEvaluationIds.Add(entry.Entity.EvaluationId);
            if (entry.Property(nameof(AiEvaluationDetail.EvaluationId)).OriginalValue is Guid originalEvaluationId)
            {
                plan.CandidateEvaluationIds.Add(originalEvaluationId);
            }

            if (entry.Entity.Id != Guid.Empty)
            {
                plan.MutatedAiEvaluationDetailIds.Add(entry.Entity.Id);
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<InClassExamSubmission>().Where(IsAddedModifiedOrDeleted))
        {
            plan.CandidateInClassShiftIds.Add(entry.Entity.ShiftId);
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(InClassExamSubmission.ShiftId)).OriginalValue is Guid originalShiftId)
                {
                    plan.CandidateInClassShiftIds.Add(originalShiftId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedInClassSubmissionIds.Add(entry.Entity.Id);
                }
            }
        }

        foreach (var entry in context.ChangeTracker.Entries<InClassShiftParticipant>().Where(IsAddedModifiedOrDeleted))
        {
            plan.CandidateInClassShiftIds.Add(entry.Entity.ShiftId);
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                if (entry.Property(nameof(InClassShiftParticipant.ShiftId)).OriginalValue is Guid originalShiftId)
                {
                    plan.CandidateInClassShiftIds.Add(originalShiftId);
                }

                if (entry.Entity.Id != Guid.Empty)
                {
                    plan.MutatedInClassParticipantIds.Add(entry.Entity.Id);
                }
            }
        }

        return plan;
    }

    private static void EnforceLockedAggregateChildrenSync(DbContext context, AggregateLockPlan plan)
    {
        if (plan.PublishingLockedTicketIds.Count > 0)
        {
            var ids = plan.PublishingLockedTicketIds.ToList();
            var hasInvalidPublishUpgrade = context.Set<StudentExamTicket>()
                .AsNoTracking()
                .Any(ticket => ids.Contains(ticket.Id)
                    && ticket.IsLocked
                    && (ticket.Status != ExamTicketStatus.Locked || ticket.GradesPublishedAt != null));
            if (hasInvalidPublishUpgrade)
            {
                throw CreateLockException(nameof(StudentExamTicket));
            }
        }

        var verifiedAppeals = new List<VerifiedApprovedAppeal>();
        var verifiedApprovedAppealTicketIds = new HashSet<Guid>();
        if (plan.ApprovedAppealChecks.Count > 0)
        {
            var appealIds = plan.ApprovedAppealChecks
                .Select(check => check.AppealId)
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();
            var persistedAppeals = appealIds.Count == 0
                ? new List<PersistedAppealSnapshot>()
                : context.Set<AppealRequest>()
                    .AsNoTracking()
                    .Where(appeal => appealIds.Contains(appeal.Id))
                    .Select(appeal => new { appeal.Id, appeal.TicketId, appeal.SubmissionId, appeal.TargetQuestionId, appeal.TargetItemId, appeal.Status, appeal.ProposedScore, appeal.AssignedTo })
                    .ToList()
                    .Select(appeal => new PersistedAppealSnapshot(
                        appeal.Id,
                        appeal.TicketId,
                        appeal.SubmissionId, appeal.TargetQuestionId, appeal.TargetItemId,
                        appeal.Status,
                        appeal.ProposedScore,
                        appeal.AssignedTo))
                    .ToList();
            (verifiedAppeals, verifiedApprovedAppealTicketIds) = VerifyApprovedAppeals(plan.ApprovedAppealChecks, persistedAppeals);
        }

        EvaluateWhitelistedAddedAuditsAndDetails(plan, verifiedAppeals, verifiedApprovedAppealTicketIds);

        if (plan.WhitelistedModifiedAudits.Count > 0)
        {
            var auditIds = plan.WhitelistedModifiedAudits
                .Select(item => item.AuditId)
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();
            var persistedAudits = auditIds.Count == 0
                ? new List<PersistedAuditSnapshot>()
                : context.Set<LecturerAudit>()
                    .AsNoTracking()
                    .Where(audit => auditIds.Contains(audit.Id))
                    .Select(audit => new { audit.Id, audit.TicketId, audit.IsLocked })
                    .ToList()
                    .Select(audit => new PersistedAuditSnapshot(audit.Id, audit.TicketId, audit.IsLocked))
                    .ToList();
            EvaluateWhitelistedModifiedAudits(plan, persistedAudits, verifiedAppeals);
        }

        if (plan.WhitelistedModifiedSubmissions.Count > 0)
        {
            var lookupSubIds = CollectSubmissionVerificationIds(plan.WhitelistedModifiedSubmissions, verifiedAppeals);
            var persistedSubmissions = lookupSubIds.Count == 0
                ? new List<PersistedSubmissionSnapshot>()
                : context.Set<ExamQuestionSubmission>()
                    .AsNoTracking()
                    .Where(sub => lookupSubIds.Contains(sub.Id))
                    .Select(sub => new
                    {
                        sub.Id,
                        sub.TicketId,
                        sub.ExamQuestionId,
                        sub.QuestionItemId,
                        sub.IsFollowUp,
                        sub.AiScore,
                        sub.FinalScore,
                        sub.GradingStatus
                    })
                    .ToList()
                    .Select(sub => new PersistedSubmissionSnapshot(
                        sub.Id,
                        sub.TicketId,
                        sub.ExamQuestionId,
                        sub.QuestionItemId,
                        sub.IsFollowUp,
                        sub.AiScore,
                        sub.FinalScore,
                        sub.GradingStatus))
                    .ToList();
            EvaluateWhitelistedModifiedSubmissions(plan, persistedSubmissions, verifiedAppeals);
        }

        if (plan.MutatedAuditIds.Count > 0)
        {
            var ids = plan.MutatedAuditIds.ToList();
            var persistedAuditTickets = context.Set<LecturerAudit>()
                .AsNoTracking()
                .Where(audit => ids.Contains(audit.Id))
                .Select(audit => audit.TicketId)
                .ToList();
            plan.CandidateTicketIds.UnionWith(persistedAuditTickets);
        }

        if (plan.MutatedAuditDetailIds.Count > 0)
        {
            var ids = plan.MutatedAuditDetailIds.ToList();
            var persistedAuditIds = context.Set<LecturerAuditDetail>()
                .AsNoTracking()
                .Where(detail => ids.Contains(detail.Id))
                .Select(detail => detail.AuditId)
                .ToList();
            plan.CandidateAuditIds.UnionWith(persistedAuditIds);
        }

        if (plan.AppealAwareMutatedAuditDetailIds.Count > 0)
        {
            var ids = plan.AppealAwareMutatedAuditDetailIds.ToList();
            var persistedAuditIds = context.Set<LecturerAuditDetail>()
                .AsNoTracking()
                .Where(detail => ids.Contains(detail.Id))
                .Select(detail => detail.AuditId)
                .ToList();
            plan.AppealAwareAuditIds.UnionWith(persistedAuditIds);
        }

        if (plan.CandidateAuditIds.Count > 0)
        {
            var ids = plan.CandidateAuditIds.ToList();
            var auditTicketIds = context.Set<LecturerAudit>()
                .AsNoTracking()
                .Where(audit => ids.Contains(audit.Id))
                .Select(audit => audit.TicketId)
                .ToList();
            plan.CandidateTicketIds.UnionWith(auditTicketIds);
        }

        if (plan.AppealAwareAuditIds.Count > 0)
        {
            var ids = plan.AppealAwareAuditIds.ToList();
            var auditTicketIds = context.Set<LecturerAudit>()
                .AsNoTracking()
                .Where(audit => ids.Contains(audit.Id))
                .Select(audit => audit.TicketId)
                .ToList();
            foreach (var ticketId in auditTicketIds)
            {
                if (!verifiedApprovedAppealTicketIds.Contains(ticketId))
                {
                    plan.CandidateTicketIds.Add(ticketId);
                }
            }
        }

        if (plan.MutatedAiEvaluationDetailIds.Count > 0)
        {
            var ids = plan.MutatedAiEvaluationDetailIds.ToList();
            var persistedEvalIds = context.Set<AiEvaluationDetail>()
                .AsNoTracking()
                .Where(detail => ids.Contains(detail.Id))
                .Select(detail => detail.EvaluationId)
                .ToList();
            plan.CandidateEvaluationIds.UnionWith(persistedEvalIds);
        }

        if (plan.MutatedAiEvaluationIds.Count > 0)
        {
            plan.CandidateEvaluationIds.UnionWith(plan.MutatedAiEvaluationIds);
        }

        if (plan.MutatedAuditLockCheckIds.Count > 0)
        {
            var ids = plan.MutatedAuditLockCheckIds.ToList();
            var hasLockedAudit = context.Set<LecturerAudit>()
                .AsNoTracking()
                .Any(audit => ids.Contains(audit.Id) && audit.IsLocked);
            if (hasLockedAudit)
            {
                throw CreateLockException(nameof(LecturerAudit));
            }
        }

        if (plan.AcknowledgingLockedTicketIds.Count > 0)
        {
            var ids = plan.AcknowledgingLockedTicketIds.ToList();
            var hasInvalidAcknowledgement = context.Set<StudentExamTicket>()
                .AsNoTracking()
                .Any(ticket => ids.Contains(ticket.Id)
                    && ticket.IsLocked
                    && (ticket.StudentAcknowledgementStatus == null
                        || ticket.StudentAcknowledgementStatus.ToUpper() != "PENDING"));
            if (hasInvalidAcknowledgement)
            {
                throw CreateLockException(nameof(StudentExamTicket));
            }
        }

        if (plan.DeletedOfficialSessionIds.Count > 0)
        {
            var sessionIds = plan.DeletedOfficialSessionIds.ToList();
            var sessionShiftIds = context.Set<RealExamSessionShift>()
                .AsNoTracking()
                .Where(shift => sessionIds.Contains(shift.SessionId))
                .Select(shift => shift.Id)
                .ToList();
            if (sessionShiftIds.Count > 0)
            {
                var hasLockedSessionChild = context.Set<StudentExamTicket>()
                    .AsNoTracking()
                    .Any(ticket => sessionShiftIds.Contains(ticket.ShiftId) && ticket.IsLocked);
                if (!hasLockedSessionChild)
                {
                    var sessionTicketIds = context.Set<StudentExamTicket>()
                        .AsNoTracking()
                        .Where(ticket => sessionShiftIds.Contains(ticket.ShiftId))
                        .Select(ticket => ticket.Id)
                        .ToList();
                    hasLockedSessionChild = sessionTicketIds.Count > 0 && context.Set<LecturerAudit>()
                        .AsNoTracking()
                        .Any(audit => sessionTicketIds.Contains(audit.TicketId) && audit.IsLocked);
                }

                if (hasLockedSessionChild)
                {
                    throw CreateLockException(nameof(OfficialExamSession));
                }
            }
        }

        if (plan.DeletedOfficialShiftIds.Count > 0)
        {
            var shiftIds = plan.DeletedOfficialShiftIds.ToList();
            var hasLockedShiftChild = context.Set<StudentExamTicket>()
                .AsNoTracking()
                .Any(ticket => shiftIds.Contains(ticket.ShiftId) && ticket.IsLocked);
            if (!hasLockedShiftChild)
            {
                var shiftTicketIds = context.Set<StudentExamTicket>()
                    .AsNoTracking()
                    .Where(ticket => shiftIds.Contains(ticket.ShiftId))
                    .Select(ticket => ticket.Id)
                    .ToList();
                hasLockedShiftChild = shiftTicketIds.Count > 0 && context.Set<LecturerAudit>()
                    .AsNoTracking()
                    .Any(audit => shiftTicketIds.Contains(audit.TicketId) && audit.IsLocked);
            }

            if (hasLockedShiftChild)
            {
                throw CreateLockException(nameof(RealExamSessionShift));
            }
        }

        if (plan.DeletedClassIds.Count > 0)
        {
            var classIds = plan.DeletedClassIds.ToList();
            var hasLockedClassChild = context.Set<InClassExamShift>()
                .AsNoTracking()
                .Any(shift => classIds.Contains(shift.ClassId) && shift.IsLocked);
            if (hasLockedClassChild)
            {
                throw CreateLockException(nameof(Class));
            }
        }

        if (plan.CandidateEvaluationIds.Count > 0)
        {
            var ids = plan.CandidateEvaluationIds.ToList();
            var evalSubmissions = context.Set<AiEvaluation>()
                .AsNoTracking()
                .Where(eval => ids.Contains(eval.Id)
                    && (eval.ExamSubmissionId.HasValue || eval.InClassSubmissionId.HasValue))
                .Select(eval => new { eval.ExamSubmissionId, eval.InClassSubmissionId })
                .ToList();
            foreach (var item in evalSubmissions)
            {
                if (item.ExamSubmissionId.HasValue)
                {
                    plan.CandidateOfficialSubmissionIds.Add(item.ExamSubmissionId.Value);
                }

                if (item.InClassSubmissionId.HasValue)
                {
                    plan.CandidateInClassSubmissionIds.Add(item.InClassSubmissionId.Value);
                }
            }
        }

        if (plan.MutatedPronunciationAssessmentIds.Count > 0)
        {
            var ids = plan.MutatedPronunciationAssessmentIds.ToList();
            var pronunciationSubIds = context.Set<PronunciationAssessment>()
                .AsNoTracking()
                .Where(pa => ids.Contains(pa.Id))
                .Select(pa => pa.ExamSubmissionId)
                .ToList();
            plan.CandidateOfficialSubmissionIds.UnionWith(pronunciationSubIds);
        }

        if (plan.MutatedOfficialSubmissionIds.Count > 0)
        {
            plan.CandidateOfficialSubmissionIds.UnionWith(plan.MutatedOfficialSubmissionIds);
        }

        if (plan.CandidateOfficialSubmissionIds.Count > 0)
        {
            var ids = plan.CandidateOfficialSubmissionIds.ToList();
            var submissionTicketIds = context.Set<ExamQuestionSubmission>()
                .AsNoTracking()
                .Where(sub => ids.Contains(sub.Id))
                .Select(sub => sub.TicketId)
                .ToList();
            plan.CandidateTicketIds.UnionWith(submissionTicketIds);
        }

        if (plan.MutatedTicketSectionStateIds.Count > 0)
        {
            var ids = plan.MutatedTicketSectionStateIds.ToList();
            var sectionTicketIds = context.Set<TicketSectionState>()
                .AsNoTracking()
                .Where(state => ids.Contains(state.Id))
                .Select(state => state.TicketId)
                .ToList();
            plan.CandidateTicketIds.UnionWith(sectionTicketIds);
        }

        if (plan.MutatedTicketSlotStateIds.Count > 0)
        {
            var ids = plan.MutatedTicketSlotStateIds.ToList();
            var slotTicketIds = context.Set<TicketSlotState>()
                .AsNoTracking()
                .Where(state => ids.Contains(state.Id))
                .Select(state => state.TicketId)
                .ToList();
            plan.CandidateTicketIds.UnionWith(slotTicketIds);
        }

        if (plan.MutatedAntiCheatLogIds.Count > 0)
        {
            var ids = plan.MutatedAntiCheatLogIds.ToList();
            var antiCheatTicketIds = context.Set<ExamAntiCheatLog>()
                .AsNoTracking()
                .Where(log => ids.Contains(log.Id))
                .Select(log => log.TicketId)
                .ToList();
            plan.CandidateTicketIds.UnionWith(antiCheatTicketIds);
        }

        if (plan.MutatedRecoveryIncidentIds.Count > 0)
        {
            var ids = plan.MutatedRecoveryIncidentIds.ToList();
            var incidentTicketIds = context.Set<ExamRecoveryIncident>()
                .AsNoTracking()
                .Where(incident => ids.Contains(incident.Id))
                .Select(incident => incident.TicketId)
                .ToList();
            plan.CandidateTicketIds.UnionWith(incidentTicketIds);
        }

        if (plan.CandidateTicketIds.Count > 0)
        {
            var ticketIds = plan.CandidateTicketIds.ToList();
            var hasLockedTicket = context.Set<StudentExamTicket>()
                .AsNoTracking()
                .Any(ticket => ticketIds.Contains(ticket.Id) && ticket.IsLocked);

            if (hasLockedTicket)
            {
                throw CreateLockException("official exam grade aggregate");
            }
        }

        if (plan.MutatedInClassSubmissionIds.Count > 0)
        {
            plan.CandidateInClassSubmissionIds.UnionWith(plan.MutatedInClassSubmissionIds);
        }

        var hasInClassShiftCheck = plan.CandidateInClassShiftIds.Count > 0;
        var hasInClassSubCheck = plan.CandidateInClassSubmissionIds.Count > 0;
        var hasInClassPartCheck = plan.MutatedInClassParticipantIds.Count > 0;
        if (hasInClassShiftCheck || hasInClassSubCheck || hasInClassPartCheck)
        {
            var shiftIds = hasInClassShiftCheck ? plan.CandidateInClassShiftIds.ToList() : new List<Guid>();
            var subIds = hasInClassSubCheck ? plan.CandidateInClassSubmissionIds.ToList() : new List<Guid>();
            var partIds = hasInClassPartCheck ? plan.MutatedInClassParticipantIds.ToList() : new List<Guid>();

            var hasLockedInClassShift = context.Set<InClassExamShift>()
                .AsNoTracking()
                .Any(shift => shift.IsLocked && (
                    (hasInClassShiftCheck && shiftIds.Contains(shift.Id))
                    || (hasInClassSubCheck && context.Set<InClassExamSubmission>().Any(sub => subIds.Contains(sub.Id) && sub.ShiftId == shift.Id))
                    || (hasInClassPartCheck && context.Set<InClassShiftParticipant>().Any(part => partIds.Contains(part.Id) && part.ShiftId == shift.Id))));

            if (hasLockedInClassShift)
            {
                throw CreateLockException("in-class exam grade aggregate");
            }
        }
    }

    private static async Task EnforceLockedAggregateChildrenAsync(
        DbContext context,
        AggregateLockPlan plan,
        CancellationToken cancellationToken)
    {
        if (plan.PublishingLockedTicketIds.Count > 0)
        {
            var ids = plan.PublishingLockedTicketIds.ToList();
            var hasInvalidPublishUpgrade = await context.Set<StudentExamTicket>()
                .AsNoTracking()
                .AnyAsync(ticket => ids.Contains(ticket.Id)
                    && ticket.IsLocked
                    && (ticket.Status != ExamTicketStatus.Locked || ticket.GradesPublishedAt != null), cancellationToken);
            if (hasInvalidPublishUpgrade)
            {
                throw CreateLockException(nameof(StudentExamTicket));
            }
        }

        var verifiedAppeals = new List<VerifiedApprovedAppeal>();
        var verifiedApprovedAppealTicketIds = new HashSet<Guid>();
        if (plan.ApprovedAppealChecks.Count > 0)
        {
            var appealIds = plan.ApprovedAppealChecks
                .Select(check => check.AppealId)
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();
            var persistedAppeals = new List<PersistedAppealSnapshot>();
            if (appealIds.Count > 0)
            {
                var persistedAppealsRaw = await context.Set<AppealRequest>()
                    .AsNoTracking()
                    .Where(appeal => appealIds.Contains(appeal.Id))
                    .Select(appeal => new { appeal.Id, appeal.TicketId, appeal.SubmissionId, appeal.TargetQuestionId, appeal.TargetItemId, appeal.Status, appeal.ProposedScore, appeal.AssignedTo })
                    .ToListAsync(cancellationToken);
                persistedAppeals = persistedAppealsRaw
                    .Select(appeal => new PersistedAppealSnapshot(
                        appeal.Id,
                        appeal.TicketId,
                        appeal.SubmissionId, appeal.TargetQuestionId, appeal.TargetItemId,
                        appeal.Status,
                        appeal.ProposedScore,
                        appeal.AssignedTo))
                    .ToList();
            }
            (verifiedAppeals, verifiedApprovedAppealTicketIds) = VerifyApprovedAppeals(plan.ApprovedAppealChecks, persistedAppeals);
        }

        EvaluateWhitelistedAddedAuditsAndDetails(plan, verifiedAppeals, verifiedApprovedAppealTicketIds);

        if (plan.WhitelistedModifiedAudits.Count > 0)
        {
            var auditIds = plan.WhitelistedModifiedAudits
                .Select(item => item.AuditId)
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();
            var persistedAudits = new List<PersistedAuditSnapshot>();
            if (auditIds.Count > 0)
            {
                var persistedAuditsRaw = await context.Set<LecturerAudit>()
                    .AsNoTracking()
                    .Where(audit => auditIds.Contains(audit.Id))
                    .Select(audit => new { audit.Id, audit.TicketId, audit.IsLocked })
                    .ToListAsync(cancellationToken);
                persistedAudits = persistedAuditsRaw
                    .Select(audit => new PersistedAuditSnapshot(audit.Id, audit.TicketId, audit.IsLocked))
                    .ToList();
            }
            EvaluateWhitelistedModifiedAudits(plan, persistedAudits, verifiedAppeals);
        }

        if (plan.WhitelistedModifiedSubmissions.Count > 0)
        {
            var lookupSubIds = CollectSubmissionVerificationIds(plan.WhitelistedModifiedSubmissions, verifiedAppeals);
            var persistedSubmissions = new List<PersistedSubmissionSnapshot>();
            if (lookupSubIds.Count > 0)
            {
                var persistedSubmissionsRaw = await context.Set<ExamQuestionSubmission>()
                    .AsNoTracking()
                    .Where(sub => lookupSubIds.Contains(sub.Id))
                    .Select(sub => new
                    {
                        sub.Id,
                        sub.TicketId,
                        sub.ExamQuestionId,
                        sub.QuestionItemId,
                        sub.IsFollowUp,
                        sub.AiScore,
                        sub.FinalScore,
                        sub.GradingStatus
                    })
                    .ToListAsync(cancellationToken);
                persistedSubmissions = persistedSubmissionsRaw
                    .Select(sub => new PersistedSubmissionSnapshot(
                        sub.Id,
                        sub.TicketId,
                        sub.ExamQuestionId,
                        sub.QuestionItemId,
                        sub.IsFollowUp,
                        sub.AiScore,
                        sub.FinalScore,
                        sub.GradingStatus))
                    .ToList();
            }
            EvaluateWhitelistedModifiedSubmissions(plan, persistedSubmissions, verifiedAppeals);
        }

        if (plan.MutatedAuditIds.Count > 0)
        {
            var ids = plan.MutatedAuditIds.ToList();
            var persistedAuditTickets = await context.Set<LecturerAudit>()
                .AsNoTracking()
                .Where(audit => ids.Contains(audit.Id))
                .Select(audit => audit.TicketId)
                .ToListAsync(cancellationToken);
            plan.CandidateTicketIds.UnionWith(persistedAuditTickets);
        }

        if (plan.MutatedAuditDetailIds.Count > 0)
        {
            var ids = plan.MutatedAuditDetailIds.ToList();
            var persistedAuditIds = await context.Set<LecturerAuditDetail>()
                .AsNoTracking()
                .Where(detail => ids.Contains(detail.Id))
                .Select(detail => detail.AuditId)
                .ToListAsync(cancellationToken);
            plan.CandidateAuditIds.UnionWith(persistedAuditIds);
        }

        if (plan.AppealAwareMutatedAuditDetailIds.Count > 0)
        {
            var ids = plan.AppealAwareMutatedAuditDetailIds.ToList();
            var persistedAuditIds = await context.Set<LecturerAuditDetail>()
                .AsNoTracking()
                .Where(detail => ids.Contains(detail.Id))
                .Select(detail => detail.AuditId)
                .ToListAsync(cancellationToken);
            plan.AppealAwareAuditIds.UnionWith(persistedAuditIds);
        }

        if (plan.CandidateAuditIds.Count > 0)
        {
            var ids = plan.CandidateAuditIds.ToList();
            var auditTicketIds = await context.Set<LecturerAudit>()
                .AsNoTracking()
                .Where(audit => ids.Contains(audit.Id))
                .Select(audit => audit.TicketId)
                .ToListAsync(cancellationToken);
            plan.CandidateTicketIds.UnionWith(auditTicketIds);
        }

        if (plan.AppealAwareAuditIds.Count > 0)
        {
            var ids = plan.AppealAwareAuditIds.ToList();
            var auditTicketIds = await context.Set<LecturerAudit>()
                .AsNoTracking()
                .Where(audit => ids.Contains(audit.Id))
                .Select(audit => audit.TicketId)
                .ToListAsync(cancellationToken);
            foreach (var ticketId in auditTicketIds)
            {
                if (!verifiedApprovedAppealTicketIds.Contains(ticketId))
                {
                    plan.CandidateTicketIds.Add(ticketId);
                }
            }
        }

        if (plan.MutatedAiEvaluationDetailIds.Count > 0)
        {
            var ids = plan.MutatedAiEvaluationDetailIds.ToList();
            var persistedEvalIds = await context.Set<AiEvaluationDetail>()
                .AsNoTracking()
                .Where(detail => ids.Contains(detail.Id))
                .Select(detail => detail.EvaluationId)
                .ToListAsync(cancellationToken);
            plan.CandidateEvaluationIds.UnionWith(persistedEvalIds);
        }

        if (plan.MutatedAiEvaluationIds.Count > 0)
        {
            plan.CandidateEvaluationIds.UnionWith(plan.MutatedAiEvaluationIds);
        }

        if (plan.MutatedAuditLockCheckIds.Count > 0)
        {
            var ids = plan.MutatedAuditLockCheckIds.ToList();
            var hasLockedAudit = await context.Set<LecturerAudit>()
                .AsNoTracking()
                .AnyAsync(audit => ids.Contains(audit.Id) && audit.IsLocked, cancellationToken);
            if (hasLockedAudit)
            {
                throw CreateLockException(nameof(LecturerAudit));
            }
        }

        if (plan.AcknowledgingLockedTicketIds.Count > 0)
        {
            var ids = plan.AcknowledgingLockedTicketIds.ToList();
            var hasInvalidAcknowledgement = await context.Set<StudentExamTicket>()
                .AsNoTracking()
                .AnyAsync(ticket => ids.Contains(ticket.Id)
                    && ticket.IsLocked
                    && (ticket.StudentAcknowledgementStatus == null
                        || ticket.StudentAcknowledgementStatus.ToUpper() != "PENDING"), cancellationToken);
            if (hasInvalidAcknowledgement)
            {
                throw CreateLockException(nameof(StudentExamTicket));
            }
        }

        if (plan.DeletedOfficialSessionIds.Count > 0)
        {
            var sessionIds = plan.DeletedOfficialSessionIds.ToList();
            var sessionShiftIds = await context.Set<RealExamSessionShift>()
                .AsNoTracking()
                .Where(shift => sessionIds.Contains(shift.SessionId))
                .Select(shift => shift.Id)
                .ToListAsync(cancellationToken);
            if (sessionShiftIds.Count > 0)
            {
                var hasLockedSessionChild = await context.Set<StudentExamTicket>()
                    .AsNoTracking()
                    .AnyAsync(ticket => sessionShiftIds.Contains(ticket.ShiftId) && ticket.IsLocked, cancellationToken);
                if (!hasLockedSessionChild)
                {
                    var sessionTicketIds = await context.Set<StudentExamTicket>()
                        .AsNoTracking()
                        .Where(ticket => sessionShiftIds.Contains(ticket.ShiftId))
                        .Select(ticket => ticket.Id)
                        .ToListAsync(cancellationToken);
                    hasLockedSessionChild = sessionTicketIds.Count > 0 && await context.Set<LecturerAudit>()
                        .AsNoTracking()
                        .AnyAsync(audit => sessionTicketIds.Contains(audit.TicketId) && audit.IsLocked, cancellationToken);
                }

                if (hasLockedSessionChild)
                {
                    throw CreateLockException(nameof(OfficialExamSession));
                }
            }
        }

        if (plan.DeletedOfficialShiftIds.Count > 0)
        {
            var shiftIds = plan.DeletedOfficialShiftIds.ToList();
            var hasLockedShiftChild = await context.Set<StudentExamTicket>()
                .AsNoTracking()
                .AnyAsync(ticket => shiftIds.Contains(ticket.ShiftId) && ticket.IsLocked, cancellationToken);
            if (!hasLockedShiftChild)
            {
                var shiftTicketIds = await context.Set<StudentExamTicket>()
                    .AsNoTracking()
                    .Where(ticket => shiftIds.Contains(ticket.ShiftId))
                    .Select(ticket => ticket.Id)
                    .ToListAsync(cancellationToken);
                hasLockedShiftChild = shiftTicketIds.Count > 0 && await context.Set<LecturerAudit>()
                    .AsNoTracking()
                    .AnyAsync(audit => shiftTicketIds.Contains(audit.TicketId) && audit.IsLocked, cancellationToken);
            }

            if (hasLockedShiftChild)
            {
                throw CreateLockException(nameof(RealExamSessionShift));
            }
        }

        if (plan.DeletedClassIds.Count > 0)
        {
            var classIds = plan.DeletedClassIds.ToList();
            var hasLockedClassChild = await context.Set<InClassExamShift>()
                .AsNoTracking()
                .AnyAsync(shift => classIds.Contains(shift.ClassId) && shift.IsLocked, cancellationToken);
            if (hasLockedClassChild)
            {
                throw CreateLockException(nameof(Class));
            }
        }

        if (plan.CandidateEvaluationIds.Count > 0)
        {
            var ids = plan.CandidateEvaluationIds.ToList();
            var evalSubmissions = await context.Set<AiEvaluation>()
                .AsNoTracking()
                .Where(eval => ids.Contains(eval.Id)
                    && (eval.ExamSubmissionId.HasValue || eval.InClassSubmissionId.HasValue))
                .Select(eval => new { eval.ExamSubmissionId, eval.InClassSubmissionId })
                .ToListAsync(cancellationToken);
            foreach (var item in evalSubmissions)
            {
                if (item.ExamSubmissionId.HasValue)
                {
                    plan.CandidateOfficialSubmissionIds.Add(item.ExamSubmissionId.Value);
                }

                if (item.InClassSubmissionId.HasValue)
                {
                    plan.CandidateInClassSubmissionIds.Add(item.InClassSubmissionId.Value);
                }
            }
        }

        if (plan.MutatedPronunciationAssessmentIds.Count > 0)
        {
            var ids = plan.MutatedPronunciationAssessmentIds.ToList();
            var pronunciationSubIds = await context.Set<PronunciationAssessment>()
                .AsNoTracking()
                .Where(pa => ids.Contains(pa.Id))
                .Select(pa => pa.ExamSubmissionId)
                .ToListAsync(cancellationToken);
            plan.CandidateOfficialSubmissionIds.UnionWith(pronunciationSubIds);
        }

        if (plan.MutatedOfficialSubmissionIds.Count > 0)
        {
            plan.CandidateOfficialSubmissionIds.UnionWith(plan.MutatedOfficialSubmissionIds);
        }

        if (plan.CandidateOfficialSubmissionIds.Count > 0)
        {
            var ids = plan.CandidateOfficialSubmissionIds.ToList();
            var submissionTicketIds = await context.Set<ExamQuestionSubmission>()
                .AsNoTracking()
                .Where(sub => ids.Contains(sub.Id))
                .Select(sub => sub.TicketId)
                .ToListAsync(cancellationToken);
            plan.CandidateTicketIds.UnionWith(submissionTicketIds);
        }

        if (plan.MutatedTicketSectionStateIds.Count > 0)
        {
            var ids = plan.MutatedTicketSectionStateIds.ToList();
            var sectionTicketIds = await context.Set<TicketSectionState>()
                .AsNoTracking()
                .Where(state => ids.Contains(state.Id))
                .Select(state => state.TicketId)
                .ToListAsync(cancellationToken);
            plan.CandidateTicketIds.UnionWith(sectionTicketIds);
        }

        if (plan.MutatedTicketSlotStateIds.Count > 0)
        {
            var ids = plan.MutatedTicketSlotStateIds.ToList();
            var slotTicketIds = await context.Set<TicketSlotState>()
                .AsNoTracking()
                .Where(state => ids.Contains(state.Id))
                .Select(state => state.TicketId)
                .ToListAsync(cancellationToken);
            plan.CandidateTicketIds.UnionWith(slotTicketIds);
        }

        if (plan.MutatedAntiCheatLogIds.Count > 0)
        {
            var ids = plan.MutatedAntiCheatLogIds.ToList();
            var antiCheatTicketIds = await context.Set<ExamAntiCheatLog>()
                .AsNoTracking()
                .Where(log => ids.Contains(log.Id))
                .Select(log => log.TicketId)
                .ToListAsync(cancellationToken);
            plan.CandidateTicketIds.UnionWith(antiCheatTicketIds);
        }

        if (plan.MutatedRecoveryIncidentIds.Count > 0)
        {
            var ids = plan.MutatedRecoveryIncidentIds.ToList();
            var incidentTicketIds = await context.Set<ExamRecoveryIncident>()
                .AsNoTracking()
                .Where(incident => ids.Contains(incident.Id))
                .Select(incident => incident.TicketId)
                .ToListAsync(cancellationToken);
            plan.CandidateTicketIds.UnionWith(incidentTicketIds);
        }

        if (plan.CandidateTicketIds.Count > 0)
        {
            var ticketIds = plan.CandidateTicketIds.ToList();
            var hasLockedTicket = await context.Set<StudentExamTicket>()
                .AsNoTracking()
                .AnyAsync(ticket => ticketIds.Contains(ticket.Id) && ticket.IsLocked, cancellationToken);

            if (hasLockedTicket)
            {
                throw CreateLockException("official exam grade aggregate");
            }
        }

        if (plan.MutatedInClassSubmissionIds.Count > 0)
        {
            plan.CandidateInClassSubmissionIds.UnionWith(plan.MutatedInClassSubmissionIds);
        }

        var hasInClassShiftCheck = plan.CandidateInClassShiftIds.Count > 0;
        var hasInClassSubCheck = plan.CandidateInClassSubmissionIds.Count > 0;
        var hasInClassPartCheck = plan.MutatedInClassParticipantIds.Count > 0;
        if (hasInClassShiftCheck || hasInClassSubCheck || hasInClassPartCheck)
        {
            var shiftIds = hasInClassShiftCheck ? plan.CandidateInClassShiftIds.ToList() : new List<Guid>();
            var subIds = hasInClassSubCheck ? plan.CandidateInClassSubmissionIds.ToList() : new List<Guid>();
            var partIds = hasInClassPartCheck ? plan.MutatedInClassParticipantIds.ToList() : new List<Guid>();

            var hasLockedInClassShift = await context.Set<InClassExamShift>()
                .AsNoTracking()
                .AnyAsync(shift => shift.IsLocked && (
                    (hasInClassShiftCheck && shiftIds.Contains(shift.Id))
                    || (hasInClassSubCheck && context.Set<InClassExamSubmission>().Any(sub => subIds.Contains(sub.Id) && sub.ShiftId == shift.Id))
                    || (hasInClassPartCheck && context.Set<InClassShiftParticipant>().Any(part => partIds.Contains(part.Id) && part.ShiftId == shift.Id))),
                    cancellationToken);

            if (hasLockedInClassShift)
            {
                throw CreateLockException("in-class exam grade aggregate");
            }
        }
    }

    private static (List<VerifiedApprovedAppeal> VerifiedAppeals, HashSet<Guid> VerifiedTicketIds) VerifyApprovedAppeals(
        IReadOnlyList<ApprovedAppealCheck> checks,
        IReadOnlyList<PersistedAppealSnapshot> persistedAppeals)
    {
        var persistedById = persistedAppeals.ToDictionary(a => a.Id);
        var verified = new List<VerifiedApprovedAppeal>();
        var verifiedTicketIds = new HashSet<Guid>();

        foreach (var check in checks)
        {
            if (check.AppealId == Guid.Empty || !persistedById.TryGetValue(check.AppealId, out var dbAppeal))
            {
                continue;
            }

            if (dbAppeal.TicketId != check.TicketId
                || dbAppeal.SubmissionId != check.SubmissionId
                || dbAppeal.TargetQuestionId != check.TargetQuestionId
                || dbAppeal.TargetItemId != check.TargetItemId)
            {
                continue;
            }

            if (check.IsDirectLecturerApproval)
            {
                if (string.Equals(dbAppeal.Status, AppealStatus.AssignedToLecturer, StringComparison.OrdinalIgnoreCase)
                    && dbAppeal.AssignedTo.HasValue
                    && dbAppeal.AssignedTo.Value != Guid.Empty
                    && dbAppeal.AssignedTo == check.AssignedTo
                    && check.ProposedScore is >= 0m and <= 10m)
                {
                    verified.Add(new VerifiedApprovedAppeal(
                        dbAppeal.Id,
                        dbAppeal.TicketId,
                        dbAppeal.SubmissionId,
                        dbAppeal.TargetQuestionId,
                        check.ProposedScore, check.Answers));
                    verifiedTicketIds.Add(dbAppeal.TicketId);
                }
            }
            else if (string.Equals(dbAppeal.Status, AppealStatus.RegradedByLecturer, StringComparison.OrdinalIgnoreCase)
                && dbAppeal.ProposedScore.HasValue
                && dbAppeal.ProposedScore.Value == check.ProposedScore)
            {
                verified.Add(new VerifiedApprovedAppeal(
                    dbAppeal.Id,
                    dbAppeal.TicketId,
                    dbAppeal.SubmissionId,
                    dbAppeal.TargetQuestionId,
                    dbAppeal.ProposedScore.Value));
                verifiedTicketIds.Add(dbAppeal.TicketId);
            }
        }

        return (verified, verifiedTicketIds);
    }

    private static bool HasVerifiedApprovedAppealForAudit(
        IReadOnlyList<VerifiedApprovedAppeal> verifiedAppeals,
        Guid ticketId,
        decimal auditedScore) =>
        auditedScore is >= 0m and <= 10m
        && verifiedAppeals.Any(appeal =>
            appeal.TicketId == ticketId
            && (appeal.SubmissionId.HasValue || appeal.TargetQuestionId.HasValue || appeal.ApprovedScore == auditedScore));

    private static void EvaluateWhitelistedAddedAuditsAndDetails(
        AggregateLockPlan plan,
        IReadOnlyList<VerifiedApprovedAppeal> verifiedAppeals,
        HashSet<Guid> verifiedApprovedAppealTicketIds)
    {
        foreach (var addedAudit in plan.AppealWhitelistedAddedAudits)
        {
            if (!HasVerifiedApprovedAppealForAudit(verifiedAppeals, addedAudit.TicketId, addedAudit.AuditedScore))
            {
                plan.CandidateTicketIds.Add(addedAudit.TicketId);
            }
        }

        foreach (var ticketId in plan.AppealAwareAddedDetailTicketIds)
        {
            if (!verifiedApprovedAppealTicketIds.Contains(ticketId))
            {
                plan.CandidateTicketIds.Add(ticketId);
            }
        }
    }

    private static void EvaluateWhitelistedModifiedAudits(
        AggregateLockPlan plan,
        IReadOnlyList<PersistedAuditSnapshot> persistedAudits,
        IReadOnlyList<VerifiedApprovedAppeal> verifiedAppeals)
    {
        var dbAuditsById = persistedAudits.ToDictionary(a => a.Id);
        foreach (var item in plan.WhitelistedModifiedAudits)
        {
            if (item.AuditId == Guid.Empty || !dbAuditsById.TryGetValue(item.AuditId, out var dbAudit))
            {
                plan.CandidateTicketIds.Add(item.ClaimedTicketId);
                continue;
            }

            var ticketMatches = dbAudit.TicketId == item.ClaimedTicketId;
            var validPublishLock = ticketMatches
                && item.IsPublishLock
                && plan.PublishingLockedTicketIds.Contains(dbAudit.TicketId);
            var validAppealUpdate = ticketMatches
                && item.IsAppealUpdate
                && HasVerifiedApprovedAppealForAudit(verifiedAppeals, dbAudit.TicketId, item.AuditedScore);

            if (!validPublishLock && !validAppealUpdate)
            {
                if (dbAudit.IsLocked)
                {
                    throw CreateLockException(nameof(LecturerAudit));
                }

                plan.CandidateTicketIds.Add(dbAudit.TicketId);
                plan.CandidateTicketIds.Add(item.ClaimedTicketId);
            }
        }
    }

    private static bool TryExtractTicketIdFromRecordingKey(string? objectKey, out Guid ticketId)
    {
        ticketId = Guid.Empty;
        const string prefix = "official-exams/";
        if (string.IsNullOrEmpty(objectKey) || !objectKey.StartsWith(prefix, StringComparison.Ordinal))
        {
            return false;
        }

        var segments = objectKey.Split('/');
        return segments.Length >= 4
            && Guid.TryParse(segments[1], out _)
            && Guid.TryParse(segments[2], out ticketId)
            && ticketId != Guid.Empty;
    }

    private static List<Guid> CollectSubmissionVerificationIds(
        IReadOnlyList<WhitelistedSubmissionCheck> checks,
        IReadOnlyList<VerifiedApprovedAppeal> verifiedAppeals)
    {
        var ids = new HashSet<Guid>();
        foreach (var item in checks)
        {
            if (item.SubmissionId != Guid.Empty)
            {
                ids.Add(item.SubmissionId);
            }
        }

        foreach (var appeal in verifiedAppeals)
        {
            if (appeal.SubmissionId.HasValue && appeal.SubmissionId.Value != Guid.Empty)
            {
                ids.Add(appeal.SubmissionId.Value);
            }
        }

        return ids.ToList();
    }

    private static void EvaluateWhitelistedModifiedSubmissions(
        AggregateLockPlan plan,
        IReadOnlyList<PersistedSubmissionSnapshot> persistedSubmissions,
        IReadOnlyList<VerifiedApprovedAppeal> verifiedAppeals)
    {
        var dbSubsById = persistedSubmissions.ToDictionary(s => s.Id);
        foreach (var item in plan.WhitelistedModifiedSubmissions)
        {
            if (item.SubmissionId == Guid.Empty || !dbSubsById.TryGetValue(item.SubmissionId, out var dbSub))
            {
                plan.CandidateTicketIds.Add(item.ClaimedTicketId);
                continue;
            }

            var authorized = false;
            if (dbSub.TicketId == item.ClaimedTicketId)
            {
                if (item.IsPublishSync
                    && plan.PublishingLockedTicketIds.Contains(dbSub.TicketId)
                    && dbSub.FinalScore is null
                    && dbSub.AiScore.HasValue
                    && item.FinalScore == dbSub.AiScore.Value)
                {
                    authorized = true;
                }

                if (!authorized && item.IsAppealUpdate)
                {
                    foreach (var appeal in verifiedAppeals)
                    {
                        if (appeal.TicketId != dbSub.TicketId)
                        {
                            continue;
                        }

                        var isWholeTicketUpdate = !appeal.SubmissionId.HasValue && !appeal.TargetQuestionId.HasValue
                            && (appeal.Answers is { Length: > 0 }
                                ? appeal.Answers.Any(r => r.ExamQuestionId == dbSub.ExamQuestionId
                                    && r.QuestionItemId == dbSub.QuestionItemId && r.SubmissionIds.Contains(dbSub.Id)
                                    && r.Score == item.FinalScore && r.Score is >= 0 and <= 10)
                                : !item.HasGradingStatusChange && appeal.ApprovedScore == item.FinalScore);
                        var isDirectTargetUpdate = appeal.SubmissionId == dbSub.Id
                            && appeal.ApprovedScore == item.FinalScore;
                        var isSiblingBackfill = appeal.SubmissionId.HasValue
                            && appeal.SubmissionId != dbSub.Id
                            && !item.HasGradingStatusChange
                            && item.HasFinalScoreChange
                            && dbSub.FinalScore is null
                            && dbSub.AiScore.HasValue
                            && item.FinalScore == dbSub.AiScore.Value;
                        var isChildFollowUpSync = appeal.SubmissionId.HasValue
                            && appeal.SubmissionId != dbSub.Id
                            && dbSub.IsFollowUp
                            && !string.Equals(dbSub.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                            && appeal.ApprovedScore == item.FinalScore
                            && dbSubsById.TryGetValue(appeal.SubmissionId.Value, out var targetMain)
                            && !targetMain.IsFollowUp
                            && targetMain.TicketId == dbSub.TicketId
                            && targetMain.ExamQuestionId == dbSub.ExamQuestionId
                            && targetMain.QuestionItemId == dbSub.QuestionItemId;

                        if (isWholeTicketUpdate || isDirectTargetUpdate || isSiblingBackfill || isChildFollowUpSync)
                        {
                            authorized = true;
                            break;
                        }
                    }
                }
            }

            if (!authorized)
            {
                plan.CandidateTicketIds.Add(dbSub.TicketId);
                plan.CandidateTicketIds.Add(item.ClaimedTicketId);
            }
        }
    }

    private static List<string> GetModifiedPropertyNames(EntityEntry entry) =>
        entry.Properties
            .Where(property => property.IsModified)
            .Select(property => property.Metadata.Name)
            .ToList();

    private static bool IsAddedModifiedOrDeleted<TEntity>(EntityEntry<TEntity> entry)
        where TEntity : class =>
        entry.State is EntityState.Added or EntityState.Modified or EntityState.Deleted;

    private static bool IsAuthorizedPublishGradeSubmissionSync(
        EntityEntry<ExamQuestionSubmission> submissionEntry,
        HashSet<Guid> publishingLockedTicketIds)
    {
        if (submissionEntry.State != EntityState.Modified
            || !publishingLockedTicketIds.Contains(submissionEntry.Entity.TicketId))
        {
            return false;
        }

        var modifiedProperties = GetModifiedPropertyNames(submissionEntry);
        return modifiedProperties.Count == 1
            && modifiedProperties[0] == nameof(ExamQuestionSubmission.FinalScore)
            && submissionEntry.Property(nameof(ExamQuestionSubmission.FinalScore)).OriginalValue is null
            && submissionEntry.Entity.AiScore.HasValue
            && submissionEntry.Entity.FinalScore == submissionEntry.Entity.AiScore;
    }

    private static bool IsAuthorizedAppealSubmissionUpdate(
        DbContext context,
        EntityEntry<ExamQuestionSubmission> submissionEntry,
        out bool hasFinalScoreChange,
        out bool hasGradingStatusChange)
    {
        hasFinalScoreChange = false;
        hasGradingStatusChange = false;

        if (submissionEntry.State != EntityState.Modified)
        {
            return false;
        }

        var modifiedProperties = GetModifiedPropertyNames(submissionEntry);
        if (modifiedProperties.Count == 0
            || !submissionEntry.Entity.FinalScore.HasValue)
        {
            return false;
        }

        foreach (var propertyName in modifiedProperties)
        {
            if (propertyName == nameof(ExamQuestionSubmission.FinalScore))
            {
                hasFinalScoreChange = true;
            }
            else if (propertyName == nameof(ExamQuestionSubmission.GradingStatus))
            {
                if (!string.Equals(submissionEntry.Entity.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }

                hasGradingStatusChange = true;
            }
            else
            {
                return false;
            }
        }

        var localHasFinalScoreChange = hasFinalScoreChange;
        var localHasGradingStatusChange = hasGradingStatusChange;
        var finalScoreValue = submissionEntry.Entity.FinalScore.Value;

        return context.ChangeTracker.Entries<AppealRequest>().Any(appealEntry =>
            IsAuthorizedApprovedAppealTransition(appealEntry)
            && appealEntry.Entity.TicketId == submissionEntry.Entity.TicketId
            && ((!appealEntry.Entity.SubmissionId.HasValue && !appealEntry.Entity.TargetQuestionId.HasValue
                    && (appealEntry.Entity.AnswerScoresJson == null
                        ? !localHasGradingStatusChange && appealEntry.Entity.ProposedScore == finalScoreValue
                        : appealEntry.Entity.ReadAnswerScores().Any(r => r.SubmissionIds.Contains(submissionEntry.Entity.Id)
                            && r.Score == finalScoreValue)))
                || (appealEntry.Entity.SubmissionId == submissionEntry.Entity.Id
                    && appealEntry.Entity.ProposedScore == finalScoreValue)
                || (appealEntry.Entity.SubmissionId.HasValue
                    && appealEntry.Entity.SubmissionId != submissionEntry.Entity.Id
                    && submissionEntry.Entity.IsFollowUp
                    && appealEntry.Entity.ProposedScore == finalScoreValue)
                || (appealEntry.Entity.SubmissionId.HasValue
                    && appealEntry.Entity.SubmissionId != submissionEntry.Entity.Id
                    && !localHasGradingStatusChange
                    && localHasFinalScoreChange
                    && submissionEntry.Property(nameof(ExamQuestionSubmission.FinalScore)).OriginalValue == null
                    && finalScoreValue == submissionEntry.Entity.AiScore)));
    }

    private static OneWayLockException CreateLockException(string entityName) =>
        new($"Không thể sửa hoặc xóa {entityName} vì điểm thi đã được khóa một chiều.");

    private sealed record ApprovedAppealCheck(
        Guid AppealId,
        Guid TicketId,
        Guid? SubmissionId,
        Guid? TargetQuestionId,
        Guid? TargetItemId,
        decimal ProposedScore,
        bool IsDirectLecturerApproval,
        Guid? AssignedTo, ReviewedAnswer[] Answers);
    private sealed record AddedAuditAppealCheck(Guid TicketId, decimal AuditedScore);
    private sealed record WhitelistedAuditCheck(Guid AuditId, Guid ClaimedTicketId, decimal AuditedScore, bool IsPublishLock, bool IsAppealUpdate);
    private sealed record WhitelistedSubmissionCheck(
        Guid SubmissionId,
        Guid ClaimedTicketId,
        decimal FinalScore,
        bool IsPublishSync,
        bool IsAppealUpdate,
        bool HasFinalScoreChange,
        bool HasGradingStatusChange);
    private sealed record PersistedAppealSnapshot(
        Guid Id,
        Guid TicketId,
        Guid? SubmissionId,
        Guid? TargetQuestionId,
        Guid? TargetItemId,
        string Status,
        decimal? ProposedScore,
        Guid? AssignedTo);
    private sealed record VerifiedApprovedAppeal(
        Guid Id,
        Guid TicketId,
        Guid? SubmissionId,
        Guid? TargetQuestionId,
        decimal ApprovedScore, ReviewedAnswer[]? Answers = null);
    private sealed record PersistedAuditSnapshot(Guid Id, Guid TicketId, bool IsLocked);
    private sealed record PersistedSubmissionSnapshot(
        Guid Id,
        Guid TicketId,
        Guid ExamQuestionId,
        Guid? QuestionItemId,
        bool IsFollowUp,
        decimal? AiScore,
        decimal? FinalScore,
        string GradingStatus);

    private sealed class AggregateLockPlan
    {
        public List<ApprovedAppealCheck> ApprovedAppealChecks { get; } = [];
        public List<AddedAuditAppealCheck> AppealWhitelistedAddedAudits { get; } = [];
        public List<WhitelistedAuditCheck> WhitelistedModifiedAudits { get; } = [];
        public List<WhitelistedSubmissionCheck> WhitelistedModifiedSubmissions { get; } = [];
        public HashSet<Guid> AppealAwareAddedDetailTicketIds { get; } = [];
        public HashSet<Guid> PublishingLockedTicketIds { get; } = [];
        public HashSet<Guid> AcknowledgingLockedTicketIds { get; } = [];
        public HashSet<Guid> DeletedOfficialSessionIds { get; } = [];
        public HashSet<Guid> DeletedOfficialShiftIds { get; } = [];
        public HashSet<Guid> DeletedClassIds { get; } = [];
        public HashSet<Guid> CandidateTicketIds { get; } = [];
        public HashSet<Guid> MutatedAuditIds { get; } = [];
        public HashSet<Guid> MutatedAuditLockCheckIds { get; } = [];
        public HashSet<Guid> CandidateAuditIds { get; } = [];
        public HashSet<Guid> AppealAwareAuditIds { get; } = [];
        public HashSet<Guid> MutatedAuditDetailIds { get; } = [];
        public HashSet<Guid> AppealAwareMutatedAuditDetailIds { get; } = [];
        public HashSet<Guid> CandidateOfficialSubmissionIds { get; } = [];
        public HashSet<Guid> MutatedOfficialSubmissionIds { get; } = [];
        public HashSet<Guid> MutatedPronunciationAssessmentIds { get; } = [];
        public HashSet<Guid> MutatedTicketSectionStateIds { get; } = [];
        public HashSet<Guid> MutatedTicketSlotStateIds { get; } = [];
        public HashSet<Guid> MutatedAntiCheatLogIds { get; } = [];
        public HashSet<Guid> MutatedRecoveryIncidentIds { get; } = [];
        public HashSet<Guid> CandidateEvaluationIds { get; } = [];
        public HashSet<Guid> MutatedAiEvaluationIds { get; } = [];
        public HashSet<Guid> MutatedAiEvaluationDetailIds { get; } = [];
        public HashSet<Guid> CandidateInClassSubmissionIds { get; } = [];
        public HashSet<Guid> CandidateInClassShiftIds { get; } = [];
        public HashSet<Guid> MutatedInClassSubmissionIds { get; } = [];
        public HashSet<Guid> MutatedInClassParticipantIds { get; } = [];
    }
}
