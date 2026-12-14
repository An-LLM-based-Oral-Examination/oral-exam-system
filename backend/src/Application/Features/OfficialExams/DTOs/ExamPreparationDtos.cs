using OralExamination.Application.Features.OfficialExams.Commands;

namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed record RequestExamPreparation(int RequiredSetCount, DateTime Deadline, string? Notes = null);
public sealed record ConfigureExamBlueprint(string Name, int TotalQuestions, int DurationMinutes,
    int EasyCount, int MediumCount, int HardCount, List<Guid> CloIds, int ReusePercent = 30, bool UpdateInPlace = false);
public sealed record SwitchPreparationBlueprintVersion(Guid StructureId);
public sealed record AssignExamAuthor(Guid StructureId, Guid LecturerId, int SetCount, DateTime Deadline, string? Notes = null);
public sealed record UpdateExamAuthorAssignment(int SetCount, DateTime Deadline, string? Notes = null);
public sealed record SaveExamSetDraft(List<Guid>? QuestionIds = null, List<ExamSetSlotAssignmentInput>? SlotAssignments = null);
public sealed record ReviewExamSet(string Notes);
public sealed record HandOverExamPreparation(List<Guid> ExamSetIds);
public sealed record DuplicateExamQuestion(Guid QuestionId, string SetCode, Guid SessionId, string SessionTitle, string SemesterCode, string QuestionTitle);

public sealed record SubmitExamAssignment(List<Guid> ExamSetIds, bool ChangeAssignment = false);

public sealed record ExamAuthorAllocation(Guid LecturerId, int SetCount);
public sealed record AssignExamAuthors(Guid StructureId, List<ExamAuthorAllocation> Lecturers, DateTime Deadline, string? Notes = null);

public sealed record SessionHandedOverSetDto(
    Guid SessionSetId,
    Guid ExamSetId,
    string SetCode,
    Guid StructureId,
    int StructureVersion,
    string SourceType,
    DateTime HandedOverAt,
    int TicketCount,
    bool CanRevoke);

public sealed record RevokeHandedOverSetRequest(string Reason);
