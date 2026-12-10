using System.IO.Compression;

namespace OpgaverAPI.Services;

internal static class MinecraftImageManifest
{
    public const string Version = "prismarine-1.21.4-a95e329";
    private const string Commit = "a95e329c161b7fdd19de9f78d0a91c45da57d921";
    private const string ArchiveUrl = "https://codeload.github.com/PrismarineJS/minecraft-assets/zip/" + Commit;
    private const string ArchivePrefix = "minecraft-assets-" + Commit + "/data/1.21.4/";
    private const int ExpectedFileCount = 2228;
    private const long MaxArchiveBytes = 96L * 1024 * 1024;
    private const long MaxImageBytes = 8L * 1024 * 1024;
    private const long MaxImageTotalBytes = 32L * 1024 * 1024;

    public static async Task SyncAsync(
        HttpClient client,
        Func<string, Stream, CancellationToken, Task> storeIfMissing,
        CancellationToken ct)
    {
        var tempPath = Path.Combine(Path.GetTempPath(), $"minecraft-images-{Guid.NewGuid():N}.zip");
        await using var zipFile = new FileStream(
            tempPath, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536,
            FileOptions.Asynchronous | FileOptions.DeleteOnClose);

        await FetchArchiveAsync(client, zipFile, ct);
        zipFile.Position = 0;
        using var archive = new ZipArchive(zipFile, ZipArchiveMode.Read, leaveOpen: true);
        var images = archive.Entries.Where(IsTexture).ToArray();
        if (images.Length != ExpectedFileCount ||
            images.Any(image => image.Length <= 0 || image.Length > MaxImageBytes) ||
            images.Sum(image => image.Length) > MaxImageTotalBytes)
        {
            throw new InvalidDataException("Minecraft-arkivet matcher ikke det forventede sæt af billeder.");
        }

        foreach (var image in images)
        {
            ct.ThrowIfCancellationRequested();
            var relativePath = image.FullName[ArchivePrefix.Length..];
            using var png = image.Open();
            await storeIfMissing("minecraft/" + relativePath, png, ct);
        }
    }

    private static bool IsTexture(ZipArchiveEntry entry)
    {
        if (!entry.FullName.StartsWith(ArchivePrefix, StringComparison.Ordinal) ||
            !entry.FullName.EndsWith(".png", StringComparison.Ordinal))
        {
            return false;
        }

        var parts = entry.FullName[ArchivePrefix.Length..].Split('/');
        return parts.Length >= 2 &&
            parts[0] is "items" or "blocks" or "entity" &&
            parts.All(part => part.Length > 0 && part is not ("." or "..") &&
                part.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.'));
    }

    private static async Task FetchArchiveAsync(HttpClient client, Stream destination, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromMinutes(3));
        using var response = await client.GetAsync(ArchiveUrl, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentLength > MaxArchiveBytes)
            throw new InvalidDataException("Minecraft-arkivet overskrider størrelsesgrænsen.");

        await using var source = await response.Content.ReadAsStreamAsync(timeout.Token);
        var buffer = new byte[65536];
        int bytesRead;
        while ((bytesRead = await source.ReadAsync(buffer, timeout.Token)) > 0)
        {
            if (destination.Position + bytesRead > MaxArchiveBytes)
                throw new InvalidDataException("Minecraft-arkivet overskrider størrelsesgrænsen.");

            await destination.WriteAsync(buffer.AsMemory(0, bytesRead), timeout.Token);
        }
    }
}
