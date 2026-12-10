using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using System.Xml;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using MongoDB.Driver;
using OpgaverAPI.Context;
using OpgaverAPI.Models;

namespace OpgaverAPI.Services;

public sealed class DemoImageMirrorHostedService(
    IServiceScopeFactory scopes,
    IHttpClientFactory clients,
    IOptions<S3Options> options,
    IConfiguration config,
    DemoImageAvailability availability,
    ILogger<DemoImageMirrorHostedService> logger) : BackgroundService
{
    public const string HttpClientName = "demo-image-mirror";
    private const int MaxImageBytes = 8 * 1024 * 1024;
    private const int DownloadsPerSource = 6;
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private static readonly TimeSpan Refresh = TimeSpan.FromHours(12);
    private static readonly TimeSpan Retry = TimeSpan.FromMinutes(5);

    private sealed record ImageFile(string Key, Uri Source);
    private sealed record Snapshot(
        string? Version, string[] Stored, string[] Missing, DateTimeOffset CheckedAt,
        DateTimeOffset? RetryAfter = null);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Value.Enabled || !config.GetValue("S3:SyncDemoImagesOnStartup", true))
            return;

        using var scope = scopes.CreateScope();
        var storage = scope.ServiceProvider.GetRequiredService<ObjectStorageService>();
        await Task.Delay(TimeSpan.FromSeconds(3), stoppingToken);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await storage.EnsureBucketAsync(stoppingToken);
                using var client = clients.CreateClient(HttpClientName);
                var passes = await Task.WhenAll(
                    RunDatasetAsync("countries", token => LoadCountriesAsync(token), client, storage, stoppingToken),
                    RunDatasetAsync("pokemon", token => LoadPokemonAsync(token), client, storage, stoppingToken),
                    RunDatasetAsync("rickandmorty", token => LoadCharactersAsync(token), client, storage, stoppingToken),
                    RunMinecraftAsync(client, storage, stoppingToken));
                await Task.Delay(passes.All(complete => complete) ? Refresh : Retry, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Billedspejlet kunne ikke starte en synkronisering");
                await Task.Delay(Retry, stoppingToken);
            }
        }
    }

    private async Task<bool> RunDatasetAsync(
        string dataset, Func<CancellationToken, Task<List<ImageFile>>> load,
        HttpClient client, ObjectStorageService storage, CancellationToken ct)
    {
        try
        {
            var snapshot = await LoadSnapshotAsync(dataset, storage, ct);
            var files = (await load(ct)).DistinctBy(f => f.Key).ToArray();
            var stored = new ConcurrentDictionary<string, byte>(StringComparer.Ordinal);
            var missing = new ConcurrentDictionary<string, byte>(StringComparer.Ordinal);
            var failureTypes = new ConcurrentDictionary<string, byte>(StringComparer.Ordinal);
            var rememberedMissing = snapshot != null && snapshot.CheckedAt.Add(Refresh) > DateTimeOffset.UtcNow
                ? snapshot.Missing.ToHashSet(StringComparer.Ordinal)
                : new HashSet<string>(StringComparer.Ordinal);
            var delayedUntil = snapshot?.RetryAfter?.UtcTicks ?? 0L;
            var handled = 0;
            DemoImageProgress Progress(string status, DateTimeOffset? retryAfter = null) =>
                new(dataset, files.Length, stored.Count, missing.Count,
                    Math.Max(0, files.Length - stored.Count - missing.Count), status, retryAfter);

            availability.SetProgress(Progress("syncing"));
            await Parallel.ForEachAsync(files, new ParallelOptions
            {
                MaxDegreeOfParallelism = DownloadsPerSource,
                CancellationToken = ct
            }, async (file, token) =>
            {
                try
                {
                    if (availability.HasStoredAsset(file.Key) || await storage.ExistsAsync(file.Key, token))
                    {
                        availability.MarkStored(file.Key);
                        stored.TryAdd(file.Key, 0);
                        return;
                    }
                    if (rememberedMissing.Contains(file.Key))
                    {
                        missing.TryAdd(file.Key, 0);
                        return;
                    }
                    if (Volatile.Read(ref delayedUntil) > DateTimeOffset.UtcNow.UtcTicks)
                        return;

                    await Task.Delay(TimeSpan.FromMilliseconds(150), token);
                    if (Volatile.Read(ref delayedUntil) > DateTimeOffset.UtcNow.UtcTicks)
                        return;
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                    timeout.CancelAfter(TimeSpan.FromSeconds(25));
                    using var response = await client.GetAsync(file.Source, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                    if (response.StatusCode == HttpStatusCode.NotFound)
                    {
                        missing.TryAdd(file.Key, 0);
                        return;
                    }
                    if (response.StatusCode == HttpStatusCode.TooManyRequests
                        || response.StatusCode == HttpStatusCode.ServiceUnavailable && response.Headers.RetryAfter != null)
                    {
                        var header = response.Headers.RetryAfter;
                        var retryAfter = header?.Date ?? DateTimeOffset.UtcNow.Add(header?.Delta ?? TimeSpan.FromMinutes(15));
                        var ticks = Math.Max(retryAfter.UtcTicks, DateTimeOffset.UtcNow.AddSeconds(1).UtcTicks);
                        long previous;
                        do
                        {
                            previous = Volatile.Read(ref delayedUntil);
                        } while (previous < ticks &&
                            Interlocked.CompareExchange(ref delayedUntil, ticks, previous) != previous);
                        return;
                    }
                    response.EnsureSuccessStatusCode();
                    if (response.Content.Headers.ContentLength > MaxImageBytes)
                        throw new InvalidDataException("Billedfilen overskrider størrelsesgrænsen.");
                    await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
                    await StoreImageAsync(storage, file.Key, stream, timeout.Token);
                    stored.TryAdd(file.Key, 0);
                }
                catch (Exception ex) when (!token.IsCancellationRequested)
                {
                    var type = ex is HttpRequestException { StatusCode: { } status }
                        ? $"HTTP {(int)status}" : ex.GetType().Name;
                    if (failureTypes.TryAdd(type, 0))
                        logger.LogWarning(ex, "{Dataset}: Billeder med fejlen {Type} afventer nyt forsøg ({Example})",
                            dataset, type, file.Key);
                }
                finally
                {
                    if (Interlocked.Increment(ref handled) % 25 == 0)
                        availability.SetProgress(Progress("syncing"));
                }
            });

            var waitUntil = delayedUntil > DateTimeOffset.UtcNow.UtcTicks
                ? new DateTimeOffset(delayedUntil, TimeSpan.Zero)
                : (DateTimeOffset?)null;
            var current = Progress("complete");
            if (waitUntil != null)
                current = Progress("rate-limited", waitUntil);
            else if (current.Pending != 0 || current.Expected == 0)
                current = Progress("pending");
            await SaveSnapshotAsync(dataset, storage, new Snapshot(
                null, stored.Keys.Order(StringComparer.Ordinal).ToArray(), missing.Keys.Order(StringComparer.Ordinal).ToArray(),
                rememberedMissing.Count != 0 && snapshot != null ? snapshot.CheckedAt : DateTimeOffset.UtcNow, waitUntil), ct);
            availability.SetProgress(current);
            logger.LogInformation("Billeder {Dataset}: {Stored}/{Expected} gemt, {Missing} mangler ved kilden, {Pending} afventer",
                dataset, current.Stored, current.Expected, current.SourceMissing, current.Pending);
            return current.State == "complete";
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Billedsynkronisering for {Dataset} afventer et nyt forsøg", dataset);
            availability.SetProgress(new(dataset, 0, 0, 0, 0, "pending"));
            return false;
        }
    }

    private async Task<bool> RunMinecraftAsync(HttpClient client, ObjectStorageService storage, CancellationToken ct)
    {
        const string dataset = "minecraft";
        try
        {
            var snapshot = await LoadSnapshotAsync(dataset, storage, ct);
            if (snapshot?.Version == MinecraftImageManifest.Version && snapshot.Stored.Length > 0)
            {
                availability.SetProgress(new(dataset, snapshot.Stored.Length, snapshot.Stored.Length, 0, 0, "complete"));
                return true;
            }
            if (snapshot?.RetryAfter is { } retryAfter && retryAfter > DateTimeOffset.UtcNow)
            {
                availability.SetProgress(new(dataset, 0, 0, 0, 0, "rate-limited", retryAfter));
                return false;
            }

            availability.SetProgress(new(dataset, 0, 0, 0, 0, "syncing"));
            var keys = new HashSet<string>(StringComparer.Ordinal);
            await MinecraftImageManifest.SyncAsync(client, async (key, stream, token) =>
            {
                if (!availability.HasStoredAsset(key) && !await storage.ExistsAsync(key, token))
                    await StoreImageAsync(storage, key, stream, token);
                availability.MarkStored(key);
                keys.Add(key);
                if (keys.Count % 50 == 0)
                    availability.SetProgress(new(dataset, 0, keys.Count, 0, 0, "syncing"));
            }, ct);
            if (keys.Count == 0)
                throw new InvalidDataException("Minecraft-arkivet indeholdt ingen billeder.");
            await SaveSnapshotAsync(dataset, storage, new Snapshot(
                MinecraftImageManifest.Version, keys.Order(StringComparer.Ordinal).ToArray(), [], DateTimeOffset.UtcNow), ct);
            availability.SetProgress(new(dataset, keys.Count, keys.Count, 0, 0, "complete"));
            logger.LogInformation("Billeder {Dataset}: {Stored} gemt", dataset, keys.Count);
            return true;
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.TooManyRequests && !ct.IsCancellationRequested)
        {
            var retryAfter = DateTimeOffset.UtcNow.AddHours(1);
            await SaveSnapshotAsync(dataset, storage, new Snapshot(null, [], [], DateTimeOffset.UtcNow, retryAfter), ct);
            availability.SetProgress(new(dataset, 0, 0, 0, 0, "rate-limited", retryAfter));
            return false;
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Billedsynkronisering for {Dataset} afventer et nyt forsøg", dataset);
            availability.SetProgress(new(dataset, 0, 0, 0, 0, "pending"));
            return false;
        }
    }

    private async Task<Snapshot?> LoadSnapshotAsync(string dataset, ObjectStorageService storage, CancellationToken ct)
    {
        var snapshot = await storage.ReadJsonAsync<Snapshot>($"_mirror/{dataset}.json", JsonOptions, ct);
        if (snapshot != null)
        {
            foreach (var key in snapshot.Stored)
                availability.MarkStored(key);
        }
        return snapshot;
    }

    private static async Task SaveSnapshotAsync(
        string dataset, ObjectStorageService storage, Snapshot snapshot, CancellationToken ct)
    {
        await using var stream = new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(snapshot, JsonOptions));
        await storage.PutAsync($"_mirror/{dataset}.json", stream, "application/json", ct, logUpload: false);
    }

    private async Task StoreImageAsync(ObjectStorageService storage, string key, Stream original, CancellationToken ct)
    {
        await using var content = new MemoryStream();
        var buffer = new byte[32768];
        int read;
        while ((read = await original.ReadAsync(buffer, ct)) != 0)
        {
            if (content.Length + read > MaxImageBytes)
                throw new InvalidDataException("Billedfilen overskrider størrelsesgrænsen.");
            await content.WriteAsync(buffer.AsMemory(0, read), ct);
        }

        var type = ValidateImage(key, content);
        await storage.PutAsync(key, content, type, ct, logUpload: false);
        availability.MarkStored(key);
    }

    private static string ValidateImage(string key, MemoryStream content)
    {
        var bytes = content.GetBuffer().AsSpan(0, (int)content.Length);
        if (key.EndsWith(".png", StringComparison.Ordinal) &&
            bytes.StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }))
            return "image/png";
        if (key.EndsWith(".jpeg", StringComparison.Ordinal) && bytes.Length > 3 &&
            bytes[0] == 255 && bytes[1] == 216 && bytes[2] == 255)
            return "image/jpeg";
        if (key.EndsWith(".svg", StringComparison.Ordinal))
        {
            content.Position = 0;
            using var xml = XmlReader.Create(content, new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Ignore,
                XmlResolver = null,
            });
            if (xml.MoveToContent() == XmlNodeType.Element &&
                xml.LocalName == "svg" && xml.NamespaceURI == "http://www.w3.org/2000/svg")
                return "image/svg+xml";
        }
        throw new InvalidDataException("Svaret er ikke en gyldig billedfil af den forventede type.");
    }

    private async Task<List<ImageFile>> LoadPokemonAsync(CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDBContext>();
        await db.Database.OpenConnectionAsync(ct);
        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.CommandText = "SELECT id, sprite_url, shiny_sprite_url, artwork_url FROM go_pokemon ORDER BY id";
        await using var reader = await command.ExecuteReaderAsync(ct);
        var images = new List<ImageFile>();
        while (await reader.ReadAsync(ct))
        {
            var id = reader.GetInt32(0);
            Add(images, $"pokemon/sprites/{id}.png", reader.GetString(1), "raw.githubusercontent.com", "/PokeAPI/sprites/");
            Add(images, $"pokemon/shiny/{id}.png", reader.GetString(2), "raw.githubusercontent.com", "/PokeAPI/sprites/");
            Add(images, $"pokemon/artwork/{id}.png", reader.GetString(3), "raw.githubusercontent.com", "/PokeAPI/sprites/");
        }
        return images;
    }

    private async Task<List<ImageFile>> LoadCharactersAsync(CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDBContext>();
        var characters = await db.RickAndMortyCharacters.OrderBy(c => c.ApiId)
            .Select(c => new { c.ApiId, c.Image }).ToListAsync(ct);
        var images = new List<ImageFile>();
        foreach (var character in characters)
            Add(images, $"rickandmorty/{character.ApiId}.jpeg", character.Image, "rickandmortyapi.com", "/api/character/avatar/");
        return images;
    }

    private async Task<List<ImageFile>> LoadCountriesAsync(CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        var mongo = scope.ServiceProvider.GetRequiredService<IMongoDatabase>();
        var countries = await mongo.GetCollection<Country>(StorageBootstrap.CountriesCollection)
            .Find(FilterDefinition<Country>.Empty)
            .Project(c => new { c.Cca2, c.Flags, c.CoatOfArms })
            .ToListAsync(ct);
        var images = new List<ImageFile>();
        foreach (var country in countries)
        {
            var code = country.Cca2?.ToLowerInvariant();
            if (code is not { Length: 2 } || !code.All(char.IsAsciiLetter))
                continue;
            Add(images, $"countries/flags/{code}.png", country.Flags?.Png, "flags.restcountries.com", "/v5/");
            Add(images, $"countries/flags/{code}.svg", country.Flags?.Svg, "flags.restcountries.com", "/v5/");
            foreach (var extension in new[] { "png", "svg" })
            {
                if (country.CoatOfArms?.TryGetValue(extension, out var value) == true)
                    Add(images, $"countries/coats/{code}.{extension}", value?.ToString(), "mainfacts.com", "/media/images/coats_of_arms/");
            }
        }

        var historicalPath = Path.Combine(Directory.GetCurrentDirectory(), "JSON", "countries.json");
        if (File.Exists(historicalPath))
        {
            await using var file = File.OpenRead(historicalPath);
            using var historical = await JsonDocument.ParseAsync(file, cancellationToken: ct);
            foreach (var country in historical.RootElement.EnumerateArray())
            {
                var code = country.GetProperty("cca2").GetString()?.ToLowerInvariant();
                if (code is not { Length: 2 } || !code.All(char.IsAsciiLetter))
                    continue;
                if (country.TryGetProperty("flags", out var flags))
                {
                    if (flags.TryGetProperty("png", out var png))
                        Add(images, $"countries/flags/{code}.png", png.GetString(), "flagcdn.com", "/");
                    if (flags.TryGetProperty("svg", out var svg))
                        Add(images, $"countries/flags/{code}.svg", svg.GetString(), "flagcdn.com", "/");
                }
                if (!country.TryGetProperty("coatOfArms", out var coats))
                    continue;
                foreach (var extension in new[] { "png", "svg" })
                {
                    if (coats.TryGetProperty(extension, out var value))
                        Add(images, $"countries/coats/{code}.{extension}", value.GetString(), "mainfacts.com", "/media/images/coats_of_arms/");
                }
            }
        }
        return images;
    }

    private static void Add(List<ImageFile> images, string key, string? url, string host, string pathPrefix)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var source) && source.Scheme == "https"
            && source.IsDefaultPort && source.Host.Equals(host, StringComparison.OrdinalIgnoreCase)
            && source.AbsolutePath.StartsWith(pathPrefix, StringComparison.Ordinal))
            images.Add(new ImageFile(key, source));
    }
}
