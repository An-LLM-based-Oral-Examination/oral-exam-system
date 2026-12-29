using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.Application.Features.Practice.Commands.NextQuestion;

public sealed class NextQuestionCommandHandler : IRequestHandler<NextQuestionCommand, Result<NextQuestionResponse>>
{
    private readonly IApplicationDbContext _context;
    private readonly IStorageService? _storageService;

    public NextQuestionCommandHandler(
        IApplicationDbContext context,
        IServiceProvider? serviceProvider = null)
    {
        _context = context;
        _storageService = serviceProvider?.GetService(typeof(IStorageService)) as IStorageService;
    }

    public Task<Result<NextQuestionResponse>> Handle(NextQuestionCommand request, CancellationToken cancellationToken)
        => _context.ExecutePracticeSessionMutationAsync(
            request.SessionId,
            lockCt => HandleCoreAsync(request, lockCt),
            cancellationToken);

    private async Task<Result<NextQuestionResponse>> HandleCoreAsync(
        NextQuestionCommand request,
        CancellationToken cancellationToken)
    {
        // 1. Kiểm tra session tồn tại và quyền sở hữu của sinh viên (Chặn BOLA)
        var session = await _context.PracticeSessions
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session == null)
        {
            return Result<NextQuestionResponse>.Failure("NOT_FOUND: Phiên luyện tập không tồn tại.");
        }

        if (session.StudentId != request.StudentId)
        {
            return Result<NextQuestionResponse>.Failure("FORBIDDEN: Phiên luyện tập không thuộc về sinh viên này.");
        }

        if (string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            return Result<NextQuestionResponse>.Failure(
                "CONFLICT: Phiên luyện tập Voice Live không hỗ trợ thao tác của chế độ từng câu hoặc trọn gói.");
        }

        // 2. Lazy Inactivity Timeout Check (đọc từ system_configs, mặc định 5 phút)
        int timeoutMinutes = await PracticeSessionTimeoutHelper.GetTimeoutMinutesAsync(_context, cancellationToken);
        if (await PracticeSessionTimeoutHelper.TryAutoCloseIfTimedOutAsync(_context, session, timeoutMinutes, cancellationToken) ||
            PracticeSessionTimeoutHelper.WasClosedByInactivityTimeout(session, timeoutMinutes))
        {
            return Result<NextQuestionResponse>.Failure(
                $"SESSION_TIMEOUT_410: Phiên luyện tập đã kết thúc tự động do không có tương tác trong hơn {timeoutMinutes} phút.");
        }

        if (session.Status != "in_progress")
        {
            return Result<NextQuestionResponse>.Failure("CONFLICT: Phiên luyện tập đã kết thúc.");
        }

        if (session.PracticeMode != "per_question")
        {
            return Result<NextQuestionResponse>.Failure("Tính năng bốc câu hỏi theo yêu cầu chỉ áp dụng cho chế độ [Per-Question].");
        }

        // 3. Lấy danh sách câu trả lời chính đã làm trong session này (loại trừ follow-up) bằng Projection nhẹ
        var answeredAnswers = await _context.PracticeAnswers
            .AsNoTracking()
            .Where(a => a.SessionId == session.Id && !a.IsFollowUp)
            .OrderBy(a => a.SubmittedAt)
            .Select(a => new
            {
                a.QuestionId,
                QuestionDifficulty = a.Question != null ? a.Question.Difficulty : null
            })
            .ToListAsync(cancellationToken);

        var priorMainQuestionIds = new List<Guid>(session.SelectedQuestionIds);
        foreach (var ansQid in answeredAnswers.Select(a => a.QuestionId))
        {
            if (ansQid != Guid.Empty && !priorMainQuestionIds.Contains(ansQid))
            {
                priorMainQuestionIds.Add(ansQid);
            }
        }

        var excludedQuestionIds = priorMainQuestionIds.ToHashSet();

        // 4. Xác định danh sách độ khó đã chọn của session
        var selectedDifficulties = session.DifficultiesList
            .Where(d => !string.IsNullOrWhiteSpace(d))
            .Select(d => d.Trim().ToLowerInvariant())
            .Where(d => d is "easy" or "medium" or "hard")
            .Distinct()
            .ToList();

        if (!selectedDifficulties.Any())
        {
            selectedDifficulties = new List<string> { "easy", "medium", "hard" };
        }

        var selectedDiffSet = selectedDifficulties.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var selectedTypeSet = PracticeQuestionDtoHelper.ParseSelectedQuestionTypeIds(session.SelectedQuestionTypeIdsJson).ToHashSet();

        // 5. Pha 1: Truy vấn danh sách (Id, Difficulty, QuestionTypeId, ArchetypeCode) nhẹ của môn học trên Index, không kéo toàn bộ Content/Rubric/Criteria lên RAM
        var allCourseQuestionMeta = await _context.PracticeQuestions
            .AsNoTracking()
            .Where(q => q.CourseId == session.CourseId && q.IsActive && !q.IsDeleted && q.ApprovalStatus == ApprovalStatus.Approved)
            .Select(q => new
            {
                q.Id,
                q.Difficulty,
                q.QuestionTypeId,
                ArchetypeCode = q.QuestionType != null ? q.QuestionType.ArchetypeCode : null
            })
            .ToListAsync(cancellationToken);

        var questionDifficulties = allCourseQuestionMeta
            .Where(q => excludedQuestionIds.Contains(q.Id))
            .ToDictionary(q => q.Id, q => (q.Difficulty ?? string.Empty).Trim().ToLowerInvariant());

        var availableQuestions = allCourseQuestionMeta
            .Where(q => !excludedQuestionIds.Contains(q.Id) &&
                        !PracticeQuestionDtoHelper.IsPart4Archetype(q.ArchetypeCode) &&
                        (selectedTypeSet.Count == 0 || (q.QuestionTypeId.HasValue && selectedTypeSet.Contains(q.QuestionTypeId.Value))) &&
                        !string.IsNullOrWhiteSpace(q.Difficulty) &&
                        selectedDiffSet.Contains(q.Difficulty.Trim()))
            .ToList();

        // Nếu kho đề cạn kiệt toàn bộ câu hỏi theo các mức đã chọn
        if (!availableQuestions.Any())
        {
            return Result<NextQuestionResponse>.Success(new NextQuestionResponse
            {
                HasMoreQuestions = false,
                Question = null,
                Message = "Đã hoàn thành toàn bộ câu hỏi khả dụng theo mức độ đã chọn."
            });
        }

        // 6. Thuật toán Anti-3-consecutive-same-level randomizer:
        // - Kiểm tra 2 câu hỏi non-follow-up liền trước trong phiên này.
        // - Nếu cả 2 đều có cùng độ khó D và selectedDifficulties có > 1 độ khó: loại trừ D khỏi candidate pool.
        string? excludeDifficulty = null;
        if (selectedDifficulties.Count > 1 && priorMainQuestionIds.Count >= 2)
        {
            string? last1 = null;
            string? last2 = null;

            var qId1 = priorMainQuestionIds[^1];
            var qId2 = priorMainQuestionIds[^2];

            questionDifficulties.TryGetValue(qId1, out last1);
            questionDifficulties.TryGetValue(qId2, out last2);

            if (string.IsNullOrEmpty(last1))
            {
                last1 = answeredAnswers.LastOrDefault(a => a.QuestionId == qId1)?.QuestionDifficulty?.Trim().ToLowerInvariant();
            }
            if (string.IsNullOrEmpty(last2))
            {
                last2 = answeredAnswers.LastOrDefault(a => a.QuestionId == qId2)?.QuestionDifficulty?.Trim().ToLowerInvariant();
            }

            if (!string.IsNullOrEmpty(last1) && last1 == last2)
            {
                excludeDifficulty = last1;
            }
        }

        var candidatePool = availableQuestions;
        if (excludeDifficulty != null)
        {
            candidatePool = availableQuestions
                .Where(q => !string.Equals(q.Difficulty.Trim(), excludeDifficulty, StringComparison.OrdinalIgnoreCase))
                .ToList();
        }

        if (!candidatePool.Any())
        {
            return Result<NextQuestionResponse>.Success(new NextQuestionResponse
            {
                HasMoreQuestions = false,
                Question = null,
                Message = "Đã hoàn thành toàn bộ câu hỏi khả dụng theo mức độ đã chọn."
            });
        }

        // 7. Bốc ngẫu nhiên công bằng giữa các độ khó khả dụng trong candidatePool
        var candidateDiffs = candidatePool.Select(q => q.Difficulty.Trim().ToLowerInvariant()).Distinct().ToList();
        var chosenDiff = candidateDiffs[Random.Shared.Next(candidateDiffs.Count)];
        var diffPool = candidatePool.Where(q => q.Difficulty.Trim().ToLowerInvariant() == chosenDiff).ToList();
        var selectedQuestionId = diffPool[Random.Shared.Next(diffPool.Count)].Id;

        // Pha 2: Chỉ tải đầy đủ nội dung câu hỏi, QuestionType, Items và Rubric Criteria cho đúng 1 câu hỏi đã được chọn
        var selectedQuestion = await _context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .Include(q => q.Rubric).ThenInclude(r => r.Criteria)
            .AsSplitQuery()
            .FirstAsync(q => q.Id == selectedQuestionId, cancellationToken);

        // 8. Cập nhật danh sách câu hỏi đã bốc và LastActivityAt
        var currentSelectedIds = session.SelectedQuestionIds;
        if (!currentSelectedIds.Contains(selectedQuestion.Id))
        {
            currentSelectedIds.Add(selectedQuestion.Id);
            session.SelectedQuestionIds = currentSelectedIds;
        }
        session.LastActivityAt = DateTime.UtcNow;
        await _context.SaveChangesAsync(cancellationToken);

        int questionOrder = Math.Max(
            answeredAnswers.Select(a => a.QuestionId).Where(id => id != Guid.Empty).Distinct().Count(),
            priorMainQuestionIds.Count) + 1;
        var nextDto = await PracticeQuestionDtoHelper.ToNextQuestionDtoAsync(
            selectedQuestion,
            questionOrder,
            _storageService,
            cancellationToken);

        return Result<NextQuestionResponse>.Success(new NextQuestionResponse
        {
            HasMoreQuestions = true,
            Message = null,
            Question = nextDto
        });
    }
}
