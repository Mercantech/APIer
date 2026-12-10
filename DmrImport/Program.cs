using System.Globalization;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using DmrImport;
using Npgsql;

if (args.Length != 1 && args.Length != 3 ||
    args.Length == 3 && args[1] != "--sample")
{
    Console.Error.WriteLine("Brug: DmrImport ESStatistikListeModtag-YYYYMMDD-HHMMSS.zip [--sample ANTAL]");
    return 2;
}

using var cancellation = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) => { e.Cancel = true; cancellation.Cancel(); };
using var termination = OperatingSystem.IsLinux()
    ? PosixSignalRegistration.Create(PosixSignal.SIGTERM, signal =>
    {
        signal.Cancel = true;
        cancellation.Cancel();
    })
    : null;
try
{
    var sampleLimit = args.Length == 1 ? 0 : int.Parse(args[2], NumberStyles.None, CultureInfo.InvariantCulture);
    if (args.Length == 3 && sampleLimit <= 0)
        throw new ArgumentException("Prøvestørrelsen skal være større end nul.");

    var fileName = Path.GetFileName(args[0]);
    var match = Regex.Match(fileName, @"^ESStatistikListeModtag-(\d{8}-\d{6})\.(zip|xml)$", RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);
    if (!match.Success || (sampleLimit == 0 && !fileName.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)))
        throw new ArgumentException("Brug kildens filnavn med dato og klokkeslæt. XML-prøvefiler kræver --sample ANTAL.");

    var localTime = DateTime.ParseExact(match.Groups[1].Value, "yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
    var sourceTime = TimeZoneInfo.ConvertTimeToUtc(localTime, TimeZoneInfo.FindSystemTimeZoneById("Europe/Copenhagen"));
    var connectionString = Environment.GetEnvironmentVariable("DMR_CONNECTION_STRING")
        ?? throw new ArgumentException("DMR_CONNECTION_STRING mangler.");

    await using var file = new FileStream(args[0], FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20);
    var hash = Convert.ToHexStringLower(await SHA256.HashDataAsync(file, cancellation.Token));
    file.Position = 0;
    await using var db = new NpgsqlConnection(connectionString);
    await db.OpenAsync(cancellation.Token);
    await DatasetImport.Run(db, file, fileName, sourceTime, hash, sampleLimit, cancellation.Token);
    return 0;
}
catch (OperationCanceledException)
{
    Console.Error.WriteLine("Importen blev afbrudt.");
    return 130;
}
catch (ArchiveIntegrityException error)
{
    Console.Error.WriteLine(error.Message);
    return 65;
}
catch (StorageLimitException error)
{
    Console.Error.WriteLine(error.Message);
    return 75;
}
catch (Exception error)
{
    // Do not emit PostgreSQL detail fields or XML contents. Both can contain vehicle identifiers.
    Console.Error.WriteLine(error switch
    {
        PostgresException pg => $"PostgreSQL {pg.SqlState}: {pg.MessageText}",
        NpgsqlException npgsql => $"PostgreSQL-forbindelse: {npgsql.Message} ({npgsql.GetBaseException().GetType().Name})",
        _ => error.Message
    });
    return 1;
}
