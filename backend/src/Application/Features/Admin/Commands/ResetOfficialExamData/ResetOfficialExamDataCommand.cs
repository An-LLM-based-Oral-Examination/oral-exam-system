using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.Admin.Commands.ResetOfficialExamData;

public static class OfficialExamDataResetRules
{
    public const string ConfirmationPhrase = "XOA DU LIEU THI";
}

public sealed record ResetOfficialExamDataResponse(
    long TotalDeletedRows,
    IReadOnlyDictionary<string, long> DeletedRows);

public sealed record ResetOfficialExamDataCommand(
    Guid ActorAdminId,
    string? Confirmation) : IRequest<Result<ResetOfficialExamDataResponse>>;

public sealed class ResetOfficialExamDataCommandHandler(
    IOfficialExamDataResetService resetService)
    : IRequestHandler<ResetOfficialExamDataCommand, Result<ResetOfficialExamDataResponse>>
{
    public async Task<Result<ResetOfficialExamDataResponse>> Handle(
        ResetOfficialExamDataCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorAdminId == Guid.Empty)
        {
            return Result<ResetOfficialExamDataResponse>.Failure("FORBIDDEN: Không xác định được tài khoản quản trị.");
        }

        if (!string.Equals(request.Confirmation?.Trim(), OfficialExamDataResetRules.ConfirmationPhrase, StringComparison.Ordinal))
        {
            return Result<ResetOfficialExamDataResponse>.Failure(
                $"VALIDATION: Nhập chính xác \"{OfficialExamDataResetRules.ConfirmationPhrase}\" để xác nhận dọn dữ liệu thi thật.");
        }

        var resetResult = await resetService.ResetAsync(request.ActorAdminId, cancellationToken);
        if (!resetResult.IsSuccess)
        {
            return Result<ResetOfficialExamDataResponse>.Failure(resetResult.Error);
        }

        var summary = resetResult.Value;
        return Result<ResetOfficialExamDataResponse>.Success(
            new ResetOfficialExamDataResponse(summary.TotalDeletedRows, summary.DeletedRows));
    }
}
