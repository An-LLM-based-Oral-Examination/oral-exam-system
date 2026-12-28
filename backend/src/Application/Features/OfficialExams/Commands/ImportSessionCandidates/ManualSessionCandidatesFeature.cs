using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;

public sealed record AddSessionCandidatesRequest(
    List<string>? StudentCodes = null,
    List<Guid>? StudentIds = null);

public sealed record AddSessionCandidatesResponse(
    Guid SessionId,
    string ExamAttemptType,
    int AddedCount,
    IReadOnlyList<string> AddedStudentCodes,
    IReadOnlyList<string> AlreadyExistsStudentCodes,
    IReadOnlyList<string> NotFoundStudentCodes,
    int TotalCandidateCount,
    int RecommendedTotalRooms,
    DateTime AddedAt,
    IReadOnlyList<string>? UnenrolledWarningCodes = null,
    IReadOnlyList<string>? PassedInFeCodes = null);

public sealed record OfficialExamStudentLookupDto(
    Guid StudentId,
    string StudentCode,
    string FullName,
    string Email,
    bool IsAlreadyCandidate,
    bool IsEnrolledInCourse);

public sealed record AddSessionCandidatesCommand(
    Guid ActorUserId,
    Guid SessionId,
    IReadOnlyList<string>? StudentCodes,
    IReadOnlyList<Guid>? StudentIds) : IRequest<Result<AddSessionCandidatesResponse>>;

public sealed record SearchOfficialExamStudentsQuery(
    Guid ActorUserId,
    string? Query,
    Guid? SessionId,
    int PageSize = 20) : IRequest<Result<List<OfficialExamStudentLookupDto>>>;

public sealed class AddSessionCandidatesCommandHandler(IApplicationDbContext context)
    : IRequestHandler<AddSessionCandidatesCommand, Result<AddSessionCandidatesResponse>>
{
    private const int MaxManualBatchSize = 200;

    public async Task<Result<AddSessionCandidatesResponse>> Handle(
        AddSessionCandidatesCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<AddSessionCandidatesResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.SessionId == Guid.Empty)
        {
            return Result<AddSessionCandidatesResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        var normalizedCodes = (request.StudentCodes ?? [])
            .Where(code => !string.IsNullOrWhiteSpace(code))
            .Select(code => code.Trim().ToUpperInvariant())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var normalizedIds = (request.StudentIds ?? [])
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (normalizedCodes.Count == 0 && normalizedIds.Count == 0)
        {
            return Result<AddSessionCandidatesResponse>.Failure(
                "UNPROCESSABLE: Vui lòng chọn ít nhất một sinh viên hoặc nhập ít nhất một mã số sinh viên (MSSV).");
        }

        if (normalizedCodes.Count + normalizedIds.Count > MaxManualBatchSize)
        {
            return Result<AddSessionCandidatesResponse>.Failure(
                $"UNPROCESSABLE: Mỗi lần thêm thủ công tối đa {MaxManualBatchSize} thí sinh. Với danh sách lớn hơn, hãy dùng chức năng nhập tệp Excel/CSV.");
        }

        return await context.ExecuteOfficialSessionCandidatesAsync(
            request.SessionId,
            ct => AddLockedAsync(request.ActorUserId, request.SessionId, normalizedCodes, normalizedIds, ct),
            cancellationToken);
    }

    private async Task<Result<AddSessionCandidatesResponse>> AddLockedAsync(
        Guid actorUserId,
        Guid sessionId,
        List<string> normalizedCodes,
        List<Guid> normalizedIds,
        CancellationToken cancellationToken)
    {
        var session = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => new { s.Id, s.Status, s.ExamAttemptType, s.SemesterId, s.CourseId })
            .FirstOrDefaultAsync(cancellationToken);

        if (session is null)
        {
            return Result<AddSessionCandidatesResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<AddSessionCandidatesResponse>.Failure(
                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Đợt thi đã kết thúc hoặc đã hủy nên không thể thêm thí sinh.");
        }

        if (!string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            return Result<AddSessionCandidatesResponse>.Failure(
                "CONFLICT: Chỉ có thể thêm thí sinh khi đợt thi đang ở trạng thái Đã lên lịch hoặc Đang diễn ra.");
        }

        var effectiveSemesterId = session.SemesterId != Guid.Empty
            ? session.SemesterId
            : await context.Courses.AsNoTracking()
                .Where(c => c.Id == session.CourseId)
                .Select(c => c.SemesterId)
                .FirstOrDefaultAsync(cancellationToken);

        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            context,
            effectiveSemesterId,
            session.CourseId,
            cancellationToken);
        if (semesterOpenError is not null)
        {
            return Result<AddSessionCandidatesResponse>.Failure(semesterOpenError);
        }

        var activeStudents = await context.Users
            .AsNoTracking()
            .Where(u => u.IsActive
                && u.Role == UserRole.Student
                && (normalizedIds.Contains(u.Id)
                    || (u.StudentCode != null && normalizedCodes.Contains(u.StudentCode.ToUpper()))))
            .Select(u => new
            {
                u.Id,
                StudentCode = u.StudentCode ?? string.Empty
            })
            .ToListAsync(cancellationToken);

        var matchedById = activeStudents.ToDictionary(u => u.Id);
        var matchedByCode = activeStudents
            .Where(u => !string.IsNullOrWhiteSpace(u.StudentCode))
            .GroupBy(u => u.StudentCode.Trim().ToUpperInvariant(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var resolvedStudents = new Dictionary<Guid, string>();
        var notFoundCodes = new List<string>();

        foreach (var id in normalizedIds)
        {
            if (matchedById.TryGetValue(id, out var user))
            {
                resolvedStudents[user.Id] = string.IsNullOrWhiteSpace(user.StudentCode)
                    ? user.Id.ToString("N")[..8].ToUpperInvariant()
                    : user.StudentCode.Trim().ToUpperInvariant();
            }
            else
            {
                notFoundCodes.Add(id.ToString());
            }
        }

        foreach (var code in normalizedCodes)
        {
            if (matchedByCode.TryGetValue(code, out var user))
            {
                resolvedStudents[user.Id] = user.StudentCode.Trim().ToUpperInvariant();
            }
            else
            {
                notFoundCodes.Add(code);
            }
        }

        if (resolvedStudents.Count == 0)
        {
            return Result<AddSessionCandidatesResponse>.Failure(
                $"UNPROCESSABLE: Không tìm thấy tài khoản sinh viên đang hoạt động khớp mã: {string.Join(", ", notFoundCodes)}.");
        }

        var resolvedIds = resolvedStudents.Keys.ToList();
        var existingCandidateIds = (await context.OfficialExamCandidates
            .AsNoTracking()
            .Where(c => c.SessionId == session.Id && resolvedIds.Contains(c.StudentId))
            .Select(c => c.StudentId)
            .ToListAsync(cancellationToken))
            .ToHashSet();

        var nowUtc = DateTime.UtcNow;
        var addedCodes = new List<string>();
        var alreadyExistsCodes = new List<string>();

        foreach (var (studentId, studentCode) in resolvedStudents.OrderBy(kv => kv.Value, StringComparer.OrdinalIgnoreCase))
        {
            if (existingCandidateIds.Contains(studentId))
            {
                alreadyExistsCodes.Add(studentCode);
                continue;
            }

            context.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                StudentId = studentId,
                ImportedBy = actorUserId,
                ImportedAt = nowUtc
            });
            addedCodes.Add(studentCode);
        }

        var existingTotal = await context.OfficialExamCandidates
            .AsNoTracking()
            .CountAsync(c => c.SessionId == session.Id, cancellationToken);
        var totalCandidateCount = existingTotal + addedCodes.Count;
        var recommendedTotalRooms = OfficialExamSchedulingHelper.ComputeRecommendedRoomCount(totalCandidateCount);

        if (addedCodes.Count > 0)
        {
            context.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = actorUserId,
                Action = "OFFICIAL_SESSION_CANDIDATES_ADDED_MANUAL",
                EntityName = nameof(OfficialExamSession),
                EntityId = session.Id,
                NewValues = JsonSerializer.Serialize(new
                {
                    sessionId = session.Id,
                    examAttemptType = session.ExamAttemptType,
                    addedCount = addedCodes.Count,
                    addedStudentCodes = addedCodes,
                    alreadyExistsCount = alreadyExistsCodes.Count,
                    notFoundCount = notFoundCodes.Count,
                    totalCandidateCount
                }),
                CreatedAt = nowUtc
            });

            await context.SaveChangesAsync(cancellationToken);
        }

        var enrolledStudentIds = effectiveSemesterId != Guid.Empty
            ? (await OfficialExamSchedulingHelper.GetEligibleEnrolledStudentIdsAsync(
                context, session.CourseId, effectiveSemesterId, cancellationToken)).ToHashSet()
            : new HashSet<Guid>();

        var unenrolledWarningCodes = resolvedStudents
            .Where(kv => !enrolledStudentIds.Contains(kv.Key))
            .Select(kv => kv.Value)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(c => c, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var passedInFeCodes = string.Equals(session.ExamAttemptType, OfficialExamAttemptType.RetakeExam, StringComparison.OrdinalIgnoreCase)
            && effectiveSemesterId != Guid.Empty
            ? await FeRetakeCrossCheckHelper.GetPassedInFeStudentCodesAsync(
                context, session.CourseId, effectiveSemesterId, resolvedIds, cancellationToken)
            : Array.Empty<string>();

        return Result<AddSessionCandidatesResponse>.Success(new AddSessionCandidatesResponse(
            session.Id,
            session.ExamAttemptType,
            addedCodes.Count,
            addedCodes,
            alreadyExistsCodes,
            notFoundCodes,
            totalCandidateCount,
            recommendedTotalRooms,
            nowUtc,
            unenrolledWarningCodes,
            passedInFeCodes));
    }
}

public sealed class SearchOfficialExamStudentsQueryHandler(IApplicationDbContext context)
    : IRequestHandler<SearchOfficialExamStudentsQuery, Result<List<OfficialExamStudentLookupDto>>>
{
    public async Task<Result<List<OfficialExamStudentLookupDto>>> Handle(
        SearchOfficialExamStudentsQuery request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<List<OfficialExamStudentLookupDto>>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        var pageSize = Math.Clamp(request.PageSize, 1, 50);
        var term = request.Query?.Trim() ?? string.Empty;
        var lowerTerm = term.ToLowerInvariant();

        Guid? sessionId = null;
        Guid? sessionCourseId = null;
        Guid? sessionSemesterId = null;

        if (request.SessionId.HasValue && request.SessionId.Value != Guid.Empty)
        {
            var session = await context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => s.Id == request.SessionId.Value)
                .Select(s => new { s.Id, s.CourseId, s.SemesterId })
                .FirstOrDefaultAsync(cancellationToken);

            if (session is null)
            {
                return Result<List<OfficialExamStudentLookupDto>>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
            }

            sessionId = session.Id;
            sessionCourseId = session.CourseId;
            sessionSemesterId = session.SemesterId != Guid.Empty
                ? session.SemesterId
                : await context.Courses.AsNoTracking()
                    .Where(c => c.Id == session.CourseId)
                    .Select(c => c.SemesterId)
                    .FirstOrDefaultAsync(cancellationToken);
        }

        var studentsQuery = context.Users
            .AsNoTracking()
            .Where(u => u.IsActive
                && u.Role == UserRole.Student
                && u.StudentCode != null
                && u.StudentCode != string.Empty);

        if (!string.IsNullOrWhiteSpace(lowerTerm))
        {
            studentsQuery = studentsQuery.Where(u =>
                u.StudentCode!.ToLower().Contains(lowerTerm)
                || (u.FullName != null && u.FullName.ToLower().Contains(lowerTerm))
                || (u.Email != null && u.Email.ToLower().Contains(lowerTerm)));
        }

        var rows = sessionId.HasValue
            ? await studentsQuery
                .Select(u => new
                {
                    u.Id,
                    StudentCode = u.StudentCode!,
                    FullName = u.FullName ?? string.Empty,
                    Email = u.Email ?? string.Empty,
                    IsAlreadyCandidate = context.OfficialExamCandidates
                        .Any(c => c.SessionId == sessionId.Value && c.StudentId == u.Id),
                    IsEnrolledInCourse = context.ClassEnrollments
                        .Any(e => e.StudentId == u.Id
                            && e.Status == "enrolled"
                            && e.Class != null
                            && e.Class.IsActive
                            && e.Class.CourseId == sessionCourseId!.Value
                            && (e.Class.SemesterId == sessionSemesterId!.Value
                                || (e.Class.CourseOffering != null && e.Class.CourseOffering.SemesterId == sessionSemesterId.Value)))
                })
                .OrderBy(item => item.IsAlreadyCandidate ? 1 : 0)
                .ThenBy(item => item.IsEnrolledInCourse ? 0 : 1)
                .ThenBy(item => item.StudentCode)
                .Take(pageSize)
                .ToListAsync(cancellationToken)
            : await studentsQuery
                .Select(u => new
                {
                    u.Id,
                    StudentCode = u.StudentCode!,
                    FullName = u.FullName ?? string.Empty,
                    Email = u.Email ?? string.Empty,
                    IsAlreadyCandidate = false,
                    IsEnrolledInCourse = false
                })
                .OrderBy(item => item.StudentCode)
                .Take(pageSize)
                .ToListAsync(cancellationToken);

        var results = rows
            .Select(u => new OfficialExamStudentLookupDto(
                u.Id,
                u.StudentCode,
                u.FullName,
                u.Email,
                u.IsAlreadyCandidate,
                u.IsEnrolledInCourse))
            .ToList();

        return Result<List<OfficialExamStudentLookupDto>>.Success(results);
    }
}
