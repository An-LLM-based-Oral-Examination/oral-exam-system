using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;

public sealed class EnterInClassShiftCommandHandler(
    IApplicationDbContext context,
    IValidator<EnterInClassShiftCommand> validator,
    IGradingQueueChannel gradingQueue,
    IPasswordHasher? passwordHasher = null,
    IInClassShiftSecurityMonitor? securityMonitor = null,
    IStorageService? storageService = null)
    : IRequestHandler<EnterInClassShiftCommand, Result<JoinInClassShiftResponse>>
{
    private const int GracePeriodSeconds = TotpPasswordHelper.DefaultGracePeriodSeconds;

    public async Task<Result<JoinInClassShiftResponse>> Handle(
        EnterInClassShiftCommand request,
        CancellationToken cancellationToken)
    {
        var validation = await validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<JoinInClassShiftResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        var outcome = await context.ExecuteInClassJoinAsync(
            request.ShiftId,
            ct => HandleSerialized(request, ct),
            cancellationToken);

        if (outcome.IsInvalidOtp && securityMonitor is not null)
        {
            await securityMonitor.EnsureShiftHydratedAsync(context, request.ShiftId, cancellationToken);

            var studentInfo = await context.Users
                .AsNoTracking()
                .Where(u => u.Id == request.StudentId)
                .Select(u => new { u.StudentCode, u.FullName })
                .FirstOrDefaultAsync(cancellationToken);

            var otpAlert = securityMonitor.RecordFailedOtpAttempt(
                request.ShiftId,
                request.StudentId,
                studentInfo?.StudentCode,
                studentInfo?.FullName,
                request.ClientIpAddress);

            if (otpAlert is not null)
            {
                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.StudentId,
                    Action = "IN_CLASS_OTP_BRUTE_FORCE_ALERT",
                    EntityName = "in_class_exam_shifts",
                    EntityId = request.ShiftId,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        alertId = otpAlert.AlertId,
                        studentId = request.StudentId,
                        studentCode = otpAlert.StudentCode,
                        studentName = otpAlert.StudentName,
                        severity = otpAlert.Severity,
                        message = otpAlert.Message,
                        failedCount = otpAlert.OccurrenceCount
                    }),
                    IpAddress = otpAlert.IpAddress,
                    CreatedAt = otpAlert.OccurredAtUtc
                });
                await context.SaveChangesAsync(cancellationToken);
            }
        }

        // Queue publication is deliberately outside the retryable database transaction.
        if (outcome.ExpiredParticipant is not null)
        {
            securityMonitor?.ClearParticipantHold(request.ShiftId, request.StudentId);
            await InClassShiftAutoSubmit.FinalizeParticipantAsync(
                context,
                gradingQueue,
                outcome.ExpiredParticipant,
                cancellationToken);
        }

        if (outcome.Result.IsSuccess && securityMonitor is not null)
        {
            await securityMonitor.EnsureShiftHydratedAsync(context, request.ShiftId, cancellationToken);
            securityMonitor.ResetFailedOtpAttempts(request.ShiftId, request.StudentId);
            var newlyBoundDevice = securityMonitor.RecordOrVerifyDeviceOnEnter(
                request.ShiftId,
                request.StudentId,
                request.DeviceId,
                request.ClientIpAddress);

            if (newlyBoundDevice)
            {
                var sanitizedDeviceId = IInClassShiftSecurityMonitor.SanitizeDeviceId(request.DeviceId);
                var sanitizedIp = IInClassShiftSecurityMonitor.SanitizeAuditIpAddress(request.ClientIpAddress);
                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.StudentId,
                    Action = "IN_CLASS_DEVICE_BOUND",
                    EntityName = "in_class_exam_shifts",
                    EntityId = request.ShiftId,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        studentId = request.StudentId,
                        deviceId = sanitizedDeviceId,
                        ipAddress = sanitizedIp
                    }),
                    IpAddress = sanitizedIp,
                    CreatedAt = DateTime.UtcNow
                });
                await context.SaveChangesAsync(cancellationToken);
            }

            if (securityMonitor.IsParticipantOnHold(request.ShiftId, request.StudentId, out var holdReason))
            {
                return Result<JoinInClassShiftResponse>.Success(
                    outcome.Result.Value with { IsOnHold = true, HoldReason = holdReason });
            }
        }

        return outcome.Result;
    }

    private async Task<JoinMutationOutcome> HandleSerialized(
        EnterInClassShiftCommand request,
        CancellationToken cancellationToken)
    {
        var shift = await context.InClassExamShifts
            .Include(s => s.Class)
                .ThenInclude(c => c.Course)
            .Include(s => s.Class)
                .ThenInclude(c => c.CourseOffering)
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Failure(InClassShiftErrors.ShiftNotFound);
        }

        if (!await InClassShiftAcademicContext.IsOperationalAsync(context, shift.Class, cancellationToken))
        {
            return Failure(InClassShiftErrors.ClassNotFound);
        }

        if (InClassShiftLifecycle.TryCloseIfDue(shift, DateTime.UtcNow))
        {
            await context.SaveChangesAsync(cancellationToken);
            securityMonitor?.ClearShiftHolds(shift.Id);
        }

        if (shift.Status is "CLOSED" or "ENDED")
        {
            return Failure(InClassShiftErrors.ShiftClosed);
        }

        if (shift.IsLocked || shift.Status == "FINALIZED")
        {
            return Failure(InClassShiftErrors.ShiftLocked);
        }

        if (shift.Status != "IN_PROGRESS")
        {
            return Failure(InClassShiftErrors.ShiftNotOpen);
        }

        bool isEnrolled = await context.ClassEnrollments
            .AsNoTracking()
            .AnyAsync(
                e => e.ClassId == shift.ClassId && e.StudentId == request.StudentId && e.Status == "enrolled",
                cancellationToken);

        if (!isEnrolled)
        {
            return Failure(InClassShiftErrors.StudentNotEnrolled);
        }

        DateTime utcNow = DateTime.UtcNow;
        string normalizedOtp = request.OtpCode.Trim();

        // 1. Kiểm tra theo thuật toán TOTP 5 phút (kèm Grace Period 60s ở cửa sổ liền kề)
        bool isValidOtp = TotpPasswordHelper.ValidateCode(
            shift.TotpSecretKey,
            normalizedOtp,
            utcNow,
            gracePeriodSeconds: GracePeriodSeconds);

        // 2. Fallback đối chiếu với bản ghi mật khẩu lưu trong DB (qua PasswordHash PBKDF2-SHA256, kèm tương thích ngược PlainCode 6 chữ số trong test cũ)
        if (!isValidOtp)
        {
            DateTime graceCutoff = utcNow.AddSeconds(-GracePeriodSeconds);
            var activePasswords = await context.InClassShiftPasswords
                .AsNoTracking()
                .Where(p => p.ShiftId == shift.Id &&
                            p.ValidFrom <= utcNow &&
                            ((p.GraceUntil.HasValue && p.GraceUntil.Value >= utcNow) ||
                             (!p.GraceUntil.HasValue && p.ValidTo >= graceCutoff)))
                .Select(p => new { p.PlainCode, p.PasswordHash })
                .ToListAsync(cancellationToken);

            foreach (var p in activePasswords)
            {
                if ((passwordHasher is not null &&
                     !string.IsNullOrWhiteSpace(p.PasswordHash) &&
                     passwordHasher.Verify(normalizedOtp, p.PasswordHash)) ||
                    TotpPasswordHelper.VerifyPbkdf2Hash(normalizedOtp, p.PasswordHash) ||
                    (!string.Equals(p.PlainCode, TotpPasswordHelper.RedactedPlainCode, StringComparison.Ordinal) &&
                     p.PlainCode.Length == TotpPasswordHelper.DefaultDigits &&
                     normalizedOtp.Length == TotpPasswordHelper.DefaultDigits &&
                     CryptographicOperations.FixedTimeEquals(
                         Encoding.UTF8.GetBytes(p.PlainCode),
                         Encoding.UTF8.GetBytes(normalizedOtp))))
                {
                    isValidOtp = true;
                    break;
                }
            }
        }

        if (!isValidOtp)
        {
            return new JoinMutationOutcome(
                Result<JoinInClassShiftResponse>.Failure(InClassShiftErrors.InvalidOtp),
                IsInvalidOtp: true);
        }

        int targetQuestionCount = Math.Clamp(shift.TotalQuestionsPerStudent <= 0 ? 1 : shift.TotalQuestionsPerStudent, 1, 10);

        var existingParticipant = await context.InClassShiftParticipants
            .FirstOrDefaultAsync(
                p => p.ShiftId == shift.Id && p.StudentId == request.StudentId,
                cancellationToken);

        if (existingParticipant is not null)
        {
            if (existingParticipant.Status == "SUSPENDED") return Failure("CONFLICT: Bạn đã bị đình chỉ trong ca này.");
            if (string.Equals(existingParticipant.Status, "ABSENT", StringComparison.OrdinalIgnoreCase))
            {
                return Failure("CONFLICT: Sinh viên đang ở trạng thái vắng mặt (ABSENT), không thể tham gia lại ca kiểm tra này.");
            }

            if (IsCompletedParticipation(existingParticipant.Status))
            {
                return Failure(InClassShiftErrors.AlreadyParticipated);
            }

            var existingIds = ParseGuidList(existingParticipant.AssignedQuestionIdsJson);
            if (existingIds.Count == 0 && existingParticipant.AssignedQuestionId.HasValue)
            {
                existingIds.Add(existingParticipant.AssignedQuestionId.Value);
            }

            if (existingIds.Count == 0)
            {
                existingIds = await AllocateQuestionsForStudentAsync(shift, targetQuestionCount, cancellationToken);
                if (existingIds.Count < targetQuestionCount)
                {
                    return Failure(InClassShiftErrors.InsufficientQuestionPool);
                }

                existingParticipant.AssignedQuestionId = existingIds[0];
                existingParticipant.AssignedQuestionIdsJson = JsonSerializer.Serialize(existingIds);
                await context.SaveChangesAsync(cancellationToken);
            }

            if (InClassShiftLifecycle.IsPersonalExamTimeExpired(existingParticipant, shift, utcNow))
            {
                return new JoinMutationOutcome(
                    Result<JoinInClassShiftResponse>.Failure(InClassShiftErrors.ExamTimeExpired),
                    existingParticipant);
            }

            var existingDtos = await LoadQuestionDtosAsync(existingIds, cancellationToken);
            InClassBlueprint.Attach(shift.ResultSectionsJson, existingDtos);
            var existingEndsAt = InClassShiftLifecycle.GetPersonalExamEndsAt(existingParticipant, shift);
            return Success(new JoinInClassShiftResponse(
                shift.Id,
                existingParticipant.StudentId,
                shift.ShiftName,
                existingParticipant.Status,
                existingParticipant.JoinedAt,
                existingParticipant.AssignedQuestionId,
                existingDtos.FirstOrDefault(),
                existingIds,
                existingDtos,
                targetQuestionCount,
                shift.HasFollowUp,
                shift.HasFollowUp ? shift.MaxFollowUpQuestions : 0,
                existingEndsAt,
                InClassShiftLifecycle.GetRemainingExamSeconds(existingEndsAt, utcNow)
            ));
        }

        var assignedQuestionIds = await AllocateQuestionsForStudentAsync(shift, targetQuestionCount, cancellationToken);
        if (assignedQuestionIds.Count < targetQuestionCount)
        {
            return Failure(InClassShiftErrors.InsufficientQuestionPool);
        }

        var assignedQuestionDtos = await LoadQuestionDtosAsync(assignedQuestionIds, cancellationToken);
        InClassBlueprint.Attach(shift.ResultSectionsJson, assignedQuestionDtos);

        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = request.StudentId,
            AssignedQuestionId = assignedQuestionIds[0],
            AssignedQuestionIdsJson = JsonSerializer.Serialize(assignedQuestionIds),
            JoinedAt = utcNow,
            Status = "JOINED"
        };

        context.InClassShiftParticipants.Add(participant);
        await context.SaveChangesAsync(cancellationToken);

        var examEndsAt = InClassShiftLifecycle.GetPersonalExamEndsAt(participant, shift);
        var response = new JoinInClassShiftResponse(
            shift.Id,
            participant.StudentId,
            shift.ShiftName,
            participant.Status,
            participant.JoinedAt,
            participant.AssignedQuestionId,
            assignedQuestionDtos.FirstOrDefault(),
            assignedQuestionIds,
            assignedQuestionDtos,
            targetQuestionCount,
            shift.HasFollowUp,
            shift.HasFollowUp ? shift.MaxFollowUpQuestions : 0,
            examEndsAt,
            InClassShiftLifecycle.GetRemainingExamSeconds(examEndsAt, utcNow)
        );

        return Success(response);
    }

    private static JoinMutationOutcome Failure(string error) =>
        new(Result<JoinInClassShiftResponse>.Failure(error));

    private static JoinMutationOutcome Success(JoinInClassShiftResponse response) =>
        new(Result<JoinInClassShiftResponse>.Success(response));

    private sealed record JoinMutationOutcome(
        Result<JoinInClassShiftResponse> Result,
        InClassShiftParticipant? ExpiredParticipant = null,
        bool IsInvalidOtp = false);

    /// <summary>
    /// Phân bổ bộ N câu hỏi từ kho câu hỏi luyện tập (PracticeQuestions) đã APPROVED của môn học (cô lập R8),
    /// hỗ trợ chế độ ALL_COURSE_BANK / SELECTED_CLOS (cùng tương thích ngược SELECTED_POOL cho ca cũ),
    /// cân bằng giữa các CLO & độ khó đã chọn và ưu tiên câu hỏi ít xuất hiện nhất trong ca thi (Anti-Collision).
    /// </summary>
    private async Task<List<Guid>> AllocateQuestionsForStudentAsync(
        InClassExamShift shift,
        int targetCount,
        CancellationToken cancellationToken)
    {
        var baseQuery = context.PracticeQuestions
            .AsNoTracking()
            .Where(q => q.CourseId == shift.Class.CourseId &&
                        q.ApprovalStatus == ApprovalStatus.Approved &&
                        q.IsActive &&
                        !q.IsDeleted);

        var mode = (shift.QuestionPoolMode ?? InClassShiftPoolConfig.AllCourseBank).Trim().ToUpperInvariant();
        var selectedCloIds = new List<Guid>();
        var orderedTypeAllocations = new List<(Guid QuestionTypeId, int QuestionCount)>();

        if (mode == InClassShiftPoolConfig.QuestionTypes)
        {
            var allocations = await context.InClassShiftTypeAllocations
                .AsNoTracking()
                .Include(a => a.QuestionType)
                .Where(a => a.ShiftId == shift.Id)
                .OrderBy(a => a.QuestionType.DisplayOrder)
                .ThenBy(a => a.QuestionType.Name)
                .ThenBy(a => a.QuestionTypeId)
                .Select(a => new
                {
                    a.QuestionTypeId,
                    a.QuestionCount,
                    IsActive = a.QuestionType.IsActive,
                    ArchetypeCode = a.QuestionType.ArchetypeCode
                })
                .ToListAsync(cancellationToken);

            if (allocations.Count == 0 ||
                allocations.Any(a => !a.IsActive || PracticeQuestionDtoHelper.IsPart4Archetype(a.ArchetypeCode)))
            {
                return new List<Guid>();
            }

            orderedTypeAllocations = allocations
                .Select(a => (a.QuestionTypeId, a.QuestionCount))
                .ToList();

            var allocatedTypeIds = orderedTypeAllocations.Select(a => a.QuestionTypeId).ToList();
            baseQuery = baseQuery.Where(q =>
                q.QuestionTypeId.HasValue && allocatedTypeIds.Contains(q.QuestionTypeId.Value));

            var selectedBasketIds = await context.InClassShiftSelectedQuestions
                .AsNoTracking()
                .Where(sq => sq.ShiftId == shift.Id)
                .Select(sq => sq.PracticeQuestionId)
                .ToListAsync(cancellationToken);

            if (selectedBasketIds.Count == 0)
            {
                selectedBasketIds = ParseGuidList(shift.SelectedQuestionIdsJson);
            }

            if (selectedBasketIds.Count > 0)
            {
                baseQuery = baseQuery.Where(q => selectedBasketIds.Contains(q.Id));
            }
        }
        else if (mode == InClassShiftPoolConfig.SelectedPoolLegacy)
        {
            var poolIds = ParseGuidList(shift.SelectedQuestionIdsJson);
            if (poolIds.Count == 0)
            {
                return new List<Guid>();
            }

            baseQuery = baseQuery.Where(q => poolIds.Contains(q.Id));
        }
        else if (mode == InClassShiftPoolConfig.SelectedClos)
        {
            selectedCloIds = InClassShiftPoolConfig.ParseGuidList(shift.SelectedCloIdsJson);
            if (selectedCloIds.Count == 0)
            {
                return new List<Guid>();
            }

            var activeCloIds = await context.CourseClos
                .AsNoTracking()
                .Where(c =>
                    c.CourseId == shift.Class.CourseId &&
                    c.IsActive &&
                    selectedCloIds.Contains(c.Id))
                .Select(c => c.Id)
                .ToListAsync(cancellationToken);

            if (activeCloIds.Count != selectedCloIds.Count)
            {
                return new List<Guid>();
            }

            baseQuery = baseQuery.Where(q => q.CloId.HasValue && activeCloIds.Contains(q.CloId.Value));
        }

        var rawQuestions = await baseQuery
            .Include(q => q.QuestionType)
            .Select(q => new
            {
                q.Id,
                q.CloId,
                q.QuestionTypeId,
                q.Difficulty,
                ArchetypeCode = q.QuestionType != null ? q.QuestionType.ArchetypeCode : null
            })
            .ToListAsync(cancellationToken);

        var allowedDiffs = mode == InClassShiftPoolConfig.SelectedPoolLegacy
            ? InClassShiftPoolConfig.CanonicalDifficulties.ToHashSet(StringComparer.Ordinal)
            : InClassShiftPoolConfig.ParseStoredDifficulties(shift.SelectedDifficultiesJson)
                .ToHashSet(StringComparer.Ordinal);

        var candidates = new List<PoolCandidateQuestion>(rawQuestions.Count);
        foreach (var q in rawQuestions)
        {
            if (PracticeQuestionDtoHelper.IsPart4Archetype(q.ArchetypeCode))
            {
                continue;
            }

            if (InClassShiftPoolConfig.TryNormalizeDifficulty(q.Difficulty, out var canonicalDiff) &&
                allowedDiffs.Contains(canonicalDiff))
            {
                candidates.Add(new PoolCandidateQuestion(q.Id, q.CloId, canonicalDiff, q.QuestionTypeId));
            }
        }

        if (candidates.Count < targetCount)
        {
            return new List<Guid>();
        }

        var existingParticipants = await context.InClassShiftParticipants
            .AsNoTracking()
            .Where(p => p.ShiftId == shift.Id)
            .Select(p => new { p.AssignedQuestionId, p.AssignedQuestionIdsJson })
            .ToListAsync(cancellationToken);

        var usageCounts = candidates.ToDictionary(q => q.Id, _ => 0);

        foreach (var p in existingParticipants)
        {
            var ids = ParseGuidList(p.AssignedQuestionIdsJson);
            if (ids.Count == 0 && p.AssignedQuestionId.HasValue)
            {
                ids.Add(p.AssignedQuestionId.Value);
            }

            foreach (var id in ids.Distinct())
            {
                if (usageCounts.ContainsKey(id))
                {
                    usageCounts[id]++;
                }
            }
        }

        if (mode == InClassShiftPoolConfig.QuestionTypes)
        {
            var selected = InClassShiftPoolConfig.AllocateQuestionsByType(candidates, orderedTypeAllocations, usageCounts);
            return InClassBlueprint.Order(InClassBlueprint.Read(shift.ResultSectionsJson), selected, candidates);
        }

        return InClassShiftPoolConfig.AllocateBalancedQuestions(
            candidates,
            mode,
            selectedCloIds,
            targetCount,
            usageCounts);
    }

    private Task<List<InClassAssignedQuestionDto>> LoadQuestionDtosAsync(
        IReadOnlyList<Guid> questionIds,
        CancellationToken cancellationToken) =>
        InClassQuestionDtoLoader.LoadOrderedAsync(context, storageService, questionIds, cancellationToken);

    internal static List<Guid> ParseGuidList(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return new List<Guid>();
        }

        try
        {
            var parsed = JsonSerializer.Deserialize<List<Guid>>(json);
            return parsed?.Where(id => id != Guid.Empty).Distinct().ToList() ?? new List<Guid>();
        }
        catch
        {
            return new List<Guid>();
        }
    }

    public static bool IsCompletedParticipation(string? status)
    {
        if (string.IsNullOrWhiteSpace(status)) return false;
        return status.Equals("SUSPENDED", StringComparison.OrdinalIgnoreCase)
            || status.Equals("SUBMITTED", StringComparison.OrdinalIgnoreCase)
            || status.Equals("GRADED", StringComparison.OrdinalIgnoreCase)
            || status.Equals("FINALIZED", StringComparison.OrdinalIgnoreCase)
            || status.Equals("COMPLETED", StringComparison.OrdinalIgnoreCase)
            || status.Equals("ABSENT", StringComparison.OrdinalIgnoreCase);
    }
}
