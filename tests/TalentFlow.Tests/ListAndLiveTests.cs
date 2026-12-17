using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class ListAndLiveTests(DatabaseFixture db)
{
    [Fact]
    public async Task Board_is_limited_per_stage_and_cannot_read_other_company_data()
    {
        var (company, _) = await db.Company("atlas");
        var (other, _) = await db.Company("nova");
        var email = $"list-{Guid.NewGuid():N}@example.test";
        for (var i = 0; i < 12; i++) await db.Application(company, email: email);
        await db.Application(other, email: email);
        await using var factory = new ApiFactory(db);
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/auth/login", new { email = "recruiter@atlas.test", password = DatabaseFixture.DemoPassword })).StatusCode);
        var board = await client.GetFromJsonAsync<JsonElement>("/api/applications/board?stage=Received&q=" + email);
        Assert.Equal(12, board[0].GetProperty("total").GetInt32());
        Assert.Equal(10, board[0].GetProperty("items").GetArrayLength());
        var next = await client.GetFromJsonAsync<JsonElement>("/api/applications/board?stage=Received&page=2&q=" + email);
        Assert.Equal(2, next[0].GetProperty("items").GetArrayLength());
        var legacy = await client.GetFromJsonAsync<JsonElement>("/api/applications/page?q=" + email);
        var current = await client.GetFromJsonAsync<JsonElement>("/api/lists/applications?q=" + email);
        Assert.Equal(current.GetRawText(), legacy.GetRawText());
        var selectors = await client.GetFromJsonAsync<JsonElement>("/api/selectors/interviewers");
        Assert.All(selectors.EnumerateArray(), row => Assert.DoesNotContain("Nova", row.GetProperty("label").GetString()!));
    }

    [Fact]
    public async Task Live_membership_revalidates_company_role_and_session_version()
    {
        var (company, manager) = await db.Company("atlas");
        var (other, _) = await db.Company("nova");
        var version = await db.Store.One<string>("select session_version::text from users where id=@manager", new { manager });
        Assert.True(await LiveHub.Allowed(db.Store, new LiveMember(manager, company, version, "Manager")));
        Assert.False(await LiveHub.Allowed(db.Store, new LiveMember(manager, other, version, "Manager")));
        Assert.False(await LiveHub.Allowed(db.Store, new LiveMember(manager, company, "-1", "Manager")));
        Assert.False(await LiveHub.Allowed(db.Store, new LiveMember(manager, company, version, "Recruiter")));
    }

    [Fact]
    public async Task Candidate_pagination_only_returns_owned_dossiers_and_rejects_staff_lists()
    {
        var (company, _) = await db.Company("atlas");
        var email = $"candidate-list-{Guid.NewGuid():N}@example.test";
        var hash = new Microsoft.AspNetCore.Identity.PasswordHasher<string>().HashPassword(email, DatabaseFixture.DemoPassword);
        var candidate = await db.Store.One<Guid>("insert into users(email,name,role,password_hash) values(@email,'Candidat','Candidate',@hash) returning id", new { email, hash });
        var own = await db.Application(company, email: email);
        var hidden = await db.Application(company);
        await db.Store.Execute("update applications set candidate_id=@candidate where id=@own", new { candidate, own });
        await using var factory = new ApiFactory(db);
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/auth/login", new { email, password = DatabaseFixture.DemoPassword })).StatusCode);
        var page = await client.GetFromJsonAsync<JsonElement>("/api/candidate/lists/applications?pageSize=1");
        Assert.Equal(1, page.GetProperty("total").GetInt32());
        Assert.Equal(own, page.GetProperty("items")[0].GetProperty("id").GetGuid());
        Assert.DoesNotContain(hidden.ToString(), page.GetRawText());
        Assert.DoesNotContain("note", page.GetRawText());
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/lists/applications")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync("/api/live/negotiate?negotiateVersion=1", null)).StatusCode);
    }

    [Fact]
    public async Task Dashboard_today_follows_the_company_day_across_utc_midnight()
    {
        // The chosen zone stays at least one hour away from its midnight boundary.
        var nextDay = DateTime.UtcNow.Hour >= 11;
        var timezone = nextDay ? "Pacific/Kiritimati" : "Etc/GMT+12";
        var company = await db.Store.One<Guid>("insert into companies(slug,name,timezone) values(@slug,'Timezone test',@timezone) returning id", new { slug = "timezone-" + Guid.NewGuid().ToString("N"), timezone });
        var interviewer = await db.Store.One<Guid>("insert into users(company_id,email,name,role,password_hash) values(@company,@email,'Manager','Manager',@hash) returning id", new { company, email = $"timezone-{Guid.NewGuid():N}@example.test", hash = Store.DummyHash });
        var application = await db.Application(company, "Interview");
        var start = nextDay ? DateTime.UtcNow.Date.AddDays(1).AddHours(5) : DateTime.UtcNow.Date.AddDays(-1).AddHours(23);
        await db.Store.Execute("insert into interviews(company_id,application_id,interviewer_id,starts_at,ends_at,location) values(@company,@application,@interviewer,@start,@end,'Salle')", new { company, application, interviewer, start, end = start.AddHours(1) });
        Assert.Equal(1, (await db.Store.Report(company, null, null, null)).TodayInterviews);
    }
}
