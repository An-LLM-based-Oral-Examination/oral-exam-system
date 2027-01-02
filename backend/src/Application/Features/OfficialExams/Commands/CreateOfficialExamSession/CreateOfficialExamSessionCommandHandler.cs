using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;

public sealed class CreateOfficialExamSessionCommandHandler : IRequestHandler<CreateOfficialExamSessionCommand, Result<OfficialExamSessionResponse>>
{
    private readonly IApplicationDbContext _context;
    private readonly IValidator<CreateOfficialExamSessionCommand> _validator;
    private readonly TimeProvider _clock;

    public CreateOfficialExamSessionCommandHandler(
        IApplicationDbContext context,
        IValidator<CreateOfficialExamSessionCommand> validator,
        TimeProvider? clock = null)
    {
        _context = context;
        _validator = validator;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<Result<OfficialExamSessionResponse>> Handle(CreateOfficialExamSessionCommand request, CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<OfficialExamSessionResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        var actor = await _context.Users.FirstOrDefaultAsync(user => user.Id == request.ActorUserId, cancellationToken);
        if (actor is null || !actor.IsActive || actor.Role != UserRole.ExaminationOfficer)
        {
            return Result<OfficialExamSessionResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        // Operational creation must not become an alternate academic configuration endpoint.
        if (request.HasFollowUp || request.MaxFollowUpQuestions != OfficialExamRules.DefaultFollowUpQuestions)
        {
            return Result<OfficialExamSessionResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await _context.Courses.AsNoTracking()
            .Where(item => item.Id == request.CourseId && item.IsActive)
            .Select(item => new
            {
                item.Id,
                item.Code,
                item.AcademicProgramId,
                ProgramCode = item.AcademicProgram == null ? null : item.AcademicProgram.Code,
                ProgramName = item.AcademicProgram == null ? null : item.AcademicProgram.Name,
                item.Name,
                item.SemesterId,
                item.HasFollowUp,
                item.MaxFollowUpQuestions,
                item.ExamInputMode,
                item.TranscriptBufferSeconds
            })
            .FirstOrDefaultAsync(cancellationToken);
        if (course is null)
        {
            return Result<OfficialExamSessionResponse>.Failure(OfficialExamErrors.CourseNotFound);
        }

        var normalizedAttemptType = string.IsNullOrWhiteSpace(request.ExamAttemptType)
            ? OfficialExamAttemptType.FinalExam
            : request.ExamAttemptType.Trim().ToUpperInvariant();

        if (!OfficialExamAttemptType.IsValid(normalizedAttemptType))
        {
            return Result<OfficialExamSessionResponse>.Failure(
                "BAD_REQUEST: Loại đợt thi chỉ chấp nhận Thi lần 1 (FE) hoặc Thi lại (RE).");
        }

        var effectiveSemesterId = request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty
            ? request.SemesterId.Value
            : course.SemesterId;

        if (effectiveSemesterId == Guid.Empty)
        {
            return Result<OfficialExamSessionResponse>.Failure(
                "UNPROCESSABLE: Môn học chưa được gắn học kỳ hợp lệ. Vui lòng kiểm tra cấu hình học kỳ của môn học.");
        }

        var hasExplicitSemester = request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty;
        var semester = await _context.Semesters
            .AsNoTracking()
            .Where(s => s.Id == effectiveSemesterId)
            .Select(s => new { s.Id, s.Code, s.IsActive, s.StartDate, s.EndDate })
            .FirstOrDefaultAsync(cancellationToken);

        if (hasExplicitSemester && semester is null)
        {
            return Result<OfficialExamSessionResponse>.Failure("NOT_FOUND: Không tìm thấy học kỳ được chọn.");
        }

        if (semester is not null && !semester.IsActive)
        {
            return Result<OfficialExamSessionResponse>.Failure("UNPROCESSABLE: SEMESTER_CLOSED_OR_ENDED: Học kỳ được chọn không còn hoạt động.");
        }

        var todayVn = OfficialExamSchedulingHelper.GetTodayVietnam(_clock);
        if (semester is not null && semester.EndDate != default && semester.EndDate < todayVn)
        {
            return Result<OfficialExamSessionResponse>.Failure(
                $"UNPROCESSABLE: SEMESTER_CLOSED_OR_ENDED: Học kỳ {semester.Code} đã kết thúc vào ngày {semester.EndDate:dd/MM/yyyy}, không thể khởi tạo đợt thi mới.");
        }

        if (semester is not null
            && semester.StartDate != default
            && semester.EndDate != default
            && (request.ExamDate < semester.StartDate || request.ExamDate > semester.EndDate))
        {
            return Result<OfficialExamSessionResponse>.Failure(
                $"UNPROCESSABLE: Ngày thi ({request.ExamDate:dd/MM/yyyy}) phải nằm trong khoảng thời gian học kỳ {semester.Code} ({semester.StartDate:dd/MM/yyyy} – {semester.EndDate:dd/MM/yyyy}).");
        }

        var offering = await _context.CourseOfferings
            .AsNoTracking()
            .Where(co => co.CourseId == request.CourseId && co.SemesterId == effectiveSemesterId)
            .Select(co => new { co.IsEnabled })
            .FirstOrDefaultAsync(cancellationToken);

        if (offering is not null && !offering.IsEnabled)
        {
            return Result<OfficialExamSessionResponse>.Failure(
                "UNPROCESSABLE: Môn học đã ngừng mở giảng dạy trong học kỳ đã chọn.");
        }

        if (course.SemesterId != effectiveSemesterId && offering is null)
        {
            return Result<OfficialExamSessionResponse>.Failure(
                "UNPROCESSABLE: Môn học chưa được mở giảng dạy trong học kỳ đã chọn.");
        }

        var attemptDisplayLabel = string.Equals(normalizedAttemptType, OfficialExamAttemptType.RetakeExam, StringComparison.OrdinalIgnoreCase)
            ? "Thi lại (RE)"
            : "Thi lần 1 (FE)";

        var duplicateExists = await _context.OfficialExamSessions
            .AsNoTracking()
            .AnyAsync(
                s => s.CourseId == request.CourseId
                    && s.ExamAttemptType == normalizedAttemptType
                    && (s.SemesterId == effectiveSemesterId
                        || (effectiveSemesterId == course.SemesterId && s.SemesterId == Guid.Empty)),
                cancellationToken);

        if (duplicateExists)
        {
            return Result<OfficialExamSessionResponse>.Failure(
                $"CONFLICT: Môn {course.Code} đã có đợt {attemptDisplayLabel} trong học kỳ này. Nếu muốn tạo lại, vui lòng xóa đợt {attemptDisplayLabel} hiện có trước khi xuất bản mở ca thi.");
        }

        Guid? resolvedExamStructureId = request.ExamStructureId.HasValue && request.ExamStructureId.Value != Guid.Empty
            ? request.ExamStructureId.Value
            : null;

        if (resolvedExamStructureId.HasValue)
        {
            var structureMatchesCourse = await _context.ExamStructures.AnyAsync(
                structure => structure.Id == resolvedExamStructureId.Value
                    && structure.CourseId == request.CourseId
                    && structure.StructureKind == ExamStructureKind.Official
                    && structure.IsActive,
                cancellationToken);
            if (!structureMatchesCourse)
            {
                return Result<OfficialExamSessionResponse>.Failure(OfficialExamErrors.StructureNotFound);
            }
        }
        else
        {
            resolvedExamStructureId = await _context.ExamStructures
                .AsNoTracking()
                .Where(structure => structure.CourseId == request.CourseId
                    && structure.StructureKind == ExamStructureKind.Official
                    && structure.IsActive)
                .OrderByDescending(structure => structure.Version)
                .ThenByDescending(structure => structure.CreatedAt)
                .Select(structure => (Guid?)structure.Id)
                .FirstOrDefaultAsync(cancellationToken);
        }

        var session = new OfficialExamSession
        {
            CourseId = request.CourseId,
            ExamDistributionMode = ExamDistributionModes.Resolve(course.ProgramCode, course.Code),
            SemesterId = effectiveSemesterId,
            ExamAttemptType = normalizedAttemptType,
            ExamStructureId = resolvedExamStructureId,
            Title = request.Title!.Trim(),
            ExamDate = request.ExamDate,
            Status = "scheduled",
            CreatedBy = actor.Id,
            CreatedAt = DateTime.UtcNow
        };
        _context.OfficialExamSessions.Add(session);
        try
        {
            await _context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException ex) when (IsSessionAttemptUniqueConflict(ex))
        {
            return Result<OfficialExamSessionResponse>.Failure(
                $"CONFLICT: Môn {course.Code} đã có đợt {attemptDisplayLabel} trong học kỳ này. Vui lòng mở chi tiết đợt {attemptDisplayLabel} hiện có để thêm ca thi mới.");
        }

        var resolvedInputMode = string.IsNullOrWhiteSpace(course.ExamInputMode)
            ? ExamInputMode.VoiceWithTranscriptEdit
            : course.ExamInputMode.Trim();
        var resolvedBuffer = course.TranscriptBufferSeconds > 0 ? course.TranscriptBufferSeconds : 60;
        var resolvedMaxFollowUp = Math.Clamp(
            course.MaxFollowUpQuestions,
            OfficialExamRules.MinFollowUpQuestions,
            OfficialExamRules.MaxFollowUpQuestions);

        return Result<OfficialExamSessionResponse>.Success(new OfficialExamSessionResponse(
            session.Id,
            session.CourseId,
            session.ExamStructureId,
            session.Title,
            session.ExamDate,
            course.HasFollowUp,
            resolvedMaxFollowUp,
            resolvedInputMode,
            resolvedBuffer,
            session.Status,
            session.SemesterId,
            session.ExamAttemptType,
            course.Code,
            course.Name,
            0,
            0,
            ExamDistributionMode: session.ExamDistributionMode,
            AcademicProgramId: course.AcademicProgramId,
            AcademicProgramCode: course.ProgramCode,
            AcademicProgramName: course.ProgramName));
    }

    private static bool IsSessionAttemptUniqueConflict(DbUpdateException ex)
    {
        for (Exception? current = ex; current is not null; current = current.InnerException)
        {
            var sqlState = current.GetType().GetProperty("SqlState")?.GetValue(current) as string;
            var constraintName = current.GetType().GetProperty("ConstraintName")?.GetValue(current) as string;
            if (string.Equals(constraintName, "uq_official_exam_sessions_semester_course_attempt", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (string.Equals(sqlState, "23505", StringComparison.Ordinal)
                && (current.Message.Contains("uq_official_exam_sessions_semester_course_attempt", StringComparison.OrdinalIgnoreCase)
                    || string.IsNullOrWhiteSpace(constraintName)))
            {
                return true;
            }
        }

        return false;
    }
}
