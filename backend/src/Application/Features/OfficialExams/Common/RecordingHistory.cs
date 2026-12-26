using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record ReportedTake(int Number, DateTime? ClientRecordedAtUtc);

public sealed record RecordingReceipt(Guid SubmissionId, int QuestionOrder, int? ItemOrder, int FollowUpIndex,
    int RecordingCount, int SelectedTakeNumber, bool Finalized, bool Legacy, DateTime AcceptedAtUtc,
    IReadOnlyList<ReportedTake> Takes)
{
    internal const string Action = "KIOSK_RECORDING_ACCEPTED";
    internal const string Entity = "student_exam_tickets";
    internal static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public AuditLog ToLog(Guid actor, Guid ticket) => new()
    {
        UserId = actor, Action = RecordingReceipt.Action, EntityName = Entity, EntityId = ticket,
        CreatedAt = AcceptedAtUtc, NewValues = JsonSerializer.Serialize(this, Options)
    };
}

public sealed record RecordingHistoryQuery(Guid ActorId, Guid ShiftId, Guid TicketId)
    : IRequest<Result<IReadOnlyList<RecordingReceipt>>>;

public sealed class RecordingHistoryHandler(IApplicationDbContext db)
    : IRequestHandler<RecordingHistoryQuery, Result<IReadOnlyList<RecordingReceipt>>>
{
    public async Task<Result<IReadOnlyList<RecordingReceipt>>> Handle(RecordingHistoryQuery request, CancellationToken ct)
    {
        if (!await db.Users.AnyAsync(u => u.Id == request.ActorId && u.IsActive &&
                u.Role == UserRole.ExaminationOfficer, ct))
            return Result<IReadOnlyList<RecordingReceipt>>.Failure("FORBIDDEN");
        if (!await db.StudentExamTickets.AnyAsync(t => t.Id == request.TicketId && t.ShiftId == request.ShiftId, ct))
            return Result<IReadOnlyList<RecordingReceipt>>.Failure("NOT_FOUND");

        var payloads = await db.AuditLogs.AsNoTracking()
            .Where(l => l.EntityName == RecordingReceipt.Entity && l.EntityId == request.TicketId &&
                l.Action == RecordingReceipt.Action)
            .OrderByDescending(l => l.CreatedAt).ThenBy(l => l.Id).Select(l => l.NewValues).ToListAsync(ct);
        var result = new List<RecordingReceipt>();
        foreach (var payload in payloads)
        {
            if (payload == null) return Result<IReadOnlyList<RecordingReceipt>>.Failure("INVALID_RECEIPT");
            try
            {
                var entry = JsonSerializer.Deserialize<RecordingReceipt>(payload, RecordingReceipt.Options);
                if (entry?.Takes == null) return Result<IReadOnlyList<RecordingReceipt>>.Failure("INVALID_RECEIPT");
                result.Add(entry);
            }
            catch (JsonException)
            {
                return Result<IReadOnlyList<RecordingReceipt>>.Failure("INVALID_RECEIPT");
            }
        }
        return Result<IReadOnlyList<RecordingReceipt>>.Success(result);
    }
}
