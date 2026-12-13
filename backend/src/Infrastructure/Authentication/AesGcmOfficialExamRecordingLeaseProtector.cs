using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using OralExamination.Application.Common.Interfaces;

namespace OralExamination.Infrastructure.Authentication;

public sealed class AesGcmOfficialExamRecordingLeaseProtector : IOfficialExamRecordingLeaseProtector
{
    private const string Prefix = "oes-recording-lease.v1";
    private static readonly byte[] Salt = Encoding.UTF8.GetBytes("oes-recording-lease-salt-v1");
    private static readonly byte[] Info = Encoding.UTF8.GetBytes("official-exam.recording-lease.v1");
    private readonly byte[] _key;

    public AesGcmOfficialExamRecordingLeaseProtector(IConfiguration configuration)
    {
        var secret = AuthConfiguration.FirstNonEmpty(
            configuration["Security:RecordingLeaseKey"],
            configuration["RECORDING_LEASE_KEY"],
            AuthConfiguration.JwtSigningKey(configuration));
        if (string.IsNullOrWhiteSpace(secret) || Encoding.UTF8.GetByteCount(secret) < 32)
        {
            throw new InvalidOperationException("RECORDING_LEASE_KEY hoặc JWT_SIGNING_KEY phải có tối thiểu 32 byte.");
        }

        _key = HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(secret), 32, Salt, Info);
    }

    public string Protect(OfficialExamRecordingLease lease)
    {
        var plain = JsonSerializer.SerializeToUtf8Bytes(lease);
        var nonce = RandomNumberGenerator.GetBytes(12);
        var cipher = new byte[plain.Length];
        var tag = new byte[16];
        using var aes = new AesGcm(_key, 16);
        aes.Encrypt(nonce, plain, cipher, tag, Encoding.UTF8.GetBytes(Prefix));
        return string.Join('.', Prefix, Base64Url(nonce), Base64Url(tag), Base64Url(cipher));
    }

    public bool TryUnprotect(string? token, out OfficialExamRecordingLease? lease)
    {
        lease = null;
        if (string.IsNullOrWhiteSpace(token)) return false;
        var parts = token.Split('.');
        if (parts.Length != 5 || $"{parts[0]}.{parts[1]}" != Prefix) return false;
        try
        {
            var nonce = FromBase64Url(parts[2]);
            var tag = FromBase64Url(parts[3]);
            var cipher = FromBase64Url(parts[4]);
            if (nonce.Length != 12 || tag.Length != 16) return false;
            var plain = new byte[cipher.Length];
            using var aes = new AesGcm(_key, 16);
            aes.Decrypt(nonce, cipher, tag, plain, Encoding.UTF8.GetBytes(Prefix));
            lease = JsonSerializer.Deserialize<OfficialExamRecordingLease>(plain);
            return lease is not null;
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException or JsonException)
        {
            return false;
        }
    }

    private static string Base64Url(byte[] value) => Convert.ToBase64String(value).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] FromBase64Url(string value)
    {
        var normalized = value.Replace('-', '+').Replace('_', '/');
        normalized = normalized.PadRight(normalized.Length + ((4 - normalized.Length % 4) % 4), '=');
        return Convert.FromBase64String(normalized);
    }
}
