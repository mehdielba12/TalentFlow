using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;
using TalentFlow;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class FinalizationTests(DatabaseFixture db)
{
    [Fact]
    public async Task Upload_rate_is_checked_before_parsing_or_scanning_and_is_private_per_account()
    {
        var email = $"upload-limit-{Guid.NewGuid():N}@example.test";
        await db.Store.Execute("insert into users(email,name,role,password_hash) values(@email,'Limits','Candidate',@hash)",
            new { email, hash = new Microsoft.AspNetCore.Identity.PasswordHasher<string>().HashPassword(email, DatabaseFixture.DemoPassword) });
        await using var factory = new ApiFactory(db);
        var client = factory.CreateClient(); client.DefaultRequestHeaders.Add("X-TalentFlow","web");
        Assert.Equal(HttpStatusCode.OK,(await client.PostAsJsonAsync("/api/auth/login",new {email,password=DatabaseFixture.DemoPassword})).StatusCode);
        var usage=await client.GetAsync("/api/candidate/documents/usage");
        Assert.Equal(HttpStatusCode.OK,usage.StatusCode);
        for(var i=0;i<20;i++) Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/candidate/documents",new {})).StatusCode);
        var blocked=await client.PostAsJsonAsync("/api/candidate/documents",new {});
        Assert.Equal(HttpStatusCode.TooManyRequests,blocked.StatusCode);
        Assert.NotNull(blocked.Headers.RetryAfter);
        Assert.Equal(0,await db.Store.One<long>("select count(*) from documents where owner_id=(select id from users where email=@email)",new {email}));
    }
    [Fact]
    public async Task Concurrent_document_uploads_respect_count_and_bytes_and_a_deleted_account_cannot_upload()
    {
        var owner = await db.Store.One<Guid>("insert into users(email,name,role,password_hash) values(@email,'Quota','Candidate',@hash) returning id", new { email = $"quota-{Guid.NewGuid():N}@example.test", hash = Store.DummyHash });
        for (var i = 0; i < 24; i++) await db.Store.SaveDocument(owner, new([1], "cv.pdf"), "CV");
        async Task<bool> Save()
        {
            try { await db.Store.SaveDocument(owner, new([2], "cv.pdf"), "CV"); return true; }
            catch (DomainError e) when (e.Status == 429) { return false; }
        }
        var results = await Task.WhenAll(Save(), Save());
        Assert.Single(results, x => x);
        Assert.Equal(25, await db.Store.One<long>("select count(*) from documents where owner_id=@owner", new { owner }));
        await db.Store.Execute("delete from documents where owner_id=@owner", new { owner });
        for (var i = 0; i < 10; i++) await db.Store.SaveDocument(owner, new(new byte[PdfUpload.MaxBytes], "cv.pdf"), "CV");
        Assert.Equal(429, (await Assert.ThrowsAsync<DomainError>(() => db.Store.SaveDocument(owner, new([1], "cv.pdf"), "CV"))).Status);
        await db.Store.Execute("update users set active=false where id=@owner", new { owner });
        Assert.Equal(403, (await Assert.ThrowsAsync<DomainError>(() => db.Store.SaveDocument(owner, new([1], "cv.pdf"), "CV"))).Status);
    }

    [Fact]
    public async Task Purge_preserves_encrypted_calendar_cleanup_and_retries_without_the_dossier_or_connection()
    {
        var (company, manager) = await db.Company("atlas");
        var application = await db.Application(company, "Rejected");
        var transport = new DeletionProvider();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?> {
            ["Calendar:Google:ClientId"]="test", ["Calendar:Google:ClientSecret"]="test",
            ["Calendar:Microsoft:ClientId"]="test", ["Calendar:Microsoft:ClientSecret"]="test"
        }).Build();
        var client = new CalendarClient(config, new EphemeralDataProtectionProvider(), transport);
        var interview = await db.Store.One<Guid>("""
            insert into interviews(company_id,application_id,interviewer_id,starts_at,ends_at,location,cancelled)
            values(@company,@application,@manager,now()-interval '500 days',now()-interval '499 days','','true') returning id
            """, new { company, application, manager });
        foreach (var provider in CalendarClient.Providers)
        {
            await db.Store.Execute("insert into calendar_connections(user_id,provider,refresh_token) values(@manager,@provider,@encrypted) on conflict(user_id,provider) do update set refresh_token=excluded.refresh_token",
                new { manager, provider, encrypted = client.Tokens(manager, provider).Protect("cleanup-only-secret") });
            await db.Store.Execute("insert into calendar_events(interview_id,provider,event_id,synced_version,user_id) values(@interview,@provider,@eventId,1,@manager)",
                new { interview, provider, manager, eventId = Guid.NewGuid().ToString("N") });
        }
        await db.Store.Execute("update applications set closed_at=now()-interval '400 days' where id=@application", new { application });
        await db.Store.PurgeCompany(company);
        Assert.False(await db.Store.Exists("select 1 from applications where id=@application", new { application }));
        var ids = await db.Store.List<Guid>("select id from calendar_deletions where user_id=@manager and refresh_token is not null and done_at is null", new { manager });
        Assert.Equal(2, ids.Count);
        await db.Store.Execute("delete from calendar_connections where user_id=@manager", new { manager });
        transport.FailNext = true;
        await db.Store.SyncCalendarDeletion(client);
        Assert.Equal(1, await db.Store.One<long>("select count(*) from calendar_deletions where id=any(@ids) and attempts=1 and done_at is null", new { ids = ids.ToArray() }));
        await db.Store.Execute("update calendar_deletions set next_attempt=now() where id=any(@ids)", new { ids = ids.ToArray() });
        await Task.WhenAll(db.Store.SyncCalendarDeletion(client), db.Store.SyncCalendarDeletion(client));
        await db.Store.SyncCalendarDeletion(client);
        Assert.Equal(2, await db.Store.One<long>("select count(*) from calendar_deletions where id=any(@ids) and done_at is not null and refresh_token is null", new { ids = ids.ToArray() }));
        var sent = transport.Deletes;
        await db.Store.SyncCalendarDeletion(client);
        Assert.Equal(sent, transport.Deletes);
    }

    sealed class DeletionProvider : HttpMessageHandler, IHttpClientFactory
    {
        public bool FailNext; public int Deletes;
        public HttpClient CreateClient(string name) => new(this, false);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            if (request.RequestUri!.AbsolutePath.Contains("token")) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"access_token\":\"test\",\"refresh_token\":\"rotated\"}") });
            Assert.Equal(HttpMethod.Delete, request.Method);
            Assert.Null(request.Content);
            Deletes++;
            if (FailNext) { FailNext = false; return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)); }
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
        }
    }
}
