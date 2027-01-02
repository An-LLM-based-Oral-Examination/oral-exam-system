using System;
using MediatR;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.OfficialExams.Commands.ResolveTicketReconciliation;

public sealed record ResolveTicketReconciliationRequest(
    string ResolutionDecision,
    string? Reason = null,
    bool RecoveryChecked = false);

public sealed record ResolveTicketReconciliationResponse(
    Guid TicketId,
    Guid ShiftId,
    string ResolutionDecision,
    string TicketStatus,
    int ResolvedAuditCount,
    DateTime ResolvedAtUtc,
    string Reason);

public sealed record ResolveTicketReconciliationCommand(
    Guid TicketId,
    Guid ActorUserId,
    string? ActorRole,
    string ResolutionDecision,
    string Reason,
    bool RecoveryChecked = false) : IRequest<Result<ResolveTicketReconciliationResponse>>;
