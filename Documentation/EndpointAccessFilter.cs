using Microsoft.AspNetCore.Authorization;
using Microsoft.OpenApi.Any;
using Microsoft.OpenApi.Models;
using OpgaverAPI.Attributes;
using Swashbuckle.AspNetCore.SwaggerGen;

namespace OpgaverAPI.Documentation;

/// <summary>Reflect the access checks on each controller action in the public OpenAPI contract.</summary>
public sealed class EndpointAccessFilter : IOperationFilter
{
    public void Apply(OpenApiOperation operation, OperationFilterContext context)
    {
        var attributes = context.MethodInfo.GetCustomAttributes(inherit: true)
            .Concat(context.MethodInfo.DeclaringType?.GetCustomAttributes(inherit: true) ?? [])
            .ToArray();
        var requirement = new OpenApiSecurityRequirement();
        var roles = new OpenApiArray();
        var allowAnonymous = attributes.OfType<IAllowAnonymous>().Any();

        foreach (var attribute in attributes)
        {
            string? scheme = attribute switch
            {
                RequireApiKeyAttribute => "ApiKey",
                RequireSecretKeyAttribute => "QuizKey",
                RequireSeedKeyAttribute => "SeedKey",
                AuthorizeAttribute auth when !allowAnonymous => auth.AuthenticationSchemes ?? "Bearer",
                _ => null
            };
            if (scheme is null) continue;

            var reference = new OpenApiReference { Id = scheme, Type = ReferenceType.SecurityScheme };
            requirement[new OpenApiSecurityScheme { Reference = reference }] = Array.Empty<string>();

            if (attribute is AuthorizeAttribute { Roles: { } requiredRoles })
                foreach (var role in requiredRoles.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
                    roles.Add(new OpenApiString(role));
        }

        if (requirement.Count == 0) return;
        operation.Security = [requirement];
        operation.Responses.TryAdd("401", new OpenApiResponse { Description = "Adgangsoplysninger mangler eller blev afvist." });
        if (roles.Count > 0)
        {
            operation.Extensions["x-required-roles"] = roles;
            operation.Responses.TryAdd("403", new OpenApiResponse { Description = "Den indloggede bruger mangler den krævede rolle." });
        }
    }
}
