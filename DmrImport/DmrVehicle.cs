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
    private static readonly XName LeaseStart = Dmr + "LeasingGyldigFra";
    private static readonly XName LeaseEnd = Dmr + "LeasingGyldigTil";

    // Both archive passes own a fresh element. The stored form keeps source order.
    internal static string TechnicalXml(XElement record)
    {
        foreach (var lease in record.Elements().Where(e => e.Name == LeaseStart || e.Name == LeaseEnd).ToList())
        {
            if (lease.PreviousNode is XText indentation && string.IsNullOrWhiteSpace(indentation.Value))
                indentation.Remove();
            lease.Remove();
        }
        return record.ToString(SaveOptions.DisableFormatting);
    }

    private static byte[] TechnicalFingerprint(XElement record)
    {
        // These collections can be emitted in a different order for the same
        // vehicle and registration. Compare members within their parent only.
        foreach (var basic in record.Elements(Dmr + "KoeretoejOplysningGrundStruktur"))
        {
            foreach (var equipment in basic.Elements(Dmr + "KoeretoejUdstyrSamlingStruktur")
                         .Elements(Dmr + "KoeretoejUdstyrSamling"))
                SortMembers(equipment, Dmr + "KoeretoejUdstyrStruktur");

            foreach (var fuels in basic.Elements(Dmr + "KoeretoejMotorStruktur")
                         .Elements(Dmr + "KoeretoejDrivmiddelSamlingStruktur")
                         .Elements(Dmr + "KoeretoejDrivmiddelSamling"))
                SortMembers(fuels, Dmr + "DrivmiddelStruktur");
        }
        foreach (var permits in record.Elements(Dmr + "TilladelseSamling"))
            SortMembers(permits, Dmr + "Tilladelse");

        return SHA256.HashData(Encoding.UTF8.GetBytes(TechnicalXml(record)));
    }

    private static void SortMembers(XElement parent, XName memberName)
    {
        var members = parent.Elements(memberName).ToArray();
        if (members.Length < 2) return;

        // Sort complete subtrees, including attributes, units and nested values.
        // Preserve duplicates and the positions of any unknown sibling elements.
        var ordered = members.OrderBy(m => m.ToString(SaveOptions.DisableFormatting), StringComparer.Ordinal).ToArray();
        for (var i = 0; i < members.Length; i++)
        {
            if (members[i] != ordered[i]) members[i].ReplaceWith(ordered[i]);
        }
    }

    public static DmrVehicle Read(long ordinal, XElement record)
    {
        var basic = record.Element(Dmr + "KoeretoejOplysningGrundStruktur");
        var description = basic?.Element(Dmr + "KoeretoejBetegnelseStruktur");
        var year = Field(basic, "KoeretoejOplysningModelAar");
        var status = Field(record, "KoeretoejRegistreringStatus");
        // Only competing registered observations need a content comparison.
        // A digest fits in the ranking table without spilling the XML to disk.
        var fingerprint = status == "Registreret"
            ? TechnicalFingerprint(record)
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
