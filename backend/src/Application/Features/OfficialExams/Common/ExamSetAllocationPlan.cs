using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// One snapshot per session and operation. Reserve also records pending assignments so a
/// batch cannot spend the same paper in two time slots before SaveChanges.
/// </summary>
internal sealed class ExamSetAllocationPlan
{
    private readonly record struct Slot(DateTime Start, DateTime End);
    private readonly Dictionary<Guid, Slot> _slots;
    private readonly List<OfficialExamSessionSet> _sets;
    private readonly HashSet<Guid> _exposedExamSetIds;
    private readonly Dictionary<Guid, Slot> _owner = new();
    private readonly Dictionary<Guid, HashSet<Guid>> _byRoom = new();
    private readonly Dictionary<Slot, Guid> _shared = new();
    private readonly bool _legacy;
    public bool Shared { get; }
    public bool IsValid { get; private set; } = true;
    public const string InvalidDistribution = "CONFLICT: Bộ đề đã cấp không hợp lệ hoặc trùng giữa các ca thi. Vui lòng kiểm tra lại phân phối đề.";
    public const string ExposedPaperAssigned = "CONFLICT: EXPOSED_EXAM_SET_ASSIGNED: Phòng thi đang chứa bộ đề đã bị lộ từ một ca sự cố hệ thống trước đó. Vui lòng phát lại bộ đề mới trước khi mở đề.";

    public bool HasExposedAssignment(Guid room) =>
        _exposedExamSetIds.Count > 0
        && _byRoom.TryGetValue(room, out var used)
        && used.Overlaps(_exposedExamSetIds);

    private ExamSetAllocationPlan(
        string mode,
        Dictionary<Guid, Slot> slots,
        List<OfficialExamSessionSet> sets,
        HashSet<Guid> exposedExamSetIds)
    {
        Shared = mode == ExamDistributionModes.SharedPerShift;
        _legacy = mode == ExamDistributionModes.Legacy;
        _slots = slots;
        _sets = sets.DistinctBy(s => s.ExamSetId).ToList();
        _exposedExamSetIds = exposedExamSetIds;
    }

    public static async Task<string?> CheckDemandAsync(IApplicationDbContext db, Guid sessionId,
        string mode, int? required, IReadOnlyDictionary<Guid, int> changes, CancellationToken ct)
    {
        if (!required.HasValue || mode == ExamDistributionModes.Legacy)
            return null;

        var rooms = await ExamPaperRules.ActiveRooms(db, [sessionId]).ToListAsync(ct);
        for (var i = 0; i < rooms.Count; i++)
        {
            var room = rooms[i];
            if (changes.TryGetValue(room.ShiftId, out var delta))
                rooms[i] = room with { Assigned = Math.Max(0, room.Assigned + delta) };
        }
        var minimum = ExamPaperRules.SetDemand(mode, rooms, 0).Minimum;
        return minimum > required.Value
            ? $"UNPROCESSABLE: Phân bổ này cần ít nhất {minimum} bộ đề, vượt yêu cầu {required.Value} bộ đề."
            : null;
    }

    public static async Task<ExamSetAllocationPlan> LoadAsync(
        IApplicationDbContext db,
        Guid sessionId,
        CancellationToken ct,
        Guid? excludeTicketId = null)
    {
        var mode = await db.OfficialExamSessions.AsNoTracking().Where(s => s.Id == sessionId)
            .Select(s => s.ExamDistributionMode).SingleAsync(ct);
        var slots = await db.RealExamSessionShifts.AsNoTracking()
            .Where(s => s.SessionId == sessionId && s.Status != "cancelled")
            .Select(s => new { s.Id, Start = s.OriginalStartTime ?? s.StartTime, End = s.OriginalEndTime ?? s.EndTime })
            .ToDictionaryAsync(s => s.Id, s => new Slot(s.Start, s.End), ct);
        var sets = await OfficialExamHandedOverSetResolver.GetActiveSessionSetsAsync(db, sessionId, ct);
        var exposedRaw = await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == "official_exam_sessions"
                && a.EntityId == sessionId
                && a.Action == Commands.UpdateExamShiftStatus.UpdateExamShiftStatusCommandHandler.ExposedExamSetAuditAction)
            .Select(a => a.NewValues)
            .ToListAsync(ct);
        var exposedExamSetIds = new HashSet<Guid>();
        foreach (var raw in exposedRaw)
        {
            if (Guid.TryParse(raw, out var parsedId) && parsedId != Guid.Empty)
            {
                exposedExamSetIds.Add(parsedId);
            }
        }

        var plan = new ExamSetAllocationPlan(mode, slots, sets, exposedExamSetIds);
        var rooms = slots.Keys.ToArray();
        var assignmentsQuery = db.StudentExamTickets.AsNoTracking()
            .Where(t => rooms.Contains(t.ShiftId) && t.SessionSetId.HasValue);
        if (excludeTicketId.HasValue && excludeTicketId.Value != Guid.Empty)
        {
            var excludedId = excludeTicketId.Value;
            assignmentsQuery = assignmentsQuery.Where(t => t.Id != excludedId);
        }

        var assignments = await assignmentsQuery
            .Select(t => new { t.ShiftId, SetId = t.SessionSetId!.Value })
            .ToListAsync(ct);
        var byId = sets.ToDictionary(s => s.Id);
        foreach (var assignment in assignments)
        {
            if (!byId.TryGetValue(assignment.SetId, out var set))
            {
                plan.IsValid = false;
                continue;
            }
            plan.Track(assignment.ShiftId, set.ExamSetId);
        }
        return plan;
    }

    private void Track(Guid room, Guid paper)
    {
        var slot = _slots[room];
        if (!_byRoom.TryGetValue(room, out var used))
            _byRoom[room] = used = new HashSet<Guid>();
        if (!used.Add(paper) && !Shared)
            IsValid = false;
        if (_legacy)
            return;
        if (!_owner.TryAdd(paper, slot) && _owner[paper] != slot)
            IsValid = false;
        if (Shared && !_shared.TryAdd(slot, paper) && _shared[slot] != paper)
            IsValid = false;
    }

    public List<OfficialExamSessionSet> Reserve(Guid room, int count,
        IOfficialExamRandomGenerator? shuffle = null, Guid? preferredSet = null, Guid? excludedExamSetId = null)
    {
        var result = new List<OfficialExamSessionSet>();
        if (count <= 0 || !IsValid || !_slots.TryGetValue(room, out var slot))
            return result;

        var hasExcluded = excludedExamSetId.HasValue && excludedExamSetId.Value != Guid.Empty;

        if (Shared)
        {
            OfficialExamSessionSet chosen;
            if (_shared.TryGetValue(slot, out var existing))
            {
                if ((hasExcluded && existing == excludedExamSetId!.Value)
                    || _exposedExamSetIds.Contains(existing))
                    return result;
                chosen = _sets.Single(s => s.ExamSetId == existing);
            }
            else
            {
                var free = _sets.Where(s =>
                    !_owner.ContainsKey(s.ExamSetId)
                    && !_exposedExamSetIds.Contains(s.ExamSetId)
                    && (!hasExcluded || s.ExamSetId != excludedExamSetId!.Value)).ToList();
                if (free.Count == 0)
                    return result;
                chosen = free[(shuffle ?? CryptoOfficialExamRandomGenerator.Instance).NextInt32(free.Count)];
            }
            Track(room, chosen.ExamSetId);
            return Enumerable.Repeat(chosen, count).ToList();
        }

        // Reuse this slot's pool across rooms before consuming a spare paper.
        var fresh = new List<OfficialExamSessionSet>();
        foreach (var set in _sets)
        {
            if (_exposedExamSetIds.Contains(set.ExamSetId))
                continue;
            if (hasExcluded && set.ExamSetId == excludedExamSetId!.Value)
                continue;
            if (_byRoom.TryGetValue(room, out var used) && used.Contains(set.ExamSetId))
                continue;
            if (!_owner.TryGetValue(set.ExamSetId, out var owner))
                fresh.Add(set);
            else if (owner == slot)
                result.Add(set);
        }
        if (shuffle != null)
        {
            OfficialExamSchedulingHelper.ShuffleInPlace(result, shuffle);
            OfficialExamSchedulingHelper.ShuffleInPlace(fresh, shuffle);
        }
        result.AddRange(fresh);
        if (preferredSet.HasValue)
            result = result.OrderByDescending(s => s.Id == preferredSet.Value).ToList();
        result = result.Take(count).ToList();
        foreach (var set in result)
            Track(room, set.ExamSetId);
        return result;
    }
}
