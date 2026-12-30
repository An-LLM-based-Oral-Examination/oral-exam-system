using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;

public sealed class PreviewExamRosterImportQueryHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<PreviewExamRosterImportQuery, Result<BulkExamTicketImportPreview>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<BulkExamTicketImportPreview>> Handle(
        PreviewExamRosterImportQuery request,
        CancellationToken cancellationToken)
    {
        var validation = await BulkExamRosterImport.ValidateAsync(context, request.ActorUserId, request.ShiftId,
            request.Rows, cancellationToken, _clock);
        return validation.IsSuccess
            ? Result<BulkExamTicketImportPreview>.Success(validation.Value.Preview)
            : Result<BulkExamTicketImportPreview>.Failure(validation.Error);
    }
}

public sealed class CommitExamRosterImportCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<CommitExamRosterImportCommand, Result<BulkExamTicketImportCommitResult>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    public async Task<Result<BulkExamTicketImportCommitResult>> Handle(
        CommitExamRosterImportCommand request,
        CancellationToken cancellationToken)
    {
        // Tra cứu sessionId và chạy qua ExecuteOfficialSessionAllocationAsync theo thứ tự khóa 1 chiều cấp Session
        // (giống AssignExamTicketCommandHandler) để triệt tiêu deadlock 40P01 & race 23505 cấp Session.
        var sessionId = request.ShiftId != Guid.Empty
            ? await context.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == request.ShiftId)
                .Select(s => (Guid?)s.SessionId)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        if (sessionId.HasValue && sessionId.Value != Guid.Empty)
        {
            return await context.ExecuteOfficialSessionAllocationAsync(
                sessionId.Value,
                sessionCt => context.ExecuteShiftMutationAsync(
                    request.ShiftId,
                    true,
                    ct => CommitLockedAsync(request, ct),
                    sessionCt),
                cancellationToken);
        }

        return await CommitLockedAsync(request, cancellationToken);
    }

    private async Task<Result<BulkExamTicketImportCommitResult>> CommitLockedAsync(
        CommitExamRosterImportCommand request,
        CancellationToken cancellationToken)
    {
        var validation = await BulkExamRosterImport.ValidateAsync(context, request.ActorUserId, request.ShiftId,
            request.Rows, cancellationToken, _clock);
        if (!validation.IsSuccess)
            return Result<BulkExamTicketImportCommitResult>.Failure(validation.Error);
        if (!validation.Value.Preview.CanCommit)
        {
            if (!string.IsNullOrWhiteSpace(validation.Value.ShiftDurationError))
                return Result<BulkExamTicketImportCommitResult>.Failure(validation.Value.ShiftDurationError);

            var studentConflictIssue = validation.Value.Preview.Issues
                .FirstOrDefault(issue => issue.Message.Contains("STUDENT_SHIFT_TIME_CONFLICT", StringComparison.Ordinal));
            if (studentConflictIssue is not null)
                return Result<BulkExamTicketImportCommitResult>.Failure($"CONFLICT: {studentConflictIssue.Message}");

            return Result<BulkExamTicketImportCommitResult>.Failure("CONFLICT: Dữ liệu import không còn hợp lệ; hãy xem preview và sửa toàn bộ lỗi trước khi xác nhận.");
        }

        var codeComponents = await context.RealExamSessionShifts.AsNoTracking()
            .Where(shift => shift.Id == request.ShiftId)
            .Select(shift => new
            {
                shift.ShiftName,
                CourseCode = shift.Session.Course.Code,
                SemesterCode = shift.Session.Semester != null
                    ? shift.Session.Semester.Code
                    : (shift.Session.Course.Semester != null ? shift.Session.Course.Semester.Code : null),
                shift.Session.ExamAttemptType
            })
            .SingleOrDefaultAsync(cancellationToken);
        var prefix = codeComponents is not null
            && ExamTicketCodeAllocator.TryBuildPrefix(
                codeComponents.CourseCode, codeComponents.SemesterCode, codeComponents.ShiftName, codeComponents.ExamAttemptType, out var builtPrefix)
            ? builtPrefix
            : null;
        var tickets = new List<StudentExamTicket>(validation.Value.Rows.Count);
        for (var i = 0; i < validation.Value.Rows.Count; i++)
        {
            var row = validation.Value.Rows[i];
            var sessionSet = validation.Value.SessionSets[i];
            var candidate = await OfficialExamHandedOverSetResolver.EnsureCandidateAsync(
                context,
                validation.Value.SessionId,
                row.StudentId,
                request.ActorUserId,
                cancellationToken);

            var ticket = new StudentExamTicket
            {
                ShiftId = request.ShiftId,
                StudentId = row.StudentId,
                CandidateId = candidate.Id,
                SessionSetId = sessionSet.Id,
                SeatNumber = row.SeatNumber,
                IpAddress = row.IpAddress,
                Status = ExamTicketStatus.Scheduled,
                IsLocked = false,
                CheckedInAt = DateTime.UtcNow
            };
            tickets.Add(ticket);
        }

        var codeAllocations = tickets.Select(ticket => (Ticket: ticket, Prefix: prefix ?? string.Empty)).ToList();
        if (prefix is not null)
        {
            await ExamTicketCodeAllocator.AllocateCodesAsync(context, codeAllocations, cancellationToken);
        }
        var ticketResponses = new List<ExamTicketResponse>(tickets.Count);
        for (var index = 0; index < tickets.Count; index++)
        {
            var ticket = tickets[index];
            var sessionSet = validation.Value.SessionSets[index];
            ticketResponses.Add(new ExamTicketResponse(
                ticket.Id,
                ticket.ShiftId,
                ticket.StudentId,
                ticket.SeatNumber,
                ticket.IpAddress,
                ticket.Status,
                ticket.CheckedInAt,
                sessionSet.ExamSetId,
                sessionSet.ExamSet?.SetCode,
                null,
                null,
                0,
                null,
                ticket.SessionSetId,
                ticket.CandidateId,
                ExamCode: ticket.ExamCode));
        }

        context.StudentExamTickets.AddRange(tickets);
        context.AuditLogs.Add(new AuditLog
        {
            UserId = request.ActorUserId,
            Action = "BULK_EXAM_TICKETS_IMPORTED",
            EntityName = nameof(RealExamSessionShift),
            EntityId = request.ShiftId,
            NewValues = JsonSerializer.Serialize(new
            {
                count = tickets.Count,
                studentCodes = validation.Value.Rows.Select(row => row.StudentCode).ToArray(),
                examSetCodes = validation.Value.SessionSets.Select(ss => ss.ExamSet.SetCode).ToArray()
            })
        });
        try
        {
            if (prefix is null)
                await context.SaveChangesAsync(cancellationToken);
            else
                await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(context, codeAllocations, cancellationToken);
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            return Result<BulkExamTicketImportCommitResult>.Failure(
                "CONFLICT: Dữ liệu ghế ngồi, thí sinh hoặc bộ đề vừa bị thay đổi đồng thời. Vui lòng kiểm tra lại danh sách ca thi.");
        }

        // A rare database collision may have caused a retry, so return the codes that were persisted.
        ticketResponses = ticketResponses.Select((response, index) => response with { ExamCode = tickets[index].ExamCode }).ToList();

        return Result<BulkExamTicketImportCommitResult>.Success(new BulkExamTicketImportCommitResult(
            request.ShiftId,
            tickets.Count,
            ticketResponses,
            BufferWarning: validation.Value.BufferWarning));
    }

    private static bool IsUniqueViolation(DbUpdateException exception)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            if (current is System.Data.Common.DbException dbEx
                && string.Equals(dbEx.SqlState, "23505", StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }
}

internal static class BulkExamRosterImport
{
    private const int MaxRows = 500;

    internal sealed record ValidatedRow(string StudentCode, Guid StudentId, int SeatNumber, string? IpAddress);
    internal sealed record ValidationState(
        Guid SessionId,
        BulkExamTicketImportPreview Preview,
        IReadOnlyList<ValidatedRow> Rows,
        IReadOnlyList<OfficialExamSessionSet> SessionSets,
        string? BufferWarning,
        string? ShiftDurationError = null);

    internal static async Task<Result<ValidationState>> ValidateAsync(
        IApplicationDbContext context,
        Guid actorUserId,
        Guid shiftId,
        IReadOnlyList<BulkExamTicketImportRow> inputRows,
        CancellationToken cancellationToken,
        TimeProvider? clock = null)
    {
        var nowUtc = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var actor = await context.Users.AsNoTracking()
            .FirstOrDefaultAsync(user => user.Id == actorUserId && user.IsActive, cancellationToken);
        if (actor is null || actor.Role != UserRole.ExaminationOfficer)
            return Result<ValidationState>.Failure(OfficialExamErrors.Forbidden);

        var shift = await context.RealExamSessionShifts.AsNoTracking()
            .Include(item => item.Session)
            .FirstOrDefaultAsync(item => item.Id == shiftId, cancellationToken);
        if (shift?.Session is null)
            return Result<ValidationState>.Failure(OfficialExamErrors.ShiftNotFound);

        if (string.Equals(shift.Session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(shift.Session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            return Result<ValidationState>.Failure("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Không thể nhập danh sách vào kỳ thi đã kết thúc hoặc bị hủy.");

        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            context,
            shift.Session.SemesterId,
            shift.Session.CourseId,
            cancellationToken,
            clock);
        if (semesterOpenError is not null)
            return Result<ValidationState>.Failure(semesterOpenError);

        var shiftLockError = OfficialExamSchedulingHelper.ValidatePreStartEditableShift(shift, nowUtc, "Ca thi");
        if (shiftLockError is not null)
            return Result<ValidationState>.Failure(shiftLockError);

        var issues = new List<BulkExamTicketImportIssue>();
        if (inputRows.Count is 0 or > MaxRows)
            issues.Add(new(null, $"Tệp phải chứa từ 1 đến {MaxRows} dòng dữ liệu."));

        var normalized = new List<(int SourceRow, string StudentCode, int SeatNumber, string? IpAddress)>();
        foreach (var row in inputRows)
        {
            var studentCode = row.StudentCode?.Trim() ?? string.Empty;
            if (string.IsNullOrWhiteSpace(studentCode))
                issues.Add(new(row.SourceRow, "MSSV không được để trống."));
            if (row.SeatNumber < OfficialExamRules.MinSeat || row.SeatNumber > shift.MaxSeats)
                issues.Add(new(row.SourceRow,
                    $"Số ghế phải nằm trong khoảng {OfficialExamRules.MinSeat} đến {shift.MaxSeats} của ca thi."));
            string? ipAddress = null;
            if (!string.IsNullOrWhiteSpace(row.IpAddress))
            {
                if (WorkstationAddress.TryNormalize(row.IpAddress, out var parsedIp))
                {
                    ipAddress = parsedIp;
                }
                else
                {
                    issues.Add(new(row.SourceRow, OfficialExamErrors.IpInvalid));
                }
            }
            normalized.Add((row.SourceRow, studentCode, row.SeatNumber, ipAddress));
        }

        AddDuplicates(normalized, item => item.StudentCode.ToUpperInvariant(), "MSSV bị lặp trong tệp.", issues);
        AddDuplicates(normalized, item => item.SeatNumber.ToString(), "Số ghế bị lặp trong tệp.", issues);
        // BYOD/Wi-Fi/NAT: không chặn trùng IpAddress (chỉ lưu kiểm toán).

        var upperCodes = normalized.Where(item => item.StudentCode.Length > 0)
            .Select(item => item.StudentCode.ToUpperInvariant()).Distinct(StringComparer.Ordinal).ToList();
        var students = upperCodes.Count == 0
            ? []
            : await context.Users.AsNoTracking()
                .Where(user => user.StudentCode != null && upperCodes.Contains(user.StudentCode.ToUpper()))
                .Select(user => new { user.Id, user.StudentCode, user.FullName, user.Role, user.IsActive })
                .ToListAsync(cancellationToken);
        var studentsByCode = students
            .Where(user => !string.IsNullOrWhiteSpace(user.StudentCode))
            .GroupBy(user => user.StudentCode!.Trim(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.First(), StringComparer.OrdinalIgnoreCase);

        var existingTickets = await context.StudentExamTickets.AsNoTracking()
            .Where(ticket => ticket.ShiftId == shiftId)
            .Select(ticket => new { ticket.StudentId, ticket.SeatNumber, ticket.IpAddress, ticket.SessionSetId })
            .ToListAsync(cancellationToken);
        var otherActiveShiftIds = await context.RealExamSessionShifts.AsNoTracking()
            .Where(s => s.SessionId == shift.SessionId && s.Id != shiftId && s.Status.ToLower() != ExamShiftWindow.Cancelled)
            .Select(s => s.Id)
            .ToListAsync(cancellationToken);
        var otherSessionStudentIds = otherActiveShiftIds.Count == 0
            ? new HashSet<Guid>()
            : (await context.StudentExamTickets.AsNoTracking()
                .Where(ticket => otherActiveShiftIds.Contains(ticket.ShiftId))
                .Select(ticket => ticket.StudentId)
                .ToListAsync(cancellationToken)).ToHashSet();

        if (existingTickets.Count + normalized.Count > shift.MaxSeats)
            issues.Add(new(null,
                $"Import vượt sức chứa ca thi: đã có {existingTickets.Count} vé, tệp có {normalized.Count} dòng, tối đa {shift.MaxSeats}."));
        var matchedActiveStudentIds = students
            .Where(u => u.IsActive && u.Role == UserRole.Student)
            .Select(u => u.Id)
            .Distinct()
            .ToList();
        var busyWindowsByStudentId = shift.StartTime != default && shift.EndTime != default && matchedActiveStudentIds.Count > 0
            ? await OfficialExamSchedulingHelper.LoadStudentsBusyWindowsAsync(
                context,
                matchedActiveStudentIds,
                shift.SessionId,
                shift.StartTime,
                shift.EndTime,
                excludeTicketId: null,
                cancellationToken)
            : new Dictionary<Guid, List<OfficialExamSchedulingHelper.StudentBusyExamWindow>>();

        var validRows = new List<ValidatedRow>();
        foreach (var row in normalized)
        {
            var rowHasIssue = issues.Any(issue => issue.SourceRow == row.SourceRow);
            if (!studentsByCode.TryGetValue(row.StudentCode, out var student) || !student.IsActive || student.Role != UserRole.Student)
            {
                issues.Add(new(row.SourceRow, "Không tìm thấy sinh viên đang hoạt động có MSSV này."));
                continue;
            }
            if (existingTickets.Any(ticket => ticket.StudentId == student.Id))
            {
                issues.Add(new(row.SourceRow, "Sinh viên đã có vé trong ca thi này."));
                rowHasIssue = true;
            }
            if (otherSessionStudentIds.Contains(student.Id))
            {
                issues.Add(new(row.SourceRow, "Sinh viên đã được gán vé ở một ca thi khác trong cùng kỳ thi."));
                rowHasIssue = true;
            }
            if (busyWindowsByStudentId.TryGetValue(student.Id, out var busyList) && busyList.Count > 0)
            {
                var c = busyList[0];
                issues.Add(new(row.SourceRow,
                    $"STUDENT_SHIFT_TIME_CONFLICT: Sinh viên '{row.StudentCode}' đã có lịch thi môn {c.CourseCode} tại {c.RoomLab} ({OfficialExamSchedulingHelper.FormatVietnamTimeRange(c.StartTimeUtc, c.EffectiveEndUtc)}) trùng khung giờ."));
                rowHasIssue = true;
            }
            if (existingTickets.Any(ticket => ticket.SeatNumber == row.SeatNumber))
            {
                issues.Add(new(row.SourceRow, OfficialExamErrors.SeatTaken));
                rowHasIssue = true;
            }
            if (!rowHasIssue)
            {
                validRows.Add(new(row.StudentCode, student.Id, row.SeatNumber, row.IpAddress));
            }
        }

        var shortage = await ExamSetAllocationPlan.CheckDemandAsync(context, shift.SessionId,
            shift.Session.ExamDistributionMode, shift.Session.RequiredSetCount,
            new Dictionary<Guid, int> { [shiftId] = validRows.Count }, cancellationToken);
        if (shortage != null) issues.Add(new(null, shortage));

        var plan = await ExamSetAllocationPlan.LoadAsync(context, shift.SessionId, cancellationToken);
        var plannedSets = plan.Reserve(shiftId, validRows.Count);
        if (!plan.IsValid)
            issues.Add(new(null, ExamSetAllocationPlan.InvalidDistribution));
        else if (issues.Count == 0 && plannedSets.Count < validRows.Count)
            issues.Add(new(null, $"Thiếu bộ đề HANDED_OVER chưa gán: cần {(plan.Shared ? 1 : validRows.Count)}, hiện có {plannedSets.Count}. Không tạo vé một phần."));

        string? bufferWarning = null;
        string? shiftDurationError = null;
        if (shift.StartTime != default && shift.EndTime != default)
        {
            var shiftDurationMinutes = (shift.EndTime - shift.StartTime).TotalMinutes;
            var blueprintMinutes = await ExamPaperRules.ResolveBlueprintDurationMinutesAsync(
                context,
                shift.SessionId,
                shift.Session.ExamStructureId,
                cancellationToken);
            if (blueprintMinutes.HasValue && shiftDurationMinutes < blueprintMinutes.Value)
            {
                issues.Add(new(null, ExamPaperRules.BuildShortShiftDurationHumanMessage(shiftDurationMinutes, blueprintMinutes.Value)));
                shiftDurationError = ExamPaperRules.BuildShortShiftDurationError(shiftDurationMinutes, blueprintMinutes.Value);
            }
            else
            {
                bufferWarning = await ExamPaperRules.ResolveShiftBufferWarningAsync(
                    context,
                    shift.SessionId,
                    blueprintMinutes,
                    shift.Session.CourseId,
                    shiftDurationMinutes,
                    cancellationToken);
            }
        }

        var orderedIssues = issues.OrderBy(issue => issue.SourceRow ?? 0).ToList();
        var previewRows = normalized.Select(row => new BulkExamTicketImportPreviewRow(
            row.SourceRow,
            row.StudentCode,
            studentsByCode.TryGetValue(row.StudentCode, out var student) ? student.FullName : null,
            row.SeatNumber,
            row.IpAddress ?? string.Empty,
            orderedIssues.Where(issue => issue.SourceRow == row.SourceRow)
                .Select(issue => issue.Message).ToList())).ToList();
        var preview = new BulkExamTicketImportPreview(shiftId, validRows.Count, plannedSets.DistinctBy(s => s.ExamSetId).Count(),
            orderedIssues,
            plannedSets.Select(ss => ss.ExamSet.SetCode).ToList(),
            previewRows)
        {
            TotalRowCount = previewRows.Count,
            ErrorRowCount = previewRows.Count(row => !row.IsValid),
            BufferWarning = bufferWarning
        };
        return Result<ValidationState>.Success(new ValidationState(shift.SessionId, preview, validRows, plannedSets, bufferWarning, shiftDurationError));
    }

    private static void AddDuplicates<T>(IReadOnlyList<(int SourceRow, string StudentCode, int SeatNumber, string? IpAddress)> rows,
        Func<(int SourceRow, string StudentCode, int SeatNumber, string? IpAddress), T> keySelector,
        string message,
        ICollection<BulkExamTicketImportIssue> issues) where T : notnull
    {
        foreach (var duplicate in rows.GroupBy(keySelector).Where(group => group.Count() > 1))
            foreach (var row in duplicate)
                issues.Add(new(row.SourceRow, message));
    }
}
