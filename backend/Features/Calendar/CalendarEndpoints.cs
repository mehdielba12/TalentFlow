using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;

namespace TalentFlow;

public sealed record CalendarState(Guid User, Guid Company, string Provider, string Verifier, DateTimeOffset Expires);
public sealed record ProviderRow(string Provider) : IRow;
public sealed record CalendarPendingRow(string Provider, int Attempts, string? LastError) : IRow;

/// <summary>OAuth (authorization code + PKCE) and token exchange for Google and Microsoft calendars.</summary>
public sealed class CalendarClient(IConfiguration config, IDataProtectionProvider protection, IHttpClientFactory factory)
{
    public static readonly string[] Providers = ["Google", "Microsoft"];

    public bool Configured(string provider) =>
        Providers.Contains(provider)
        && !string.IsNullOrEmpty(config[$"Calendar:{provider}:ClientId"])
        && !string.IsNullOrEmpty(config[$"Calendar:{provider}:ClientSecret"]);

    public string TokenUrl(string provider) => provider == "Google"
        ? "https://oauth2.googleapis.com/token"
        : "https://login.microsoftonline.com/common/oauth2/v2.0/token";

    public string Callback => IdentityEndpoints.BaseUrl(config).TrimEnd('/') + "/api/calendar/callback";

    /// <summary>Refresh tokens are encrypted per user and provider.</summary>
    public IDataProtector Tokens(Guid user, string provider) => protection.CreateProtector("TalentFlow.CalendarToken", user.ToString(), provider);

    public IDataProtector States => protection.CreateProtector("TalentFlow.CalendarState");

    public string Authorize(CalendarState state)
    {
        var google = state.Provider == "Google";
        var challenge = Convert.ToBase64String(SHA256.HashData(Encoding.ASCII.GetBytes(state.Verifier))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var query = new Dictionary<string, string>
        {
            ["client_id"] = config[$"Calendar:{state.Provider}:ClientId"]!,
            ["redirect_uri"] = Callback,
            ["response_type"] = "code",
            ["scope"] = google ? "https://www.googleapis.com/auth/calendar.events" : "offline_access https://graph.microsoft.com/Calendars.ReadWrite",
            ["state"] = States.Protect(JsonSerializer.Serialize(state)),
            ["code_challenge"] = challenge,
            ["code_challenge_method"] = "S256",
        };
        if (google)
        {
            query["access_type"] = "offline";
            query["prompt"] = "consent";
        }
        else query["prompt"] = "select_account";
        var endpoint = google ? "https://accounts.google.com/o/oauth2/v2/auth" : "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
        return endpoint + "?" + string.Join('&', query.Select(p => Uri.EscapeDataString(p.Key) + "=" + Uri.EscapeDataString(p.Value)));
    }

    public async Task<JsonElement> Token(string provider, Dictionary<string, string> values)
    {
        values["client_id"] = config[$"Calendar:{provider}:ClientId"]!;
        values["client_secret"] = config[$"Calendar:{provider}:ClientSecret"]!;
        var response = await factory.CreateClient("calendar").PostAsync(TokenUrl(provider), new FormUrlEncodedContent(values));
        if (!response.IsSuccessStatusCode) throw new DomainError(502, "Le fournisseur a refusé l'authentification calendrier.");
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return json.RootElement.Clone();
    }

    public HttpClient Http() => factory.CreateClient("calendar");
}

public static class CalendarEndpoints
{
    const string StateCookie = "tf-calendar-state";

    public static void MapCalendars(this WebApplication app)
    {
        var api = app.MapGroup("/api/calendar");

        api.MapGet("/status", async (CalendarClient client, Store db, ClaimsPrincipal u) => new
        {
            providers = CalendarClient.Providers.Select(p => new { provider = p, configured = client.Configured(p) }),
            connections = await db.List<ProviderRow>("select provider from calendar_connections where user_id=@user", new { user = u.UserId() }),
            pending = await db.List<CalendarPendingRow>(
                "select provider,attempts,last_error from calendar_sync where user_id=@user and done_at is null order by next_attempt limit 20",
                new { user = u.UserId() }),
        }).RequireAuthorization("staff");

        api.MapGet("/connect/{provider}", (string provider, CalendarClient client, HttpContext ctx) =>
        {
            if (!client.Configured(provider)) throw new DomainError(503, "Configurez les credentials OAuth de ce fournisseur.");
            var state = new CalendarState(ctx.User.UserId(), ctx.User.Company(), provider,
                Convert.ToHexString(RandomNumberGenerator.GetBytes(32)), DateTimeOffset.UtcNow.AddMinutes(10));
            var url = client.Authorize(state);
            // The protected state is also kept in a cookie so the callback can bind it to this browser.
            var cookie = System.Web.HttpUtility.ParseQueryString(new Uri(url).Query)["state"]!;
            ctx.Response.Cookies.Append(StateCookie, cookie, new CookieOptions
            {
                HttpOnly = true,
                Secure = ctx.Request.IsHttps,
                SameSite = SameSiteMode.Lax,
                Path = "/api/calendar",
                MaxAge = TimeSpan.FromMinutes(10),
            });
            return Results.Redirect(url);
        }).RequireAuthorization("write");

        api.MapGet("/callback", async (string? state, string? code, string? error, CalendarClient client, Store db, HttpContext ctx) =>
        {
            var expected = ctx.Request.Cookies[StateCookie];
            ctx.Response.Cookies.Delete(StateCookie, new CookieOptions { Path = "/api/calendar" });
            if (string.IsNullOrEmpty(state) || string.IsNullOrEmpty(expected)
                || !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(state), Encoding.UTF8.GetBytes(expected)))
                throw new DomainError(400, "Session OAuth invalide.");
            CalendarState data;
            try { data = JsonSerializer.Deserialize<CalendarState>(client.States.Unprotect(state))!; }
            catch { throw new DomainError(400, "Session OAuth invalide."); }
            if (data.Expires < DateTimeOffset.UtcNow || string.IsNullOrEmpty(code) || !string.IsNullOrEmpty(error))
                throw new DomainError(400, "Connexion refusée ou expirée.");
            if (!await db.Exists(
                    "select 1 from company_users where id=@User and company_id=@Company and active and role in ('Manager','Recruiter')",
                    new { data.User, data.Company }))
                throw new DomainError(403, "Accès révoqué.");

            var token = await client.Token(data.Provider, new()
            {
                ["grant_type"] = "authorization_code",
                ["code"] = code,
                ["redirect_uri"] = client.Callback,
                ["code_verifier"] = data.Verifier,
            });
            if (!token.TryGetProperty("refresh_token", out var refresh))
                throw new DomainError(400, "Le fournisseur n'a pas autorisé l'accès hors ligne. Reconnectez-vous avec consentement.");
            await db.Execute("""
                insert into calendar_connections(user_id,provider,refresh_token) values(@User,@Provider,@token)
                on conflict(user_id,provider) do update set refresh_token=excluded.refresh_token
                """, new { data.User, data.Provider, token = client.Tokens(data.User, data.Provider).Protect(refresh.GetString()!) });
            await db.Execute(
                "insert into calendar_sync(interview_id,user_id,provider) select id,@User,@Provider from interviews where interviewer_id=@User and ends_at>now()",
                new { data.User, data.Provider });
            return Results.Redirect("/integrations?connected=true");
        });

        api.MapDelete("/{provider}", async (string provider, Store db, ClaimsPrincipal u) =>
        {
            var user = u.UserId();
            await db.DisconnectCalendar(user, provider);
            return Results.NoContent();
        }).RequireAuthorization("write");

        api.MapPost("/retry", async (Store db, ClaimsPrincipal u) =>
        {
            await db.Execute(
                "update calendar_sync set attempts=0,next_attempt=now(),last_error=null where user_id=@user and done_at is null",
                new { user = u.UserId() });
            return Results.NoContent();
        }).RequireAuthorization("write");
    }
}
