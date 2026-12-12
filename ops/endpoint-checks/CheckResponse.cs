using System.Text.Json;
using System.Text.Json.Nodes;

internal static class CheckResponse
{
    internal static JsonNode? Field(JsonNode? node, string path)
    {
        foreach (var key in path.Split('.'))
            node = node switch
            {
                JsonObject obj => obj[key],
                JsonArray array when int.TryParse(key, out var i) && i >= 0 && i < array.Count => array[i],
                _ => null
            };
        return node;
    }

    internal static async Task Validate(Check check, HttpResponseMessage response, Dictionary<string, string> bindings)
    {
        if ((int)response.StatusCode != check.Status)
            throw new InvalidDataException($"HTTP {(int)response.StatusCode}, forventet {check.Status}.");
        if (check.Method == "HEAD")
        {
            if (!response.Headers.TryGetValues("X-Total-Count", out var values) ||
                !long.TryParse(values.FirstOrDefault(), out var count) || count < 0)
                throw new InvalidDataException("Ugyldig X-Total-Count.");
            return;
        }
        if (check.Method == "OPTIONS")
        {
            if (!new[] { "GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE" }.All(response.Content.Headers.Allow.Contains))
                throw new InvalidDataException("Allow mangler forventede metoder.");
            return;
        }
        if (check.Kind == null && check.Alternatives.Length == 0)
        {
            if (check.Status == 200) throw new InvalidDataException("Et læsesvar kræver en indholdskontrol.");
            return;
        }
        var media = response.Content.Headers.ContentType?.MediaType ?? "";
        var text = await response.Content.ReadAsStringAsync();
        JsonNode? json = media.EndsWith("/json", StringComparison.OrdinalIgnoreCase) || media.EndsWith("+json", StringComparison.OrdinalIgnoreCase)
            ? JsonNode.Parse(text) : null;
        var errors = new List<string>();
        foreach (var shape in new Shape[] { check }.Concat(check.Alternatives))
        {
            var error = ValidateShape(shape, json, media, text);
            if (error != null) { errors.Add(error); continue; }
            var captures = new Dictionary<string, string>();
            foreach (var pair in check.Capture)
            {
                var value = Field(json, pair.Value);
                if (value is not JsonValue || string.IsNullOrWhiteSpace(value.ToString()))
                    throw new InvalidDataException($"Mangler id i {pair.Value}.");
                captures.Add(pair.Key, value.ToString());
            }
            foreach (var pair in captures) bindings[pair.Key] = pair.Value;
            return;
        }
        throw new InvalidDataException(string.Join(" / ", errors.Distinct()));
    }

    private static string? ValidateShape(Shape shape, JsonNode? json, string media, string text)
    {
        var kind = shape.Kind switch
        {
            "text" => media.StartsWith("text/", StringComparison.OrdinalIgnoreCase),
            "array" => json is JsonArray, "object" => json is JsonObject,
            "string" => json?.GetValueKind() == JsonValueKind.String,
            "number" => json?.GetValueKind() == JsonValueKind.Number,
            "boolean" => json?.GetValueKind() is JsonValueKind.True or JsonValueKind.False,
            _ => throw new InvalidDataException($"Ukendt svartype: {shape.Kind}")
        };
        if (!kind) return $"Forventede {shape.Kind}.";
        if (shape.Nonempty && (json is JsonArray { Count: 0 } || string.IsNullOrWhiteSpace(text) || json is JsonValue && json.ToString().Length == 0))
            return "Tomt svar.";
        if (shape.Contains != null && !text.Contains(shape.Contains, StringComparison.Ordinal))
            return "Svaret mangler forventet tekst.";
        var item = json is JsonArray array ? array.FirstOrDefault() : json;
        if (item != null || shape.Nonempty || json is not JsonArray)
            foreach (var key in shape.Keys)
                if (item is not JsonObject obj || !obj.ContainsKey(key))
                    return $"Mangler feltet {key}.";
        foreach (var pair in shape.EqualsFields)
            if (!JsonNode.DeepEquals(Field(json, pair.Key), pair.Value)) return $"Uventet værdi i {pair.Key}.";
        return null;
    }
}
