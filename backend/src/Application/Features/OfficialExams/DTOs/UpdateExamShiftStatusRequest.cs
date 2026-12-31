namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed class UpdateExamShiftStatusRequest
{
    public string Status { get; set; } = string.Empty;
    public string? Reason { get; set; }
    public bool CancelDueToSystemFault { get; set; }

    public UpdateExamShiftStatusRequest() { }

    public UpdateExamShiftStatusRequest(string status, string? reason = null, bool cancelDueToSystemFault = false)
    {
        Status = status;
        Reason = reason;
        CancelDueToSystemFault = cancelDueToSystemFault;
    }
}
