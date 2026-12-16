using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class OfficialExamDeviceBindingPolicy
{
    public static Task<bool> HasConflictingBindingAsync(
        IApplicationDbContext context,
        StudentExamTicket ticket,
        string deviceId,
        CancellationToken cancellationToken)
    {
        var enforceUniqueDevice = ticket.Shift!.EnforceUniqueDevice;
        // LOCKED is temporary. Only terminal tickets release a device when reuse is enabled.
        return context.StudentExamTickets.AsNoTracking().AnyAsync(
            other => other.ShiftId == ticket.ShiftId
                && other.Id != ticket.Id
                && other.DeviceId == deviceId
                && (enforceUniqueDevice
                    || (other.Status != ExamTicketStatus.Submitted
                        && other.Status != ExamTicketStatus.AiGraded
                        && other.Status != ExamTicketStatus.Audited
                        && other.Status != ExamTicketStatus.Published)),
            cancellationToken);
    }
}
