using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.Analytics.AiCalibration;

public sealed record CalibrationFilterOptionDto(
    Guid Id,
    string Code,
    string Name);

public sealed record AiCalibrationSummaryDto(
    int TotalAuditedSamples,
    int OfficialSampleCount,
    int InClassSampleCount,
    decimal? Qwk,
    decimal Mae,
    decimal MeanBias,
    decimal OverrideRate,
    decimal AgreementWithin05Rate,
    decimal AgreementWithin10Rate,
    decimal SuspiciousRate);

public sealed record ConfidenceCalibrationBucketDto(
    string BucketKey,
    string Label,
    decimal? MinConfidence,
    decimal? MaxConfidence,
    int SampleCount,
    decimal Mae,
    decimal OverrideRate);

public sealed record CalibrationScatterPointDto(
    Guid SubmissionId,
    string Scope,
    Guid CourseId,
    string CourseCode,
    Guid QuestionId,
    string QuestionPreview,
    decimal AiScore,
    decimal FinalScore,
    decimal Diff,
    decimal AbsDiff,
    decimal? ConfidenceScore,
    bool IsSuspicious,
    string? OverrideReason,
    DateTime AuditedAtUtc);

public sealed record CriterionDriftDto(
    Guid CriterionId,
    string CriterionName,
    int SampleCount,
    decimal Mae,
    decimal MeanBias);

public sealed record RubricDriftAlertDto(
    Guid QuestionId,
    string Scope,
    Guid CourseId,
    string CourseCode,
    string QuestionPreview,
    int SampleCount,
    decimal Mae,
    decimal MeanBias,
    decimal OverrideRate,
    string Severity,
    List<string> TopOverrideReasons,
    List<CriterionDriftDto> CriterionDrifts);

public sealed record AiCalibrationResponseDto(
    string EffectiveScope,
    int QwkSampleThreshold,
    int DriftSampleThreshold,
    List<CalibrationFilterOptionDto> AvailableSemesters,
    List<CalibrationFilterOptionDto> AvailableCourses,
    AiCalibrationSummaryDto Summary,
    List<ConfidenceCalibrationBucketDto> ConfidenceBuckets,
    List<CalibrationScatterPointDto> ScatterPoints,
    List<RubricDriftAlertDto> RubricDriftAlerts);

public sealed record GoldenRubricCriterionDto(
    string CriterionName,
    decimal MaxScore,
    string? Description);

public sealed record GoldenCalibrationItemDto(
    Guid SampleId,
    string Scope,
    string CourseCode,
    Guid QuestionId,
    string QuestionContent,
    string? SampleAnswer,
    List<GoldenRubricCriterionDto> RubricCriteria,
    string StudentTranscript,
    decimal AiScore,
    decimal FinalScore,
    decimal? AiConfidenceScore,
    string? OverrideReason,
    DateTime AuditedAtUtc);

public sealed record GoldenCalibrationExportDto(
    DateTime ExportedAtUtc,
    string SchemaVersion,
    string EffectiveScope,
    int TotalItems,
    List<GoldenCalibrationItemDto> Items);
