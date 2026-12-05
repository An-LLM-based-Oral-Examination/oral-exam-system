using System;
using System.Collections.Generic;
using System.Text.Json;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Notifications;

public static class WorkflowNotificationTypes
{
    public const string ExamPreparationRequested = "EXAM_PREPARATION_REQUESTED";
    public const string ExamAuthoringAssigned = "EXAM_AUTHORING_ASSIGNED";
    public const string ExamAuthoringAssignmentRemoved = "EXAM_AUTHORING_ASSIGNMENT_REMOVED";
    public const string ExamSetSubmitted = "EXAM_SET_SUBMITTED";
    public const string ExamSetApproved = "EXAM_SET_APPROVED";
    public const string ExamSetNeedsRevision = "EXAM_SET_NEEDS_REVISION";
    public const string ExamSetRejected = "EXAM_SET_REJECTED";
    public const string ExamPreparationHandedOver = "EXAM_PREPARATION_HANDED_OVER";
    public const string QuestionReviewSubmitted = "QUESTION_REVIEW_SUBMITTED";
    public const string QuestionReviewDecided = "QUESTION_REVIEW_DECIDED";
}

public static class WorkflowNotificationFactory
{
    private const int MaxTypeLength = 50;
    private const int MaxTitleLength = 255;
    private const int MaxEntityNameLength = 100;

    public static Notification Create(
        Guid userId,
        string type,
        string title,
        string message,
        string? relatedEntityName = null,
        Guid? relatedEntityId = null,
        IReadOnlyDictionary<string, string?>? metadata = null,
        DateTime? createdAtUtc = null)
    {
        return new Notification
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Type = Truncate(type, MaxTypeLength),
            Title = Truncate(title, MaxTitleLength),
            Message = (message ?? string.Empty).Trim(),
            IsRead = false,
            CreatedAt = createdAtUtc ?? DateTime.UtcNow,
            RelatedEntityName = relatedEntityName is null ? null : Truncate(relatedEntityName, MaxEntityNameLength),
            RelatedEntityId = relatedEntityId,
            MetadataJson = metadata is { Count: > 0 } ? JsonSerializer.Serialize(metadata) : null
        };
    }

    private static string Truncate(string value, int maxLength)
    {
        var trimmed = (value ?? string.Empty).Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }
}
