using System.Security.Cryptography;
using System.Text;

namespace TalentFlow;

/// <summary>
/// Slows password guessing on one account regardless of the caller's IP: after
/// <see cref="MaxFailures"/> failed logins the address is refused until the window ends.
/// Keys contain a hash of the address, never the address itself.
/// </summary>
public sealed class LoginThrottle(ICounterStore counters)
{
    public const int MaxFailures = 5;
    public static readonly TimeSpan Window = TimeSpan.FromMinutes(15);

    static string Key(string email) => "login:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(email)));

    public async Task<bool> IsBlocked(string email) => await counters.Get(Key(email)) >= MaxFailures;

    public Task Failed(string email) => counters.Increment(Key(email), Window);

    public Task Succeeded(string email) => counters.Reset(Key(email));
}

/// <summary>
/// Account emails anyone can request for an address (activation, password reset): a few per hour, so the
/// public forms cannot flood a mailbox. Callers answer the same way when the limit is reached.
/// </summary>
public sealed class MailRequestLimit(ICounterStore counters)
{
    public const int PerHour = 5;

    public async Task<bool> Allow(string? address)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Store.NormalizeEmail(address))));
        return await counters.Increment("mail:" + hash, TimeSpan.FromHours(1)) <= PerHour;
    }
}

/// <summary>Per-IP limit of the anonymous endpoints (login, registration, tokens): 60 per minute.</summary>
public sealed class PublicRateLimit(ICounterStore counters) : IEndpointFilter
{
    public const int Limit = 60;
    static readonly TimeSpan Window = TimeSpan.FromMinutes(1);

    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var ip = context.HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        if (await counters.Increment("rate:public:" + ip, Window) > Limit)
        {
            context.HttpContext.Response.Headers.RetryAfter = "60";
            return Results.Problem("Trop de demandes. Réessayez dans une minute.", statusCode: 429);
        }
        return await next(context);
    }
}

public static class PublicRateLimitExtensions
{
    public static RouteHandlerBuilder RequirePublicRateLimit(this RouteHandlerBuilder builder) =>
        builder.AddEndpointFilter<PublicRateLimit>();
}
