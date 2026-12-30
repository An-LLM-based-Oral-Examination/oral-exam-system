using System.Text.Json;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.QuestionBank.ReviewRequests;

public sealed record ReviewCriterion(string Name, string? Description, decimal MaxScore, string? BloomLevel,
    Guid? Id = null, decimal? Weight = null, int? OrderIndex = null)
{
    public bool Matches(ReviewCriterion other) =>
        (this with { Id = Id ?? other.Id, Weight = Weight ?? other.Weight, OrderIndex = OrderIndex ?? other.OrderIndex }) == other;
}
public sealed record ReviewQuestionItemSnapshot(
    int OrderIndex,
    string PromptText,
    string? ExpectedAnswer = null,
    string? ScoringNotes = null,
    decimal InternalWeight = 1.00m,
    string? PromptTtsAudioKey = null);

public sealed record ReviewQuestionSnapshot(
    string Title, string Content, string? SampleAnswer, string Difficulty, string BloomLevel,
    Guid? CloId, string? CloCode, string? ImageUrl, string? ImageDescription, string Source,
    List<ReviewCriterion> Criteria, string? RubricName = null, Guid? RubricId = null,
    string? RubricDescription = null, decimal? RubricTotalMaxScore = null,
    string? KeyPointsJson = null, DateTime? CreatedAt = null,
    Guid? QuestionTypeId = null, string? AudioObjectKey = null,
    string? AuthoringConfigJson = null, List<ReviewQuestionItemSnapshot>? Items = null)
{
    public static ReviewQuestionSnapshot From(PracticeQuestion q) =>
        Create(q.Title, q.Content, q.SampleAnswer, q.Difficulty, q.BloomLevel, q.CloId, q.Clo?.CloCode,
            q.ImageUrl, q.ImageDescription, q.Source, q.Rubric, q.KeyPoints, q.CreatedAt,
            q.QuestionTypeId, q.AudioObjectKey, q.AuthoringConfigJson,
            (q.Items ?? [])
                .OrderBy(i => i.OrderIndex)
                .ThenBy(i => i.Id)
                .Select(i => new ReviewQuestionItemSnapshot(
                    i.OrderIndex,
                    i.PromptText,
                    i.ExpectedAnswer,
                    i.ScoringNotes,
                    i.InternalWeight,
                    null))
                .ToList());

    public static ReviewQuestionSnapshot From(ExamQuestion q) =>
        Create(q.Title, q.Content, q.SampleAnswer, q.Difficulty, q.BloomLevel, q.CloId, q.Clo?.CloCode,
            q.ImageUrl, q.ImageDescription, q.Source, q.Rubric, q.KeyPoints, q.CreatedAt,
            q.QuestionTypeId, q.AudioObjectKey, q.AuthoringConfigJson,
            (q.Items ?? [])
                .OrderBy(i => i.OrderIndex)
                .ThenBy(i => i.Id)
                .Select(i => new ReviewQuestionItemSnapshot(
                    i.OrderIndex,
                    i.PromptText,
                    i.ExpectedAnswer,
                    i.ScoringNotes,
                    i.InternalWeight,
                    i.PromptTtsAudioKey))
                .ToList());

    private static ReviewQuestionSnapshot Create(string title, string content, string? answer,
        string difficulty, string bloom, Guid? cloId, string? cloCode, string? image, string? imageDescription,
        string source, Rubric? rubric, string keyPointsJson, DateTime createdAt,
        Guid? questionTypeId = null, string? audioObjectKey = null,
        string? authoringConfigJson = null, List<ReviewQuestionItemSnapshot>? items = null) =>
        new(title, content, answer, difficulty, bloom, cloId, cloCode, image, imageDescription, source,
            rubric?.Criteria.OrderBy(c => c.OrderIndex).ThenBy(c => c.Id)
                .Select(c => new ReviewCriterion(c.CriterionName, c.Description, c.MaxScore, c.BloomLevel,
                    c.Id, c.Weight, c.OrderIndex)).ToList() ?? [],
            rubric?.Name, rubric?.Id, rubric?.Description, rubric?.TotalMaxScore, keyPointsJson, createdAt,
            questionTypeId, audioObjectKey, authoringConfigJson, items);

    public string ToJson() => JsonSerializer.Serialize(this);
    public bool Matches(ReviewQuestionSnapshot other)
    {
        var leftCriteria = Criteria ?? [];
        var rightCriteria = other.Criteria ?? [];
        var hasV4Fields = QuestionTypeId.HasValue
            || Items is not null
            || AudioObjectKey is not null
            || AuthoringConfigJson is not null;
        var leftItems = Items ?? [];
        var rightItems = other.Items ?? [];
        var itemsMatch = !hasV4Fields
            || (leftItems.Count == rightItems.Count
                && leftItems.SequenceEqual(rightItems));

        return (this with
        {
            Criteria = rightCriteria,
            Items = other.Items,
            RubricName = RubricName ?? other.RubricName,
            RubricId = RubricId ?? other.RubricId,
            RubricDescription = RubricId is null ? other.RubricDescription : RubricDescription,
            RubricTotalMaxScore = RubricTotalMaxScore ?? other.RubricTotalMaxScore,
            KeyPointsJson = KeyPointsJson ?? other.KeyPointsJson,
            CreatedAt = CreatedAt ?? other.CreatedAt,
            QuestionTypeId = hasV4Fields ? QuestionTypeId : other.QuestionTypeId,
            AudioObjectKey = hasV4Fields ? AudioObjectKey : other.AudioObjectKey,
            AuthoringConfigJson = hasV4Fields ? AuthoringConfigJson : other.AuthoringConfigJson
        }) == other
        && leftCriteria.Count == rightCriteria.Count
        && leftCriteria.Zip(rightCriteria).All(pair => pair.First.Matches(pair.Second))
        && itemsMatch;
    }

    public static ReviewQuestionSnapshot? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<ReviewQuestionSnapshot>(json);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}

public sealed record ReviewRequestSummary(Guid Id, Guid CourseId, string CourseCode, string CourseName,
    string LecturerName, string LecturerEmail, DateTime? SubmittedAt, string? Notes,
    string Status, int Total, int Pending, int Approved, int NeedsRevision, int Rejected, long Version);
public sealed record ReviewRequestItemDto(Guid Id, Guid QuestionId, string UsageScope, string Decision,
    string? ReviewNotes, DateTime? ReviewedAt, string? ReviewerName, ReviewQuestionSnapshot? Question);
public sealed record ReviewRequestDetail(ReviewRequestSummary Summary, List<ReviewRequestItemDto> Items);
public sealed record ReviewRequestPage(List<ReviewRequestSummary> Items, int TotalCount, int Page, int PageSize);
public sealed record ReviewRequestDecision(List<Guid> ItemIds, string Decision, string? Notes, long Version);
