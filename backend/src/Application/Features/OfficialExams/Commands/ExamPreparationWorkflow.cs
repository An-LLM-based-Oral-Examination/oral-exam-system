using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands;

public enum PreparationAction { Request, Configure, SwitchBlueprint, Assign, AssignBatch, SaveDraft, ArchiveDraft, RequestChanges, Reject, HandOver, UpdateReuse, UpdateAssignment, DeleteAssignment, UpdateRequest }
public sealed record ExamPreparationCommand(Guid Id, Guid ActorId, string? ActorRole, PreparationAction Action,
    RequestExamPreparation? Request = null, ConfigureExamBlueprint? Blueprint = null, AssignExamAuthor? Assignment = null,
    SaveExamSetDraft? Draft = null, ReviewExamSet? Review = null, HandOverExamPreparation? Delivery = null, AssignExamAuthors? Assignments = null,
    int? ReusePercent = null, UpdateExamAuthorAssignment? AssignmentUpdate = null, Guid? TargetStructureId = null) : IRequest<Result<object>>;

public sealed class ExamPreparationCommandHandler(IApplicationDbContext db) : IRequestHandler<ExamPreparationCommand, Result<object>>
{
    private const int MaxAssignmentSetCount = 30;

    public async Task<Result<object>> Handle(ExamPreparationCommand command, CancellationToken ct)
    {
        if (command.Action is PreparationAction.SaveDraft or PreparationAction.ArchiveDraft or PreparationAction.RequestChanges or PreparationAction.Reject)
        {
            var setCourseId = await db.ExamSets.AsNoTracking()
                .Where(x => x.Id == command.Id)
                .Select(x => (Guid?)x.CourseId)
                .FirstOrDefaultAsync(ct);
            return setCourseId.HasValue
                ? await db.ExecuteCourseBlueprintLockAsync(setCourseId.Value, token => Execute(command, token), ct)
                : await Execute(command, ct);
        }

        if (command.Action is PreparationAction.UpdateAssignment or PreparationAction.DeleteAssignment)
        {
            var assignmentCourseId = await db.ExamAuthoringAssignments.AsNoTracking()
                .Where(x => x.Id == command.Id)
                .Select(x => (Guid?)x.CourseId)
                .FirstOrDefaultAsync(ct);
            return assignmentCourseId.HasValue
                ? await db.ExecuteCourseBlueprintLockAsync(assignmentCourseId.Value, token => Execute(command, token), ct)
                : await Execute(command, ct);
        }

        var sessionMeta = await db.OfficialExamSessions.AsNoTracking()
            .Where(x => x.Id == command.Id)
            .Select(x => new { x.CourseId, x.SemesterId })
            .FirstOrDefaultAsync(ct);
        if (sessionMeta is null)
        {
            return await Execute(command, ct);
        }

        return command.Action == PreparationAction.HandOver
            ? await db.ExecuteCourseSemesterHandoverLockAsync(
                sessionMeta.CourseId,
                sessionMeta.SemesterId,
                handoverCt => db.ExecuteOfficialSessionAllocationAsync(
                    command.Id,
                    allocCt => Execute(command, allocCt),
                    handoverCt),
                ct)
            : await db.ExecuteCourseBlueprintLockAsync(
                sessionMeta.CourseId,
                blueprintCt => db.ExecuteOfficialSessionAllocationAsync(
                    command.Id,
                    allocCt => Execute(command, allocCt),
                    blueprintCt),
                ct);
    }

    private async Task<Result<object>> Execute(ExamPreparationCommand c, CancellationToken ct)
    {
        var role = c.Action is PreparationAction.Request or PreparationAction.UpdateRequest ? UserRole.ExaminationOfficer :
            c.Action is PreparationAction.SaveDraft or PreparationAction.ArchiveDraft ? UserRole.Lecturer : UserRole.DepartmentHead;
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, c.ActorId, c.ActorRole, role, ct)) return Fail(OfficialExamErrors.Forbidden);
        if (c.Action is PreparationAction.SaveDraft or PreparationAction.ArchiveDraft or PreparationAction.RequestChanges or PreparationAction.Reject) return await ChangePaper(c, ct);
        if (c.Action is PreparationAction.UpdateAssignment or PreparationAction.DeleteAssignment) return await ChangeAssignment(c, ct);

        var session = await db.OfficialExamSessions
            .Include(x => x.Course)
                .ThenInclude(course => course.AcademicProgram)
            .FirstOrDefaultAsync(x => x.Id == c.Id, ct);
        if (session is null) return Fail("NOT_FOUND: Không tìm thấy kỳ thi.");
        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            return Fail("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể thay đổi dữ liệu chuẩn bị đề.");
        var allowsSupplementalInProgress = c.Action is PreparationAction.UpdateRequest
            or PreparationAction.Assign
            or PreparationAction.AssignBatch
            or PreparationAction.HandOver;
        if (!string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase)
            && !(allowsSupplementalInProgress && string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase)))
            return Fail("CONFLICT: Kỳ thi đã qua giai đoạn chuẩn bị đề.");
        if (!session.Course.IsActive) return Fail(OfficialExamErrors.CourseNotFound);
        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            db,
            session.SemesterId,
            session.CourseId,
            ct);
        if (semesterOpenError is not null)
            return Fail(semesterOpenError);
        if (role == UserRole.DepartmentHead && !await OfficialExamAuthorization.OwnsAcademicCourseAsync(db, session.CourseId, c.ActorId, ct))
            return Fail(OfficialExamErrors.Forbidden);

        if (c.Action is PreparationAction.Request or PreparationAction.UpdateRequest)
        {
            var b = c.Request;
            var updating = c.Action == PreparationAction.UpdateRequest;
            if (b is null || b.RequiredSetCount < 1)
                return Fail("VALIDATION: Phải yêu cầu ít nhất một bộ đề.");
            var activeDeliveredSetCount = 0;
            if (updating)
            {
                if (!session.PreparationRequestedAt.HasValue || !session.RequiredSetCount.HasValue || !session.PreparationDeadline.HasValue)
                    return Fail("CONFLICT: Kỳ thi chưa có yêu cầu chuẩn bị đề.");
                activeDeliveredSetCount = await db.OfficialExamSessionSets.AsNoTracking()
                    .CountAsync(x => x.SessionId == session.Id && x.RevokedAt == null, ct);
                if (activeDeliveredSetCount > 0 && b.RequiredSetCount < activeDeliveredSetCount)
                    return Fail($"CONFLICT: Không thể giảm số bộ đề yêu cầu xuống thấp hơn số bộ đề đang bàn giao ({activeDeliveredSetCount}).");
                if (session.RequiredSetCount > b.RequiredSetCount)
                {
                    var sessionUsages = await ExamReuseRules.SessionOnlyCountsAsync(db, session.Id, ct);
                    var sessionLimit = ExamReuseRules.Limit(b.RequiredSetCount, session.ReusePercent);
                    var semesterUsages = await ExamReuseRules.Counts(db, session.Id, ct);
                    var projectedSemesterDenominator = await ExamReuseRules.GetEffectiveSemesterSetDenominatorAsync(
                        db, session, [], ct, overrideSessionRequiredSetCount: b.RequiredSetCount);
                    var semesterLimit = ExamReuseRules.Limit(Math.Max(b.RequiredSetCount, projectedSemesterDenominator), session.ReusePercent);
                    var exceedsSemesterCap = sessionUsages.Keys.Any(qId => semesterUsages.GetValueOrDefault(qId) > semesterLimit);
                    if (sessionUsages.Values.Any(v => v > sessionLimit) || exceedsSemesterCap)
                        return Fail("CONFLICT: Giảm số đề sẽ làm vượt giới hạn tái sử dụng câu hỏi hiện tại. Vui lòng lưu trữ hoặc xóa bớt các bộ đề nháp thừa trước khi hạ số lượng.");
                }
            }
            else
            {
                if (session.PreparationRequestedAt.HasValue)
                    return Fail("CONFLICT: Kỳ thi đã có yêu cầu chuẩn bị đề.");
                if (b.Deadline.Kind == DateTimeKind.Unspecified || b.Deadline.ToUniversalTime() <= DateTime.UtcNow || b.Notes?.Length > 2000)
                    return Fail("VALIDATION: Hạn bàn giao ở tương lai có múi giờ và ghi chú tối đa 2000 ký tự.");
            }

            var rooms = await ExamPaperRules.ActiveRooms(db, [session.Id]).ToListAsync(ct);
            var isSupplementalIncrease = updating && b.RequiredSetCount >= activeDeliveredSetCount;
            if (!isSupplementalIncrease && rooms.Any(r => r.IsExamPublished))
                return Fail("CONFLICT: Kỳ thi đã công bố đề.");
            var candidateCount = await db.OfficialExamCandidates.AsNoTracking()
                .CountAsync(x => x.SessionId == session.Id, ct);
            var demand = ExamPaperRules.SetDemand(session.ExamDistributionMode, rooms, candidateCount);
            var requiredMinimum = session.ExamDistributionMode == ExamDistributionModes.UniquePerStudent && candidateCount > 0
                ? Math.Max(demand.Minimum, demand.Suggested)
                : demand.Minimum;
            if (b.RequiredSetCount < requiredMinimum)
                return Fail($"VALIDATION: Phải yêu cầu ít nhất {requiredMinimum} bộ đề cho các ca và danh sách thí sinh hiện tại.");

            var maxAllowed = ExamPaperRules.MaxAllowedSets(session.ExamDistributionMode, rooms, candidateCount);
            if (maxAllowed.HasValue && b.RequiredSetCount > maxAllowed.Value)
            {
                if (session.ExamDistributionMode == ExamDistributionModes.SharedPerShift && rooms.Count > 0)
                    return Fail($"VALIDATION: Môn Tiếng Anh (SHARED_PER_SHIFT) dùng chung đúng 1 bộ đề cho mỗi ca thi. Hiện có {maxAllowed.Value} ca thi nên chỉ được yêu cầu đúng {maxAllowed.Value} bộ đề (muốn thêm bộ đề hãy tạo thêm ca thi khác khung giờ).");
                return Fail($"VALIDATION: Số bộ đề yêu cầu ({b.RequiredSetCount}) vượt trần hợp lý ({maxAllowed.Value} bộ đề) theo sức chứa các ca thi hiện tại.");
            }

            if (!updating && !session.ExamStructureId.HasValue)
            {
                var activeBlueprintId = await db.ExamStructures.AsNoTracking()
                    .Where(s => s.CourseId == session.CourseId && s.StructureKind == ExamStructureKind.Official && s.IsActive)
                    .OrderByDescending(s => s.Version)
                    .Select(s => (Guid?)s.Id)
                    .FirstOrDefaultAsync(ct);
                if (activeBlueprintId.HasValue)
                {
                    session.ExamStructureId = activeBlueprintId.Value;
                }
            }

            var previousCount = session.RequiredSetCount;
            var changed = !updating || previousCount != b.RequiredSetCount;
            if (!updating)
            {
                session.PreparationDeadline = b.Deadline.ToUniversalTime();
                session.PreparationNotes = b.Notes?.Trim();
                session.PreparationRequestedBy = c.ActorId;
                session.PreparationRequestedAt = DateTime.UtcNow;
            }
            else if (changed)
            {
                db.AuditLogs.Add(new AuditLog
                {
                    UserId = c.ActorId,
                    EntityName = "official_exam_sessions",
                    EntityId = session.Id,
                    Action = "UPDATE_PREPARATION_COUNT",
                    OldValues = previousCount.ToString(),
                    NewValues = b.RequiredSetCount.ToString()
                });
            }
            session.RequiredSetCount = b.RequiredSetCount;
            if (updating && b.RequiredSetCount > activeDeliveredSetCount)
            {
                session.HandedOverAt = null;
                session.HandedOverBy = null;
            }
            else if (updating
                && activeDeliveredSetCount > 0
                && b.RequiredSetCount <= activeDeliveredSetCount
                && !session.HandedOverAt.HasValue)
            {
                var latestActiveHandover = await db.OfficialExamSessionSets
                    .AsNoTracking()
                    .Where(x => x.SessionId == session.Id && x.RevokedAt == null)
                    .OrderByDescending(x => x.HandedOverAt)
                    .Select(x => new { x.HandedOverAt, x.HandedOverBy })
                    .FirstOrDefaultAsync(ct);
                if (latestActiveHandover is not null)
                {
                    session.HandedOverAt = latestActiveHandover.HandedOverAt;
                    session.HandedOverBy = latestActiveHandover.HandedOverBy;
                }
            }

            var departmentHeadId = AcademicCourseOwnership.EffectiveDepartmentHead(session.Course);
            if (changed && departmentHeadId.HasValue && departmentHeadId.Value != c.ActorId &&
                await db.Users.AsNoTracking().AnyAsync(u => u.Id == departmentHeadId.Value && u.IsActive, ct))
            {
                var deadlineVn = session.PreparationDeadline!.Value.AddHours(7).ToString("dd/MM/yyyy HH:mm");
                db.Notifications.Add(WorkflowNotificationFactory.Create(
                    departmentHeadId.Value,
                    WorkflowNotificationTypes.ExamPreparationRequested,
                    updating ? $"Điều chỉnh số đề thi {session.Course.Code}" : $"Yêu cầu chuẩn bị đề thi {session.Course.Code}",
                    updating
                        ? $"Phòng Khảo thí điều chỉnh số đề cho đợt thi {session.Title} từ {previousCount} thành {session.RequiredSetCount} bộ (hạn bàn giao: {deadlineVn})."
                        : $"Phòng Khảo thí yêu cầu chuẩn bị {session.RequiredSetCount} bộ đề cho đợt thi \"{session.Title}\" (hạn bàn giao: {deadlineVn}).",
                    "official_exam_session",
                    session.Id,
                    new Dictionary<string, string?>
                    {
                        ["sessionId"] = session.Id.ToString(),
                        ["courseCode"] = session.Course.Code
                    }));
            }

            await db.SaveChangesAsync(ct);
            return Result<object>.Success(new
            {
                Id = session.Id,
                SessionId = session.Id,
                RequiredSetCount = session.RequiredSetCount.Value,
                session.ExamDistributionMode,
                MinimumRequiredSetCount = Math.Max(requiredMinimum, activeDeliveredSetCount),
                MaximumRequiredSetCount = maxAllowed,
                SuggestedRequiredSetCount = demand.Suggested,
                IsSetCountEstimate = demand.IsEstimate,
                Deadline = session.PreparationDeadline
            });
        }

        if (!session.PreparationRequestedAt.HasValue || !session.RequiredSetCount.HasValue || !session.PreparationDeadline.HasValue)
            return Fail("VALIDATION: Khảo thí chưa gửi yêu cầu chuẩn bị đề cho kỳ thi.");

        var requiredSetCount = session.RequiredSetCount.Value;
        var preparationDeadline = session.PreparationDeadline.Value;

        if (c.Action == PreparationAction.UpdateReuse)
        {
            if (c.ReusePercent is null or < 10 or > 50) return Fail("VALIDATION: Tỷ lệ tái sử dụng phải từ 10% đến 50%.");
            var sessionUsages = await ExamReuseRules.SessionOnlyCountsAsync(db, session.Id, ct);
            var sessionLimit = ExamReuseRules.Limit(requiredSetCount, c.ReusePercent.Value);
            var semesterUsages = await ExamReuseRules.Counts(db, session.Id, ct);
            var semesterDenominator = await ExamReuseRules.GetEffectiveSemesterSetDenominatorAsync(db, session, [], ct);
            var semesterLimit = ExamReuseRules.Limit(Math.Max(requiredSetCount, semesterDenominator), c.ReusePercent.Value);
            var exceedsSemesterCap = sessionUsages.Keys.Any(qId => semesterUsages.GetValueOrDefault(qId) > semesterLimit);
            if (sessionUsages.Values.Any(v => v > sessionLimit) || exceedsSemesterCap)
                return Fail("CONFLICT: Tỷ lệ mới thấp hơn số lượt câu đã được sử dụng trong kỳ thi.");
            db.AuditLogs.Add(new AuditLog
            {
                UserId = c.ActorId,
                EntityName = "official_exam_sessions",
                EntityId = session.Id,
                Action = "UPDATE_EXAM_REUSE",
                OldValues = session.ReusePercent.ToString(),
                NewValues = c.ReusePercent.Value.ToString()
            });
            session.ReusePercent = c.ReusePercent.Value;
            await db.SaveChangesAsync(ct);
            return Result<object>.Success(new { session.ReusePercent, MaxUses = sessionLimit, RequiredSetCount = requiredSetCount });
        }

        if (c.Action == PreparationAction.Configure)
        {
            var b = c.Blueprint;
            if (b is not null && b.ReusePercent is < 10 or > 50)
                return Fail("VALIDATION: Tỷ lệ tái sử dụng phải từ 10% đến 50%.");
            if (b is null || string.IsNullOrWhiteSpace(b.Name) || b.Name.Length > ExamStructureBounds.MaxNameLength ||
                b.TotalQuestions is < ExamStructureBounds.OfficialMinTotalQuestions or > ExamStructureBounds.OfficialMaxTotalQuestions ||
                b.DurationMinutes is < ExamStructureBounds.OfficialMinDurationMinutes or > ExamStructureBounds.OfficialMaxDurationMinutes ||
                b.EasyCount < 0 || b.MediumCount < 0 || b.HardCount < 0 || (long)b.EasyCount + b.MediumCount + b.HardCount != b.TotalQuestions ||
                b.CloIds is null || b.CloIds.Count == 0 || b.CloIds.Distinct().Count() != b.CloIds.Count)
                return Fail("VALIDATION: Nhập cấu trúc hợp lệ (1-20 câu, 5-180 phút), tổng phân bổ độ khó bằng số câu và chọn ít nhất một CLO.");
            if (await db.CourseClos.AsNoTracking().CountAsync(x => b.CloIds.Contains(x.Id) && x.CourseId == session.CourseId && x.IsActive, ct) != b.CloIds.Count)
                return Fail("VALIDATION: CLO phải đang hoạt động và thuộc môn của kỳ thi.");
            var sessionUsages = await ExamReuseRules.SessionOnlyCountsAsync(db, session.Id, ct);
            var sessionLimit = ExamReuseRules.Limit(requiredSetCount, b.ReusePercent);
            var semesterUsages = await ExamReuseRules.Counts(db, session.Id, ct);
            var semesterDenominator = await ExamReuseRules.GetEffectiveSemesterSetDenominatorAsync(db, session, [], ct);
            var semesterLimit = ExamReuseRules.Limit(Math.Max(requiredSetCount, semesterDenominator), b.ReusePercent);
            var exceedsSemesterCap = sessionUsages.Keys.Any(qId => semesterUsages.GetValueOrDefault(qId) > semesterLimit);
            if (sessionUsages.Values.Any(v => v > sessionLimit) || exceedsSemesterCap)
                return Fail("CONFLICT: Tỷ lệ mới thấp hơn số lượt câu đã được sử dụng trong kỳ thi.");

            if (await db.OfficialExamSessionSets.AsNoTracking()
                .AnyAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, ct))
            {
                return Fail("CONFLICT: SESSION_HAS_HANDED_OVER_SETS: Kỳ thi đã có bộ đề được bàn giao. Hãy rút các bộ đề bàn giao trước khi thay đổi cấu trúc đề.");
            }

            var hasPublishedShift = await db.RealExamSessionShifts.AsNoTracking()
                .AnyAsync(sh => sh.SessionId == session.Id && sh.Status != "cancelled" && sh.IsExamPublished, ct);
            var hasTickets = await db.StudentExamTickets.AsNoTracking()
                .AnyAsync(t => t.Shift != null && t.Shift.SessionId == session.Id, ct);
            if (hasPublishedShift || hasTickets)
            {
                return Fail("CONFLICT: SESSION_ALREADY_PUBLISHED_OR_TICKETED: Kỳ thi đã mở ca hoặc phát vé thi, không thể thay đổi cấu trúc đề.");
            }

            var defaultType = await EnsureDefaultQuestionTypeAsync(session.CourseId, c.ActorId, ct);
            var oldReusePercent = session.ReusePercent;
            session.ReusePercent = b.ReusePercent;

            var activeOfficial = await db.ExamStructures
                .Where(s => s.CourseId == session.CourseId && s.StructureKind == ExamStructureKind.Official && s.IsActive)
                .OrderByDescending(s => s.Version)
                .FirstOrDefaultAsync(ct);

            var canUpdateInPlace = b.UpdateInPlace && activeOfficial is not null
                && !await IsStructureReferencedAsync(activeOfficial.Id, session.Id, ct);

            if (canUpdateInPlace && activeOfficial is not null)
            {
                var oldSnapshot = new
                {
                    activeOfficial.Name,
                    activeOfficial.TotalQuestions,
                    activeOfficial.DurationMinutes,
                    activeOfficial.EasyCount,
                    activeOfficial.MediumCount,
                    activeOfficial.HardCount,
                    activeOfficial.RequiredSetCount,
                    ReusePercent = oldReusePercent
                };

                var oldSlots = await db.ExamStructureSlots
                    .Where(sl => sl.StructureId == activeOfficial.Id)
                    .OrderByDescending(sl => sl.GlobalOrderIndex)
                    .ToListAsync(ct);
                if (oldSlots.Count > 0)
                {
                    db.ExamStructureSlots.RemoveRange(oldSlots);
                    await db.SaveChangesAsync(ct);
                }

                var oldSections = await db.ExamStructureSections
                    .Where(sec => sec.StructureId == activeOfficial.Id)
                    .ToListAsync(ct);
                if (oldSections.Count > 0)
                {
                    foreach (var sec in oldSections)
                    {
                        sec.Slots.Clear();
                    }
                    db.ExamStructureSections.RemoveRange(oldSections);
                    await db.SaveChangesAsync(ct);
                }

                activeOfficial.Slots.Clear();
                activeOfficial.Sections.Clear();

                activeOfficial.Name = b.Name.Trim();
                activeOfficial.TotalQuestions = b.TotalQuestions;
                activeOfficial.DurationMinutes = b.DurationMinutes;
                activeOfficial.EasyCount = b.EasyCount;
                activeOfficial.MediumCount = b.MediumCount;
                activeOfficial.HardCount = b.HardCount;

                BuildDefaultSectionAndSlots(db, activeOfficial, b, defaultType.Id);
                session.ExamStructureId = activeOfficial.Id;

                db.AuditLogs.Add(new AuditLog
                {
                    UserId = c.ActorId,
                    EntityName = "exam_structures",
                    EntityId = activeOfficial.Id,
                    Action = "EXAM_BLUEPRINT_UPDATED_IN_PLACE",
                    OldValues = JsonSerializer.Serialize(oldSnapshot),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        activeOfficial.Name,
                        activeOfficial.TotalQuestions,
                        activeOfficial.DurationMinutes,
                        activeOfficial.EasyCount,
                        activeOfficial.MediumCount,
                        activeOfficial.HardCount,
                        activeOfficial.RequiredSetCount,
                        session.ReusePercent,
                        CloIds = b.CloIds.OrderBy(x => x).ToList()
                    })
                });

                await db.SaveChangesAsync(ct);
                return Result<object>.Success(new { StructureId = activeOfficial.Id, UpdatedInPlace = true });
            }

            var groupId = activeOfficial?.BlueprintGroupId ?? Guid.NewGuid();
            var latestExisting = await db.ExamStructures.AsNoTracking().Where(s => s.BlueprintGroupId == groupId)
                .Where(s => s.CourseId == session.CourseId && s.StructureKind == ExamStructureKind.Official)
                .OrderByDescending(s => s.Version)
                .Select(s => new { s.Id, s.Version })
                .FirstOrDefaultAsync(ct);

            var parentId = latestExisting?.Id ?? activeOfficial?.Id;
            var useTwoPhaseActivation = activeOfficial is not null
                && parentId.HasValue
                && activeOfficial.Id != parentId.Value;
            if (activeOfficial is not null && !useTwoPhaseActivation)
            {
                activeOfficial.IsActive = false;
            }

            var structure = new ExamStructure
            {
                BlueprintGroupId = groupId,
                Id = Guid.NewGuid(),
                CourseId = session.CourseId,
                CreatedBy = c.ActorId,
                Name = b.Name.Trim(),
                StructureKind = ExamStructureKind.Official,
                Version = (latestExisting?.Version ?? activeOfficial?.Version ?? 0) + 1,
                ParentStructureId = parentId,
                TotalQuestions = b.TotalQuestions,
                DurationMinutes = b.DurationMinutes,
                EasyCount = b.EasyCount,
                MediumCount = b.MediumCount,
                HardCount = b.HardCount,
                IsActive = !useTwoPhaseActivation
            };
            BuildDefaultSectionAndSlots(db, structure, b, defaultType.Id);
            db.ExamStructures.Add(structure);
            session.ExamStructureId = structure.Id;
            await db.SaveChangesAsync(ct);
            if (useTwoPhaseActivation)
            {
                await db.SwitchActiveOfficialBlueprintVersionAsync(session.CourseId, structure.Id, ct);
            }
            return Result<object>.Success(new { StructureId = structure.Id, UpdatedInPlace = false });
        }

        if (c.Action == PreparationAction.SwitchBlueprint)
        {
            if (!c.TargetStructureId.HasValue || c.TargetStructureId.Value == Guid.Empty)
            {
                return Fail("VALIDATION: Vui lòng chọn phiên bản Khung đề thi thật hợp lệ.");
            }

            var targetStructure = await db.ExamStructures.AsNoTracking()
                .FirstOrDefaultAsync(
                    s => s.Id == c.TargetStructureId.Value
                        && s.CourseId == session.CourseId
                        && s.StructureKind == ExamStructureKind.Official,
                    ct);
            if (targetStructure is null)
            {
                return Fail("NOT_FOUND: BLUEPRINT_NOT_FOUND: Không tìm thấy phiên bản Khung đề thi thật thuộc môn học này.");
            }

            var targetSlotCount = await db.ExamStructureSlots.AsNoTracking()
                .CountAsync(sl => sl.StructureId == targetStructure.Id, ct);
            if (targetSlotCount == 0 || targetStructure.TotalQuestions <= 0)
            {
                return Fail("UNPROCESSABLE: BLUEPRINT_EMPTY: Phiên bản Khung đề chưa có Phần/Vị trí câu hỏi hợp lệ.");
            }

            var needsActivation = !targetStructure.IsActive;
            if (needsActivation)
            {
                var targetSlotRefs = await db.ExamStructureSlots.AsNoTracking()
                    .Where(s => s.StructureId == targetStructure.Id)
                    .Select(s => new
                    {
                        s.GlobalOrderIndex,
                        s.QuestionTypeId,
                        QuestionTypeName = s.QuestionType != null ? s.QuestionType.Name : null,
                        QuestionTypeIsActive = s.QuestionType != null && s.QuestionType.IsActive,
                        s.CloId,
                        CloCode = s.Clo != null ? s.Clo.CloCode : null,
                        CloIsActive = s.Clo == null || s.Clo.IsActive
                    })
                    .OrderBy(s => s.GlobalOrderIndex)
                    .ToListAsync(ct);

                var inactiveQuestionTypeSlot = targetSlotRefs.FirstOrDefault(s => !s.QuestionTypeIsActive);
                if (inactiveQuestionTypeSlot is not null)
                {
                    var typeLabel = string.IsNullOrWhiteSpace(inactiveQuestionTypeSlot.QuestionTypeName)
                        ? inactiveQuestionTypeSlot.QuestionTypeId.ToString()
                        : inactiveQuestionTypeSlot.QuestionTypeName;
                    return Fail(
                        $"CONFLICT: BLUEPRINT_INACTIVE_QUESTION_TYPE: Không thể kích hoạt lại phiên bản Khung đề v{targetStructure.Version} vì vị trí #{inactiveQuestionTypeSlot.GlobalOrderIndex} đang tham chiếu loại câu hỏi '{typeLabel}' đã bị tắt. Hãy bật lại loại câu hỏi hoặc tạo phiên bản Khung đề mới.");
                }

                var inactiveCloSlot = targetSlotRefs.FirstOrDefault(s => s.CloId.HasValue && !s.CloIsActive);
                if (inactiveCloSlot is not null)
                {
                    var cloLabel = string.IsNullOrWhiteSpace(inactiveCloSlot.CloCode)
                        ? inactiveCloSlot.CloId!.Value.ToString()
                        : inactiveCloSlot.CloCode;
                    return Fail(
                        $"CONFLICT: BLUEPRINT_INACTIVE_CLO: Không thể kích hoạt lại phiên bản Khung đề v{targetStructure.Version} vì vị trí #{inactiveCloSlot.GlobalOrderIndex} đang tham chiếu CLO '{cloLabel}' đã bị tắt. Hãy bật lại CLO hoặc tạo phiên bản Khung đề mới.");
                }
            }

            if (session.ExamStructureId == targetStructure.Id && !needsActivation)
            {
                return Result<object>.Success(new
                {
                    SessionId = session.Id,
                    ExamStructureId = targetStructure.Id,
                    BlueprintVersion = targetStructure.Version,
                    BlueprintName = targetStructure.Name,
                    MigratedAssignmentCount = 0
                });
            }

            if (await db.OfficialExamSessionSets.AsNoTracking()
                .AnyAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, ct))
            {
                return Fail("CONFLICT: SESSION_HAS_HANDED_OVER_SETS: Kỳ thi đã có bộ đề được bàn giao. Hãy rút các bộ đề bàn giao trước khi đổi phiên bản Khung đề.");
            }

            var hasPublishedShift = await db.RealExamSessionShifts.AsNoTracking()
                .AnyAsync(sh => sh.SessionId == session.Id && sh.Status != "cancelled" && sh.IsExamPublished, ct);
            var hasTickets = await db.StudentExamTickets.AsNoTracking()
                .AnyAsync(t => t.Shift != null && t.Shift.SessionId == session.Id, ct);
            if (hasPublishedShift || hasTickets)
            {
                return Fail("CONFLICT: SESSION_ALREADY_PUBLISHED_OR_TICKETED: Kỳ thi đã mở ca hoặc phát vé thi, không thể đổi phiên bản Khung đề.");
            }

            if (needsActivation)
            {
                await db.SwitchActiveOfficialBlueprintVersionAsync(session.CourseId, targetStructure.Id, ct);
            }

            var oldStructureId = session.ExamStructureId;
            session.ExamStructureId = targetStructure.Id;

            var migratedAssignmentCount = 0;
            var sessionAssignments = await db.ExamAuthoringAssignments
                .Where(a => a.SessionId == session.Id)
                .ToListAsync(ct);

            if (sessionAssignments.Count > 0)
            {
                var assignmentIds = sessionAssignments.Select(a => a.Id).ToList();
                var assignmentIdsWithSets = (await db.ExamSets.AsNoTracking()
                    .Where(e => e.AssignmentId.HasValue && assignmentIds.Contains(e.AssignmentId.Value)
                        && (e.IsActive || e.Status == ExamSetStatus.Official))
                    .Select(e => e.AssignmentId!.Value)
                    .Distinct()
                    .ToListAsync(ct))
                    .ToHashSet();

                var lecturersAlreadyOnTarget = sessionAssignments
                    .Where(a => a.StructureId == targetStructure.Id)
                    .Select(a => a.LecturerId)
                    .ToHashSet();

                var assignmentsToMigrate = new List<ExamAuthoringAssignment>();
                foreach (var assignment in sessionAssignments)
                {
                    if (assignment.StructureId == targetStructure.Id
                        || assignmentIdsWithSets.Contains(assignment.Id)
                        || !lecturersAlreadyOnTarget.Add(assignment.LecturerId))
                    {
                        continue;
                    }

                    assignmentsToMigrate.Add(assignment);
                }

                if (assignmentsToMigrate.Count > 0)
                {
                    var candidateMigrateIds = assignmentsToMigrate.Select(a => a.Id).ToList();
                    var archivedSets = await db.ExamSets
                        .Where(e => e.AssignmentId.HasValue
                            && candidateMigrateIds.Contains(e.AssignmentId.Value)
                            && !e.IsActive)
                        .ToListAsync(ct);

                    if (archivedSets.Count > 0)
                    {
                        var archivedSetIds = archivedSets.Select(e => e.Id).ToList();
                        var handedOverArchivedSetIds = (await db.OfficialExamSessionSets.AsNoTracking()
                            .Where(ss => archivedSetIds.Contains(ss.ExamSetId))
                            .Select(ss => ss.ExamSetId)
                            .Distinct()
                            .ToListAsync(ct))
                            .ToHashSet();

                        var blockedAssignmentIds = archivedSets
                            .Where(e => e.Status == ExamSetStatus.Official || handedOverArchivedSetIds.Contains(e.Id))
                            .Select(e => e.AssignmentId!.Value)
                            .ToHashSet();

                        if (blockedAssignmentIds.Count > 0)
                        {
                            assignmentsToMigrate = assignmentsToMigrate
                                .Where(a => !blockedAssignmentIds.Contains(a.Id))
                                .ToList();
                        }

                        var finalMigrateIds = assignmentsToMigrate.Select(a => a.Id).ToHashSet();
                        foreach (var archived in archivedSets)
                        {
                            if (archived.AssignmentId.HasValue && finalMigrateIds.Contains(archived.AssignmentId.Value))
                            {
                                archived.AssignmentId = null;
                            }
                        }
                    }
                }

                if (assignmentsToMigrate.Count > 0)
                {
                    // StructureId là phần của Alternate Key (Id, CourseId, StructureId) -> phải xóa bản ghi cũ chưa dùng và tạo bản thay thế trỏ targetStructure.Id trong cùng transaction.
                    var replacements = assignmentsToMigrate
                        .Select(old => new ExamAuthoringAssignment
                        {
                            Id = Guid.NewGuid(),
                            CourseId = old.CourseId,
                            SessionId = old.SessionId,
                            StructureId = targetStructure.Id,
                            LecturerId = old.LecturerId,
                            AssignedBy = old.AssignedBy,
                            SetCount = old.SetCount,
                            Deadline = old.Deadline,
                            Notes = old.Notes,
                            AssignedAt = old.AssignedAt
                        })
                        .ToList();

                    db.ExamAuthoringAssignments.RemoveRange(assignmentsToMigrate);
                    await db.SaveChangesAsync(ct);

                    db.ExamAuthoringAssignments.AddRange(replacements);
                    migratedAssignmentCount = replacements.Count;

                    var notifyLecturerIds = replacements
                        .Select(r => r.LecturerId)
                        .Where(id => id != c.ActorId)
                        .Distinct()
                        .ToList();
                    var activeNotifyLecturerIds = notifyLecturerIds.Count > 0
                        ? (await db.Users.AsNoTracking()
                            .Where(u => notifyLecturerIds.Contains(u.Id) && u.IsActive)
                            .Select(u => u.Id)
                            .ToListAsync(ct))
                            .ToHashSet()
                        : new HashSet<Guid>();

                    foreach (var replacement in replacements)
                    {
                        if (activeNotifyLecturerIds.Contains(replacement.LecturerId))
                        {
                            db.Notifications.Add(WorkflowNotificationFactory.Create(
                                replacement.LecturerId,
                                WorkflowNotificationTypes.ExamAuthoringAssigned,
                                $"Cập nhật phiên bản khung đề {session.Course.Code}",
                                $"Trưởng Bộ môn đã chuyển đợt thi \"{session.Title}\" sang Khung đề v{targetStructure.Version} ({targetStructure.Name}). Phân công soạn đề của bạn đã được cập nhật theo phiên bản mới.",
                                "exam_authoring_assignment",
                                replacement.Id,
                                new Dictionary<string, string?>
                                {
                                    ["sessionId"] = session.Id.ToString(),
                                    ["assignmentId"] = replacement.Id.ToString(),
                                    ["structureId"] = targetStructure.Id.ToString(),
                                    ["courseCode"] = session.Course.Code
                                }));
                        }
                    }
                }
            }

            db.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = c.ActorId,
                EntityName = "official_exam_sessions",
                EntityId = session.Id,
                Action = "SWITCH_PREPARATION_BLUEPRINT_VERSION",
                OldValues = JsonSerializer.Serialize(new { ExamStructureId = oldStructureId }),
                NewValues = JsonSerializer.Serialize(new
                {
                    ExamStructureId = targetStructure.Id,
                    targetStructure.Version,
                    targetStructure.Name,
                    MigratedAssignmentCount = migratedAssignmentCount
                }),
                CreatedAt = DateTime.UtcNow
            });

            await db.SaveChangesAsync(ct);
            return Result<object>.Success(new
            {
                SessionId = session.Id,
                ExamStructureId = targetStructure.Id,
                BlueprintVersion = targetStructure.Version,
                BlueprintName = targetStructure.Name,
                MigratedAssignmentCount = migratedAssignmentCount
            });
        }

        if (c.Action == PreparationAction.AssignBatch)
        {
            var deliveredCount = await db.OfficialExamSessionSets.AsNoTracking()
                .CountAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, ct);
            if (deliveredCount > 0 ? deliveredCount >= requiredSetCount : session.HandedOverAt.HasValue)
                return Fail("CONFLICT: Kỳ thi đã bàn giao đủ bộ đề theo yêu cầu, không thể phân công soạn đề mới.");

            var b = c.Assignments;
            if (b is null || b.Lecturers is null || b.Lecturers.Count == 0 || b.Lecturers.Any(x => x is null) ||
                b.Lecturers.Select(x => x.LecturerId).Distinct().Count() != b.Lecturers.Count || b.Lecturers.Any(x => x.SetCount is < 1 or > MaxAssignmentSetCount) ||
                b.Deadline.Kind == DateTimeKind.Unspecified || b.Deadline.ToUniversalTime() <= DateTime.UtcNow ||
                b.Deadline.ToUniversalTime() > preparationDeadline || b.Notes?.Length > 2000)
                return Fail($"VALIDATION: Chọn các giảng viên khác nhau, số đề từ 1 đến {MaxAssignmentSetCount} và hạn nộp hợp lệ không sau hạn bàn giao.");

            var structure = await db.ExamStructures.AsNoTracking()
                .FirstOrDefaultAsync(x => x.Id == b.StructureId && x.CourseId == session.CourseId && x.StructureKind == ExamStructureKind.Official &&
                    (session.ExamStructureId.HasValue ? x.Id == session.ExamStructureId.Value : x.IsActive), ct);
            if (structure is null)
                return Fail("VALIDATION: Chọn Khung đề thi thật đang gắn với kỳ thi; kỳ thi chưa gắn Khung đề chỉ dùng phiên bản đang hoạt động.");

            session.ExamStructureId ??= structure.Id;

            var ids = b.Lecturers.Select(x => x.LecturerId).ToList();
            if (await db.ExamAuthoringAssignments.AsNoTracking().AnyAsync(x => x.SessionId == session.Id && x.StructureId == b.StructureId && ids.Contains(x.LecturerId), ct))
                return Fail("CONFLICT: Có giảng viên đã được giao phiên bản cấu trúc này cho kỳ thi. Vui lòng tải lại danh sách.");

            foreach (var row in b.Lecturers)
            {
                if (!await OfficialExamAuthorization.IsActiveActorAsync(db, row.LecturerId, UserRole.Lecturer, ct) ||
                    !await db.CourseLecturers.AsNoTracking().AnyAsync(x => x.CourseId == session.CourseId && x.LecturerUserId == row.LecturerId && x.IsActive &&
                        (x.SemesterId == session.SemesterId || x.CourseOffering != null && x.CourseOffering.SemesterId == session.SemesterId && x.CourseOffering.IsEnabled), ct))
                    return Fail("VALIDATION: Giảng viên phải được phân công môn học trong học kỳ của kỳ thi.");
            }

            var assignments = b.Lecturers.Select(row => new ExamAuthoringAssignment
            {
                CourseId = session.CourseId,
                SessionId = session.Id,
                StructureId = b.StructureId,
                LecturerId = row.LecturerId,
                AssignedBy = c.ActorId,
                SetCount = row.SetCount,
                Deadline = b.Deadline.ToUniversalTime(),
                Notes = b.Notes?.Trim()
            }).ToList();

            foreach (var assignment in assignments)
            {
                db.ExamAuthoringAssignments.Add(assignment);
                if (assignment.LecturerId != c.ActorId)
                {
                    var dueVn = assignment.Deadline.AddHours(7).ToString("dd/MM/yyyy HH:mm");
                    db.Notifications.Add(WorkflowNotificationFactory.Create(
                        assignment.LecturerId,
                        WorkflowNotificationTypes.ExamAuthoringAssigned,
                        $"Phân công soạn đề thi {session.Course.Code}",
                        $"Trưởng Bộ môn giao bạn soạn {assignment.SetCount} bộ đề cho \"{session.Title}\" (hạn nộp: {dueVn}).",
                        "exam_authoring_assignment",
                        assignment.Id,
                        new Dictionary<string, string?>
                        {
                            ["sessionId"] = session.Id.ToString(),
                            ["assignmentId"] = assignment.Id.ToString(),
                            ["courseCode"] = session.Course.Code
                        }));
                }
            }

            await db.SaveChangesAsync(ct);
            return Result<object>.Success(new { Count = assignments.Count, Ids = assignments.Select(x => x.Id).ToList() });
        }

        if (c.Action == PreparationAction.Assign)
        {
            var deliveredCount = await db.OfficialExamSessionSets.AsNoTracking()
                .CountAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, ct);
            if (deliveredCount > 0 ? deliveredCount >= requiredSetCount : session.HandedOverAt.HasValue)
                return Fail("CONFLICT: Kỳ thi đã bàn giao đủ bộ đề theo yêu cầu, không thể phân công soạn đề mới.");

            var b = c.Assignment;
            if (b is null || b.SetCount is < 1 or > MaxAssignmentSetCount || b.Deadline.Kind == DateTimeKind.Unspecified || b.Deadline.ToUniversalTime() <= DateTime.UtcNow || b.Deadline.ToUniversalTime() > preparationDeadline || b.Notes?.Length > 2000)
                return Fail($"VALIDATION: Số đề phải từ 1 đến {MaxAssignmentSetCount}, hạn nộp ở tương lai có múi giờ và không sau hạn bàn giao.");

            var structure = await db.ExamStructures.AsNoTracking()
                .FirstOrDefaultAsync(x => x.Id == b.StructureId && x.CourseId == session.CourseId && x.StructureKind == ExamStructureKind.Official &&
                    (session.ExamStructureId.HasValue ? x.Id == session.ExamStructureId.Value : x.IsActive), ct);
            if (structure is null)
                return Fail("VALIDATION: Chọn Khung đề thi thật đang gắn với kỳ thi; kỳ thi chưa gắn Khung đề chỉ dùng phiên bản đang hoạt động.");

            session.ExamStructureId ??= structure.Id;

            if (!await OfficialExamAuthorization.IsActiveActorAsync(db, b.LecturerId, UserRole.Lecturer, ct) ||
                !await db.CourseLecturers.AsNoTracking().AnyAsync(x => x.CourseId == session.CourseId && x.LecturerUserId == b.LecturerId && x.IsActive &&
                    (x.SemesterId == session.SemesterId || x.CourseOffering != null && x.CourseOffering.SemesterId == session.SemesterId && x.CourseOffering.IsEnabled), ct))
                return Fail("VALIDATION: Giảng viên phải được phân công môn học trong học kỳ của kỳ thi.");
            if (await db.ExamAuthoringAssignments.AsNoTracking().AnyAsync(x => x.SessionId == session.Id && x.StructureId == b.StructureId && x.LecturerId == b.LecturerId, ct))
                return Fail("CONFLICT: Giảng viên đã được giao phiên bản cấu trúc này cho kỳ thi.");

            var assignment = new ExamAuthoringAssignment
            {
                CourseId = session.CourseId,
                SessionId = session.Id,
                StructureId = b.StructureId,
                LecturerId = b.LecturerId,
                AssignedBy = c.ActorId,
                SetCount = b.SetCount,
                Deadline = b.Deadline.ToUniversalTime(),
                Notes = b.Notes?.Trim()
            };
            db.ExamAuthoringAssignments.Add(assignment);
            if (assignment.LecturerId != c.ActorId)
            {
                var dueVn = assignment.Deadline.AddHours(7).ToString("dd/MM/yyyy HH:mm");
                db.Notifications.Add(WorkflowNotificationFactory.Create(
                    assignment.LecturerId,
                    WorkflowNotificationTypes.ExamAuthoringAssigned,
                    $"Phân công soạn đề thi {session.Course.Code}",
                    $"Trưởng Bộ môn giao bạn soạn {assignment.SetCount} bộ đề cho \"{session.Title}\" (hạn nộp: {dueVn}).",
                    "exam_authoring_assignment",
                    assignment.Id,
                    new Dictionary<string, string?>
                    {
                        ["sessionId"] = session.Id.ToString(),
                        ["assignmentId"] = assignment.Id.ToString(),
                        ["courseCode"] = session.Course.Code
                    }));
            }
            await db.SaveChangesAsync(ct);
            return Result<object>.Success(new { assignment.Id });
        }

        if (c.Action == PreparationAction.HandOver)
        {
            var ids = c.Delivery?.ExamSetIds;
            if (ids is null || ids.Count == 0 || ids.Count != ids.Distinct().Count())
                return Fail("VALIDATION: Chọn ít nhất 1 bộ đề khác nhau để bàn giao cho kỳ thi.");

            var sets = await db.ExamSets
                .Include(x => x.Structure)
                .Include(x => x.Assignment)
                .Include(x => x.ExamSetQuestions)
                    .ThenInclude(x => x.ExamQuestion)
                        .ThenInclude(x => x.Rubric)
                            .ThenInclude(x => x.Criteria)
                .Where(x => ids.Contains(x.Id))
                .ToListAsync(ct);

            if (sets.Count != ids.Count || sets.Any(x => x.CourseId != session.CourseId || !x.IsActive || x.Status != ExamSetStatus.Official))
            {
                return Fail("UNPROCESSABLE: EXAM_SET_NOT_OFFICIAL: Chỉ có thể bàn giao các bộ đề đã được duyệt chính thức (OFFICIAL) thuộc đúng môn học.");
            }

            var distinctSelectedStructureIds = sets.Select(x => x.StructureId).Distinct().ToList();
            if (distinctSelectedStructureIds.Count > 1)
            {
                return Fail("UNPROCESSABLE: MIXED_BLUEPRINT_SETS: Tất cả bộ đề bàn giao cho cùng một kỳ thi phải thuộc cùng một phiên bản Khung đề.");
            }

            if (session.ExamStructureId.HasValue && session.ExamStructureId.Value != distinctSelectedStructureIds[0])
            {
                return Fail("CONFLICT: MIXED_BLUEPRINT_SETS: Bộ đề bàn giao không khớp phiên bản Khung đề đã cấu hình cho kỳ thi.");
            }

            var existingHandedOverStructureIds = await db.OfficialExamSessionSets.AsNoTracking()
                .Where(ss => ss.SessionId == session.Id && ss.RevokedAt == null)
                .Select(ss => ss.StructureId)
                .Distinct()
                .ToListAsync(ct);
            if (existingHandedOverStructureIds.Any(id => id != distinctSelectedStructureIds[0]))
            {
                return Fail("UNPROCESSABLE: MIXED_BLUEPRINT_SETS: Kỳ thi đã có bộ đề bàn giao thuộc phiên bản Khung đề khác. Không thể bàn giao trộn nhiều phiên bản Khung đề trong cùng một kỳ thi.");
            }

            // Chặn trùng bộ đề trong cùng học kỳ (FE vs RE cùng kỳ)
            var alreadyUsedInSemester = await db.OfficialExamSessionSets.AsNoTracking()
                .Where(ss => ids.Contains(ss.ExamSetId) && ss.SemesterId == session.SemesterId && ss.RevokedAt == null)
                .Select(ss => new { ss.ExamSetId, ss.SessionId, ss.ExamSet.SetCode, SessionTitle = ss.Session.Title })
                .ToListAsync(ct);
            if (alreadyUsedInSemester.Count > 0)
            {
                var conflict = alreadyUsedInSemester[0];
                return Fail($"CONFLICT: EXAM_SET_ALREADY_USED_IN_SEMESTER: Bộ đề {conflict.SetCode} đã được bàn giao cho đợt thi \"{conflict.SessionTitle}\" trong cùng học kỳ.");
            }

            var semesterSessionIds = await db.OfficialExamSessions.AsNoTracking()
                .Where(s => s.SemesterId == session.SemesterId)
                .Select(s => s.Id)
                .ToListAsync(ct);
            if (semesterSessionIds.Count > 0)
            {
                var exposedRawInSemester = await db.AuditLogs.AsNoTracking()
                    .Where(a => a.EntityName == "official_exam_sessions"
                        && a.EntityId.HasValue
                        && semesterSessionIds.Contains(a.EntityId.Value)
                        && a.Action == UpdateExamShiftStatus.UpdateExamShiftStatusCommandHandler.ExposedExamSetAuditAction)
                    .Select(a => a.NewValues)
                    .ToListAsync(ct);
                var exposedInSemesterSet = new HashSet<Guid>();
                foreach (var raw in exposedRawInSemester)
                {
                    if (Guid.TryParse(raw, out var parsedExposedSetId) && parsedExposedSetId != Guid.Empty)
                    {
                        exposedInSemesterSet.Add(parsedExposedSetId);
                    }
                }
                var exposedSelected = sets.FirstOrDefault(s => exposedInSemesterSet.Contains(s.Id));
                if (exposedSelected is not null)
                {
                    return Fail($"CONFLICT: EXAM_SET_ALREADY_EXPOSED_IN_SEMESTER: Bộ đề {exposedSelected.SetCode} đã bị lộ trong một ca thi gặp sự cố hệ thống của học kỳ này, không thể bàn giao lại.");
                }
            }

            foreach (var set in sets)
            {
                var error = await ExamPaperRules.Validate(db, set, ct);
                if (error is not null) return Fail(error);
            }

            var reuseError = await ExamReuseRules.ValidateHandOverReuseAsync(db, session, ids, ct);
            if (reuseError is not null)
            {
                return Fail(reuseError);
            }

            var delivered = await db.OfficialExamSessionSets.AsNoTracking()
                .CountAsync(x => x.SessionId == session.Id && x.RevokedAt == null, ct);
            if (ids.Count != requiredSetCount - delivered)
                return Fail($"UNPROCESSABLE: Cần bàn giao đúng {requiredSetCount} bộ đề, đã bàn giao {delivered} bộ.");

            var rooms = await ExamPaperRules.ActiveRooms(db, [session.Id]).ToListAsync(ct);
            if (delivered == 0 && rooms.Any(r => r.IsExamPublished))
            {
                var hasExposedHistory = await db.AuditLogs.AsNoTracking()
                    .AnyAsync(a => a.EntityName == "official_exam_sessions"
                        && a.EntityId == session.Id
                        && a.Action == UpdateExamShiftStatus.UpdateExamShiftStatusCommandHandler.ExposedExamSetAuditAction, ct);
                if (!hasExposedHistory)
                {
                    return Fail("CONFLICT: Kỳ thi đã công bố đề.");
                }
            }

            var blueprintMinutes = sets[0].Structure?.DurationMinutes is > 0
                ? sets[0].Structure!.DurationMinutes
                : await ExamPaperRules.ResolveBlueprintDurationMinutesAsync(
                    db,
                    session.Id,
                    session.ExamStructureId ?? sets[0].StructureId,
                    ct);
            if (blueprintMinutes.HasValue)
            {
                var tooShortRoom = rooms.FirstOrDefault(r =>
                    r.StartTime != default
                    && r.EndTime != default
                    && (r.EndTime - r.StartTime).TotalMinutes < blueprintMinutes.Value);
                if (tooShortRoom is not null)
                {
                    return Fail(ExamPaperRules.BuildShortShiftDurationError(
                        (tooShortRoom.EndTime - tooShortRoom.StartTime).TotalMinutes,
                        blueprintMinutes.Value));
                }
            }

            var candidateCount = await db.OfficialExamCandidates.AsNoTracking()
                .CountAsync(x => x.SessionId == session.Id, ct);
            var demand = ExamPaperRules.SetDemand(session.ExamDistributionMode, rooms, candidateCount);
            var requiredMinimum = session.ExamDistributionMode == ExamDistributionModes.UniquePerStudent && candidateCount > 0
                ? Math.Max(demand.Minimum, demand.Suggested)
                : demand.Minimum;
            if (requiredSetCount < requiredMinimum)
                return Fail($"CONFLICT: Cần ít nhất {requiredMinimum} bộ đề. Khảo thí cần điều chỉnh yêu cầu trước khi bàn giao.");

            var now = DateTime.UtcNow;
            session.ExamStructureId ??= sets[0].StructureId;

            foreach (var set in sets)
            {
                var sourceType = set.Assignment?.SessionId == session.Id
                    ? SessionSetSourceType.NewAuthored
                    : SessionSetSourceType.FromBank;

                db.OfficialExamSessionSets.Add(new OfficialExamSessionSet
                {
                    Id = Guid.NewGuid(),
                    SessionId = session.Id,
                    SemesterId = session.SemesterId,
                    CourseId = session.CourseId,
                    ExamSetId = set.Id,
                    StructureId = set.StructureId,
                    SourceType = sourceType,
                    HandedOverBy = c.ActorId,
                    HandedOverAt = now
                });

                // Lưu ý v3 3NF: KHÔNG đổi ExamSet.Status sang HANDED_OVER; ExamSet giữ nguyên OFFICIAL trong Ngân hàng môn
                await ExamPaperRules.Record(db, set, c.ActorId, "HANDED_OVER", $"sessionId={session.Id};sourceType={sourceType}", ct);
            }

            session.HandedOverAt = now;
            session.HandedOverBy = c.ActorId;

            var officerRecipients = new List<Guid>();
            if (session.PreparationRequestedBy.HasValue && session.PreparationRequestedBy.Value != Guid.Empty &&
                await db.Users.AsNoTracking().AnyAsync(u => u.Id == session.PreparationRequestedBy.Value && u.IsActive && u.Role == UserRole.ExaminationOfficer, ct))
            {
                officerRecipients.Add(session.PreparationRequestedBy.Value);
            }
            else
            {
                officerRecipients = await db.Users.AsNoTracking()
                    .Where(u => u.IsActive && u.Role == UserRole.ExaminationOfficer)
                    .Select(u => u.Id)
                    .ToListAsync(ct);
            }

            foreach (var officerId in officerRecipients.Distinct())
            {
                db.Notifications.Add(WorkflowNotificationFactory.Create(
                    officerId,
                    WorkflowNotificationTypes.ExamPreparationHandedOver,
                    $"Đã bàn giao {sets.Count} bộ đề {session.Course.Code}",
                    $"Trưởng Bộ môn đã bàn giao {sets.Count} bộ đề cho đợt thi \"{session.Title}\". Bạn có thể phát đề và mở ca thi.",
                    "official_exam_session",
                    session.Id,
                    new Dictionary<string, string?>
                    {
                        ["sessionId"] = session.Id.ToString(),
                        ["courseCode"] = session.Course.Code
                    }));
            }

            await db.SaveChangesAsync(ct);

            var hasPublishedShift = await db.RealExamSessionShifts.AsNoTracking()
                .AnyAsync(sh => sh.SessionId == session.Id && sh.Status != "cancelled" && sh.IsExamPublished, ct);
            var sessionIsRevocable = string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase)
                && !hasPublishedShift;

            var activeHandedOverRaw = await db.OfficialExamSessionSets.AsNoTracking()
                .Where(ss => ss.SessionId == session.Id && ss.RevokedAt == null)
                .OrderBy(ss => ss.HandedOverAt)
                .ThenBy(ss => ss.ExamSet.SetCode)
                .Select(ss => new
                {
                    ss.Id,
                    ss.ExamSetId,
                    ss.ExamSet.SetCode,
                    ss.StructureId,
                    StructureVersion = ss.Structure.Version,
                    ss.SourceType,
                    ss.HandedOverAt,
                    TicketCount = ss.StudentExamTickets.Count()
                })
                .ToListAsync(ct);

            var activeHandedOver = activeHandedOverRaw
                .Select(ss => new SessionHandedOverSetDto(
                    ss.Id,
                    ss.ExamSetId,
                    ss.SetCode,
                    ss.StructureId,
                    ss.StructureVersion,
                    ss.SourceType,
                    ss.HandedOverAt,
                    ss.TicketCount,
                    sessionIsRevocable && ss.TicketCount == 0))
                .ToList();

            var setCodeById = sets.ToDictionary(s => s.Id, s => s.SetCode);
            var pastSemesterUsages = await db.OfficialExamSessionSets.AsNoTracking()
                .Where(ss => ids.Contains(ss.ExamSetId) && ss.RevokedAt == null && ss.SemesterId != session.SemesterId)
                .Select(ss => new
                {
                    ss.ExamSetId,
                    SemesterCode = ss.Semester != null ? ss.Semester.Code : null
                })
                .ToListAsync(ct);

            var reuseWarnings = pastSemesterUsages
                .GroupBy(u => u.ExamSetId)
                .Select(g =>
                {
                    var setCode = setCodeById.GetValueOrDefault(g.Key) ?? g.Key.ToString("N");
                    var semesterCodes = g
                        .Select(x => x.SemesterCode)
                        .Where(code => !string.IsNullOrWhiteSpace(code))
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .OrderBy(code => code, StringComparer.OrdinalIgnoreCase)
                        .ToList();
                    var semesterLabel = semesterCodes.Count > 0
                        ? string.Join(", ", semesterCodes)
                        : "học kỳ trước";
                    return new
                    {
                        SetCode = setCode,
                        Warning = $"Bộ đề {setCode} đã từng được sử dụng ở học kỳ trước ({semesterLabel}, {g.Count()} đợt thi)."
                    };
                })
                .OrderBy(x => x.SetCode, StringComparer.OrdinalIgnoreCase)
                .Select(x => x.Warning)
                .ToArray();

            return Result<object>.Success(new
            {
                SessionId = session.Id,
                HandedOverCount = sets.Count,
                TotalActiveHandedOverCount = activeHandedOver.Count,
                HandedOverAt = now,
                HandedOverSets = activeHandedOver,
                ReuseWarnings = reuseWarnings
            });
        }

        return Fail("VALIDATION: Thao tác không hợp lệ.");
    }

    private async Task<CourseQuestionType> EnsureDefaultQuestionTypeAsync(Guid courseId, Guid actorId, CancellationToken ct)
    {
        var existing = await db.CourseQuestionTypes
            .Where(qt => qt.CourseId == courseId && qt.IsActive)
            .OrderBy(qt => qt.DisplayOrder)
            .ThenBy(qt => qt.CreatedAt)
            .FirstOrDefaultAsync(ct);
        if (existing is not null)
        {
            return existing;
        }

        const string defaultName = "Vấn đáp chuẩn";
        var normalizedDefaultName = defaultName.ToLowerInvariant();
        var inactiveTypes = await db.CourseQuestionTypes
            .Where(qt => qt.CourseId == courseId && !qt.IsActive)
            .OrderBy(qt => qt.DisplayOrder)
            .ThenBy(qt => qt.CreatedAt)
            .ToListAsync(ct);

        var inactiveDefault = inactiveTypes.FirstOrDefault(qt =>
            string.Equals(qt.Name?.Trim(), defaultName, StringComparison.OrdinalIgnoreCase)
            || string.Equals(qt.Name?.Trim().ToLowerInvariant(), normalizedDefaultName, StringComparison.Ordinal));
        if (inactiveDefault is not null)
        {
            inactiveDefault.IsActive = true;
            inactiveDefault.UpdatedAt = DateTime.UtcNow;
            return inactiveDefault;
        }

        var created = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Code = "ORAL_STD",
            Name = defaultName,
            Description = "Loại câu hỏi vấn đáp tiêu chuẩn mặc định của môn học",
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = actorId,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        db.CourseQuestionTypes.Add(created);
        return created;
    }

    private async Task<bool> IsStructureReferencedAsync(Guid structureId, Guid currentSessionId, CancellationToken ct) =>
        await db.ExamSets.AsNoTracking().AnyAsync(s => s.StructureId == structureId && (s.IsActive || s.SessionSets.Any()), ct)
        || await db.ExamAuthoringAssignments.AsNoTracking().AnyAsync(a => a.StructureId == structureId, ct)
        || await db.OfficialExamSessionSets.AsNoTracking().AnyAsync(ss => ss.StructureId == structureId, ct)
        || await db.OfficialExamSessions.AsNoTracking().AnyAsync(o => o.Id != currentSessionId && o.ExamStructureId == structureId, ct)
        || await db.ExamSetQuestions.AsNoTracking().AnyAsync(
            esq => esq.StructureSlotId.HasValue
                && esq.StructureSlot != null
                && esq.StructureSlot.StructureId == structureId, ct)
        || await db.TicketSectionStates.AsNoTracking().AnyAsync(
            tss => tss.Section != null && tss.Section.StructureId == structureId, ct)
        || await db.TicketSlotStates.AsNoTracking().AnyAsync(
            tss => tss.Slot != null && tss.Slot.StructureId == structureId, ct);

    private static void BuildDefaultSectionAndSlots(IApplicationDbContext db, ExamStructure structure, ConfigureExamBlueprint b, Guid defaultQuestionTypeId)
    {
        var difficulties = new List<string>(b.TotalQuestions);
        for (var i = 0; i < b.EasyCount; i++) difficulties.Add(QuestionDifficulty.Easy);
        for (var i = 0; i < b.MediumCount; i++) difficulties.Add(QuestionDifficulty.Medium);
        for (var i = 0; i < b.HardCount; i++) difficulties.Add(QuestionDifficulty.Hard);

        // Tuân thủ luật mới: mỗi Phần (Section) có đúng 1 Vị trí câu hỏi (Slot) — SECTION_REQUIRES_ONE_SLOT.
        var totalMinutes = Math.Max(b.DurationMinutes, b.TotalQuestions);
        structure.DurationMinutes = totalMinutes;
        var baseMinutes = totalMinutes / b.TotalQuestions;
        var extraMinutesCount = totalMinutes % b.TotalQuestions;

        var basePoints = Math.Floor(10.00m / b.TotalQuestions * 100m) / 100m;
        var assignedPoints = 0m;
        for (var idx = 0; idx < b.TotalQuestions; idx++)
        {
            var isLast = idx == b.TotalQuestions - 1;
            var slotPoints = isLast ? Math.Round(10.00m - assignedPoints, 2, MidpointRounding.AwayFromZero) : basePoints;
            assignedPoints += slotPoints;

            var sectionDuration = baseMinutes + (idx < extraMinutesCount ? 1 : 0);
            var section = new ExamStructureSection
            {
                Id = Guid.NewGuid(),
                StructureId = structure.Id,
                OrderIndex = idx + 1,
                Title = b.TotalQuestions == 1 ? "Phần 1: Vấn đáp chính" : $"Phần {idx + 1}: Câu hỏi {idx + 1}",
                Description = b.Name.Trim(),
                DurationMinutes = sectionDuration
            };
            db.ExamStructureSections.Add(section);

            var slot = new ExamStructureSlot
            {
                Id = Guid.NewGuid(),
                SectionId = section.Id,
                StructureId = structure.Id,
                SlotOrderInSection = 1,
                GlobalOrderIndex = idx + 1,
                QuestionTypeId = defaultQuestionTypeId,
                CloId = b.CloIds[idx % b.CloIds.Count],
                Difficulty = difficulties[idx],
                BloomLevel = null,
                MaxPoints = slotPoints,
                InputMode = ExamInputMode.VoiceWithTranscriptEdit,
                TranscriptBufferSeconds = 60,
                HasFollowUp = true,
                MaxFollowUpQuestions = OfficialExamRules.DefaultFollowUpQuestions
            };
            db.ExamStructureSlots.Add(slot);
        }
    }

    private async Task<Result<object>> ChangePaper(ExamPreparationCommand c, CancellationToken ct)
    {
        var set = await db.ExamSets
            .Include(x => x.Course)
            .Include(x => x.Assignment)
                .ThenInclude(a => a!.Session)
            .Include(x => x.ExamSetQuestions).ThenInclude(x => x.ExamQuestion).ThenInclude(x => x.Rubric).ThenInclude(x => x.Criteria)
            .Include(x => x.ExamSetQuestions).ThenInclude(x => x.ExamQuestion).ThenInclude(x => x.Items)
            .AsSplitQuery()
            .FirstOrDefaultAsync(x => x.Id == c.Id, ct);
        if (set is null) return Fail(OfficialExamErrors.ExamSetNotFound);

        if (c.Action == PreparationAction.SaveDraft)
        {
            if (!await ExamPaperRules.CanAuthor(db, set, c.ActorId, c.ActorRole, ct, allowInactive: true)) return Fail(OfficialExamErrors.Forbidden);
            if (!set.IsActive) return Fail("CONFLICT: Bộ đề đã bị xóa trước đó.");
            if (set.Status is not (ExamSetStatus.Draft or ExamSetStatus.NeedsRevision or ExamSetStatus.Rejected)) return Fail(OfficialExamErrors.ExamSetStatusInvalid);
            if (set.Assignment?.Session is { ExamStructureId: Guid activeSessionStructureId }
                && set.Assignment.StructureId != activeSessionStructureId)
            {
                return Fail("CONFLICT: ASSIGNMENT_BLUEPRINT_OUTDATED: Bộ đề/phân công thuộc phiên bản Khung đề cũ không còn khớp với Khung đề hiện tại của kỳ thi, không thể chỉnh sửa hoặc lưu nháp.");
            }
            var error = await ExamPaperRules.SetQuestionsWithSlots(db, set, c.Draft?.SlotAssignments, c.Draft?.QuestionIds, c.ActorId, ct);
            if (error is not null) return Fail(error);
            set.Status = ExamSetStatus.Draft;
            set.ReviewNotes = null;
            set.SubmittedAt = null;
            set.ApprovedAt = null;
            set.ApprovedBy = null;

            foreach (var esq in set.ExamSetQuestions)
            {
                if (esq.ExamQuestion is not null
                    && !esq.IsBankQuestion
                    && esq.ExamQuestion.ApprovalStatus == ApprovalStatus.NeedsRevision)
                {
                    esq.ExamQuestion.ApprovalStatus = ApprovalStatus.Draft;
                    if (esq.ExamQuestion.IsPaperCopy)
                    {
                        esq.ExamQuestion.IsActive = true;
                    }
                }
            }

            var draftPrivateSourceIds = set.ExamSetQuestions
                .Where(esq => !esq.IsBankQuestion && esq.SourceQuestionId.HasValue)
                .Select(esq => esq.SourceQuestionId!.Value)
                .Distinct()
                .ToList();
            if (draftPrivateSourceIds.Count > 0)
            {
                var returnedSources = await db.ExamQuestions
                    .Where(q => draftPrivateSourceIds.Contains(q.Id)
                        && q.CourseId == set.CourseId
                        && !q.IsPaperCopy
                        && !q.IsDeleted
                        && q.ApprovalStatus == ApprovalStatus.NeedsRevision)
                    .ToListAsync(ct);
                foreach (var src in returnedSources)
                {
                    src.ApprovalStatus = ApprovalStatus.Draft;
                }
            }

            await ExamPaperRules.Record(db, set, c.ActorId, "DRAFT_SAVED", null, ct);
        }
        else if (c.Action == PreparationAction.ArchiveDraft)
        {
            if (!await ExamPaperRules.CanAuthor(db, set, c.ActorId, c.ActorRole, ct, allowInactive: true)) return Fail(OfficialExamErrors.Forbidden);
            if (!set.IsActive) return Fail("CONFLICT: Bộ đề đã bị xóa trước đó.");
            if (set.Status is not (ExamSetStatus.Draft or ExamSetStatus.NeedsRevision or ExamSetStatus.Rejected)) return Fail(OfficialExamErrors.ExamSetStatusInvalid);
            if (await db.OfficialExamSessionSets.AsNoTracking().AnyAsync(ss => ss.ExamSetId == set.Id && ss.RevokedAt == null, ct))
                return Fail("CONFLICT: Không thể xóa bộ đề đã được bàn giao cho kỳ thi.");
            var links = set.ExamSetQuestions.ToList();
            if (links.Count > 0)
            {
                db.ExamSetQuestions.RemoveRange(links);
                set.ExamSetQuestions.Clear();
                await ExamPaperRules.RetireUnreferencedPaperCopiesAsync(db, set.Id, links, ct);
                await ExamPaperRules.RetireOrphanedInlineDraftSourcesAsync(db, set.Id, links, ct);
            }
            set.IsActive = false;
            await ExamPaperRules.Record(db, set, c.ActorId, "ARCHIVED", null, ct);
            await db.SaveChangesAsync(ct);
            return Result<object>.Success(new { set.Id, set.IsActive, Action = "ARCHIVED" });
        }
        else
        {
            if (!await OfficialExamAuthorization.OwnsAcademicCourseAsync(db, set.CourseId, c.ActorId, ct)) return Fail(OfficialExamErrors.Forbidden);
            if (!set.IsActive || set.Status != ExamSetStatus.SubmittedForReview) return Fail(OfficialExamErrors.ExamSetStatusInvalid);
            if (set.Assignment?.Session is not null && set.Assignment.Session.Status != "scheduled")
                return Fail("CONFLICT: Kỳ thi gắn với phân công đã qua giai đoạn chuẩn bị đề.");
            if (string.IsNullOrWhiteSpace(c.Review?.Notes) || c.Review.Notes.Length > 2000) return Fail("VALIDATION: Nhập phản hồi tối đa 2000 ký tự.");
            var trimmedNotes = c.Review.Notes.Trim();
            set.Status = c.Action == PreparationAction.Reject ? ExamSetStatus.Rejected : ExamSetStatus.NeedsRevision;
            set.ReviewNotes = trimmedNotes;

            var setCreatedBy = set.CreatedBy;
            var privateSourceIds = new HashSet<Guid>();
            foreach (var esq in set.ExamSetQuestions)
            {
                var q = esq.ExamQuestion;
                if (q is not null
                    && !q.IsDeleted
                    && !esq.IsBankQuestion
                    && (!setCreatedBy.HasValue || q.SubmittedBy == setCreatedBy)
                    && q.ApprovalStatus == ApprovalStatus.SubmittedForReview
                    && (q.BankCurationStatus == BankCurationStatus.PendingCuration || q.IsPaperCopy))
                {
                    q.ApprovalStatus = ApprovalStatus.NeedsRevision;
                    q.ReviewNotes = trimmedNotes;
                    q.IsActive = false;
                }

                if (!esq.IsBankQuestion && esq.SourceQuestionId.HasValue && esq.SourceQuestionId.Value != esq.ExamQuestionId)
                {
                    privateSourceIds.Add(esq.SourceQuestionId.Value);
                }
            }

            if (privateSourceIds.Count > 0)
            {
                var privateSourceList = privateSourceIds.ToList();
                var standalonePendingReviewIds = (await db.QuestionReviewRequestItems.AsNoTracking()
                    .Where(i => privateSourceList.Contains(i.QuestionId) && i.UsageScope == "exam" && i.Decision == "PENDING")
                    .Select(i => i.QuestionId)
                    .Distinct()
                    .ToListAsync(ct))
                    .ToHashSet();

                var otherSubmittedSetSourceIds = (await db.ExamSetQuestions.AsNoTracking()
                    .Where(esq => esq.ExamSetId != set.Id
                        && esq.ExamSet.IsActive
                        && esq.ExamSet.Status == ExamSetStatus.SubmittedForReview
                        && esq.SourceQuestionId.HasValue
                        && privateSourceList.Contains(esq.SourceQuestionId.Value))
                    .Select(esq => esq.SourceQuestionId!.Value)
                    .Distinct()
                    .ToListAsync(ct))
                    .ToHashSet();

                var privateSources = await db.ExamQuestions
                    .Where(q => privateSourceList.Contains(q.Id)
                        && q.CourseId == set.CourseId
                        && !q.IsPaperCopy
                        && !q.IsDeleted
                        && (!setCreatedBy.HasValue || q.SubmittedBy == setCreatedBy)
                        && q.ApprovalStatus == ApprovalStatus.SubmittedForReview)
                    .ToListAsync(ct);

                foreach (var src in privateSources)
                {
                    if (standalonePendingReviewIds.Contains(src.Id) || otherSubmittedSetSourceIds.Contains(src.Id))
                    {
                        continue;
                    }

                    src.ApprovalStatus = ApprovalStatus.NeedsRevision;
                    src.ReviewNotes = trimmedNotes;
                    src.IsActive = false;
                }
            }

            await ExamPaperRules.Record(db, set, c.ActorId, set.Status, set.ReviewNotes, ct);
            if (set.CreatedBy.HasValue && set.CreatedBy.Value != Guid.Empty && set.CreatedBy.Value != c.ActorId &&
                await db.Users.AsNoTracking().AnyAsync(u => u.Id == set.CreatedBy.Value && u.IsActive, ct))
            {
                var isRejected = c.Action == PreparationAction.Reject;
                var courseCode = set.Course?.Code ?? string.Empty;
                db.Notifications.Add(WorkflowNotificationFactory.Create(
                    set.CreatedBy.Value,
                    isRejected ? WorkflowNotificationTypes.ExamSetRejected : WorkflowNotificationTypes.ExamSetNeedsRevision,
                    isRejected ? $"Bộ đề {set.SetCode} bị từ chối" : $"Bộ đề {set.SetCode} cần chỉnh sửa",
                    isRejected
                        ? $"Trưởng Bộ môn đã từ chối bộ đề {set.SetCode}{(string.IsNullOrEmpty(courseCode) ? "" : $" ({courseCode})")}. Lý do: {set.ReviewNotes}"
                        : $"Trưởng Bộ môn yêu cầu chỉnh sửa bộ đề {set.SetCode}{(string.IsNullOrEmpty(courseCode) ? "" : $" ({courseCode})")}. Phản hồi: {set.ReviewNotes}",
                    "exam_set",
                    set.Id,
                    new Dictionary<string, string?>
                    {
                        ["examSetId"] = set.Id.ToString(),
                        ["sessionId"] = set.Assignment?.SessionId?.ToString(),
                        ["assignmentId"] = set.AssignmentId?.ToString(),
                        ["courseCode"] = courseCode
                    }));
            }
        }
        await db.SaveChangesAsync(ct);
        return Result<object>.Success(new { set.Id, set.Status });
    }

    private async Task<Result<object>> ChangeAssignment(ExamPreparationCommand c, CancellationToken ct)
    {
        var assignment = await db.ExamAuthoringAssignments
            .Include(a => a.Course)
                .ThenInclude(course => course.AcademicProgram)
            .Include(a => a.Session)
            .Include(a => a.Structure)
            .FirstOrDefaultAsync(a => a.Id == c.Id, ct);
        if (assignment is null)
            return Fail("NOT_FOUND: Không tìm thấy phân công soạn đề.");

        var session = assignment.Session;
        if (!await OfficialExamAuthorization.OwnsAcademicCourseAsync(db, assignment.CourseId, c.ActorId, ct))
            return Fail(OfficialExamErrors.Forbidden);
        if (!assignment.Course.IsActive) return Fail(OfficialExamErrors.CourseNotFound);
        if (session is not null)
        {
            if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                return Fail("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể thay đổi phân công soạn đề.");
            if (session.Status != "scheduled")
                return Fail("CONFLICT: Kỳ thi đã qua giai đoạn chuẩn bị đề.");
            var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                db,
                session.SemesterId,
                session.CourseId,
                ct);
            if (semesterOpenError is not null)
                return Fail(semesterOpenError);
        }
        if (session is not null)
        {
            var deliveredCount = await db.OfficialExamSessionSets.AsNoTracking()
                .CountAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, ct);
            var quotaMet = deliveredCount > 0
                ? (!session.RequiredSetCount.HasValue || deliveredCount >= session.RequiredSetCount.Value)
                : session.HandedOverAt.HasValue;
            if (quotaMet)
                return Fail("CONFLICT: Kỳ thi đã bàn giao đủ bộ đề theo yêu cầu, không thể chỉnh sửa hoặc gỡ phân công.");
        }

        if (c.Action == PreparationAction.UpdateAssignment)
        {
            var isOutdatedSessionAssignment = session is not null
                && session.ExamStructureId.HasValue
                && assignment.StructureId != session.ExamStructureId.Value;
            if (!isOutdatedSessionAssignment && session is null && !(assignment.Structure?.IsActive ?? false))
                return Fail("CONFLICT: Phiên bản Khung đề của phân công bổ sung kho đã ngừng hoạt động, không thể cập nhật.");

            var b = c.AssignmentUpdate;
            var isCappingOutdatedAssignment = isOutdatedSessionAssignment && b is not null && b.SetCount <= assignment.SetCount;
            if (b is null || b.SetCount is < 1 or > MaxAssignmentSetCount || b.Notes?.Length > 2000)
                return Fail($"VALIDATION: Số đề phải từ 1 đến {MaxAssignmentSetCount}, hạn nộp ở tương lai có múi giờ và không sau hạn bàn giao.");

            if (isOutdatedSessionAssignment && b.SetCount > assignment.SetCount)
                return Fail("CONFLICT: ASSIGNMENT_BLUEPRINT_OUTDATED: Bộ đề/phân công thuộc phiên bản Khung đề cũ không còn khớp với Khung đề hiện tại của kỳ thi, không thể tăng số bộ đề.");

            if (isCappingOutdatedAssignment)
            {
                if (b.Deadline != default && b.Deadline.Kind == DateTimeKind.Unspecified)
                    return Fail($"VALIDATION: Số đề phải từ 1 đến {MaxAssignmentSetCount}, hạn nộp ở tương lai có múi giờ và không sau hạn bàn giao.");
            }
            else if (b.Deadline.Kind == DateTimeKind.Unspecified ||
                b.Deadline.ToUniversalTime() <= DateTime.UtcNow ||
                (session?.PreparationDeadline is not null && b.Deadline.ToUniversalTime() > session.PreparationDeadline.Value))
            {
                return Fail($"VALIDATION: Số đề phải từ 1 đến {MaxAssignmentSetCount}, hạn nộp ở tương lai có múi giờ và không sau hạn bàn giao.");
            }

            var committedSetCount = await db.ExamSets.AsNoTracking()
                .CountAsync(x => x.AssignmentId == assignment.Id
                    && x.IsActive
                    && (x.Status == ExamSetStatus.SubmittedForReview
                        || x.Status == ExamSetStatus.Official
                        || x.Status == ExamSetStatus.HandedOver), ct);
            if (b.SetCount < committedSetCount)
                return Fail($"CONFLICT: Không thể hạ số bộ đề ({b.SetCount}) thấp hơn số bộ đề đã gửi duyệt hoặc đã duyệt chính thức ({committedSetCount}).");

            var newDeadlineUtc = isCappingOutdatedAssignment && b.Deadline == default
                ? assignment.Deadline
                : b.Deadline.ToUniversalTime();
            var newNotes = b.Notes?.Trim();
            var hasScheduleOrCountChange = assignment.SetCount != b.SetCount || assignment.Deadline != newDeadlineUtc;

            db.AuditLogs.Add(new AuditLog
            {
                UserId = c.ActorId,
                EntityName = "exam_authoring_assignments",
                EntityId = assignment.Id,
                Action = "EXAM_AUTHORING_ASSIGNMENT_UPDATED",
                OldValues = JsonSerializer.Serialize(new { assignment.SetCount, assignment.Deadline, assignment.Notes }),
                NewValues = JsonSerializer.Serialize(new { b.SetCount, Deadline = newDeadlineUtc, Notes = newNotes })
            });

            assignment.SetCount = b.SetCount;
            assignment.Deadline = newDeadlineUtc;
            assignment.Notes = newNotes;

            if (hasScheduleOrCountChange && assignment.LecturerId != c.ActorId &&
                await db.Users.AsNoTracking().AnyAsync(u => u.Id == assignment.LecturerId && u.IsActive, ct))
            {
                var dueVn = assignment.Deadline.AddHours(7).ToString("dd/MM/yyyy HH:mm");
                var targetLabel = session is not null ? $"\"{session.Title}\"" : $"ngân hàng môn {assignment.Course.Code}";
                db.Notifications.Add(WorkflowNotificationFactory.Create(
                    assignment.LecturerId,
                    WorkflowNotificationTypes.ExamAuthoringAssigned,
                    $"Cập nhật phân công soạn đề thi {assignment.Course.Code}",
                    $"Trưởng Bộ môn cập nhật phân công soạn đề cho {targetLabel}: {assignment.SetCount} bộ đề (hạn nộp: {dueVn}).",
                    "exam_authoring_assignment",
                    assignment.Id,
                    new Dictionary<string, string?>
                    {
                        ["sessionId"] = session?.Id.ToString(),
                        ["assignmentId"] = assignment.Id.ToString(),
                        ["courseCode"] = assignment.Course.Code
                    }));
            }

            await db.SaveChangesAsync(ct);
            return Result<object>.Success(new { assignment.Id, assignment.SetCount, assignment.Deadline, assignment.Notes });
        }

        var archivedSets = await db.ExamSets
            .Where(x => x.AssignmentId == assignment.Id && !x.IsActive)
            .ToListAsync(ct);
        var archivedIds = archivedSets.Select(x => x.Id).ToList();
        if (archivedSets.Any(x => x.Status == ExamSetStatus.Official) ||
            (archivedIds.Count > 0 && await db.OfficialExamSessionSets.AsNoTracking().AnyAsync(ss => archivedIds.Contains(ss.ExamSetId), ct)))
            return Fail("CONFLICT: Giảng viên đã tạo bộ đề cho phân công này, không thể gỡ phân công.");

        var isOutdatedForDelete = session is not null
            && session.ExamStructureId.HasValue
            && assignment.StructureId != session.ExamStructureId.Value;

        var setsToDetach = new List<ExamSet>(archivedSets);
        if (isOutdatedForDelete)
        {
            var activeOutdatedSets = await db.ExamSets
                .Include(x => x.ExamSetQuestions)
                .Where(x => x.AssignmentId == assignment.Id && x.IsActive)
                .ToListAsync(ct);
            var activeOutdatedSetIds = activeOutdatedSets.Select(x => x.Id).ToList();
            var hasCommittedOrHandedOverActiveSet = activeOutdatedSets.Any(x =>
                    x.Status is not (ExamSetStatus.Draft or ExamSetStatus.NeedsRevision or ExamSetStatus.Rejected))
                || (activeOutdatedSetIds.Count > 0 && await db.OfficialExamSessionSets.AsNoTracking()
                    .AnyAsync(ss => activeOutdatedSetIds.Contains(ss.ExamSetId), ct));

            if (hasCommittedOrHandedOverActiveSet)
                return Fail("CONFLICT: Giảng viên đã gửi duyệt hoặc có bộ đề chính thức cho phân công này; vui lòng hạ số bộ đề về đúng số bộ đã nộp thay vì gỡ phân công.");

            if (activeOutdatedSets.Count > 0)
            {
                var allDraftLinks = new List<ExamSetQuestion>();
                foreach (var outdatedDraft in activeOutdatedSets)
                {
                    var draftLinks = outdatedDraft.ExamSetQuestions.ToList();
                    if (draftLinks.Count > 0)
                    {
                        allDraftLinks.AddRange(draftLinks);
                        db.ExamSetQuestions.RemoveRange(draftLinks);
                        outdatedDraft.ExamSetQuestions.Clear();
                        await ExamPaperRules.RetireUnreferencedPaperCopiesAsync(db, outdatedDraft.Id, draftLinks, ct);
                    }

                    outdatedDraft.IsActive = false;
                    await ExamPaperRules.Record(db, outdatedDraft, c.ActorId, "ARCHIVED", "Tự động lưu trữ bản nháp thuộc Khung đề cũ khi Trưởng Bộ môn gỡ phân công.", ct);
                }

                if (allDraftLinks.Count > 0)
                {
                    await ExamPaperRules.RetireOrphanedInlineDraftSourcesAsync(
                        db,
                        Guid.Empty,
                        allDraftLinks,
                        ct,
                        excludeExamSetIds: activeOutdatedSetIds.ToHashSet());
                }

                // Lưu trạng thái đã lưu trữ (IsActive = false) trước trong cùng giao dịch khóa blueprint,
                // rồi bước tách AssignmentId = null bên dưới hợp lệ 100% theo ProtectExamPapersAsync.
                await db.SaveChangesAsync(ct);
                setsToDetach.AddRange(activeOutdatedSets);
            }
        }
        else if (await db.ExamSets.AsNoTracking().AnyAsync(x => x.AssignmentId == assignment.Id && x.IsActive, ct))
        {
            return Fail("CONFLICT: Giảng viên đã tạo bộ đề cho phân công này, không thể gỡ phân công.");
        }

        foreach (var archived in setsToDetach)
        {
            archived.AssignmentId = null;
        }

        db.AuditLogs.Add(new AuditLog
        {
            UserId = c.ActorId,
            EntityName = "exam_authoring_assignments",
            EntityId = assignment.Id,
            Action = "EXAM_AUTHORING_ASSIGNMENT_DELETED",
            OldValues = JsonSerializer.Serialize(new
            {
                assignment.CourseId,
                assignment.SessionId,
                assignment.StructureId,
                assignment.LecturerId,
                assignment.SetCount,
                assignment.Deadline,
                assignment.Notes
            })
        });

        if (assignment.LecturerId != c.ActorId &&
            await db.Users.AsNoTracking().AnyAsync(u => u.Id == assignment.LecturerId && u.IsActive, ct))
        {
            var targetLabel = session is not null ? $"\"{session.Title}\"" : $"ngân hàng môn {assignment.Course.Code}";
            var removedMetadata = new Dictionary<string, string?>
            {
                ["courseId"] = assignment.CourseId.ToString(),
                ["courseCode"] = assignment.Course.Code
            };
            if (session is not null)
            {
                removedMetadata["sessionId"] = session.Id.ToString();
            }

            db.Notifications.Add(WorkflowNotificationFactory.Create(
                assignment.LecturerId,
                WorkflowNotificationTypes.ExamAuthoringAssignmentRemoved,
                $"Đã gỡ phân công soạn đề thi {assignment.Course.Code}",
                $"Trưởng Bộ môn đã gỡ phân công soạn {assignment.SetCount} bộ đề của bạn cho {targetLabel}.",
                session is not null ? "official_exam_session" : "course",
                session?.Id ?? assignment.CourseId,
                removedMetadata));
        }

        db.ExamAuthoringAssignments.Remove(assignment);
        await db.SaveChangesAsync(ct);
        return Result<object>.Success(new { assignment.Id, Deleted = true });
    }

    private static Result<object> Fail(string message) => Result<object>.Failure(message);
}
