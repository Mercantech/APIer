using System.IO.Compression;
using System.Net;

namespace OpgaverAPI.Services;

internal sealed class ImageArchiveRateLimitedException(HttpStatusCode status, DateTimeOffset retryAfter)
    : HttpRequestException($"Billedarkivets server svarede HTTP {(int)status}.", null, status)
{
    public DateTimeOffset RetryAfter { get; } = retryAfter;
}

internal static class ImageArchive
{
    public static async Task<ZipArchive> OpenAsync(
        HttpClient client, string archiveUrl, long maxArchiveBytes, CancellationToken ct)
    {
        var tempPath = Path.Combine(Path.GetTempPath(), $"apier-images-{Guid.NewGuid():N}.zip");
        var zipFile = new FileStream(
            tempPath, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536,
            FileOptions.Asynchronous | FileOptions.DeleteOnClose);

        try
        {
            await FetchAsync(client, archiveUrl, zipFile, maxArchiveBytes, ct);
            zipFile.Position = 0;
            return new ZipArchive(zipFile, ZipArchiveMode.Read);
        }
        catch
        {
            await zipFile.DisposeAsync();
            throw;
        }
    }

    private static async Task FetchAsync(
        HttpClient client, string archiveUrl, Stream destination, long maxArchiveBytes, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromMinutes(3));
        using var response = await client.GetAsync(archiveUrl, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        var header = response.Headers.RetryAfter;
        if (response.StatusCode == HttpStatusCode.TooManyRequests ||
            response.StatusCode == HttpStatusCode.ServiceUnavailable && header != null)
        {
            var now = DateTimeOffset.UtcNow;
            var retryAfter = header?.Date ?? now.Add(header?.Delta ?? TimeSpan.FromHours(1));
            throw new ImageArchiveRateLimitedException(
                response.StatusCode, retryAfter > now ? retryAfter : now.AddSeconds(1));
        }
        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentLength > maxArchiveBytes)
            throw new InvalidDataException("Billedarkivet overskrider størrelsesgrænsen.");

        await using var source = await response.Content.ReadAsStreamAsync(timeout.Token);
        var buffer = new byte[65536];
        int bytesRead;
        while ((bytesRead = await source.ReadAsync(buffer, timeout.Token)) > 0)
        {
            if (destination.Position + bytesRead > maxArchiveBytes)
                throw new InvalidDataException("Billedarkivet overskrider størrelsesgrænsen.");

            await destination.WriteAsync(buffer.AsMemory(0, bytesRead), timeout.Token);
        }
    }
}
