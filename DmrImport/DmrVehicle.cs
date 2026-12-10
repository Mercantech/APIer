using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;

namespace DmrImport;

internal sealed record CatalogCode(string? Id, string? Name)
{
    public static CatalogCode Read(XElement? element, string prefix)
    {
        var id = DmrVehicle.Field(element, prefix + "Nummer");
        var name = DmrVehicle.Field(element, prefix + "Navn")
            ?? DmrVehicle.Field(element, prefix + "NavnIkkeValideret");
        if (id is null && name is not null && name != "-")
        {
            var key = name.Normalize().ToUpperInvariant();
            id = "text-" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(key)));
        }
        return new CatalogCode(id, name);
    }
}

internal sealed record DmrVehicle(
    long Ordinal, string? VehicleId, CatalogCode Kind, CatalogCode Make, CatalogCode Model,
    CatalogCode Variant, string? Plate, string? Vin, int? ModelYear, string? Status,
    DateTime? RegistrationTime, DateTime? VehicleStatusTime, byte[]? RegisteredFingerprint)
{
    internal static readonly XNamespace Dmr = "http://skat.dk/dmr/2007/05/31/";

    public static DmrVehicle Read(long ordinal, XElement record)
    {
        var basic = record.Element(Dmr + "KoeretoejOplysningGrundStruktur");
        var description = basic?.Element(Dmr + "KoeretoejBetegnelseStruktur");
        var year = Field(basic, "KoeretoejOplysningModelAar");
        var status = Field(record, "KoeretoejRegistreringStatus");
        // Only competing registered observations need a content comparison.
        // A digest fits in the ranking table without spilling the XML to disk.
        var fingerprint = status == "Registreret"
            ? SHA256.HashData(Encoding.UTF8.GetBytes(record.ToString(SaveOptions.DisableFormatting)))
            : null;

        return new DmrVehicle(ordinal, Field(record, "KoeretoejIdent"),
            CatalogCode.Read(record, "KoeretoejArt"),
            CatalogCode.Read(description, "KoeretoejMaerkeType"),
            CatalogCode.Read(description?.Element(Dmr + "Model"), "KoeretoejModelType"),
            CatalogCode.Read(description?.Element(Dmr + "Variant"), "KoeretoejVariantType"),
            Field(record, "RegistreringNummerNummer"), Field(basic, "KoeretoejOplysningStelNummer"),
            int.TryParse(year, NumberStyles.Integer, CultureInfo.InvariantCulture, out var modelYear) ? modelYear : null,
            status, Timestamp(record, "KoeretoejRegistreringStatusDato"),
            Timestamp(basic, "KoeretoejOplysningStatusDato"), fingerprint);
    }

    private static DateTime? Timestamp(XElement? element, string name)
    {
        var text = Field(element, name);
        if (text is null) return null;
        if (!DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var time))
            throw new InvalidDataException($"Ugyldigt tidspunkt i feltet {name}.");
        return time.UtcDateTime;
    }

    internal static string? Field(XElement? parent, string name)
    {
        var text = parent?.Element(Dmr + name)?.Value.Trim();
        return string.IsNullOrEmpty(text) ? null : text;
    }
}
