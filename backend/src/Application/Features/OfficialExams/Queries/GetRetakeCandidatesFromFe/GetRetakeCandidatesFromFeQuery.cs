using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetRetakeCandidatesFromFe;

public sealed record GetRetakeCandidatesFromFeQuery(
    Guid ActorUserId,
    Guid ReSessionId) : IRequest<Result<RetakeCandidatesFromFeResponse>>;
