using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace OpgaverAPI.Attributes
{
    public class RequireSecretKeyAttribute : ActionFilterAttribute
    {
        public override void OnActionExecuting(ActionExecutingContext context)
        {
            if (!context.HttpContext.Request.Headers.TryGetValue("secret-key", out var secretKey)
                || string.IsNullOrWhiteSpace(secretKey))
            {
                context.Result = new UnauthorizedObjectResult("Secret key er påkrævet");
            }
        }
    }
}
