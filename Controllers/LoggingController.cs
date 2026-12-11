using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using OpgaverAPI.Services;

namespace OpgaverAPI.Controllers;

/// <summary>Grafer og udvalgte tidslinjer fra API-opgavers C#-tjenester.</summary>
[ApiController]
[Route("api/v1/logging")]
[Authorize(AuthenticationSchemes = "Mercantec")]
[EnableRateLimiting("LoggingDashboard")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[ProducesResponseType(StatusCodes.Status401Unauthorized)]
[ProducesResponseType(StatusCodes.Status429TooManyRequests)]
[ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
public sealed class LoggingController(LoggingDashboard dashboard) : ControllerBase
{
    /// <summary>Kald, HTTP-status, 95-percentilen for svartid og billedsynkronisering over 1, 7, 30 eller 90 dage.</summary>
    [HttpGet("overview")]
    public Task<ActionResult<LoggingOverview>> Overview(CancellationToken ct, [FromQuery] int days = 1,
        [FromQuery] string? service = null, [FromQuery] string? method = null, [FromQuery] string? route = null)
    {
        if (days is not (1 or 7 or 30 or 90) || (service != null && !LoggingDashboard.IsService(service))
            || (method != null && !LoggingDashboard.IsMethod(method))
            || (route != null && !dashboard.IsKnownRoute(route)))
            return Task.FromResult<ActionResult<LoggingOverview>>(BadRequest(new { message = "Ukendt periode, tjeneste, metode eller ruteskabelon." }));
        return Read(() => dashboard.OverviewAsync(days, service, method, route, ct), ct);
    }

    /// <summary>Senest afsluttede API-kald eller billedsynkroniseringer med en gemt tidslinje.</summary>
    [HttpGet("timelines")]
    public Task<ActionResult<TimelineList>> Timelines(CancellationToken ct, [FromQuery] string? kind = null,
        [FromQuery] string? example = null, [FromQuery] int limit = 30)
    {
        if (kind is not (null or "http" or "job") || limit is < 1 or > 100
            || example is not (null or "country" or "vehicle") || (kind == "job" && example != null))
            return Task.FromResult<ActionResult<TimelineList>>(BadRequest(new { message = "Ukendt type, eksempel eller grænse." }));
        return Read(() => dashboard.TimelinesAsync(example != null ? "http" : kind, example, limit, ct), ct);
    }

    /// <summary>Strukturerede undervisningshændelser fra en enkelt tidslinje inden for de seneste 30 dage.</summary>
    [HttpGet("timelines/{id}")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public Task<ActionResult<TimelineDetail>> Timeline(string id, CancellationToken ct)
    {
        if (!LoggingDashboard.IsId(id))
            return Task.FromResult<ActionResult<TimelineDetail>>(BadRequest(new { message = "Ugyldigt tidslinje-id." }));
        return Read(() => dashboard.TimelineAsync(id, ct), ct);
    }

    private async Task<ActionResult<T>> Read<T>(Func<Task<T>> read, CancellationToken ct) where T : class
    {
        try
        {
            return await read();
        }
        catch (KeyNotFoundException)
        {
            return NotFound(new { message = "Tidslinjen findes ikke i de seneste 30 dages data." });
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidDataException
            || ex is OperationCanceledException && !ct.IsCancellationRequested)
        {
            return StatusCode(503, new { message = "Telemetrilageret er midlertidigt utilgængeligt." });
        }
    }
}
