using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ConfigureOfficialExamFollowUp;

public sealed class ConfigureOfficialExamFollowUpCommandHandler(
    IApplicationDbContext context,
    IValidator<ConfigureOfficialExamFollowUpCommand> validator)
    : IRequestHandler<ConfigureOfficialExamFollowUpCommand, Result<OfficialExamSessionResponse>>
{
    private readonly IApplicationDbContext _context = context;
    private readonly IValidator<ConfigureOfficialExamFollowUpCommand> _validator = validator;

    public async Task<Result<OfficialExamSessionResponse>> Handle(
        ConfigureOfficialExamFollowUpCommand request,
        CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<OfficialExamSessionResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        var actor = await _context.Users.FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);
        if (actor is null || !actor.IsActive || actor.Role != UserRole.DepartmentHead)
        {
            return Result<OfficialExamSessionResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var session = await _context.OfficialExamSessions
            .Include(s => s.Course)
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session is null)
        {
            return Result<OfficialExamSessionResponse>.Failure(OfficialExamErrors.SessionNotFound);
        }

        if (!await OfficialExamAuthorization.OwnsAcademicCourseAsync(_context, session.CourseId, actor.Id, cancellationToken))
        {
            return Result<OfficialExamSessionResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (session.Course is not null)
        {
            session.Course.HasFollowUp = request.HasFollowUp;
            session.Course.MaxFollowUpQuestions = request.MaxFollowUpQuestions;
        }

        await _context.SaveChangesAsync(cancellationToken);

        var candidateIds = (await _context.OfficialExamCandidates
            .AsNoTracking()
            .Where(c => c.SessionId == session.Id)
            .Select(c => c.StudentId)
            .ToListAsync(cancellationToken))
            .ToHashSet();

        var shiftIds = await _context.RealExamSessionShifts
            .AsNoTracking()
            .Where(sh => sh.SessionId == session.Id)
            .Select(sh => sh.Id)
            .ToListAsync(cancellationToken);

        var allocatedStudentIds = shiftIds.Count == 0
            ? new HashSet<Guid>()
            : (await _context.StudentExamTickets
                .AsNoTracking()
                .Where(t => shiftIds.Contains(t.ShiftId))
                .Select(t => t.StudentId)
                .ToListAsync(cancellationToken))
                .ToHashSet();

        var candidateCount = candidateIds.Count;
        var allocatedCandidateCount = candidateIds.Count(allocatedStudentIds.Contains);
        var attemptType = string.IsNullOrWhiteSpace(session.ExamAttemptType)
            ? OfficialExamAttemptType.FinalExam
            : session.ExamAttemptType;

        return Result<OfficialExamSessionResponse>.Success(new OfficialExamSessionResponse(
            session.Id,
            session.CourseId,
            session.ExamStructureId,
            session.Title,
            session.ExamDate,
            request.HasFollowUp,
            request.MaxFollowUpQuestions,
            session.Course?.ExamInputMode ?? ExamInputMode.VoiceWithTranscriptEdit,
            session.Course?.TranscriptBufferSeconds ?? 60,
            session.Status,
            session.SemesterId != Guid.Empty ? session.SemesterId : session.Course?.SemesterId,
            attemptType,
            session.Course?.Code,
            session.Course?.Name,
            candidateCount,
            allocatedCandidateCount,
            ExamDistributionMode: session.ExamDistributionMode));
    }
}
