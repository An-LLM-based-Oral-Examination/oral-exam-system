using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;

internal static class CandidateRosterImportMode
{
    public const string Replace = "REPLACE";
    public const string Append = "APPEND";

    public static bool TryNormalize(string? raw, out string normalized)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            normalized = Replace;
            return true;
        }

        var trimmed = raw.Trim().ToUpperInvariant();
        if (trimmed is Replace or Append)
        {
            normalized = trimmed;
            return true;
        }

        normalized = string.Empty;
        return false;
    }
}

internal sealed record CandidateRosterEvaluation(
    Guid SessionId,
    string ExamAttemptType,
    string Mode,
    CandidateRosterImportPreviewResponse Preview,
    IReadOnlyList<Guid> ValidStudentIds,
    IReadOnlyList<Guid> NetNewStudentIds,
    IReadOnlyList<Guid> RevocableTicketIds);

internal static class CandidateRosterImportEvaluator
{
    public static async Task<Result<CandidateRosterEvaluation>> EvaluateAsync(
        IApplicationDbContext context,
        Guid sessionId,
        string? rawMode,
        IReadOnlyList<CandidateRosterImportRow>? rows,
        CancellationToken cancellationToken,
        TimeProvider? clock = null)
    {
        if (sessionId == Guid.Empty)
        {
            return Result<CandidateRosterEvaluation>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (!CandidateRosterImportMode.TryNormalize(rawMode, out var mode))
        {
            return Result<CandidateRosterEvaluation>.Failure(
                "BAD_REQUEST: Chế độ cập nhật danh sách không hợp lệ. Vui lòng chọn \"Thay thế danh sách cũ\" hoặc \"Thêm vào danh sách hiện có\".");
        }

        if (rows is null || rows.Count == 0)
        {
            return Result<CandidateRosterEvaluation>.Failure(
                "BAD_REQUEST: Tệp danh sách thí sinh không có dòng dữ liệu nào. Vui lòng kiểm tra lại tệp tải lên.");
        }

        if (rows.Count > OfficialExamRules.MaxCandidateRosterRows)
        {
            return Result<CandidateRosterEvaluation>.Failure(
                $"UNPROCESSABLE: Danh sách thí sinh vượt quá giới hạn tối đa {OfficialExamRules.MaxCandidateRosterRows} dòng.");
        }

        var session = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => new
            {
                s.Id,
                s.CourseId,
                s.SemesterId,
                s.ExamAttemptType,
                s.Status
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (session is null)
        {
            return Result<CandidateRosterEvaluation>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        var normalizedSessionStatus = session.Status?.Trim().ToLowerInvariant() ?? "scheduled";
        if (normalizedSessionStatus is "concluded" or "cancelled")
        {
            return Result<CandidateRosterEvaluation>.Failure(
                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Đợt thi đã kết thúc hoặc đã hủy nên không thể cập nhật danh sách thí sinh.");
        }

        if (normalizedSessionStatus is "grading" or "auditing")
        {
            return Result<CandidateRosterEvaluation>.Failure(
                "CONFLICT: Đợt thi đang trong giai đoạn chấm/hậu kiểm nên không thể cập nhật danh sách thí sinh.");
        }

        var resolvedSemesterId = session.SemesterId;
        if (resolvedSemesterId == Guid.Empty)
        {
            resolvedSemesterId = await context.Courses
                .AsNoTracking()
                .Where(c => c.Id == session.CourseId)
                .Select(c => c.SemesterId)
                .FirstOrDefaultAsync(cancellationToken);
        }

        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            context,
            resolvedSemesterId,
            session.CourseId,
            cancellationToken,
            clock);
        if (semesterOpenError is not null)
        {
            return Result<CandidateRosterEvaluation>.Failure(semesterOpenError);
        }

        var nowUtc = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var activeShifts = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(sh => sh.SessionId == session.Id && sh.Status.ToLower() != ExamShiftWindow.Cancelled)
            .Select(sh => new
            {
                sh.Id,
                sh.Status,
                sh.StartTime,
                sh.EndTime,
                sh.IsExamPublished,
                sh.PublishedAt
            })
            .ToListAsync(cancellationToken);

        var sessionShiftIds = activeShifts.Select(sh => sh.Id).ToList();
        var existingTickets = sessionShiftIds.Count == 0
            ? []
            : await context.StudentExamTickets
                .AsNoTracking()
                .Where(t => sessionShiftIds.Contains(t.ShiftId))
                .Select(t => new
                {
                    t.Id,
                    t.ShiftId,
                    t.StudentId
                })
                .ToListAsync(cancellationToken);

        if (mode == CandidateRosterImportMode.Replace)
        {
            var hasPublishedOrStartedShift = !string.Equals(normalizedSessionStatus, "scheduled", StringComparison.OrdinalIgnoreCase)
                || activeShifts.Any(sh =>
                    sh.IsExamPublished
                    || sh.PublishedAt.HasValue
                    || !string.Equals(sh.Status, "scheduled", StringComparison.OrdinalIgnoreCase)
                    || (sh.StartTime != default && OfficialExamSchedulingHelper.NormalizeUtc(sh.StartTime) <= nowUtc)
                    || (sh.EndTime != default && OfficialExamSchedulingHelper.NormalizeUtc(sh.EndTime) <= nowUtc));

            var hasSystemFaultHistory = await context.AuditLogs.AsNoTracking().AnyAsync(
                a => a.EntityName == "official_exam_sessions"
                    && a.EntityId == session.Id
                    && a.Action == UpdateExamShiftStatus.UpdateExamShiftStatusCommandHandler.ExposedExamSetAuditAction,
                cancellationToken);

            var hasTicketEvidenceOrAttendanceHistory = false;
            if (!hasPublishedOrStartedShift && !hasSystemFaultHistory && sessionShiftIds.Count > 0)
            {
                var sessionTicketsQuery = context.StudentExamTickets.Where(t => sessionShiftIds.Contains(t.ShiftId));
                hasTicketEvidenceOrAttendanceHistory =
                    (existingTickets.Count > 0 && await ShiftMutationGuard.HasProtectedTicketActivityAsync(context, sessionTicketsQuery, cancellationToken))
                    || await context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(
                        sub => sessionTicketsQuery.Any(t => t.Id == sub.TicketId), cancellationToken)
                    || await context.ExamAntiCheatLogs.AsNoTracking().AnyAsync(
                        log => sessionShiftIds.Contains(log.ShiftId) || sessionTicketsQuery.Any(t => t.Id == log.TicketId), cancellationToken)
                    || await context.AppealRequests.AsNoTracking().AnyAsync(
                        appeal => sessionTicketsQuery.Any(t => t.Id == appeal.TicketId), cancellationToken);
            }

            if (hasPublishedOrStartedShift || hasSystemFaultHistory || hasTicketEvidenceOrAttendanceHistory)
            {
                return Result<CandidateRosterEvaluation>.Failure(
                    "CONFLICT: Đợt thi đã tới giờ bắt đầu, đã mở đề hoặc đã có thí sinh điểm danh/làm bài nên không thể thay thế toàn bộ danh sách. Vui lòng chọn \"Thêm vào danh sách hiện có\" để bổ sung thí sinh mới.");
            }
        }

        var existingCandidateIds = (await context.OfficialExamCandidates
            .AsNoTracking()
            .Where(c => c.SessionId == session.Id)
            .Select(c => c.StudentId)
            .ToListAsync(cancellationToken))
            .ToHashSet();

        var enrolledStudentIds = resolvedSemesterId != Guid.Empty
            ? (await OfficialExamSchedulingHelper.GetEligibleEnrolledStudentIdsAsync(
                context, session.CourseId, resolvedSemesterId, cancellationToken)).ToHashSet()
            : new HashSet<Guid>();

        var upperCodes = rows
            .Select(r => r.StudentCode?.Trim() ?? string.Empty)
            .Where(c => c.Length > 0)
            .Select(c => c.ToUpperInvariant())
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var matchedUsers = upperCodes.Count == 0
            ? []
            : await context.Users
                .AsNoTracking()
                .Where(u => u.StudentCode != null && upperCodes.Contains(u.StudentCode.ToUpper()))
                .Select(u => new
                {
                    u.Id,
                    u.StudentCode,
                    u.FullName,
                    u.Email,
                    u.Role,
                    u.IsActive
                })
                .ToListAsync(cancellationToken);

        var userByCode = matchedUsers
            .Where(u => !string.IsNullOrWhiteSpace(u.StudentCode))
            .GroupBy(u => u.StudentCode!.Trim(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var seenCodesInFile = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var previewRows = new List<CandidateRosterImportPreviewRowDto>(rows.Count);
        var issues = new List<CandidateRosterImportIssue>();
        var validStudentIds = new List<Guid>(rows.Count);
        var netNewStudentIds = new List<Guid>(rows.Count);
        var unenrolledWarningCodesSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        var validCount = 0;
        var invalidCount = 0;
        var duplicateCount = 0;

        foreach (var row in rows)
        {
            var code = row.StudentCode?.Trim() ?? string.Empty;
            var rowIssues = new List<string>();

            if (string.IsNullOrWhiteSpace(code))
            {
                rowIssues.Add("MSSV không được để trống.");
            }
            else if (!seenCodesInFile.Add(code))
            {
                duplicateCount++;
                rowIssues.Add($"MSSV '{code}' bị lặp lại trong tệp tải lên.");
            }

            Guid? studentId = null;
            string? fullName = row.FullName;
            string? email = null;
            var isEnrolled = false;
            var alreadyInSession = false;

            if (rowIssues.Count == 0)
            {
                if (!userByCode.TryGetValue(code, out var user))
                {
                    rowIssues.Add($"Không tìm thấy tài khoản sinh viên có MSSV '{code}'.");
                }
                else
                {
                    studentId = user.Id;
                    fullName = user.FullName;
                    email = user.Email;
                    isEnrolled = enrolledStudentIds.Contains(user.Id);
                    alreadyInSession = existingCandidateIds.Contains(user.Id);

                    if (!user.IsActive)
                    {
                        rowIssues.Add($"Tài khoản sinh viên '{code}' đang bị khóa hoặc ngừng hoạt động.");
                    }
                    else if (!string.Equals(user.Role, UserRole.Student, StringComparison.Ordinal))
                    {
                        rowIssues.Add($"Tài khoản '{code}' không thuộc vai trò sinh viên.");
                    }
                }
            }

            var isValid = rowIssues.Count == 0;
            if (isValid && studentId.HasValue)
            {
                validCount++;
                validStudentIds.Add(studentId.Value);
                if (!isEnrolled)
                {
                    unenrolledWarningCodesSet.Add(code.ToUpperInvariant());
                }

                if (mode == CandidateRosterImportMode.Append && alreadyInSession)
                {
                    duplicateCount++;
                }
                else
                {
                    netNewStudentIds.Add(studentId.Value);
                }
            }
            else
            {
                invalidCount++;
                foreach (var msg in rowIssues)
                {
                    issues.Add(new CandidateRosterImportIssue(row.SourceRow, msg));
                }
            }

            previewRows.Add(new CandidateRosterImportPreviewRowDto(
                row.SourceRow,
                code,
                studentId,
                fullName,
                email,
                isEnrolled,
                alreadyInSession,
                isValid,
                rowIssues));
        }

        var existingCount = existingCandidateIds.Count;
        var projectedTotal = mode == CandidateRosterImportMode.Replace
            ? validStudentIds.Count
            : existingCount + netNewStudentIds.Count;
        var canCommit = invalidCount == 0 && rows.Count > 0;
        var recommendedTotalRooms = OfficialExamSchedulingHelper.ComputeRecommendedRoomCount(projectedTotal);

        var revocableTicketIds = new List<Guid>();
        var preservedTicketCount = 0;
        if (mode == CandidateRosterImportMode.Replace && existingTickets.Count > 0)
        {
            var validStudentSet = validStudentIds.ToHashSet();
            foreach (var ticket in existingTickets)
            {
                if (validStudentSet.Contains(ticket.StudentId))
                {
                    preservedTicketCount++;
                }
                else
                {
                    revocableTicketIds.Add(ticket.Id);
                }
            }
        }
        else if (existingTickets.Count > 0)
        {
            preservedTicketCount = existingTickets.Count;
        }

        var unenrolledWarningCodes = unenrolledWarningCodesSet
            .OrderBy(c => c, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var passedInFeCodes = string.Equals(session.ExamAttemptType, OfficialExamAttemptType.RetakeExam, StringComparison.OrdinalIgnoreCase)
            && resolvedSemesterId != Guid.Empty
            && validStudentIds.Count > 0
            ? await FeRetakeCrossCheckHelper.GetPassedInFeStudentCodesAsync(
                context, session.CourseId, resolvedSemesterId, validStudentIds, cancellationToken)
            : Array.Empty<string>();

        var preview = new CandidateRosterImportPreviewResponse(
            session.Id,
            session.ExamAttemptType,
            mode,
            rows.Count,
            validCount,
            invalidCount,
            duplicateCount,
            canCommit,
            existingCount,
            projectedTotal,
            OfficialExamRules.DefaultShiftCapacity,
            recommendedTotalRooms,
            issues,
            previewRows,
            revocableTicketIds.Count,
            preservedTicketCount,
            unenrolledWarningCodes,
            passedInFeCodes);

        return Result<CandidateRosterEvaluation>.Success(new CandidateRosterEvaluation(
            session.Id,
            session.ExamAttemptType,
            mode,
            preview,
            validStudentIds,
            netNewStudentIds,
            revocableTicketIds));
    }
}
