using System;
using System.Linq;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ReassignExamShiftStaff;

public sealed class ReassignExamShiftStaffCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<ReassignExamShiftStaffCommand, Result<ReassignExamShiftStaffResponseDto>>
{
    private const int MaxReasonLength = 500;
    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<ReassignExamShiftStaffResponseDto>> Handle(
        ReassignExamShiftStaffCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context,
                request.ActorUserId,
                request.ActorRole,
                UserRole.ExaminationOfficer,
                cancellationToken))
        {
            return Result<ReassignExamShiftStaffResponseDto>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.ShiftId == Guid.Empty)
        {
            return Result<ReassignExamShiftStaffResponseDto>.Failure("VALIDATION: Mã ca thi không được để trống.");
        }

        if (request.ProctorUserId == Guid.Empty)
        {
            return Result<ReassignExamShiftStaffResponseDto>.Failure("VALIDATION: Vui lòng chọn Giám thị hợp lệ.");
        }

        if (request.ExaminerUserId == Guid.Empty)
        {
            return Result<ReassignExamShiftStaffResponseDto>.Failure("VALIDATION: Vui lòng chọn Giám khảo hợp lệ.");
        }

        if (request.ProctorUserId == request.ExaminerUserId)
        {
            return Result<ReassignExamShiftStaffResponseDto>.Failure(
                "VALIDATION: Giám thị và Giám khảo phải là hai người khác nhau.");
        }

        var trimmedReason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();
        if (trimmedReason is { Length: > MaxReasonLength })
        {
            return Result<ReassignExamShiftStaffResponseDto>.Failure(
                $"VALIDATION: Lý do đổi nhân sự không được vượt quá {MaxReasonLength} ký tự.");
        }

        return await context.ExecuteOfficialShiftScheduleBatchAsync(
            batchCt => context.ExecuteShiftMutationAsync(
                request.ShiftId,
                isOfficial: true,
                async ct =>
                {
                    var shift = await context.RealExamSessionShifts
                        .Include(s => s.ProctorUser)
                        .Include(s => s.ExaminerUser)
                        .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

                    if (shift is null)
                    {
                        return Result<ReassignExamShiftStaffResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
                    }

                    if (string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
                    {
                        return Result<ReassignExamShiftStaffResponseDto>.Failure(
                            "CONFLICT: Không thể thay đổi nhân sự cho ca thi đã bị hủy.");
                    }

                    var hasPublishedGrades = await context.StudentExamTickets
                        .AsNoTracking()
                        .AnyAsync(
                            t => t.ShiftId == shift.Id
                                && (t.Status == ExamTicketStatus.Published || t.GradesPublishedAt.HasValue),
                            ct);

                    if (hasPublishedGrades)
                    {
                        return Result<ReassignExamShiftStaffResponseDto>.Failure(
                            "CONFLICT: Ca thi đã công bố điểm, không thể thay đổi nhân sự Giám thị/Giám khảo.");
                    }

                    var proctor = await context.Users
                        .AsNoTracking()
                        .Where(u => u.Id == request.ProctorUserId && u.IsActive && u.Role == UserRole.Proctor)
                        .Select(u => new { u.Id, u.FullName })
                        .FirstOrDefaultAsync(ct);

                    if (proctor is null)
                    {
                        return Result<ReassignExamShiftStaffResponseDto>.Failure(
                            "UNPROCESSABLE: Giám thị phải là tài khoản Giám thị (proctor) đang hoạt động.");
                    }

                    var examiner = await context.Users
                        .AsNoTracking()
                        .Where(u => u.Id == request.ExaminerUserId && u.IsActive && u.Role == UserRole.Lecturer)
                        .Select(u => new { u.Id, u.FullName })
                        .FirstOrDefaultAsync(ct);

                    if (examiner is null)
                    {
                        return Result<ReassignExamShiftStaffResponseDto>.Failure(
                            "UNPROCESSABLE: Giám khảo phải là tài khoản Giảng viên (lecturer) đang hoạt động.");
                    }

                    // Chỉ kiểm tra trùng khung giờ khi ca chưa kết thúc; ca đã completed cho phép đổi Giám khảo hậu kiểm bất đồng bộ.
                    if (!string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase))
                    {
                        var staffConflict = await OfficialExamSchedulingHelper.FindStaffScheduleConflictAsync(
                            context,
                            OfficialExamSchedulingHelper.NormalizeUtc(shift.StartTime),
                            OfficialExamSchedulingHelper.NormalizeUtc(shift.EndTime),
                            proctor.Id,
                            examiner.Id,
                            excludeShiftId: shift.Id,
                            ct);

                        if (staffConflict is not null)
                        {
                            return Result<ReassignExamShiftStaffResponseDto>.Failure(staffConflict);
                        }
                    }

                    var now = _clock.GetUtcNow().UtcDateTime;
                    var oldProctorId = shift.ProctorUserId;
                    var oldProctorName = shift.ProctorUser?.FullName;
                    var oldExaminerId = shift.ExaminerUserId;
                    var oldExaminerName = shift.ExaminerUser?.FullName;

                    shift.ProctorUserId = proctor.Id;
                    shift.ExaminerUserId = examiner.Id;

                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = request.ActorUserId,
                        Action = "OFFICIAL_SHIFT_STAFF_REASSIGNED",
                        EntityName = "real_exam_session_shifts",
                        EntityId = shift.Id,
                        OldValues = JsonSerializer.Serialize(new
                        {
                            proctorUserId = oldProctorId,
                            proctorName = oldProctorName,
                            examinerUserId = oldExaminerId,
                            examinerName = oldExaminerName
                        }, AuditJsonOptions),
                        NewValues = JsonSerializer.Serialize(new
                        {
                            proctorUserId = proctor.Id,
                            proctorName = proctor.FullName,
                            examinerUserId = examiner.Id,
                            examinerName = examiner.FullName,
                            reason = trimmedReason
                        }, AuditJsonOptions),
                        CreatedAt = now
                    });

                    await context.SaveChangesAsync(ct);

                    return Result<ReassignExamShiftStaffResponseDto>.Success(
                        new ReassignExamShiftStaffResponseDto(
                            shift.Id,
                            proctor.Id,
                            proctor.FullName,
                            examiner.Id,
                            examiner.FullName,
                            now));
                },
                batchCt),
            cancellationToken);
    }
}
