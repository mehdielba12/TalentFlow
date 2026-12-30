using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class DemoAndReliabilityTests(DatabaseFixture db)
{
    [Fact]
    public async Task Rejecting_a_candidate_cancels_only_future_interviews()
    {
        var (company, manager) = await db.Company("atlas");
        var application = await db.Application(company, "Interview");
        const string insert = """
            insert into interviews(company_id,application_id,interviewer_id,starts_at,ends_at,location)
            values(@company,@application,@manager,now()+@offset*interval '1 hour',now()+@offset*interval '1 hour'+interval '10 minutes','Visio') returning id
            """;
        var past = await db.Store.One<Guid>(insert, new { company, application, manager, offset = -7001 });
        var future = await db.Store.One<Guid>(insert, new { company, application, manager, offset = 7001 });
        await db.Store.ChangeStatus(application, company, manager, new("Rejected", 1, ""));
        Assert.False(await db.Store.One<bool>("select cancelled from interviews where id=@past", new { past }));
        Assert.True(await db.Store.One<bool>("select cancelled from interviews where id=@future", new { future }));
    }

    [Fact]
    public async Task Undeliverable_message_is_counted_and_does_not_block_the_queue()
    {
        var id = await db.Store.One<Guid>("""
            insert into mail_outbox(recipient,subject,body,created_at) values('not an address','Test','Test','2000-01-01') returning id
            """);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Mail:Host"] = "127.0.0.1", ["Mail:Port"] = "1" }).Build();
        Assert.Equal(1, await new MailDispatcher(db.Source, config, NullLogger<MailDispatcher>.Instance).Dispatch(CancellationToken.None));
        Assert.True(await db.Store.Exists("select 1 from mail_outbox where id=@id and attempts=1 and next_attempt>now() and sent_at is null", new { id }));
        await db.Store.Execute("delete from mail_outbox where id=@id", new { id });
    }

    [Fact]
    public async Task Public_demo_is_read_only_refuses_real_applications_and_stays_current()
    {
        var database = "talentflow_demo_" + Guid.NewGuid().ToString("N");
        await db.Store.Execute($"create database {database}");
        try
        {
            var connection = new NpgsqlConnectionStringBuilder(db.ConnectionString) { Database = database }.ConnectionString;
            await using var factory = new DemoFactory(connection, true);
            var client = Client(factory);
            Assert.True((await client.GetFromJsonAsync<JsonElement>("/api/demo")).GetProperty("enabled").GetBoolean());
            Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("/api/demo/session", null)).StatusCode);
            var me = await client.GetFromJsonAsync<JsonElement>("/api/auth/me");
            Assert.Equal("Viewer", me.GetProperty("role").GetString());
            Assert.Equal(15, (await client.GetFromJsonAsync<JsonElement>("/api/lists/applications")).GetProperty("total").GetInt32());
            Assert.True((await client.GetFromJsonAsync<JsonElement>("/api/dashboard")).GetProperty("upcoming").GetInt32() >= 3);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/jobs", new { title = "x", location = "x", description = "x" })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/admin/users")).StatusCode);
            // Shared by every visitor: not even the preferences of the account can change.
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PutAsJsonAsync("/api/notifications/preferences", new { emailUpdates = false, emailInterviews = false })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync("/api/notifications/read-all", null)).StatusCode);

            await using var source = NpgsqlDataSource.Create(connection);
            var store = new Store(source);
            var candidate = await store.One<Guid>("insert into users(email,name,role,password_hash) values('real@example.test','Real','Candidate','x') returning id");
            var cv = await store.SaveDocument(candidate, new([1], "cv.pdf"), "CV");
            var job = await store.One<Guid>("select j.id from jobs j join companies c on c.id=j.company_id where c.slug=@Slug and j.state='Published' limit 1", new { DemoMode.Slug });
            Assert.Equal(403, (await Assert.ThrowsAsync<DomainError>(() => store.ApplyAsCandidate(job, candidate, new("", cv.Id)))).Status);
            await store.RequestReset(DemoMode.VisitorEmail, "https://example.test");
            Assert.False(await store.Exists("select 1 from mail_outbox"));

            await store.SeedPublicDemo(); // a restart never duplicates the data
            Assert.Equal(15, await store.One<long>("select count(*) from applications"));
            await store.Execute("update applications set created_at=created_at-interval '10 days'");
            await store.Execute("update interviews set starts_at=starts_at-interval '10 days',ends_at=ends_at-interval '10 days'");
            Assert.Equal(10, await store.RefreshPublicDemo());
            Assert.Equal(0, await store.RefreshPublicDemo());
            Assert.True(await store.One<long>("select count(*) from interviews where starts_at>now()") >= 3);
            // The showcase holds one concluded panel, citing a shared project, and one that stays sealed.
            var company = await store.One<Guid>("select id from companies where slug=@Slug", new { DemoMode.Slug });
            async Task<DecisionRoomView> Room(string name) => (await store.ReadDecisionRoom(
                await store.One<Guid>("select id from applications where name=@name and company_id=@company", new { name, company }), company, Guid.NewGuid()))!;
            var concluded = await Room("Nour Idrissi");
            Assert.Equal("Advance", concluded.Conclusion);
            Assert.Equal(2, concluded.Reviews.Count);
            var cited = concluded.Reviews.SelectMany(r => r.Scores).First(s => s.Source is not null).Source!;
            Assert.True(await store.Exists("select 1 from passport_snapshots where id=@SnapshotId", new { cited.SnapshotId }));
            var sealedRoom = await Room("Youssef Alaoui");
            Assert.False(sealedRoom.Revealed);
            Assert.Empty(sealedRoom.Reviews);
            Assert.False(await store.Exists("select 1 from applications where created_at>now()"));
        }
        finally
        {
            NpgsqlConnection.ClearAllPools();
            await db.Store.Execute($"drop database {database} with (force)");
        }
    }

    [Fact]
    public async Task Inviting_someone_keeps_the_invitation_of_another_company()
    {
        var (atlas, atlasManager) = await db.Company("atlas");
        var (nova, novaManager) = await db.Company("nova");
        var email = $"colleague-{Guid.NewGuid():N}@example.test";
        const string pending = "select count(*) from identity_tokens where email=@email and company_id=@company and purpose='Invite' and used_at is null";
        await db.Store.Invite(atlas, atlasManager, new("Collègue", email, "Viewer"), "https://example.test");
        await db.Store.Invite(nova, novaManager, new("Collègue", email, "Viewer"), "https://example.test");
        Assert.Equal(1, await db.Store.One<long>(pending, new { email, company = atlas }));
        // A second invitation from the same company still replaces its first one.
        await db.Store.Invite(nova, novaManager, new("Collègue", email, "Recruiter"), "https://example.test");
        Assert.Equal(1, await db.Store.One<long>(pending, new { email, company = nova }));
    }

    [Theory]
    [InlineData("Gagnez un prix sur https://evil.test")]
    [InlineData("Visitez evil.com")]
    [InlineData("Bonjour\nNouveau message")]
    [InlineData("contact@evil.test")]
    public void Account_emails_cannot_carry_a_link_through_the_name(string name) =>
        Assert.Equal(400, Assert.Throws<DomainError>(() => Store.CheckName(name)).Status);

    [Theory]
    [InlineData("J. Martin")]
    [InlineData("J.Martin")]
    [InlineData("Salma El-Amrani")]
    public void Ordinary_names_are_accepted(string name) => Assert.Equal(name, Store.CheckName(name));

    [Fact]
    public async Task Public_forms_cannot_flood_a_mailbox()
    {
        using var counters = new MemoryCounterStore();
        var limit = new MailRequestLimit(counters);
        for (var i = 0; i < MailRequestLimit.PerHour; i++) Assert.True(await limit.Allow("Victim@example.test"));
        Assert.False(await limit.Allow(" victim@example.test"));
        Assert.True(await limit.Allow("other@example.test"));
    }

    [Fact]
    public async Task Demo_session_does_not_exist_unless_enabled()
    {
        await using var factory = new ApiFactory(db);
        var client = Client(factory);
        Assert.False((await client.GetFromJsonAsync<JsonElement>("/api/demo")).GetProperty("enabled").GetBoolean());
        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync("/api/demo/session", null)).StatusCode);
    }

    static HttpClient Client(WebApplicationFactory<Program> factory)
    {
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost"), HandleCookies = true });
        client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
        return client;
    }

    sealed class DemoFactory(string connection, bool enabled) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("ConnectionStrings:Database", connection);
            builder.UseSetting("Demo:Enabled", enabled ? "true" : "false");
            builder.UseSetting("Bootstrap:Email", "manager@entreprise.test");
            builder.UseSetting("Bootstrap:Password", DatabaseFixture.DemoPassword);
            builder.UseSetting("DataProtection:KeysPath", Path.Combine(Path.GetTempPath(), "talentflow-test-keys"));
            builder.UseSetting("Mail:Host", "127.0.0.1");
        }
    }
}
