using System.Security.Claims;

namespace TalentFlow;

public static class ClaimsExtensions
{
    /// <summary>The company of the current staff session; never taken from the request.</summary>
    public static Guid Company(this ClaimsPrincipal user) =>
        Guid.TryParse(user.FindFirstValue("company"), out var company)
            ? company
            : throw new DomainError(403, "Vous ne disposez pas des droits nécessaires.");

    public static Guid? CompanyOrNull(this ClaimsPrincipal user) =>
        Guid.TryParse(user.FindFirstValue("company"), out var company) ? company : null;

    public static Guid UserId(this ClaimsPrincipal user) => Guid.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);
}
