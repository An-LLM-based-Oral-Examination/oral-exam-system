namespace OralExamination.Application.Common.Interfaces;

public sealed record OfficialExamRecordingLease(
    Guid TicketId,
    Guid QuestionId,
    Guid? QuestionItemId,
    int FollowUpIndex,
    Guid? StructureSlotId,
    string DeviceId,
    DateTime IssuedAtUtc,
    DateTime ExpiresAtUtc,
    string? RecordingKey = null,
    int PreviousCount = 0);

public interface IOfficialExamRecordingLeaseProtector
{
    string Protect(OfficialExamRecordingLease lease);

    bool TryUnprotect(string? token, out OfficialExamRecordingLease? lease);
}
