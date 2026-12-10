using System.Diagnostics;

namespace DmrImport;

internal sealed class StorageLimitException() : Exception("Importen blev standset af diskbudgettet.");

internal static class StorageGuard
{
    internal static async Task CheckBeforePublish(CancellationToken ct)
    {
        if (Environment.GetEnvironmentVariable("DMR_STORAGE_GUARD") != "1")
            return;

        var start = new ProcessStartInfo("python3") { UseShellExecute = false };
        start.ArgumentList.Add("/app/dmr-sync.py");
        start.ArgumentList.Add("--storage-status");
        using var check = Process.Start(start) ?? throw new IOException("Kunne ikke starte pladskontrollen.");
        await check.WaitForExitAsync(ct);
        if (check.ExitCode == 75)
            throw new StorageLimitException();
        if (check.ExitCode != 0)
            throw new IOException("Pladsen kunne ikke verificeres før publicering.");
    }
}
