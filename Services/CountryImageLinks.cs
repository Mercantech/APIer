using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Extensions;
using Microsoft.Extensions.Options;
using OpgaverAPI.Models;

namespace OpgaverAPI.Services;

public sealed class CountryImageLinks(DemoImageAvailability images, IOptions<S3Options> storage)
{
    private static readonly string[] ImageFormats = ["png", "svg"];
    private readonly string _publicBasePath = storage.Value.PublicBasePath.TrimEnd('/');

    public Country ForResponse(Country country, HttpRequest request)
    {
        var code = ImageCode(country.Cca2);
        if (country.Flags is not null)
            country.Flags = PublicFlags(country.Flags, code, request);

        foreach (var format in ImageFormats)
        {
            var url = StoredUrl(code, "coats", format, request);
            if (url is not null)
            {
                country.CoatOfArms ??= new();
                country.CoatOfArms[format] = url;
            }
            else if (country.CoatOfArms?.ContainsKey(format) == true)
            {
                country.CoatOfArms[format] = "";
            }
        }
        return country;
    }

    public SimplifiedCountry ForResponse(SimplifiedCountry country, HttpRequest request)
    {
        if (country.Flags is not null)
            country.Flags = PublicFlags(country.Flags, ImageCode(country.Cca2), request);

        return country;
    }

    public string RawForResponse(string json, HttpRequest request)
    {
        var countries = JsonNode.Parse(json)!.AsArray();
        foreach (var country in countries.OfType<JsonObject>())
        {
            var code = ImageCode(StringValue(country["cca2"]));
            if (country["flags"] is JsonObject flags)
            {
                if (flags.ContainsKey("png"))
                    flags["png"] = FlagPngUrl(code, StringValue(flags["png"]), request);
                if (flags.ContainsKey("svg"))
                    flags["svg"] = StoredUrl(code, "flags", "svg", request) ?? "";
            }
            if (country["coatOfArms"] is JsonObject coats)
            {
                foreach (var format in ImageFormats)
                {
                    if (coats.ContainsKey(format))
                        coats[format] = StoredUrl(code, "coats", format, request) ?? "";
                }
            }
        }
        return countries.ToJsonString();
    }

    // Saving a country after reading it should retain the original sources for future syncs.
    public void RestoreFlagSources(Flags submitted, Flags existing, string? cca2, HttpRequest request)
    {
        var code = ImageCode(cca2);
        if (code is null) return;

        if (submitted.Png == AbsoluteUrl(AssetPath($"countries/flags/{code}.png"), request) ||
            submitted.Png == AbsoluteUrl($"/ui/flags/{code}.png", request))
            submitted.Png = existing.Png;
        if (submitted.Svg == AbsoluteUrl(AssetPath($"countries/flags/{code}.svg"), request) ||
            (submitted.Svg == "" && !images.HasStoredAsset($"countries/flags/{code}.svg")))
            submitted.Svg = existing.Svg;
    }

    private Flags PublicFlags(Flags flags, string? code, HttpRequest request) =>
        new()
        {
            Png = FlagPngUrl(code, flags.Png, request),
            Svg = StoredUrl(code, "flags", "svg", request) ?? "",
            Alt = flags.Alt
        };

    private string FlagPngUrl(string? code, string? source, HttpRequest request) =>
        StoredUrl(code, "flags", "png", request) ??
        (code is not null && !string.IsNullOrWhiteSpace(source) ? AbsoluteUrl($"/ui/flags/{code}.png", request) : "");

    private static string? StringValue(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null;

    private static string? ImageCode(string? code) =>
        code is { Length: 2 } && code.All(char.IsAsciiLetter) ? code.ToLowerInvariant() : null;

    private string? StoredUrl(string? code, string group, string format, HttpRequest request)
    {
        if (code is null) return null;

        var key = $"countries/{group}/{code}.{format}";
        return images.HasStoredAsset(key) ? AbsoluteUrl(AssetPath(key), request) : null;
    }

    private string AssetPath(string key) => $"{_publicBasePath}/{key}";

    private static string AbsoluteUrl(string path, HttpRequest request)
    {
        if (Uri.TryCreate(path, UriKind.Absolute, out var url) &&
            (url.Scheme == Uri.UriSchemeHttps || url.Scheme == Uri.UriSchemeHttp))
            return path;

        return UriHelper.BuildAbsolute(request.Scheme, request.Host, request.PathBase, new PathString(path));
    }
}
