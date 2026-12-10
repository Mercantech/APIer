using System.Collections.Concurrent;

namespace OpgaverAPI.Services;

public sealed class DemoImageAvailability
{
    private readonly ConcurrentDictionary<string, byte> _stored = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, DemoImageProgress> _progress = new(StringComparer.Ordinal);

    public bool HasStoredAsset(string key) => _stored.ContainsKey(key);

    public IReadOnlyList<DemoImageProgress> GetProgress() =>
        _progress.Values.OrderBy(progress => progress.Dataset, StringComparer.Ordinal).ToArray();

    internal void MarkStored(string key) => _stored.TryAdd(key, 0);

    internal void SetProgress(DemoImageProgress progress) => _progress[progress.Dataset] = progress;
}

public sealed record DemoImageProgress(
    string Dataset, int Expected, int Stored, int SourceMissing, int Pending, string State,
    DateTimeOffset? RetryAfter = null);
