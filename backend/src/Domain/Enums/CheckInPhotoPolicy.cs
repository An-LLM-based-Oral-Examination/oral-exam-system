namespace OralExamination.Domain.Enums;

public static class CheckInPhotoPolicy
{
    public const string RequiredWithProctorFallback = "REQUIRED_WITH_PROCTOR_FALLBACK";
    public const string RequiredPhotoOnly = "REQUIRED_PHOTO_ONLY";
    public const string Disabled = "DISABLED";

    public static bool IsValid(string? value) => value is
        RequiredWithProctorFallback or RequiredPhotoOnly or Disabled;
}

public static class DirectCheckInVerificationStatus
{
    public const string None = "NONE";
    public const string Pending = "PENDING";
    public const string Confirmed = "CONFIRMED";
}
