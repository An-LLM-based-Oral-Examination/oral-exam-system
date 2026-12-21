using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using OralExamination.Application.Common.Auth;

namespace API.Controllers.v1;

/// <summary>Restrict official attempts to the signed kiosk session, independently of the version header.</summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class DesktopExamAttribute : Attribute, IAuthorizationFilter
{
    public void OnAuthorization(AuthorizationFilterContext context)
    {
        var user = context.HttpContext.User;
        if (user.Identity?.IsAuthenticated == true && !user.HasClaim(AuthTokenDefaults.DesktopClaim, "true"))
            context.Result = new ForbidResult();
    }
}
