using System.Diagnostics;
using System.Security.Claims;
using System.Text.Json.Serialization.Metadata;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Npgsql;
using StackExchange.Redis;
using TalentFlow;

var builder = WebApplication.CreateBuilder(args);

if (!builder.Environment.IsDevelopment())
{
    // One JSON object per line, with the request id/trace id scope, for log collectors.
    builder.Logging.ClearProviders().AddJsonConsole(o =>
    {
        o.IncludeScopes = true;
        o.UseUtcTimestamp = true;
    });
}

builder.Services.AddSingleton(NpgsqlDataSource.Create(
    builder.Configuration.GetConnectionString("Database") ?? throw new InvalidOperationException("Database connection is required.")));
builder.Services.AddSingleton<Store>();
builder.Services.AddSignalR();
builder.Services.AddSingleton<LiveConnections>();
builder.Services.AddSingleton<LivePublisher>();
builder.Services.AddSingleton<RequestMetrics>();
builder.Services.AddSingleton<LoginThrottle>();
builder.Services.AddSingleton<MailRequestLimit>();
builder.Services.AddSingleton<MemoryCounterStore>();
if (builder.Configuration["Redis:Configuration"] is { Length: > 0 } redis)
{
    // abortConnect=false: start even if Redis is down; counters then fall back to memory.
    var options = ConfigurationOptions.Parse(redis);
    options.AbortOnConnectFail = false;
    builder.Services.AddSingleton<IConnectionMultiplexer>(_ => ConnectionMultiplexer.Connect(options));
    builder.Services.AddSingleton<ICounterStore, RedisCounterStore>();
}
else builder.Services.AddSingleton<ICounterStore>(services => services.GetRequiredService<MemoryCounterStore>());
if (builder.Configuration["Storage:Provider"] == "S3")
{
    builder.Services.AddSingleton<S3Storage>();
    builder.Services.AddSingleton<IDocumentStorage>(services => services.GetRequiredService<S3Storage>());
}
else builder.Services.AddSingleton<IDocumentStorage, DatabaseStorage>();
builder.Services.AddSingleton<DocumentScanner>();
builder.Services.AddHttpClient("calendar", client => client.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddSingleton<CalendarClient>();
builder.Services.AddSingleton<MailDispatcher>();
builder.Services.AddHostedService<MailWorker>();
builder.Services.AddHostedService<RetentionWorker>();
builder.Services.AddHostedService<CalendarWorker>();
builder.Services.AddHostedService<JourneyAutomationWorker>();
builder.Services.AddHostedService<StorageWorker>();
builder.Services.AddHostedService<DemoWorker>();
builder.Services.AddDataProtection().PersistKeysToFileSystem(new DirectoryInfo(builder.Configuration["DataProtection:KeysPath"] ?? "/keys"));
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.TypeInfoResolver =
    (o.SerializerOptions.TypeInfoResolver ?? new DefaultJsonTypeInfoResolver()).WithAddedModifier(RowJson.SnakeCaseRows));
builder.Services.AddOpenApi();

builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.ForwardLimit = 2;
    // Only Nginx/Caddy on the private Docker network may set the client address.
    o.KnownIPNetworks.Clear();
    o.KnownProxies.Clear();
    foreach (var network in new[] { "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fc00::/7" })
        o.KnownIPNetworks.Add(System.Net.IPNetwork.Parse(network));
});

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.Cookie.Name = "talentflow-session";
    o.Cookie.HttpOnly = true;
    o.Cookie.SameSite = SameSiteMode.Strict;
    o.Cookie.SecurePolicy = builder.Environment.IsDevelopment() ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
    o.ExpireTimeSpan = TimeSpan.FromHours(8);
    o.Events.OnRedirectToLogin = c => { c.Response.StatusCode = 401; return Task.CompletedTask; };
    o.Events.OnRedirectToAccessDenied = c => { c.Response.StatusCode = 403; return Task.CompletedTask; };
    // Sessions end as soon as the account is disabled, its role changes or its password is reset.
    o.Events.OnValidatePrincipal = async c =>
    {
        var principal = c.Principal!;
        if (!Guid.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var id)) { c.RejectPrincipal(); return; }
        var db = c.HttpContext.RequestServices.GetRequiredService<Store>();
        var company = principal.CompanyOrNull();
        var account = company is null
            ? await db.Find<SessionState>("select role,active,session_version from users where id=@id and role='Candidate'", new { id })
            : await db.Find<SessionState>("select role,active,session_version from company_users where id=@id and company_id=@company", new { id, company });
        if (account is null || !account.Active
            || account.SessionVersion.ToString() != principal.FindFirstValue("version")
            || account.Role != principal.FindFirstValue(ClaimTypes.Role))
        {
            c.RejectPrincipal();
            await c.HttpContext.SignOutAsync();
        }
    };
});
builder.Services.AddAuthorization(o =>
{
    o.AddPolicy("staff", p => p.RequireRole("Manager", "Recruiter", "Viewer"));
    o.AddPolicy("write", p => p.RequireRole("Manager", "Recruiter"));
    o.AddPolicy("manager", p => p.RequireRole("Manager"));
    o.AddPolicy("candidate", p => p.RequireRole("Candidate"));
});
builder.Services.AddProblemDetails();
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 6 * 1024 * 1024);

var app = builder.Build();

if (!app.Environment.IsDevelopment() && app.Configuration["AllowedHosts"] is null or "*")
    app.Logger.LogWarning("AllowedHosts accepts any host. Set AllowedHosts to the public domain in production.");

app.UseForwardedHeaders();
app.Use(async (ctx, next) =>
{
    var aliases = new Dictionary<string, string>
    {
        ["/api/jobs"] = "/api/lists/jobs", ["/api/applications"] = "/api/lists/applications",
        ["/api/interviews"] = "/api/lists/interviews", ["/api/users"] = "/api/selectors/interviewers",
        ["/api/candidate/applications"] = "/api/candidate/lists/applications",
        ["/api/candidate/interviews"] = "/api/candidate/lists/interviews",
        ["/api/candidate/documents"] = "/api/candidate/lists/documents",
    };
    if (ctx.Request.Method == "GET" && aliases.TryGetValue(ctx.Request.Path, out var successor))
    {
        ctx.Response.Headers["Deprecation"] = "true";
        ctx.Response.Headers["Link"] = $"<{successor}>; rel=\"successor-version\"";
    }
    await next();
});
app.Use(async (ctx, next) =>
{
    // Correlation id returned to the client; the same id appears in logs and problem details.
    ctx.Response.Headers["X-Request-Id"] = Activity.Current?.TraceId.ToString() ?? ctx.TraceIdentifier;
    var watch = Stopwatch.StartNew();
    try { await next(); }
    finally
    {
        if (ctx.Request.Path != "/metrics")
        {
            var route = (ctx.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? "unmatched";
            ctx.RequestServices.GetRequiredService<RequestMetrics>().Add(ctx.Request.Method, route, ctx.Response.StatusCode, watch.Elapsed);
        }
    }
});
app.UseExceptionHandler();
app.Use(async (context, next) =>
{
    try
    {
        // Browsers cannot add this header cross-site without CORS, which the API never grants.
        if (context.Request.Method is "POST" or "PUT" or "PATCH" or "DELETE" && context.Request.Headers["X-TalentFlow"] != "web")
        {
            await Results.Problem("Requête non autorisée.", statusCode: 403).ExecuteAsync(context);
            return;
        }
        await next();
    }
    catch (DomainError e)
    {
        await Results.Problem(e.Message, statusCode: e.Status).ExecuteAsync(context);
    }
    catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.ExclusionViolation)
    {
        var message = e.SqlState == PostgresErrorCodes.ExclusionViolation
            ? "Cet interviewer a déjà un entretien sur ce créneau."
            : "Ce dossier existe déjà.";
        await Results.Problem(message, statusCode: 409).ExecuteAsync(context);
    }
});
app.UseAuthentication();
app.UseAuthorization();
app.UseDemoReadOnly();
app.Use(async (ctx, next) =>
{
    await next();
    if (ctx.Response.StatusCode is >= 200 and < 300 && ctx.Request.Method is "POST" or "PUT" or "PATCH" or "DELETE"
        && ctx.User.CompanyOrNull() is Guid company && ctx.User.IsInRole("Candidate") == false)
    {
        var kind = ctx.Request.Path.StartsWithSegments("/api/applications") ? "applications"
            : ctx.Request.Path.StartsWithSegments("/api/interviews") ? "interviews"
            : ctx.Request.Path.StartsWithSegments("/api/jobs") ? "jobs" : null;
        if (kind is not null)
        {
            // Publication failure must never turn an already-committed mutation into a 500.
            try { await ctx.RequestServices.GetRequiredService<LivePublisher>().Publish(company, kind); }
            catch (Exception e) { app.Logger.LogWarning(e, "Live update publication failed"); }
        }
    }
});

await app.Services.GetRequiredService<Store>().Initialize(app.Configuration, app.Environment);
if (app.Services.GetRequiredService<IDocumentStorage>() is S3Storage bucket) await bucket.EnsureBucket();

if (app.Environment.IsDevelopment()) app.MapOpenApi("/api/openapi/{documentName}.json");
app.MapGet("/api/health", async (Store db) =>
{
    await db.Execute("select 1");
    return Results.Ok(new { status = "ready" });
});
app.MapIdentity();
app.MapDemo();
app.MapHub<LiveHub>("/api/live").RequireAuthorization("staff");
app.MapRecruitment();
app.MapLists();
app.MapCandidateDocuments();
app.MapCandidateLists();
app.MapDocumentManagement();
app.MapCandidateJournal();
app.MapDecisionRoom();
app.MapCandidateJourney();
app.MapJourneyAutomation();
app.MapTalentPassport();
app.MapInterviewChanges();
app.MapAvailability();
app.MapCalendars();
app.MapCalendarDeletions();
app.MapNotificationAdmin();
app.MapNotificationCenter();
app.MapWorkspace();
app.MapPrivacy();
app.MapReports();
app.MapOperations();
app.Run();

sealed record SessionState(string Role, bool Active, int SessionVersion);

public partial class Program { }
