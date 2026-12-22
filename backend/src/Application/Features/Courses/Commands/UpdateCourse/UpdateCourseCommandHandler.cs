using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Courses.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Courses.Commands.UpdateCourse;

public sealed class UpdateCourseCommandHandler : IRequestHandler<UpdateCourseCommand, Result<CourseDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly IValidator<UpdateCourseCommand> _validator;

    public UpdateCourseCommandHandler(
        IApplicationDbContext context,
        IValidator<UpdateCourseCommand> validator)
    {
        _context = context;
        _validator = validator;
    }

    public UpdateCourseCommandHandler(IApplicationDbContext context)
        : this(context, new UpdateCourseCommandValidator())
    {
    }

    public async Task<Result<CourseDto>> Handle(
        UpdateCourseCommand request,
        CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<CourseDto>.Failure($"VALIDATION: {validation.Errors[0].ErrorMessage}");
        }

        var course = await _context.Courses
            .FirstOrDefaultAsync(c => c.Id == request.CourseId, cancellationToken);

        if (course is null)
        {
            return Result<CourseDto>.Failure("NOT_FOUND: Không tìm thấy môn học.");
        }

        var normalizedCode = request.Code.Trim().ToUpperInvariant();

        var codeExists = await _context.Courses
            .AsNoTracking()
            .AnyAsync(c => c.Id != request.CourseId && c.Code.ToUpper() == normalizedCode, cancellationToken);

        if (codeExists)
        {
            return Result<CourseDto>.Failure($"CONFLICT: Mã môn học '{normalizedCode}' đã tồn tại trong hệ thống.");
        }

        var wasActive = course.IsActive;
        var oldSummary =
            $"code={course.Code};name={course.Name};credits={course.Credits};academicProgramId={course.AcademicProgramId?.ToString() ?? "null"};semesterId={course.SemesterId};departmentHeadUserId={course.DepartmentHeadUserId?.ToString() ?? "null"};maxMockExamsPerDay={course.MaxMockExamsPerDay};maxLivePracticePerDay={course.MaxLivePracticePerDay?.ToString() ?? "null"};isActive={course.IsActive}";

        if (wasActive && !request.IsActive)
        {
            var hasActiveOfficialShifts = await _context.RealExamSessionShifts
                .AsNoTracking()
                .AnyAsync(
                    sh => sh.Session.CourseId == course.Id &&
                          sh.Session.Status.ToLower() != "concluded" &&
                          sh.Session.Status.ToLower() != "cancelled" &&
                          (sh.Status.ToLower() == "scheduled" || sh.Status.ToLower() == "in_progress"),
                    cancellationToken);
            if (hasActiveOfficialShifts)
            {
                return Result<CourseDto>.Failure(
                    "CONFLICT: Không thể vô hiệu hóa môn học khi đang có ca thi thật ở trạng thái scheduled hoặc in_progress.");
            }

            var hasActiveInClassShifts = await _context.InClassExamShifts
                .AsNoTracking()
                .AnyAsync(
                    sh => sh.Class.CourseId == course.Id &&
                          !sh.IsLocked &&
                          (sh.Status.ToUpper() == "IN_PROGRESS" || sh.Status.ToUpper() == "CLOSED"),
                    cancellationToken);
            if (hasActiveInClassShifts)
            {
                return Result<CourseDto>.Failure(
                    "CONFLICT: Không thể vô hiệu hóa môn học khi đang có ca kiểm tra trên lớp (MF-05) đang mở hoặc đã đóng chưa chốt sổ.");
            }

            var hasOpenAppeals = await _context.AppealRequests
                .AsNoTracking()
                .AnyAsync(
                    a => a.Session.CourseId == course.Id &&
                         (a.Status == AppealStatus.SubmittedToExamOffice ||
                          a.Status == AppealStatus.AssignedToLecturer ||
                          a.Status == AppealStatus.RegradedByLecturer),
                    cancellationToken);
            if (hasOpenAppeals)
            {
                return Result<CourseDto>.Failure(
                    "CONFLICT: Không thể vô hiệu hóa môn học khi đang có đơn phúc khảo chưa xử lý xong.");
            }
        }

        var previousProgramId = course.AcademicProgramId;
        var previousCourseHeadId = course.DepartmentHeadUserId;
        Guid? previousProgramHeadId = null;
        if (previousProgramId.HasValue)
        {
            previousProgramHeadId = await _context.AcademicPrograms
                .AsNoTracking()
                .Where(p => p.Id == previousProgramId.Value)
                .Select(p => p.DepartmentHeadUserId)
                .FirstOrDefaultAsync(cancellationToken);
        }

        Guid? resolvedProgramId = course.AcademicProgramId;
        Guid? targetProgramHeadId = null;
        var academicProgramChanged = false;
        if (request.AcademicProgramId.HasValue)
        {
            if (request.AcademicProgramId.Value == Guid.Empty)
            {
                academicProgramChanged = previousProgramId.HasValue;
                resolvedProgramId = null;
            }
            else if (request.AcademicProgramId.Value != course.AcademicProgramId)
            {
                var targetProgram = await _context.AcademicPrograms
                    .AsNoTracking()
                    .Where(p => p.Id == request.AcademicProgramId.Value)
                    .Select(p => new { p.Id, p.IsActive, p.DepartmentHeadUserId })
                    .FirstOrDefaultAsync(cancellationToken);

                if (targetProgram is null)
                {
                    return Result<CourseDto>.Failure("NOT_FOUND: Không tìm thấy chương trình đào tạo.");
                }

                if (!targetProgram.IsActive)
                {
                    return Result<CourseDto>.Failure(
                        "VALIDATION: Chương trình đào tạo đích đang tạm khóa.");
                }

                academicProgramChanged = true;
                resolvedProgramId = targetProgram.Id;
                targetProgramHeadId = targetProgram.DepartmentHeadUserId;
            }
            else if (course.AcademicProgramId.HasValue)
            {
                targetProgramHeadId = previousProgramHeadId;
            }
        }
        else if (course.AcademicProgramId.HasValue)
        {
            targetProgramHeadId = previousProgramHeadId;
        }

        User? validTargetProgramHead = null;
        if (targetProgramHeadId is Guid candidateProgHeadId && candidateProgHeadId != Guid.Empty)
        {
            var loadedProgHead = await _context.Users
                .AsNoTracking()
                .FirstOrDefaultAsync(u => u.Id == candidateProgHeadId, cancellationToken);
            if (loadedProgHead is not null
                && loadedProgHead.IsActive
                && string.Equals(loadedProgHead.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase))
            {
                validTargetProgramHead = loadedProgHead;
            }
        }

        Guid? resolvedDepartmentHeadUserId = course.DepartmentHeadUserId;
        string? deptHeadName = null;
        if (request.DepartmentHeadUserId.HasValue)
        {
            if (request.DepartmentHeadUserId.Value == Guid.Empty)
            {
                if (academicProgramChanged && validTargetProgramHead is not null)
                {
                    resolvedDepartmentHeadUserId = validTargetProgramHead.Id;
                    deptHeadName = validTargetProgramHead.FullName;
                }
                else
                {
                    resolvedDepartmentHeadUserId = null;
                }
            }
            else
            {
                if (targetProgramHeadId is Guid programHeadId &&
                    programHeadId != Guid.Empty &&
                    request.DepartmentHeadUserId.Value != programHeadId)
                {
                    var isStalePreviousHeadOnProgramSwitch = academicProgramChanged
                        && (request.DepartmentHeadUserId.Value == previousCourseHeadId
                            || request.DepartmentHeadUserId.Value == previousProgramHeadId);

                    if (isStalePreviousHeadOnProgramSwitch && validTargetProgramHead is not null)
                    {
                        resolvedDepartmentHeadUserId = validTargetProgramHead.Id;
                        deptHeadName = validTargetProgramHead.FullName;
                    }
                    else
                    {
                        return Result<CourseDto>.Failure(
                            "CONFLICT: Môn học thuộc ngành đào tạo đã có Trưởng bộ môn ở cấp ngành. Vui lòng chọn đúng Trưởng bộ môn của ngành hoặc cập nhật ở ngành đào tạo.");
                    }
                }
                else
                {
                    var deptHead = await _context.Users
                        .AsNoTracking()
                        .FirstOrDefaultAsync(u => u.Id == request.DepartmentHeadUserId.Value, cancellationToken);

                    if (deptHead is null)
                    {
                        return Result<CourseDto>.Failure("NOT_FOUND: Không tìm thấy người dùng Trưởng bộ môn.");
                    }

                    if (!deptHead.IsActive)
                    {
                        return Result<CourseDto>.Failure("VALIDATION: Tài khoản Trưởng bộ môn đang bị khóa hoặc vô hiệu hóa.");
                    }

                    if (!string.Equals(deptHead.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase))
                    {
                        return Result<CourseDto>.Failure(
                            $"VALIDATION: Người dùng '{deptHead.FullName}' không có vai trò Trưởng bộ môn ({UserRole.DepartmentHead}).");
                    }

                    resolvedDepartmentHeadUserId = deptHead.Id;
                    deptHeadName = deptHead.FullName;
                }
            }
        }
        else if (validTargetProgramHead is not null)
        {
            resolvedDepartmentHeadUserId = validTargetProgramHead.Id;
            deptHeadName = validTargetProgramHead.FullName;
        }
        else if (academicProgramChanged &&
                 previousProgramHeadId.HasValue &&
                 course.DepartmentHeadUserId == previousProgramHeadId.Value)
        {
            resolvedDepartmentHeadUserId = null;
            deptHeadName = null;
        }
        else if (course.DepartmentHeadUserId.HasValue)
        {
            deptHeadName = await _context.Users
                .AsNoTracking()
                .Where(u => u.Id == course.DepartmentHeadUserId.Value)
                .Select(u => u.FullName)
                .FirstOrDefaultAsync(cancellationToken);
        }

        var now = DateTime.UtcNow;
        string? semesterCode = null;
        if (request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty && request.SemesterId.Value != course.SemesterId)
        {
            var targetSemester = await _context.Semesters
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == request.SemesterId.Value, cancellationToken);

            if (targetSemester is null)
            {
                return Result<CourseDto>.Failure("NOT_FOUND: Không tìm thấy học kỳ đích trong hệ thống.");
            }

            semesterCode = targetSemester.Code;

            var oldSemesterId = course.SemesterId;
            var newSemesterId = request.SemesterId.Value;

            var oldOfferingId = await _context.CourseOfferings
                .Where(co => co.CourseId == course.Id && co.SemesterId == oldSemesterId)
                .Select(co => (Guid?)co.Id)
                .FirstOrDefaultAsync(cancellationToken);

            var hasDependentClasses = await _context.Classes
                .AnyAsync(c => c.CourseId == course.Id && c.SemesterId == oldSemesterId, cancellationToken);

            var hasDependentLecturers = await _context.CourseLecturers
                .AnyAsync(cl => cl.CourseId == course.Id &&
                    (cl.SemesterId == oldSemesterId || (oldOfferingId.HasValue && cl.CourseOfferingId == oldOfferingId.Value)),
                    cancellationToken);

            var hasDependentOfficialSessions = await _context.OfficialExamSessions
                .AsNoTracking()
                .AnyAsync(s => s.CourseId == course.Id && s.SemesterId == oldSemesterId, cancellationToken);

            if (hasDependentClasses || hasDependentLecturers || hasDependentOfficialSessions)
            {
                return Result<CourseDto>.Failure(
                    "CONFLICT: Không thể chuyển học kỳ của môn học vì đã có lớp học, phân công giảng viên hoặc kỳ thi thật trong học kỳ hiện tại.");
            }

            // Đồng bộ course_offerings trong cùng transaction
            var newOffering = await _context.CourseOfferings
                .FirstOrDefaultAsync(co => co.CourseId == course.Id && co.SemesterId == newSemesterId, cancellationToken);

            if (newOffering is null)
            {
                newOffering = new CourseOffering
                {
                    Id = Guid.NewGuid(),
                    CourseId = course.Id,
                    SemesterId = newSemesterId,
                    IsEnabled = request.IsActive,
                    CreatedAt = now,
                    UpdatedAt = now
                };
                _context.CourseOfferings.Add(newOffering);
            }
            else
            {
                newOffering.IsEnabled = request.IsActive;
                newOffering.UpdatedAt = now;
            }

            var oldOffering = await _context.CourseOfferings
                .FirstOrDefaultAsync(co => co.CourseId == course.Id && co.SemesterId == oldSemesterId, cancellationToken);

            if (oldOffering is not null)
            {
                oldOffering.IsEnabled = false;
                oldOffering.UpdatedAt = now;
            }

            if (!request.IsActive)
            {
                var otherEnabledOfferings = await _context.CourseOfferings
                    .Where(co => co.CourseId == course.Id && co.IsEnabled)
                    .ToListAsync(cancellationToken);

                foreach (var offering in otherEnabledOfferings)
                {
                    offering.IsEnabled = false;
                    offering.UpdatedAt = now;
                }
            }

            course.SemesterId = newSemesterId;
        }
        else if (!request.IsActive)
        {
            var enabledOfferings = await _context.CourseOfferings
                .Where(co => co.CourseId == course.Id && co.IsEnabled)
                .ToListAsync(cancellationToken);

            foreach (var offering in enabledOfferings)
            {
                offering.IsEnabled = false;
                offering.UpdatedAt = now;
            }
        }
        else if (course.SemesterId != Guid.Empty)
        {
            var currentOffering = await _context.CourseOfferings
                .FirstOrDefaultAsync(co => co.CourseId == course.Id && co.SemesterId == course.SemesterId, cancellationToken);

            if (currentOffering is null)
            {
                _context.CourseOfferings.Add(new CourseOffering
                {
                    Id = Guid.NewGuid(),
                    CourseId = course.Id,
                    SemesterId = course.SemesterId,
                    IsEnabled = true,
                    CreatedAt = now,
                    UpdatedAt = now
                });
            }
            else if (!wasActive && !currentOffering.IsEnabled)
            {
                currentOffering.IsEnabled = true;
                currentOffering.UpdatedAt = now;
            }
        }

        course.AcademicProgramId = resolvedProgramId;
        course.DepartmentHeadUserId = resolvedDepartmentHeadUserId;
        course.Code = normalizedCode;
        course.Name = request.Name.Trim();
        if (request.Description is not null)
        {
            course.Description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        }
        course.Credits = request.Credits;
        course.MaxMockExamsPerDay = request.MaxMockExamsPerDay;
        if (request.ClearMaxLivePracticePerDay)
        {
            course.MaxLivePracticePerDay = null;
        }
        else if (request.MaxLivePracticePerDay.HasValue)
        {
            course.MaxLivePracticePerDay = request.MaxLivePracticePerDay.Value;
        }
        // Ranh giới phân quyền học thuật: MockExamDurationMinutes và MockExamTotalQuestions do Trưởng Bộ Môn cấu hình
        // qua UpdateCourseConfigurationCommandHandler, không ghi đè từ endpoint quản trị Admin UpdateCourse.
        course.IsActive = request.IsActive;

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId.HasValue && request.ActorUserId.Value != Guid.Empty ? request.ActorUserId.Value : null,
            Action = "COURSE_UPDATED",
            EntityName = "courses",
            EntityId = course.Id,
            OldValues = oldSummary,
            NewValues = $"code={course.Code};name={course.Name};credits={course.Credits};academicProgramId={course.AcademicProgramId?.ToString() ?? "null"};semesterId={course.SemesterId};departmentHeadUserId={course.DepartmentHeadUserId?.ToString() ?? "null"};maxMockExamsPerDay={course.MaxMockExamsPerDay};maxLivePracticePerDay={course.MaxLivePracticePerDay?.ToString() ?? "null"};isActive={course.IsActive}",
            CreatedAt = now
        });

        await _context.SaveChangesAsync(cancellationToken);

        if (semesterCode is null && course.SemesterId != Guid.Empty)
        {
            semesterCode = await _context.Semesters
                .AsNoTracking()
                .Where(s => s.Id == course.SemesterId)
                .Select(s => s.Code)
                .FirstOrDefaultAsync(cancellationToken);
        }

        Guid? effectiveDeptHeadId = validTargetProgramHead is not null
            ? validTargetProgramHead.Id
            : course.DepartmentHeadUserId is { } legacyHeadId && legacyHeadId != Guid.Empty
                ? legacyHeadId
                : null;
        string? effectiveDeptHeadName = validTargetProgramHead is not null
            ? validTargetProgramHead.FullName
            : effectiveDeptHeadId == course.DepartmentHeadUserId
                ? deptHeadName
                : null;
        if (effectiveDeptHeadId.HasValue && effectiveDeptHeadName is null)
        {
            effectiveDeptHeadName = await _context.Users
                .AsNoTracking()
                .Where(u => u.Id == effectiveDeptHeadId.Value)
                .Select(u => u.FullName)
                .FirstOrDefaultAsync(cancellationToken);
        }

        var dto = new CourseDto
        {
            Id = course.Id,
            Code = course.Code,
            Name = course.Name,
            Description = course.Description,
            Credits = course.Credits,
            AcademicProgramId = course.AcademicProgramId,
            SemesterId = course.SemesterId,
            SemesterCode = semesterCode,
            DepartmentHeadUserId = effectiveDeptHeadId,
            DepartmentHeadName = effectiveDeptHeadName,
            TranscriptBufferSeconds = course.TranscriptBufferSeconds,
            MaxFollowUpQuestions = course.MaxFollowUpQuestions,
            MaxMockExamsPerDay = course.MaxMockExamsPerDay,
            MaxLivePracticePerDay = course.MaxLivePracticePerDay,
            MockExamDurationMinutes = course.MockExamDurationMinutes,
            MockExamTotalQuestions = course.MockExamTotalQuestions,
            MockExamBloomDistribution = course.MockExamBloomDistribution,
            HasFollowUp = course.HasFollowUp,
            ExamInputMode = course.ExamInputMode,
            IsActive = course.IsActive
        };

        return Result<CourseDto>.Success(dto);
    }
}
