using Microsoft.AspNetCore.Mvc;
using Microsoft.OpenApi.Any;
using Microsoft.OpenApi.Models;
using OpgaverAPI.Controllers;
using Swashbuckle.AspNetCore.SwaggerGen;

namespace OpgaverAPI.Documentation;

/// <summary>Show the two POST bodies in Swagger and describe the actual Motorregister replies.</summary>
public sealed class VehicleLookupFilter : IOperationFilter
{
    public void Apply(OpenApiOperation operation, OperationFilterContext context)
    {
        if (context.MethodInfo.DeclaringType != typeof(MotorregisterController) ||
            context.MethodInfo.Name != nameof(MotorregisterController.Lookup)) return;

        var body = operation.RequestBody;
        var json = body.Content["application/json"];
        body.Required = true;
        body.Content = new Dictionary<string, OpenApiMediaType> { ["application/json"] = json };
        // Swashbuckle does not pick up validation on positional record parameters.
        var schema = context.SchemaRepository.Schemas[json.Schema.Reference.Id];
        schema.Required.UnionWith(["kind", "value"]);
        var kind = schema.Properties["kind"];
        kind.Nullable = false;
        kind.MaxLength = 8;
        kind.Enum = [new OpenApiString("plate"), new OpenApiString("vin")];
        kind.Description = "Brug plate til nummerplade og vin til stelnummer.";
        var value = schema.Properties["value"];
        value.Nullable = false;
        value.MinLength = 1;
        value.MaxLength = 64;
        value.Description = "Hele nummeret. Mellemrum og bindestreger i nummerplader ignoreres.";

        // Public transit vehicle, Umove 7571. Keep in sync with ui/vehicle-lookup.js.
        json.Examples["plate"] = Example("Nummerplade", "plate", "ED41717");
        json.Examples["vin"] = Example("Stelnummer (VIN)", "vin", "LZYTDGCW9R1015814");

        var message = new OpenApiMediaType
        {
            Schema = new OpenApiSchema
            {
                Type = "object",
                Properties = { ["message"] = new OpenApiSchema { Type = "string" } }
            }
        };
        OpenApiResponse Error(string description) => new()
        {
            Description = description,
            Content = { ["application/json"] = message }
        };
        var responses = operation.Responses;
        responses["400"] = Error("Ugyldig opslagstype eller værdi.");
        responses["400"].Content["application/problem+json"] = new OpenApiMediaType
        {
            Schema = context.SchemaGenerator.GenerateSchema(typeof(ValidationProblemDetails), context.SchemaRepository)
        };
        responses["404"] = Error("Ingen registrerede køretøjer matcher i det seneste udtræk.");
        responses["409"] = Error("Opslaget giver flere mulige resultater.");
        responses["429"] = new OpenApiResponse { Description = "Grænsen på 30 opslag i minuttet er nået." };
        responses["503"] = Error("Køretøjsopslag er midlertidigt utilgængeligt.");
    }

    private static OpenApiExample Example(string summary, string kind, string value) => new()
    {
        Summary = summary,
        Value = new OpenApiObject { ["kind"] = new OpenApiString(kind), ["value"] = new OpenApiString(value) }
    };
}
