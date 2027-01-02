using System;
using System.Collections.Generic;
using System.Linq;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Tính toán giai đoạn vận hành đợt thi chính thức (OperationalStage) và chỉ số quá hạn SLA (&gt;= 48 giờ)
/// cho đợt thi, phòng/ca thi và đơn phúc khảo (KT-11 &amp; KT-16).
/// </summary>
public static class OfficialExamOperationalStageHelper
{
    public const double DefaultSlaThresholdHours = 48.0;

    public const string StageCancelled = "CANCELLED";
    public const string StageConcluded = "CONCLUDED";
    public const string StagePreparing = "PREPARING";
    public const string StageReady = "READY";
    public const string StageInProgress = "IN_PROGRESS";
    public const string StageAwaitingAudit = "AWAITING_AUDIT";
    public const string StageAwaitingPublish = "AWAITING_PUBLISH";

    public sealed record SessionShiftStageItem(
        string Status,
        DateTime StartTime,
        DateTime EndTime,
        DateTime? ExtendedEndTime,
        DateTime? GradingFinalizedAt,
        bool IsExamPublished,
        bool IsGradesPublished,
        int AssignedTicketsCount);

    public static bool IsShiftEnded(SessionShiftStageItem shift, DateTime nowUtc)
    {
        if (string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        var effectiveEnd = ResolveEffectiveEnd(shift.EndTime, shift.ExtendedEndTime);
        if (effectiveEnd == default)
        {
            return false;
        }

        var now = NormalizeUtc(nowUtc);
        return now >= NormalizeUtc(effectiveEnd).Add(ExamShiftWindow.SubmissionGracePeriod);
    }

    public static string ResolveOperationalStage(
        string? sessionStatus,
        int candidateCount,
        int allocatedCandidateCount,
        string? preparationStatus,
        int handedOverSetCount,
        int? requiredSetCount,
        IReadOnlyCollection<SessionShiftStageItem> activeShifts,
        DateTime nowUtc)
    {
        if (string.Equals(sessionStatus, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return StageCancelled;
        }

        if (string.Equals(sessionStatus, "concluded", StringComparison.OrdinalIgnoreCase)
            || (activeShifts.Count > 0 && activeShifts.All(sh => sh.IsGradesPublished)))
        {
            return StageConcluded;
        }

        if (activeShifts.Count == 0)
        {
            return StagePreparing;
        }

        var now = NormalizeUtc(nowUtc);

        if (activeShifts.All(sh => IsShiftEnded(sh, now)))
        {
            var hasShiftAwaitingAudit = activeShifts.Any(sh =>
                !sh.GradingFinalizedAt.HasValue && !sh.IsGradesPublished);

            return hasShiftAwaitingAudit ? StageAwaitingAudit : StageAwaitingPublish;
        }

        var anyInProgressOrStarted = activeShifts.Any(sh =>
            string.Equals(sh.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
            || (sh.StartTime != default && NormalizeUtc(sh.StartTime) <= now && !IsShiftEnded(sh, now)));

        if (anyInProgressOrStarted || activeShifts.Any(sh => IsShiftEnded(sh, now)))
        {
            return StageInProgress;
        }

        var isPaperReady = string.Equals(preparationStatus, "HANDED_OVER", StringComparison.OrdinalIgnoreCase)
            || (preparationStatus is null && handedOverSetCount >= Math.Max(1, requiredSetCount ?? 1))
            || activeShifts.All(sh => sh.IsExamPublished);

        var isReady = candidateCount > 0
            && allocatedCandidateCount >= candidateCount
            && activeShifts.All(sh => sh.AssignedTicketsCount > 0)
            && isPaperReady;

        return isReady ? StageReady : StagePreparing;
    }

    public static (double? PendingHours, bool IsOverdueSla) ComputeShiftPendingSla(
        string? shiftStatus,
        bool isGradesPublished,
        DateTime endTime,
        DateTime? extendedEndTime,
        DateTime nowUtc)
    {
        if (string.Equals(shiftStatus, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase)
            || isGradesPublished)
        {
            return (null, false);
        }

        var rawEnd = ResolveEffectiveEnd(endTime, extendedEndTime);
        if (rawEnd == default)
        {
            return (null, false);
        }

        var effectiveEndUtc = NormalizeUtc(rawEnd);
        var now = NormalizeUtc(nowUtc);
        if (now <= effectiveEndUtc)
        {
            return (null, false);
        }

        var rawHours = (now - effectiveEndUtc).TotalHours;
        var pendingHours = Math.Round(rawHours, 1, MidpointRounding.AwayFromZero);
        return (pendingHours, rawHours >= DefaultSlaThresholdHours);
    }

    public static (double? PendingHours, bool IsOverdueSla) ComputeSessionPendingSla(
        string? sessionStatus,
        IReadOnlyCollection<SessionShiftStageItem> activeShifts,
        DateTime nowUtc)
    {
        if (string.Equals(sessionStatus, "cancelled", StringComparison.OrdinalIgnoreCase)
            || string.Equals(sessionStatus, "concluded", StringComparison.OrdinalIgnoreCase)
            || activeShifts.Count == 0)
        {
            return (null, false);
        }

        var now = NormalizeUtc(nowUtc);
        double? maxRawHours = null;

        foreach (var sh in activeShifts)
        {
            if (string.Equals(sh.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase)
                || sh.IsGradesPublished)
            {
                continue;
            }

            var rawEnd = ResolveEffectiveEnd(sh.EndTime, sh.ExtendedEndTime);
            if (rawEnd == default)
            {
                continue;
            }

            var effectiveEndUtc = NormalizeUtc(rawEnd);
            if (now <= effectiveEndUtc)
            {
                continue;
            }

            var rawHours = (now - effectiveEndUtc).TotalHours;
            if (!maxRawHours.HasValue || rawHours > maxRawHours.Value)
            {
                maxRawHours = rawHours;
            }
        }

        if (!maxRawHours.HasValue)
        {
            return (null, false);
        }

        return (
            Math.Round(maxRawHours.Value, 1, MidpointRounding.AwayFromZero),
            maxRawHours.Value >= DefaultSlaThresholdHours);
    }

    public static (double? PendingHours, bool IsOverdueSla) ComputeAppealPendingSla(
        string? status,
        DateTime createdAt,
        DateTime updatedAt,
        DateTime? resolvedAt,
        DateTime nowUtc)
    {
        if (resolvedAt.HasValue
            || string.IsNullOrWhiteSpace(status)
            || string.Equals(status, AppealStatus.Approved, StringComparison.OrdinalIgnoreCase)
            || string.Equals(status, AppealStatus.Rejected, StringComparison.OrdinalIgnoreCase)
            || string.Equals(status, AppealStatus.Cancelled, StringComparison.OrdinalIgnoreCase))
        {
            return (null, false);
        }

        var createdUtc = NormalizeUtc(createdAt);
        var updatedUtc = updatedAt == default ? createdUtc : NormalizeUtc(updatedAt);
        var anchorUtc = string.Equals(status, AppealStatus.SubmittedToExamOffice, StringComparison.OrdinalIgnoreCase)
            ? createdUtc
            : (updatedUtc > createdUtc ? updatedUtc : createdUtc);

        var now = NormalizeUtc(nowUtc);
        var rawHours = (now - anchorUtc).TotalHours;
        var pendingHours = Math.Round(Math.Max(0.0, rawHours), 1, MidpointRounding.AwayFromZero);
        return (pendingHours, rawHours >= DefaultSlaThresholdHours);
    }

    private static DateTime ResolveEffectiveEnd(DateTime endTime, DateTime? extendedEndTime)
    {
        if (!extendedEndTime.HasValue || extendedEndTime.Value == default)
        {
            return endTime;
        }

        if (endTime == default)
        {
            return extendedEndTime.Value;
        }

        return NormalizeUtc(extendedEndTime.Value) > NormalizeUtc(endTime)
            ? extendedEndTime.Value
            : endTime;
    }

    private static DateTime NormalizeUtc(DateTime value) =>
        value.Kind switch
        {
            DateTimeKind.Utc => value,
            DateTimeKind.Local => value.ToUniversalTime(),
            _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
        };
}
