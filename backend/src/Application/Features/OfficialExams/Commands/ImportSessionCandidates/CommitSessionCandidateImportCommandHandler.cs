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
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;

public sealed class CommitSessionCandidateImportCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<CommitSessionCandidateImportCommand, Result<CandidateRosterImportCommitResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    public async Task<Result<CandidateRosterImportCommitResponse>> Handle(
        CommitSessionCandidateImportCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<CandidateRosterImportCommitResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.SessionId == Guid.Empty)
        {
            return Result<CandidateRosterImportCommitResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        var useAllocationLock = CandidateRosterImportMode.TryNormalize(request.Mode, out var requestedMode)
            && requestedMode == CandidateRosterImportMode.Replace;

        if (useAllocationLock)
        {
            return await context.ExecuteOfficialSessionAllocationAsync(
                request.SessionId,
                ct => CommitLockedAsync(request, ct),
                cancellationToken);
        }

        return await context.ExecuteOfficialSessionCandidatesAsync(
            request.SessionId,
            ct => CommitLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<CandidateRosterImportCommitResponse>> CommitLockedAsync(
        CommitSessionCandidateImportCommand request,
        CancellationToken cancellationToken)
    {
        var evaluationResult = await CandidateRosterImportEvaluator.EvaluateAsync(
            context,
            request.SessionId,
            request.Mode,
            request.Rows,
            cancellationToken,
            _clock);

        if (!evaluationResult.IsSuccess)
        {
            return Result<CandidateRosterImportCommitResponse>.Failure(evaluationResult.Error);
        }

        var eval = evaluationResult.Value;
        if (!eval.Preview.CanCommit)
        {
            return Result<CandidateRosterImportCommitResponse>.Failure(
                $"UNPROCESSABLE: Danh sách thí sinh có {eval.Preview.InvalidCount} dòng không hợp lệ. Vui lòng sửa toàn bộ lỗi trước khi xác nhận lưu.");
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        IReadOnlyList<Guid> toInsert;
        int importedCount;
        var revokedTicketCount = 0;

        if (eval.Mode == CandidateRosterImportMode.Replace)
        {
            if (eval.RevocableTicketIds.Count > 0)
            {
                var ticketsToRevoke = await context.StudentExamTickets
                    .Where(t => eval.RevocableTicketIds.Contains(t.Id))
                    .ToListAsync(cancellationToken);
                if (ticketsToRevoke.Count > 0)
                {
                    context.StudentExamTickets.RemoveRange(ticketsToRevoke);
                    revokedTicketCount = ticketsToRevoke.Count;
                }
            }

            var existingCandidates = await context.OfficialExamCandidates
                .Where(c => c.SessionId == eval.SessionId)
                .ToListAsync(cancellationToken);

            var validStudentSet = eval.ValidStudentIds.ToHashSet();
            var toRemove = existingCandidates
                .Where(c => !validStudentSet.Contains(c.StudentId))
                .ToList();
            var keptByStudentId = existingCandidates
                .Where(c => validStudentSet.Contains(c.StudentId))
                .ToDictionary(c => c.StudentId);

            if (toRemove.Count > 0)
            {
                context.OfficialExamCandidates.RemoveRange(toRemove);
            }

            foreach (var kept in keptByStudentId.Values)
            {
                kept.ImportedBy = request.ActorUserId;
                kept.ImportedAt = nowUtc;
            }

            toInsert = eval.ValidStudentIds
                .Where(studentId => !keptByStudentId.ContainsKey(studentId))
                .ToList();
            importedCount = eval.ValidStudentIds.Count;
        }
        else
        {
            toInsert = eval.NetNewStudentIds;
            importedCount = toInsert.Count;
        }

        if (toInsert.Count > 0)
        {
            var newEntities = toInsert.Select(studentId => new OfficialExamCandidate
            {
                Id = Guid.NewGuid(),
                SessionId = eval.SessionId,
                StudentId = studentId,
                ImportedBy = request.ActorUserId,
                ImportedAt = nowUtc
            });
            context.OfficialExamCandidates.AddRange(newEntities);
        }

        var totalCandidateCount = eval.Preview.ProjectedTotalCandidates;
        var recommendedTotalRooms = OfficialExamSchedulingHelper.ComputeRecommendedRoomCount(totalCandidateCount);

        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "OFFICIAL_SESSION_CANDIDATES_IMPORTED",
            EntityName = nameof(OfficialExamSession),
            EntityId = eval.SessionId,
            NewValues = JsonSerializer.Serialize(new
            {
                sessionId = eval.SessionId,
                examAttemptType = eval.ExamAttemptType,
                mode = eval.Mode,
                importedCount,
                totalCandidateCount,
                duplicateCount = eval.Preview.DuplicateCount,
                revokedTicketCount,
                preservedTicketCount = eval.Preview.PreservedTicketCount
            }),
            CreatedAt = nowUtc
        });

        await context.SaveChangesAsync(cancellationToken);

        return Result<CandidateRosterImportCommitResponse>.Success(new CandidateRosterImportCommitResponse(
            eval.SessionId,
            eval.ExamAttemptType,
            eval.Mode,
            importedCount,
            totalCandidateCount,
            recommendedTotalRooms,
            nowUtc,
            revokedTicketCount));
    }
}
