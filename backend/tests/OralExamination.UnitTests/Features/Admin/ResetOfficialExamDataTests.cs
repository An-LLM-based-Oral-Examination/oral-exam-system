using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Admin.Commands.ResetOfficialExamData;
using Xunit;

namespace OralExamination.UnitTests.Features.Admin;

public class ResetOfficialExamDataTests
{
    private sealed class FakeResetService(Result<OfficialExamDataResetSummary>? customResult = null) : IOfficialExamDataResetService
    {
        public int Calls { get; private set; }
        public Guid? LastActorAdminId { get; private set; }

        public Task<Result<OfficialExamDataResetSummary>> ResetAsync(Guid actorAdminId, CancellationToken cancellationToken)
        {
            Calls++;
            LastActorAdminId = actorAdminId;
            return Task.FromResult(customResult ?? Result<OfficialExamDataResetSummary>.Success(
                new OfficialExamDataResetSummary(
                    new Dictionary<string, long> { ["student_exam_tickets"] = 3, ["official_exam_sessions"] = 1 })));
        }
    }

    [Theory(DisplayName = "RESET-01: Sai hoặc thiếu cụm xác nhận thì không dọn dữ liệu")]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("xoa du lieu thi")]
    [InlineData("XOA DU LIEU")]
    public async Task Reset_RejectsMissingOrWrongConfirmation(string? confirmation)
    {
        var service = new FakeResetService();

        var result = await new ResetOfficialExamDataCommandHandler(service)
            .Handle(new ResetOfficialExamDataCommand(Guid.NewGuid(), confirmation), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("VALIDATION:");
        service.Calls.Should().Be(0);
    }

    [Fact(DisplayName = "RESET-02: Không xác định được admin thì bị từ chối (FORBIDDEN)")]
    public async Task Reset_RejectsUnknownActor()
    {
        var service = new FakeResetService();

        var result = await new ResetOfficialExamDataCommandHandler(service)
            .Handle(new ResetOfficialExamDataCommand(Guid.Empty, OfficialExamDataResetRules.ConfirmationPhrase), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("FORBIDDEN:");
        service.Calls.Should().Be(0);
    }

    [Fact(DisplayName = "RESET-03: Xác nhận đúng thì truyền ActorAdminId vào service để dọn dữ liệu và ghi audit log nguyên tử")]
    public async Task Reset_WithCorrectConfirmation_RunsServiceWithActorId()
    {
        var service = new FakeResetService();
        var adminId = Guid.NewGuid();

        var result = await new ResetOfficialExamDataCommandHandler(service)
            .Handle(new ResetOfficialExamDataCommand(adminId, "  XOA DU LIEU THI  "), CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value!.TotalDeletedRows.Should().Be(4);
        service.Calls.Should().Be(1);
        service.LastActorAdminId.Should().Be(adminId);
    }

    [Fact(DisplayName = "RESET-04: Chuyển tiếp lỗi CONFLICT khi có ca thi đang diễn ra hoặc tác vụ chấm điểm đang chạy")]
    public async Task Reset_PropagatesConflictFromService()
    {
        var conflict = Result<OfficialExamDataResetSummary>.Failure(
            "CONFLICT: OFFICIAL_EXAM_RESET_ACTIVE_SHIFT — Không thể dọn dữ liệu khi đang có ca thi in_progress.");
        var service = new FakeResetService(conflict);
        var adminId = Guid.NewGuid();

        var result = await new ResetOfficialExamDataCommandHandler(service)
            .Handle(new ResetOfficialExamDataCommand(adminId, OfficialExamDataResetRules.ConfirmationPhrase), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:").And.Contain("OFFICIAL_EXAM_RESET_ACTIVE_SHIFT");
        service.Calls.Should().Be(1);
        service.LastActorAdminId.Should().Be(adminId);
    }
}
