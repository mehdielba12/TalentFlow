using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Npgsql;
using TalentFlow;

// Calendar provider contracts against mocked Google/Microsoft endpoints, the real ClamAV
// container and an isolated, temporary database.
var database = "calendar_test_" + Guid.NewGuid().ToString("N");
var connection = new NpgsqlConnectionStringBuilder
{
    Host = Environment.GetEnvironmentVariable("DB_HOST") ?? "db",
    Username = "talentflow",
    Password = Environment.GetEnvironmentVariable("DB_PASSWORD"),
    Database = "talentflow",
};
await using var admin = NpgsqlDataSource.Create(connection.ConnectionString);
await using (var command = admin.CreateCommand("create database " + database)) await command.ExecuteNonQueryAsync();
try
{
    connection.Database = database;
    await using var source = NpgsqlDataSource.Create(connection.ConnectionString);
    var db = new Store(source);
    var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["DemoPassword"] = Environment.GetEnvironmentVariable("DEMO_PASSWORD"),
        ["Calendar:Google:ClientId"] = "contract-test",
        ["Calendar:Google:ClientSecret"] = "contract-test",
        ["Calendar:Microsoft:ClientId"] = "contract-test",
        ["Calendar:Microsoft:ClientSecret"] = "contract-test",
        ["App:BaseUrl"] = "https://talentflow.example",
    }).Build();
    await db.Initialize(config, new TestEnvironment());
    var transport = new FakeProvider();
    var client = new CalendarClient(config, DataProtectionProvider.Create(new DirectoryInfo("/tmp/tf-calendar-keys")), transport);
    var checks = 0;
    void Check(string name, bool ok)
    {
        if (!ok) throw new Exception(name);
        checks++;
        Console.WriteLine("PASS: " + name);
    }
    Task<long> Count(string table, string where = "true") => db.One<long>($"select count(*) from {table} where {where}");

    foreach (var provider in CalendarClient.Providers)
    {
        var url = client.Authorize(new CalendarState(Guid.NewGuid(), Guid.NewGuid(), provider, "verifier", DateTimeOffset.UtcNow.AddMinutes(10)));
        Check(provider + " OAuth PKCE and callback", url.Contains("code_challenge_method=S256") && url.Contains(Uri.EscapeDataString(client.Callback)));
    }

    var scanner = new DocumentScanner(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Scanner:Host"] = "clamav" }).Build());
    try
    {
        await scanner.Check(System.Text.Encoding.ASCII.GetBytes(@"X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"));
        throw new Exception("EICAR accepted");
    }
    catch (DomainError e) { Check("Real ClamAV rejects harmless EICAR", e.Status == 400); }
    var unavailable = new DocumentScanner(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Scanner:Host"] = "127.0.0.1" }).Build());
    try
    {
        await unavailable.Check([1, 2, 3]);
        throw new Exception("Unavailable scanner accepted upload");
    }
    catch (DomainError e) { Check("Unavailable scanner fails closed", e.Status == 503); }

    var (user, company) = await db.One<(Guid, Guid)>("select id,company_id from users where email='manager@atlas.test'");
    var job = await db.One<Guid>("select id from jobs where company_id=@company limit 1", new { company });
    var application = await db.One<Guid>(
        "insert into applications(company_id,job_id,name,email,message,status) values(@company,@job,'Contract candidate','contract@example.test','','Interview') returning id",
        new { company, job });
    foreach (var provider in CalendarClient.Providers)
    {
        await db.Execute("insert into calendar_connections values(@user,@provider,@token)",
            new { user, provider, token = client.Tokens(user, provider).Protect("private-refresh-token") });
    }
    var interview = await db.One<Guid>("""
        insert into interviews(company_id,application_id,interviewer_id,starts_at,ends_at,location)
        values(@company,@application,@user,now()+interval '1 day',now()+interval '25 hours','Video') returning id
        """, new { company, application, user });
    async Task Drain()
    {
        for (var i = 0; i < 8; i++) await db.SyncCalendar(client);
    }

    transport.GoogleConflict = true;
    await Drain();
    Check("Both providers create events", await Count("calendar_events") == 2 && transport.Methods.Count(m => m == "POST") == 2);
    Check("Google duplicate retry updates deterministic event", transport.Methods.Contains("PUT"));
    Check("Calendar contains no internal candidate notes", transport.Payloads.All(p => !p.Contains("email") && !p.Contains("feedback")));

    await db.Execute("update interviews set location='Replanned video',version=version+1 where id=@interview", new { interview });
    await Drain();
    Check("Google PUT and Microsoft PATCH update events",
        transport.Methods.Contains("PUT") && transport.Methods.Contains("PATCH") && transport.Payloads.Any(p => p.Contains("Replanned video")));

    await db.Execute("update interviews set cancelled=true,version=version+1 where id=@interview", new { interview });
    await Drain();
    Check("Cancellation deletes both events", transport.Methods.Count(m => m == "DELETE") == 2 && await Count("calendar_events") == 0);

    transport.FailNext = true;
    await db.Execute("update interviews set cancelled=false,version=version+1 where id=@interview", new { interview });
    await Drain();
    Check("Transient provider failure is queued for retry", await Count("calendar_sync", "done_at is null and attempts=1") == 1);
    await db.Execute("update calendar_sync set next_attempt=now() where done_at is null");
    await Drain();
    Check("Retry completes after recovery", await Count("calendar_sync", "done_at is null") == 0 && await Count("calendar_events") == 2);

    await db.Execute("update memberships set active=false where user_id=@user and company_id=@company", new { user, company });
    await db.Execute("update interviews set version=version+1 where id=@interview", new { interview });
    await Drain();
    Check("Revoked staff access removes external calendar events", await Count("calendar_events") == 0);

    Console.WriteLine($"{checks} calendar and scanner checks passed (mocked calendar providers, real ClamAV, isolated database)");
}
finally
{
    NpgsqlConnection.ClearAllPools();
    await using var command = admin.CreateCommand("drop database " + database + " with (force)");
    await command.ExecuteNonQueryAsync();
}

sealed class FakeProvider : HttpMessageHandler, IHttpClientFactory
{
    public List<string> Methods = [];
    public List<string> Payloads = [];
    public bool FailNext;
    public bool GoogleConflict;

    public HttpClient CreateClient(string name) => new(this, false);

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        if (request.RequestUri!.AbsolutePath.Contains("token"))
            return new(HttpStatusCode.OK) { Content = new StringContent("{\"access_token\":\"contract-access\",\"refresh_token\":\"rotated-refresh\"}") };
        if (request.Headers.Authorization?.Parameter != "contract-access") throw new Exception("Missing bearer authorization");
        Methods.Add(request.Method.Method);
        if (request.Content is not null)
        {
            var payload = await request.Content.ReadAsStringAsync(token);
            using var json = JsonDocument.Parse(payload);
            if (!json.RootElement.TryGetProperty("start", out _)) throw new Exception("Missing event date");
            if (request.Method == HttpMethod.Patch && json.RootElement.TryGetProperty("transactionId", out _)) throw new Exception("PATCH must not modify transactionId");
            Payloads.Add(payload);
        }
        if (GoogleConflict && request.Method == HttpMethod.Post && request.RequestUri.Host.Contains("googleapis"))
        {
            GoogleConflict = false;
            return new(HttpStatusCode.Conflict);
        }
        if (FailNext)
        {
            FailNext = false;
            return new(HttpStatusCode.ServiceUnavailable);
        }
        return new(HttpStatusCode.OK) { Content = new StringContent("{\"id\":\"contract-event\"}") };
    }
}

sealed class TestEnvironment : IHostEnvironment
{
    public string EnvironmentName { get; set; } = "Development";
    public string ApplicationName { get; set; } = "CalendarChecks";
    public string ContentRootPath { get; set; } = "/repo";
    public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
}
