using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetRetakeCandidatesFromFe;

public sealed class GetRetakeCandidatesFromFeQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetRetakeCandidatesFromFeQuery, Result<RetakeCandidatesFromFeResponse>>
{
    public async Task<Result<RetakeCandidatesFromFeResponse>> Handle(
        GetRetakeCandidatesFromFeQuery request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<RetakeCandidatesFromFeResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.ReSessionId == Guid.Empty)
        {
            return Result<RetakeCandidatesFromFeResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        var reSession = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.Id == request.ReSessionId)
            .Select(s => new
            {
                s.Id,
                s.CourseId,
                s.SemesterId,
                CourseSemesterId = s.Course.SemesterId,
                s.ExamAttemptType
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (reSession is null)
        {
            return Result<RetakeCandidatesFromFeResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (!string.Equals(reSession.ExamAttemptType, OfficialExamAttemptType.RetakeExam, StringComparison.OrdinalIgnoreCase))
        {
            return Result<RetakeCandidatesFromFeResponse>.Failure(
                "UNPROCESSABLE: INVALID_SESSION_ATTEMPT_TYPE: Chỉ đợt thi lại (RE) mới hỗ trợ lấy tự động danh sách thí sinh từ đợt thi lần 1 (FE).");
        }

        var effectiveSemesterId = reSession.SemesterId != Guid.Empty
            ? reSession.SemesterId
            : reSession.CourseSemesterId;

        if (effectiveSemesterId == Guid.Empty)
        {
            return Result<RetakeCandidatesFromFeResponse>.Success(
                new RetakeCandidatesFromFeResponse(reSession.Id, null, null, Array.Empty<RetakeCandidateFromFeDto>()));
        }

        var feSession = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(s =>
                s.CourseId == reSession.CourseId
                && s.ExamAttemptType == OfficialExamAttemptType.FinalExam
                && s.Status.ToLower() != "cancelled"
                && (s.SemesterId == effectiveSemesterId
                    || (s.SemesterId == Guid.Empty && s.Course.SemesterId == effectiveSemesterId)))
            .OrderByDescending(s => s.CreatedAt)
            .Select(s => new { s.Id, s.Title })
            .FirstOrDefaultAsync(cancellationToken);

        if (feSession is null)
        {
            return Result<RetakeCandidatesFromFeResponse>.Success(
                new RetakeCandidatesFromFeResponse(reSession.Id, null, null, Array.Empty<RetakeCandidateFromFeDto>()));
        }

        var existingReCandidateIds = (await context.OfficialExamCandidates
            .AsNoTracking()
            .Where(c => c.SessionId == reSession.Id)
            .Select(c => c.StudentId)
            .ToListAsync(cancellationToken))
            .ToHashSet();

        var feTickets = await context.StudentExamTickets
            .AsNoTracking()
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.LecturerAudit)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.GradingJob)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .Where(t =>
                t.Shift.SessionId == feSession.Id
                && t.Shift.Status.ToLower() != ExamShiftWindow.Cancelled
                && (t.Status == ExamTicketStatus.Published || t.GradesPublishedAt != null)
                && !existingReCandidateIds.Contains(t.StudentId))
            .ToListAsync(cancellationToken);

        var candidates = new List<RetakeCandidateFromFeDto>();
        foreach (var group in feTickets.GroupBy(t => t.StudentId))
        {
            var ticket = group.OrderByDescending(t => t.GradesPublishedAt ?? t.CheckedInAt).First();
            if (ticket.Student is null || !ticket.Student.IsActive)
            {
                continue;
            }

            string? retakeReason = null;
            decimal? feScore = null;

            if (OfficialExamTicketScoreHelper.IsAbsent(ticket))
            {
                retakeReason = "ABSENT";
                feScore = ticket.LecturerAudit is not null
                    ? Math.Round(ticket.LecturerAudit.AuditedScore, 2, MidpointRounding.AwayFromZero)
                    : 0.00m;
            }
            else if (OfficialExamTicketScoreHelper.IsSuspended(ticket))
            {
                retakeReason = "SUSPENDED";
                feScore = ticket.LecturerAudit is not null
                    ? Math.Round(ticket.LecturerAudit.AuditedScore, 2, MidpointRounding.AwayFromZero)
                    : 0.00m;
            }
            else
            {
                var resolved = FeRetakeCrossCheckHelper.ResolveTicketFinalScore(ticket);
                if (resolved.HasValue && resolved.Value < 5.00m)
                {
                    retakeReason = "FAILED_BELOW_5";
                    feScore = resolved.Value;
                }
            }

            if (retakeReason is null)
            {
                continue;
            }

            candidates.Add(new RetakeCandidateFromFeDto(
                ticket.StudentId,
                ticket.Student.StudentCode ?? string.Empty,
                ticket.Student.FullName ?? string.Empty,
                ticket.Student.Email ?? string.Empty,
                feScore,
                retakeReason));
        }

        candidates = candidates
            .OrderBy(c => c.StudentCode, StringComparer.OrdinalIgnoreCase)
            .ThenBy(c => c.StudentId)
            .ToList();

        var unpublishedFeTicketCount = await context.StudentExamTickets
            .AsNoTracking()
            .CountAsync(
                t => t.Shift.SessionId == feSession.Id
                    && t.Shift.Status.ToLower() != ExamShiftWindow.Cancelled
                    && t.Status != ExamTicketStatus.Published
                    && t.GradesPublishedAt == null,
                cancellationToken);

        var warningMessage = unpublishedFeTicketCount > 0
            ? $"Đợt thi lần 1 ({feSession.Title}) hiện vẫn còn {unpublishedFeTicketCount} vé thi chưa công bố điểm. Danh sách dưới đây chỉ tính các thí sinh đã có điểm công bố."
            : null;

        return Result<RetakeCandidatesFromFeResponse>.Success(
            new RetakeCandidatesFromFeResponse(
                reSession.Id,
                feSession.Id,
                feSession.Title,
                candidates,
                unpublishedFeTicketCount,
                warningMessage));
    }
}
