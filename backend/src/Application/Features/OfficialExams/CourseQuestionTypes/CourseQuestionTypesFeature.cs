using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.CourseQuestionTypes;

public sealed record CourseQuestionTypeDto(
    Guid Id,
    Guid CourseId,
    string? Code,
    string Name,
    string? Description,
    int DisplayOrder,
    bool IsActive,
    int UsageCount,
    Guid? CreatedBy,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    bool CanDelete = true,
    int TotalReferenceCount = 0,
    string ArchetypeCode = QuestionArchetype.OralStandard);

public sealed class CreateCourseQuestionTypeRequest
{
    public string? Code { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int DisplayOrder { get; set; } = 1;
    public string? ArchetypeCode { get; set; }
}

public sealed class UpdateCourseQuestionTypeRequest
{
    public string? Code { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int DisplayOrder { get; set; } = 1;
    public bool IsActive { get; set; } = true;
    public string? ArchetypeCode { get; set; }
}

public sealed record GetCourseQuestionTypesQuery(
    Guid CourseId,
    bool IncludeInactive,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<List<CourseQuestionTypeDto>>>;

public sealed record CreateCourseQuestionTypeCommand(
    Guid CourseId,
    string? Code,
    string Name,
    string? Description,
    int DisplayOrder,
    Guid ActorUserId,
    string? ActorRole,
    string? ArchetypeCode = null) : IRequest<Result<CourseQuestionTypeDto>>;

public sealed record UpdateCourseQuestionTypeCommand(
    Guid CourseId,
    Guid Id,
    string? Code,
    string Name,
    string? Description,
    int DisplayOrder,
    bool IsActive,
    Guid ActorUserId,
    string? ActorRole,
    string? ArchetypeCode = null) : IRequest<Result<CourseQuestionTypeDto>>;

public sealed record DeleteCourseQuestionTypeCommand(
    Guid CourseId,
    Guid Id,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result>;

public sealed class GetCourseQuestionTypesQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetCourseQuestionTypesQuery, Result<List<CourseQuestionTypeDto>>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.Admin,
        UserRole.DepartmentHead,
        UserRole.Lecturer,
        UserRole.ExaminationOfficer
    ];

    public async Task<Result<List<CourseQuestionTypeDto>>> Handle(GetCourseQuestionTypesQuery request, CancellationToken ct)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole)
            || !AllowedRoles.Contains(request.ActorRole.Trim(), StringComparer.OrdinalIgnoreCase))
        {
            return Result<List<CourseQuestionTypeDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var actor = await db.Users.AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(ct);
        if (actor is null || !string.Equals(actor.Role, request.ActorRole.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return Result<List<CourseQuestionTypeDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, ct);
        if (course is null)
        {
            return Result<List<CourseQuestionTypeDto>>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        var canAccess = actor.Role switch
        {
            UserRole.Admin or UserRole.ExaminationOfficer => true,
            UserRole.DepartmentHead => AcademicCourseOwnership.IsOwnedBy(course, actor.Id),
            UserRole.Lecturer => await OfficialExamAuthorization.CanLecturerAccessCourseAsync(db, course.Id, actor.Id, ct),
            _ => false
        };
        if (!canAccess)
        {
            return Result<List<CourseQuestionTypeDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var query = db.CourseQuestionTypes.AsNoTracking()
            .Where(qt => qt.CourseId == course.Id);
        if (!request.IncludeInactive)
        {
            query = query.Where(qt => qt.IsActive);
        }

        var types = await query
            .OrderBy(qt => qt.DisplayOrder)
            .ThenBy(qt => qt.Name)
            .ToListAsync(ct);

        var typeIds = types.Select(t => t.Id).ToList();
        var qCounts = typeIds.Count == 0
            ? new Dictionary<Guid, int>()
            : await db.ExamQuestions.AsNoTracking()
                .Where(q => typeIds.Contains(q.QuestionTypeId) && !q.IsDeleted && !q.IsPaperCopy)
                .GroupBy(q => q.QuestionTypeId)
                .Select(g => new { g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.Key, x => x.Count, ct);

        var totalQuestionCounts = typeIds.Count == 0
            ? new Dictionary<Guid, int>()
            : await db.ExamQuestions.AsNoTracking()
                .Where(q => typeIds.Contains(q.QuestionTypeId))
                .GroupBy(q => q.QuestionTypeId)
                .Select(g => new { g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.Key, x => x.Count, ct);

        var slotCounts = typeIds.Count == 0
            ? new Dictionary<Guid, int>()
            : await db.ExamStructureSlots.AsNoTracking()
                .Where(s => typeIds.Contains(s.QuestionTypeId))
                .GroupBy(s => s.QuestionTypeId)
                .Select(g => new { g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.Key, x => x.Count, ct);

        var items = types.Select(qt =>
        {
            var slotCount = slotCounts.GetValueOrDefault(qt.Id);
            var totalReferenceCount = totalQuestionCounts.GetValueOrDefault(qt.Id) + slotCount;
            return new CourseQuestionTypeDto(
                qt.Id,
                qt.CourseId,
                qt.Code,
                qt.Name,
                qt.Description,
                qt.DisplayOrder,
                qt.IsActive,
                qCounts.GetValueOrDefault(qt.Id) + slotCount,
                qt.CreatedBy,
                qt.CreatedAt,
                qt.UpdatedAt,
                CanDelete: totalReferenceCount == 0,
                TotalReferenceCount: totalReferenceCount,
                ArchetypeCode: qt.ArchetypeCode);
        }).ToList();

        return Result<List<CourseQuestionTypeDto>>.Success(items);
    }
}

public sealed class CreateCourseQuestionTypeCommandHandler(IApplicationDbContext db)
    : IRequestHandler<CreateCourseQuestionTypeCommand, Result<CourseQuestionTypeDto>>
{
    public Task<Result<CourseQuestionTypeDto>> Handle(CreateCourseQuestionTypeCommand request, CancellationToken ct) =>
        request.CourseId == Guid.Empty
            ? CreateAsync(request, ct)
            : db.ExecuteCourseBlueprintLockAsync(request.CourseId, token => CreateAsync(request, token), ct);

    private async Task<Result<CourseQuestionTypeDto>> CreateAsync(CreateCourseQuestionTypeCommand request, CancellationToken ct)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, request.ActorUserId, request.ActorRole, UserRole.DepartmentHead, ct))
        {
            return Result<CourseQuestionTypeDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, ct);
        if (course is null)
        {
            return Result<CourseQuestionTypeDto>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        if (!AcademicCourseOwnership.IsOwnedBy(course, request.ActorUserId))
        {
            return Result<CourseQuestionTypeDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var trimmedName = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(trimmedName) || trimmedName.Length > 120)
        {
            return Result<CourseQuestionTypeDto>.Failure("VALIDATION: Tên loại câu hỏi không được để trống và tối đa 120 ký tự.");
        }

        var trimmedCode = string.IsNullOrWhiteSpace(request.Code) ? null : request.Code.Trim().ToUpperInvariant();
        if (trimmedCode is not null && trimmedCode.Length > 40)
        {
            return Result<CourseQuestionTypeDto>.Failure("VALIDATION: Mã loại câu hỏi tối đa 40 ký tự.");
        }

        var trimmedDesc = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        if (trimmedDesc is not null && trimmedDesc.Length > 500)
        {
            return Result<CourseQuestionTypeDto>.Failure("VALIDATION: Mô tả loại câu hỏi tối đa 500 ký tự.");
        }

        if (request.DisplayOrder < 1)
        {
            return Result<CourseQuestionTypeDto>.Failure("VALIDATION: Thứ tự hiển thị phải lớn hơn hoặc bằng 1.");
        }

        var archetypeCode = string.IsNullOrWhiteSpace(request.ArchetypeCode)
            ? QuestionArchetype.OralStandard
            : request.ArchetypeCode.Trim().ToUpperInvariant();
        if (!QuestionArchetype.IsValid(archetypeCode))
        {
            return Result<CourseQuestionTypeDto>.Failure(
                $"VALIDATION: INVALID_QUESTION_ARCHETYPE: Kiểu câu hỏi '{request.ArchetypeCode}' không hợp lệ.");
        }

        var normalizedLower = trimmedName.ToLowerInvariant();
        var duplicate = await db.CourseQuestionTypes.AsNoTracking()
            .Where(qt => qt.CourseId == course.Id)
            .Select(qt => qt.Name)
            .ToListAsync(ct);
        if (duplicate.Any(n => string.Equals(n.Trim(), trimmedName, StringComparison.OrdinalIgnoreCase)
            || n.Trim().ToLowerInvariant() == normalizedLower))
        {
            return Result<CourseQuestionTypeDto>.Failure("CONFLICT: QUESTION_TYPE_NAME_EXISTS: Tên loại câu hỏi đã tồn tại trong môn học này.");
        }

        var now = DateTime.UtcNow;
        var entity = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = trimmedCode,
            Name = trimmedName,
            Description = trimmedDesc,
            ArchetypeCode = archetypeCode,
            DisplayOrder = request.DisplayOrder,
            IsActive = true,
            CreatedBy = request.ActorUserId,
            CreatedAt = now,
            UpdatedAt = now
        };

        db.CourseQuestionTypes.Add(entity);
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "CREATE_COURSE_QUESTION_TYPE",
            EntityName = "course_question_types",
            EntityId = entity.Id,
            NewValues = $"courseId={course.Id};code={entity.Code};name={entity.Name};archetypeCode={entity.ArchetypeCode}",
            CreatedAt = now
        });

        await db.SaveChangesAsync(ct);

        return Result<CourseQuestionTypeDto>.Success(new CourseQuestionTypeDto(
            entity.Id,
            entity.CourseId,
            entity.Code,
            entity.Name,
            entity.Description,
            entity.DisplayOrder,
            entity.IsActive,
            0,
            entity.CreatedBy,
            entity.CreatedAt,
            entity.UpdatedAt,
            CanDelete: true,
            TotalReferenceCount: 0,
            ArchetypeCode: entity.ArchetypeCode));
    }
}

public sealed class UpdateCourseQuestionTypeCommandHandler(IApplicationDbContext db)
    : IRequestHandler<UpdateCourseQuestionTypeCommand, Result<CourseQuestionTypeDto>>
{
    public Task<Result<CourseQuestionTypeDto>> Handle(UpdateCourseQuestionTypeCommand request, CancellationToken ct) =>
        request.CourseId == Guid.Empty
            ? UpdateAsync(request, ct)
            : db.ExecuteCourseBlueprintLockAsync(request.CourseId, token => UpdateAsync(request, token), ct);

    private async Task<Result<CourseQuestionTypeDto>> UpdateAsync(UpdateCourseQuestionTypeCommand request, CancellationToken ct)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, request.ActorUserId, request.ActorRole, UserRole.DepartmentHead, ct))
        {
            return Result<CourseQuestionTypeDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, ct);
        if (course is null)
        {
            return Result<CourseQuestionTypeDto>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        if (!AcademicCourseOwnership.IsOwnedBy(course, request.ActorUserId))
        {
            return Result<CourseQuestionTypeDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var entity = await db.CourseQuestionTypes
            .FirstOrDefaultAsync(qt => qt.Id == request.Id && qt.CourseId == course.Id, ct);
        if (entity is null)
        {
            return Result<CourseQuestionTypeDto>.Failure("NOT_FOUND: QUESTION_TYPE_NOT_FOUND: Không tìm thấy loại câu hỏi.");
        }

        var trimmedName = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(trimmedName) || trimmedName.Length > 120)
        {
            return Result<CourseQuestionTypeDto>.Failure("VALIDATION: Tên loại câu hỏi không được để trống và tối đa 120 ký tự.");
        }

        var trimmedCode = string.IsNullOrWhiteSpace(request.Code) ? null : request.Code.Trim().ToUpperInvariant();
        if (trimmedCode is not null && trimmedCode.Length > 40)
        {
            return Result<CourseQuestionTypeDto>.Failure("VALIDATION: Mã loại câu hỏi tối đa 40 ký tự.");
        }

        var trimmedDesc = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        if (trimmedDesc is not null && trimmedDesc.Length > 500)
        {
            return Result<CourseQuestionTypeDto>.Failure("VALIDATION: Mô tả loại câu hỏi tối đa 500 ký tự.");
        }

        if (request.DisplayOrder < 1)
        {
            return Result<CourseQuestionTypeDto>.Failure("VALIDATION: Thứ tự hiển thị phải lớn hơn hoặc bằng 1.");
        }

        var nextArchetypeCode = entity.ArchetypeCode;
        if (!string.IsNullOrWhiteSpace(request.ArchetypeCode))
        {
            var requestedArchetype = request.ArchetypeCode.Trim().ToUpperInvariant();
            if (!QuestionArchetype.IsValid(requestedArchetype))
            {
                return Result<CourseQuestionTypeDto>.Failure(
                    $"VALIDATION: INVALID_QUESTION_ARCHETYPE: Kiểu câu hỏi '{request.ArchetypeCode}' không hợp lệ.");
            }

            if (!string.Equals(requestedArchetype, entity.ArchetypeCode, StringComparison.Ordinal))
            {
                var inUseByQuestions = await db.ExamQuestions.AsNoTracking()
                    .AnyAsync(q => q.QuestionTypeId == entity.Id, ct);
                var inUseBySlots = await db.ExamStructureSlots.AsNoTracking()
                    .AnyAsync(s => s.QuestionTypeId == entity.Id, ct);
                if (inUseByQuestions || inUseBySlots)
                {
                    return Result<CourseQuestionTypeDto>.Failure(
                        "CONFLICT: QUESTION_TYPE_ARCHETYPE_IN_USE: Không thể thay đổi kiểu bài (archetypeCode) vì loại câu hỏi này đang được câu hỏi hoặc Khung đề tham chiếu.");
                }

                nextArchetypeCode = requestedArchetype;
            }
        }

        var siblingNames = await db.CourseQuestionTypes.AsNoTracking()
            .Where(qt => qt.CourseId == course.Id && qt.Id != entity.Id)
            .Select(qt => qt.Name)
            .ToListAsync(ct);
        if (siblingNames.Any(n => string.Equals(n.Trim(), trimmedName, StringComparison.OrdinalIgnoreCase)))
        {
            return Result<CourseQuestionTypeDto>.Failure("CONFLICT: QUESTION_TYPE_NAME_EXISTS: Tên loại câu hỏi đã tồn tại trong môn học này.");
        }

        if (!request.IsActive)
        {
            var inUseByActiveOfficialBlueprint = await db.ExamStructureSlots.AsNoTracking()
                .AnyAsync(s =>
                    s.QuestionTypeId == entity.Id
                    && s.Structure != null
                    && s.Structure.IsActive
                    && s.Structure.StructureKind == ExamStructureKind.Official,
                    ct);
            if (inUseByActiveOfficialBlueprint)
            {
                return Result<CourseQuestionTypeDto>.Failure(
                    "CONFLICT: QUESTION_TYPE_IN_ACTIVE_BLUEPRINT: Không thể tắt hoạt động loại câu hỏi đang được sử dụng trong Khung đề thi thật đang hoạt động.");
            }
        }

        var now = DateTime.UtcNow;
        var oldValues = $"code={entity.Code};name={entity.Name};archetypeCode={entity.ArchetypeCode};isActive={entity.IsActive};displayOrder={entity.DisplayOrder}";
        entity.Code = trimmedCode;
        entity.Name = trimmedName;
        entity.Description = trimmedDesc;
        entity.ArchetypeCode = nextArchetypeCode;
        entity.DisplayOrder = request.DisplayOrder;
        entity.IsActive = request.IsActive;
        entity.UpdatedAt = now;

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "UPDATE_COURSE_QUESTION_TYPE",
            EntityName = "course_question_types",
            EntityId = entity.Id,
            OldValues = oldValues,
            NewValues = $"code={entity.Code};name={entity.Name};archetypeCode={entity.ArchetypeCode};isActive={entity.IsActive};displayOrder={entity.DisplayOrder}",
            CreatedAt = now
        });

        await db.SaveChangesAsync(ct);

        var activeQuestionCount = await db.ExamQuestions.AsNoTracking()
            .CountAsync(q => q.QuestionTypeId == entity.Id && !q.IsDeleted && !q.IsPaperCopy, ct);
        var totalQuestionCount = await db.ExamQuestions.AsNoTracking()
            .CountAsync(q => q.QuestionTypeId == entity.Id, ct);
        var slotCount = await db.ExamStructureSlots.AsNoTracking()
            .CountAsync(s => s.QuestionTypeId == entity.Id, ct);
        var usageCount = activeQuestionCount + slotCount;
        var totalReferenceCount = totalQuestionCount + slotCount;

        return Result<CourseQuestionTypeDto>.Success(new CourseQuestionTypeDto(
            entity.Id,
            entity.CourseId,
            entity.Code,
            entity.Name,
            entity.Description,
            entity.DisplayOrder,
            entity.IsActive,
            usageCount,
            entity.CreatedBy,
            entity.CreatedAt,
            entity.UpdatedAt,
            CanDelete: totalReferenceCount == 0,
            TotalReferenceCount: totalReferenceCount,
            ArchetypeCode: entity.ArchetypeCode));
    }
}

public sealed class DeleteCourseQuestionTypeCommandHandler(IApplicationDbContext db)
    : IRequestHandler<DeleteCourseQuestionTypeCommand, Result>
{
    public Task<Result> Handle(DeleteCourseQuestionTypeCommand request, CancellationToken ct) =>
        request.CourseId == Guid.Empty
            ? DeleteAsync(request, ct)
            : db.ExecuteCourseBlueprintLockAsync(request.CourseId, token => DeleteAsync(request, token), ct);

    private async Task<Result> DeleteAsync(DeleteCourseQuestionTypeCommand request, CancellationToken ct)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, request.ActorUserId, request.ActorRole, UserRole.DepartmentHead, ct))
        {
            return Result.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, ct);
        if (course is null)
        {
            return Result.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        if (!AcademicCourseOwnership.IsOwnedBy(course, request.ActorUserId))
        {
            return Result.Failure(OfficialExamErrors.Forbidden);
        }

        var entity = await db.CourseQuestionTypes
            .FirstOrDefaultAsync(qt => qt.Id == request.Id && qt.CourseId == course.Id, ct);
        if (entity is null)
        {
            return Result.Failure("NOT_FOUND: QUESTION_TYPE_NOT_FOUND: Không tìm thấy loại câu hỏi.");
        }

        // Bắt buộc kiểm tra kể cả câu đã xóa mềm / Paper Copy đã retire vì fk_exam_questions_question_type_course dùng ON DELETE RESTRICT.
        var inUseByQuestions = await db.ExamQuestions.AsNoTracking()
            .AnyAsync(q => q.QuestionTypeId == entity.Id, ct);
        var inUseBySlots = await db.ExamStructureSlots.AsNoTracking()
            .AnyAsync(s => s.QuestionTypeId == entity.Id, ct);
        if (inUseByQuestions || inUseBySlots)
        {
            return Result.Failure(
                "CONFLICT: QUESTION_TYPE_IN_USE: Loại câu hỏi đang được câu hỏi hoặc Khung đề tham chiếu, không thể xóa. Hãy tắt trạng thái hoạt động (isActive = false).");
        }

        db.CourseQuestionTypes.Remove(entity);
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "DELETE_COURSE_QUESTION_TYPE",
            EntityName = "course_question_types",
            EntityId = entity.Id,
            OldValues = $"courseId={course.Id};code={entity.Code};name={entity.Name}",
            CreatedAt = DateTime.UtcNow
        });

        await db.SaveChangesAsync(ct);
        return Result.Success();
    }
}
