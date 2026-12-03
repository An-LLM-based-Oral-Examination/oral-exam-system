using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Notifications.Queries.GetNotifications;

public sealed record GetNotificationsQuery(
    Guid UserId,
    bool? UnreadOnly = null,
    int Limit = 50,
    int Page = 1,
    int PageSize = 0) : IRequest<Result<NotificationsSummaryResponseDto>>;

public sealed class GetNotificationsQueryHandler
    : IRequestHandler<GetNotificationsQuery, Result<NotificationsSummaryResponseDto>>
{
    private readonly IApplicationDbContext _context;

    public GetNotificationsQueryHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<NotificationsSummaryResponseDto>> Handle(
        GetNotificationsQuery request,
        CancellationToken cancellationToken)
    {
        var userExists = await _context.Users
            .AsNoTracking()
            .AnyAsync(u => u.Id == request.UserId, cancellationToken);

        if (!userExists)
        {
            return Result<NotificationsSummaryResponseDto>.Failure("NOT_FOUND: Không tìm thấy thông tin người dùng.");
        }

        var baseQuery = _context.Notifications
            .AsNoTracking()
            .Where(n => n.UserId == request.UserId);

        var unreadCount = await baseQuery.CountAsync(n => !n.IsRead, cancellationToken);

        var query = baseQuery;
        if (request.UnreadOnly == true)
        {
            query = query.Where(n => !n.IsRead);
        }

        var totalCount = await query.CountAsync(cancellationToken);

        query = query
            .OrderByDescending(n => n.CreatedAt)
            .ThenByDescending(n => n.Id);

        int page;
        int pageSize;
        if (request.PageSize > 0)
        {
            page = Math.Max(1, request.Page);
            pageSize = Math.Clamp(request.PageSize, 1, 50);
        }
        else
        {
            page = 1;
            pageSize = Math.Clamp(request.Limit, 1, 100);
        }

        var dbItems = await query
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);

        var items = dbItems.Select(n =>
        {
            IReadOnlyDictionary<string, string?>? metadata = ParseMetadataJson(n.MetadataJson);

            if (metadata == null && !string.IsNullOrWhiteSpace(n.RelatedEntityName) && n.RelatedEntityId.HasValue)
            {
                var dict = new Dictionary<string, string?>
                {
                    ["entityName"] = n.RelatedEntityName,
                    ["entityId"] = n.RelatedEntityId.Value.ToString()
                };

                if (string.Equals(n.RelatedEntityName, "student_exam_tickets", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(n.RelatedEntityName, "student_exam_ticket", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(n.RelatedEntityName, "StudentExamTicket", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(n.RelatedEntityName, "StudentExamTickets", StringComparison.OrdinalIgnoreCase))
                {
                    dict["ticketId"] = n.RelatedEntityId.Value.ToString();
                }
                else if (string.Equals(n.RelatedEntityName, "appeal_requests", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(n.RelatedEntityName, "appeal_request", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(n.RelatedEntityName, "AppealRequest", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(n.RelatedEntityName, "AppealRequests", StringComparison.OrdinalIgnoreCase))
                {
                    dict["appealId"] = n.RelatedEntityId.Value.ToString();
                }
                else if (string.Equals(n.RelatedEntityName, "exam_questions", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(n.RelatedEntityName, "exam_question", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(n.RelatedEntityName, "ExamQuestion", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(n.RelatedEntityName, "ExamQuestions", StringComparison.OrdinalIgnoreCase))
                {
                    dict["questionId"] = n.RelatedEntityId.Value.ToString();
                }

                metadata = dict;
            }


            return new NotificationItemDto
            {
                Id = n.Id,
                UserId = n.UserId,
                Type = n.Type,
                Title = n.Title,
                Message = n.Message,
                RelatedEntityName = n.RelatedEntityName,
                RelatedEntityId = n.RelatedEntityId,
                Metadata = metadata,
                IsRead = n.IsRead,
                ReadAt = n.ReadAt,
                CreatedAt = n.CreatedAt
            };
        }).ToList();

        return Result<NotificationsSummaryResponseDto>.Success(new NotificationsSummaryResponseDto
        {
            Items = items,
            UnreadCount = unreadCount,
            TotalCount = totalCount,
            Page = page,
            PageSize = pageSize,
            TotalPages = totalCount == 0 ? 1 : (int)Math.Ceiling(totalCount / (double)pageSize)
        });
    }

    private static Dictionary<string, string?>? ParseMetadataJson(string? metadataJson)
    {
        if (string.IsNullOrWhiteSpace(metadataJson))
        {
            return null;
        }

        try
        {
            using var document = System.Text.Json.JsonDocument.Parse(metadataJson);
            if (document.RootElement.ValueKind != System.Text.Json.JsonValueKind.Object)
            {
                return null;
            }

            var result = new Dictionary<string, string?>(StringComparer.Ordinal);
            foreach (var property in document.RootElement.EnumerateObject())
            {
                result[property.Name] = property.Value.ValueKind switch
                {
                    System.Text.Json.JsonValueKind.String => property.Value.GetString(),
                    System.Text.Json.JsonValueKind.Number => property.Value.GetRawText(),
                    System.Text.Json.JsonValueKind.True => "true",
                    System.Text.Json.JsonValueKind.False => "false",
                    System.Text.Json.JsonValueKind.Null or System.Text.Json.JsonValueKind.Undefined => null,
                    _ => property.Value.GetRawText()
                };
            }

            return result;
        }
        catch (System.Text.Json.JsonException)
        {
            return null;
        }
    }
}

