namespace OpgaverAPI.Services;

internal static class RickAndMortyImageManifest
{
    public const string Version = "afuh-avatars-ca9118a";
    public const int ExpectedFileCount = 826;
    private const string Commit = "ca9118a9da49e69c6387357e0f02163f53a79be4";
    private const string ArchiveUrl = "https://codeload.github.com/afuh/rick-and-morty-api/zip/" + Commit;
    private const string ArchivePrefix = "rick-and-morty-api-" + Commit + "/images/";
    private const long MaxArchiveBytes = 48L * 1024 * 1024;
    private const long MaxImageBytes = 1024L * 1024;
    private const long MaxImageTotalBytes = 36L * 1024 * 1024;

    public static async Task SyncAsync(
        HttpClient client,
        Func<string, Stream, CancellationToken, Task> storeIfMissing,
        CancellationToken ct)
    {
        using var archive = await ImageArchive.OpenAsync(client, ArchiveUrl, MaxArchiveBytes, ct);
        var images = Enumerable.Range(1, ExpectedFileCount)
            .Select(id => archive.GetEntry($"{ArchivePrefix}{id}.jpeg")
                ?? throw new InvalidDataException($"Rick and Morty-arkivet mangler billede {id}."))
            .ToArray();
        if (images.Any(image => image.Length <= 0 || image.Length > MaxImageBytes) ||
            images.Sum(image => image.Length) > MaxImageTotalBytes)
        {
            throw new InvalidDataException("Rick and Morty-arkivet overskrider billedgrænserne.");
        }

        foreach (var image in images)
        {
            ct.ThrowIfCancellationRequested();
            using var jpeg = image.Open();
            await storeIfMissing("rickandmorty/" + image.Name, jpeg, ct);
        }
    }
}
