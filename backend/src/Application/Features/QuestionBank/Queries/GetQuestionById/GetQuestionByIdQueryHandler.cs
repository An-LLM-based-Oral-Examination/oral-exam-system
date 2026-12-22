using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Queries.GetQuestionById;

public sealed class GetQuestionByIdQueryHandler : IRequestHandler<GetQuestionByIdQuery, Result<QuestionDetailDto>>
{
    private readonly IApplicationDbContext _context;

    public GetQuestionByIdQueryHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<QuestionDetailDto>> Handle(GetQuestionByIdQuery request, CancellationToken cancellationToken)
    {
        if (request.ActorId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
            return Result<QuestionDetailDto>.Failure("FORBIDDEN: Thiếu định danh người tra cứu.");
        if (!string.Equals(request.ActorRole, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(request.ActorRole, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase))
            return Result<QuestionDetailDto>.Failure("FORBIDDEN: Không có quyền tra cứu câu hỏi.");

        var isLecturer = string.Equals(request.ActorRole, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase);
        var allowedCourseIds = QuestionCourseAccess.AllowedCourseIds(_context, request.ActorRole, request.ActorId);
        var question = await _context.ExamQuestions
            .AsNoTracking()
            .Include(q => q.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(q => q.Clo)
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .Include(q => q.Items)
            .Include(q => q.SubmittedByUser)
            .Include(q => q.ApprovedByUser)
            .AsSplitQuery()
            .FirstOrDefaultAsync(q => q.Id == request.Id && !q.IsDeleted && !q.IsPaperCopy && allowedCourseIds.Contains(q.CourseId), cancellationToken);

        PracticeQuestion? practiceQuestion = null;
        if (question is null)
        {
            practiceQuestion = await _context.PracticeQuestions
                .AsNoTracking()
                .Include(q => q.Course)
                    .ThenInclude(c => c.AcademicProgram)
                .Include(q => q.Clo)
                .Include(q => q.Rubric)
                    .ThenInclude(r => r.Criteria)
                .Include(q => q.SubmittedByUser)
                .Include(q => q.ApprovedByUser)
                .AsSplitQuery()
                .FirstOrDefaultAsync(q => q.Id == request.Id && !q.IsDeleted && allowedCourseIds.Contains(q.CourseId), cancellationToken);
        }

        if (question != null)
        {
            var isOwnQuestion = question.SubmittedBy == request.ActorId;
            if (isLecturer && !isOwnQuestion)
            {
                var isBankVisible =
                    question.ApprovalStatus == ApprovalStatus.Approved &&
                    question.IsActive &&
                    (question.BankCurationStatus == BankCurationStatus.BankReady ||
                     question.BankCurationStatus == BankCurationStatus.CuratedIntoBank);

                if (!isBankVisible)
                {
                    return Result<QuestionDetailDto>.Failure(
                        "FORBIDDEN: Bạn không có quyền xem câu hỏi riêng tư hoặc chưa vào ngân hàng của giảng viên khác.");
                }

                var isInActiveSampleSet = await _context.ExamSetQuestions
                    .AsNoTracking()
                    .AnyAsync(esq =>
                        ((esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId) == question.Id ||
                         (question.OriginQuestionId.HasValue &&
                          (esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId) == question.OriginQuestionId.Value)) &&
                        esq.ExamSet.IsSampleSet &&
                        esq.ExamSet.IsActive &&
                        esq.ExamSet.Status != ExamSetStatus.Rejected,
                        cancellationToken);

                if (isInActiveSampleSet)
                {
                    return Result<QuestionDetailDto>.Failure(
                        "FORBIDDEN: Không được phép xem câu hỏi thuộc bộ đề mẫu (Sample Set) đang hoạt động.");
                }
            }

            var questionTypeMeta = question.QuestionTypeId == Guid.Empty
                ? null
                : await _context.CourseQuestionTypes
                    .AsNoTracking()
                    .Where(qt => qt.Id == question.QuestionTypeId)
                    .Select(qt => new { qt.Name, qt.ArchetypeCode })
                    .FirstOrDefaultAsync(cancellationToken);

            return Result<QuestionDetailDto>.Success(
                MapExamQuestionToDetailDto(
                    question,
                    "exam",
                    maskAuthor: isLecturer && !isOwnQuestion,
                    questionTypeMeta?.Name,
                    questionTypeMeta?.ArchetypeCode));
        }

        if (practiceQuestion != null)
        {
            var isOwnQuestion = practiceQuestion.SubmittedBy == request.ActorId;
            if (isLecturer && !isOwnQuestion &&
                !(practiceQuestion.ApprovalStatus == ApprovalStatus.Approved && practiceQuestion.IsActive))
            {
                return Result<QuestionDetailDto>.Failure(
                    "FORBIDDEN: Bạn không có quyền xem câu hỏi luyện tập chưa được phê duyệt của giảng viên khác.");
            }

            return Result<QuestionDetailDto>.Success(
                MapPracticeQuestionToDetailDto(practiceQuestion, "practice", maskAuthor: isLecturer && !isOwnQuestion));
        }

        return Result<QuestionDetailDto>.Failure("Không tìm thấy câu hỏi với mã tương ứng.");
    }

    private static QuestionDetailDto MapExamQuestionToDetailDto(
        ExamQuestion question,
        string usageScope,
        bool maskAuthor,
        string? questionTypeName,
        string? archetypeCode)
    {
        var keyPoints = ParseKeyPoints(question.KeyPoints);
        var rubricDto = MapRubricDto(question.Rubric);
        var itemDtos = (question.Items ?? [])
            .OrderBy(i => i.OrderIndex)
            .Select(i => new ExamQuestionItemDto(
                i.Id,
                i.OrderIndex,
                i.PromptText,
                i.ExpectedAnswer,
                i.ScoringNotes,
                i.InternalWeight,
                i.PromptTtsAudioKey))
            .ToList();

        return new QuestionDetailDto(
            question.Id,
            question.CourseId,
            question.Course.Code,
            question.RubricId,
            question.Title,
            question.Content,
            question.SampleAnswer,
            keyPoints,
            question.Difficulty,
            question.BloomLevel,
            question.Source,
            question.ApprovalStatus,
            maskAuthor ? null : question.SubmittedBy,
            maskAuthor ? null : question.SubmittedByUser?.FullName,
            question.ApprovedBy,
            question.ApprovedByUser?.FullName,
            question.ReviewNotes,
            question.IsActive,
            question.CreatedAt,
            rubricDto,
            question.ImageUrl,
            question.ImageDescription,
            question.CloId,
            question.Clo?.CloCode,
            question.StructureId,
            usageScope,
            question.ApprovedAt,
            question.QuestionTypeId,
            questionTypeName ?? question.QuestionType?.Name,
            ArchetypeCode: archetypeCode ?? question.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard,
            AudioObjectKey: question.AudioObjectKey,
            HasAudio: !string.IsNullOrWhiteSpace(question.AudioObjectKey),
            AuthoringConfigJson: question.AuthoringConfigJson,
            ItemCount: itemDtos.Count,
            Items: itemDtos,
            AcademicProgramCode: question.Course?.AcademicProgram?.Code
        );
    }

    private static QuestionDetailDto MapPracticeQuestionToDetailDto(PracticeQuestion question, string usageScope, bool maskAuthor)
    {
        var keyPoints = ParseKeyPoints(question.KeyPoints);
        var rubricDto = MapRubricDto(question.Rubric);

        return new QuestionDetailDto(
            question.Id,
            question.CourseId,
            question.Course.Code,
            question.RubricId,
            question.Title,
            question.Content,
            question.SampleAnswer,
            keyPoints,
            question.Difficulty,
            question.BloomLevel,
            question.Source,
            question.ApprovalStatus,
            maskAuthor ? null : question.SubmittedBy,
            maskAuthor ? null : question.SubmittedByUser?.FullName,
            question.ApprovedBy,
            question.ApprovedByUser?.FullName,
            question.ReviewNotes,
            question.IsActive,
            question.CreatedAt,
            rubricDto,
            question.ImageUrl,
            question.ImageDescription,
            question.CloId,
            question.Clo?.CloCode,
            null,
            usageScope,
            question.ApprovedAt,
            ArchetypeCode: QuestionArchetype.OralStandard,
            AudioObjectKey: null,
            HasAudio: false,
            AuthoringConfigJson: null,
            ItemCount: 0,
            Items: [],
            AcademicProgramCode: question.Course?.AcademicProgram?.Code
        );
    }

    private static List<string> ParseKeyPoints(string? rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson))
        {
            return new List<string>();
        }

        try
        {
            return JsonSerializer.Deserialize<List<string>>(rawJson) ?? new List<string>();
        }
        catch
        {
            return new List<string>();
        }
    }

    private static RubricDetailDto MapRubricDto(Rubric? rubric)
    {
        var criteriaDto = rubric?.Criteria
            .OrderBy(c => c.OrderIndex)
            .Select(c => new RubricCriterionDetailDto(
                c.Id,
                c.CriterionName,
                c.Description,
                c.MaxScore,
                c.Weight,
                c.BloomLevel,
                c.OrderIndex,
                RubricBandDescriptorHelper.Parse(c.BandDescriptorsJson)
            ))
            .ToList() ?? new List<RubricCriterionDetailDto>();

        return new RubricDetailDto(
            rubric?.Id ?? Guid.Empty,
            rubric?.Name ?? string.Empty,
            rubric?.Description,
            rubric?.TotalMaxScore ?? 10.00m,
            criteriaDto
        );
    }
}
