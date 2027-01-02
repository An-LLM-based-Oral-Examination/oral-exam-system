namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed class KioskSecurityOptions
{
    public const string DefaultMinimumSupportedVersion = "0.1.0";
    public const int DefaultEmergencyExitLifetimeSeconds = 120;

    public string MinimumSupportedVersion { get; init; } = DefaultMinimumSupportedVersion;
    private readonly string? _requiredVersion;
    public string? RequiredVersion
    {
        get => _requiredVersion;
        init => _requiredVersion = string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    }

    private static bool IsBuild(string? value) => value is { Length: <= 64 }
        && System.Text.RegularExpressions.Regex.IsMatch(value, @"\A[0-9]+\.[0-9]+\.[0-9]+\z")
        && Version.TryParse(value, out _);

    public string? TicketBuild(string? clientVersion)
    {
        const string prefix = "desktop-kiosk-";
        var build = clientVersion?.StartsWith(prefix, StringComparison.Ordinal) == true
            ? clientVersion[prefix.Length..] : clientVersion;
        if (!IsBuild(build) || !KioskVersionPolicy.IsSupported(build, MinimumSupportedVersion))
            return null;
        return RequiredVersion is null || RequiredVersion == build ? build : null;
    }

    public string? ValidateEntry(string? clientVersion)
    {
        if (!EnforceMinimumVersion) return null;
        if (!IsBuild(MinimumSupportedVersion)) return "CONFLICT: KIOSK_VERSION_UNAVAILABLE";
        if (RequiredVersion is null)
            return TicketBuild(clientVersion) is not null
                ? null : KioskVersionPolicy.UpgradeRequiredError(MinimumSupportedVersion);

        if (!IsBuild(RequiredVersion) ||
            !KioskVersionPolicy.IsSupported(RequiredVersion, MinimumSupportedVersion))
            return "CONFLICT: KIOSK_VERSION_UNAVAILABLE";

        return clientVersion == RequiredVersion || clientVersion == $"desktop-kiosk-{RequiredVersion}"
            ? null : KioskVersionPolicy.UpgradeRequiredError(RequiredVersion);
    }

    public bool EnforceMinimumVersion { get; init; }
    public int EmergencyExitLifetimeSeconds { get; init; } = DefaultEmergencyExitLifetimeSeconds;
    public bool RequireCheckInPhoto { get; init; }
}

public static class KioskVersionPolicy
{
    public static bool IsSupported(string? clientVersion, string minimumSupportedVersion)
    {
        return TryParse(clientVersion, out var client)
            && TryParse(minimumSupportedVersion, out var minimum)
            && client.CompareTo(minimum) >= 0;
    }

    private static bool TryParse(string? value, out Version version)
    {
        version = new Version(0, 0, 0);
        if (string.IsNullOrWhiteSpace(value)) return false;

        var candidate = value.Trim();
        var firstDigit = candidate.IndexOfAny("0123456789".ToCharArray());
        if (firstDigit < 0) return false;
        var core = candidate[firstDigit..].Split('+', 2)[0].Split('-', 2)[0];
        var parts = core.Split('.');
        if (parts.Length is < 2 or > 4 || parts.Any(part => !int.TryParse(part, out _))) return false;

        return Version.TryParse(core, out version!);
    }

    public static string UpgradeRequiredError(string minimumSupportedVersion) =>
        $"UPGRADE_REQUIRED: Phiên bản Desktop Kiosk tối thiểu được hỗ trợ là {minimumSupportedVersion}.";

    public static bool TryExtractMinimumSupportedVersion(string? error, out string minimumSupportedVersion)
    {
        const string marker = "tối thiểu được hỗ trợ là ";
        minimumSupportedVersion = string.Empty;
        if (string.IsNullOrWhiteSpace(error)) return false;

        var markerIndex = error.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
        if (markerIndex < 0) return false;

        var valueStart = markerIndex + marker.Length;
        var valueEnd = valueStart;
        while (valueEnd < error.Length
            && (char.IsAsciiLetterOrDigit(error[valueEnd]) || error[valueEnd] is '.' or '_' or '+' or '-'))
        {
            valueEnd++;
        }
        minimumSupportedVersion = error[valueStart..valueEnd].Trim().TrimEnd('.');
        return minimumSupportedVersion.Length > 0;
    }
}
