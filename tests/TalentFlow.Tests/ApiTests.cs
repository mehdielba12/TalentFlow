using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;

namespace TalentFlow.Tests;

/// <summary>HTTP-level checks of the security middleware and the JSON contract.</summary>
[Collection("database")]
public sealed class ApiTests(DatabaseFixture db) : IAsyncLifetime
{
    readonly ApiFactory factory = new(db);

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync() => await factory.DisposeAsync();

    HttpClient Client()
    {
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
        return client;
    }

    async Task<HttpClient> SignedIn(string email)
    {
        var client = Client();
        var response = await client.PostAsJsonAsync("/api/auth/login", new { email, password = DatabaseFixture.DemoPassword });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return client;
    }

    [Fact]
    public async Task Writes_without_the_application_header_are_refused()
    {
        var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new { email = "manager@atlas.test", password = DatabaseFixture.DemoPassword });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task Repeated_wrong_passwords_lock_the_address_even_for_the_right_one()
    {
        var client = Client();
        for (var i = 0; i < LoginThrottle.MaxFailures; i++)
        {
            var wrong = await client.PostAsJsonAsync("/api/auth/login", new { email = "recruiter@nova.test", password = "wrong-password-123" });
            Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        }

        var right = await client.PostAsJsonAsync("/api/auth/login", new { email = "recruiter@nova.test", password = DatabaseFixture.DemoPassword });

        Assert.Equal(HttpStatusCode.TooManyRequests, right.StatusCode);
    }

    [Fact]
    public async Task Rows_use_explicit_snake_case_columns()
    {
        var client = await SignedIn("manager@atlas.test");

        var jobs = await client.GetFromJsonAsync<JsonElement>("/api/jobs");

        var job = jobs.EnumerateArray().First();
        Assert.True(job.TryGetProperty("created_at", out _));
        Assert.True(job.TryGetProperty("applications", out _));
        Assert.False(job.TryGetProperty("company_id", out _));
        Assert.False(job.TryGetProperty("createdAt", out _));
    }

    [Fact]
    public async Task Pages_keep_their_camel_case_envelope()
    {
        var client = await SignedIn("manager@atlas.test");

        var page = await client.GetFromJsonAsync<JsonElement>("/api/lists/applications?pageSize=1");

        Assert.Equal(1, page.GetProperty("pageSize").GetInt32());
        Assert.True(page.GetProperty("items").GetArrayLength() <= 1);
    }

    [Fact]
    public async Task Another_company_cannot_change_an_offer()
    {
        var atlas = await SignedIn("manager@atlas.test");
        var nova = await SignedIn("manager@nova.test");
        var created = await (await atlas.PostAsJsonAsync("/api/jobs", new { title = "Offre isolée", location = "Rabat", description = "Test" }))
            .Content.ReadFromJsonAsync<JsonElement>();

        var response = await nova.PatchAsJsonAsync($"/api/jobs/{created.GetProperty("id").GetGuid()}", new { state = "Published", version = 1 });

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Viewers_cannot_write()
    {
        var viewer = await SignedIn("viewer@atlas.test");

        var response = await viewer.PostAsJsonAsync("/api/jobs", new { title = "x", location = "x", description = "x" });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task Pipeline_rules_are_published_for_clients()
    {
        var client = await SignedIn("recruiter@atlas.test");

        var pipeline = await client.GetFromJsonAsync<JsonElement>("/api/pipeline");

        Assert.Equal(["Shortlisted", "Rejected"], pipeline.GetProperty("transitions").GetProperty("Received").EnumerateArray().Select(s => s.GetString()));
    }

    [Fact]
    public async Task Responses_carry_a_request_id_and_development_serves_openapi()
    {
        var client = Client();

        var health = await client.GetAsync("/api/health");
        var openApi = await client.GetAsync("/api/openapi/v1.json");

        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        Assert.True(health.Headers.Contains("X-Request-Id"));
        Assert.Equal(HttpStatusCode.OK, openApi.StatusCode);
        Assert.Contains("/api/jobs", await openApi.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Metrics_expose_a_histogram_per_route()
    {
        var client = Client();
        await client.GetAsync("/api/health");

        var metrics = await client.GetStringAsync("/metrics");

        Assert.Contains("route=\"/api/health\"", metrics);
        Assert.Contains("talentflow_mail_pending", metrics);
    }
}
