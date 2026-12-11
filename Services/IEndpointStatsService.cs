namespace OpgaverAPI.Services
{
    public sealed record EndpointStatRow(
        string Method,
        string Path,
        long Calls,
        DateTime? LastCalledAt);

    public interface IEndpointStatsService
    {
        void Track(string method, string path);
        Task<IReadOnlyList<EndpointStatRow>> ReadSnapshotAsync(CancellationToken ct = default);
        Task FlushAsync(CancellationToken ct = default);
    }
}
