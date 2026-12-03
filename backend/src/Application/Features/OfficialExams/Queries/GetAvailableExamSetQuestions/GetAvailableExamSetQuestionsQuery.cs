using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions;

/// <summary>
/// Truy vấn danh sách câu hỏi khả dụng để soạn bộ đề thi thật theo Khung đề và Slot (MF-03 M3 + v3 Blueprint).
/// Ẩn hoàn toàn câu thuộc Đề mẫu, hỗ trợ lọc theo SlotId / QuestionTypeId / Difficulty / CloId / BloomLevel,
/// trả badge BankUsageCount và nhãn vàng ẩn danh cho câu đang chờ duyệt ở bộ đề của GV khác.
/// </summary>
public sealed record GetAvailableExamSetQuestionsQuery(
    Guid StructureId,
    Guid ActorUserId,
    string? ActorRole = null,
    Guid? CloId = null,
    string? Difficulty = null,
    string? BloomLevel = null,
    string? Search = null,
    Guid? SessionId = null,
    Guid? ExcludeExamSetId = null,
    Guid? SlotId = null,
    Guid? QuestionTypeId = null) : IRequest<Result<AvailableExamSetQuestionsResponseDto>>;
