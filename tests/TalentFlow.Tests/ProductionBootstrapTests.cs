using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class ProductionBootstrapTests(DatabaseFixture db)
{
    [Fact]
    public async Task Empty_production_database_bootstraps_entreprise_and_keeps_the_login_session()
    {
        var database = "talentflow_production_" + Guid.NewGuid().ToString("N");
        await db.Store.Execute($"create database {database}");
        try
        {
            var connection = new NpgsqlConnectionStringBuilder(db.ConnectionString) { Database = database }.ConnectionString;
            await using var factory = new ProductionFactory(connection);
            var client = factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost"), HandleCookies = true });
            client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/public/entreprise/company")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/public/entreprise/jobs")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/public/atlas/company")).StatusCode);
            var login = await client.PostAsJsonAsync("/api/auth/login", new { email = "manager@entreprise.test", password = DatabaseFixture.DemoPassword });
            Assert.Equal(HttpStatusCode.OK, login.StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/auth/me")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/dashboard")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/auth/me")).StatusCode);
        }
        finally
        {
            NpgsqlConnection.ClearAllPools();
            await db.Store.Execute($"drop database {database} with (force)");
        }
    }

    sealed class ProductionFactory(string connection) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("ConnectionStrings:Database", connection);
            builder.UseSetting("Bootstrap:CompanySlug", "entreprise");
            builder.UseSetting("Bootstrap:Email", "manager@entreprise.test");
            builder.UseSetting("Bootstrap:Password", DatabaseFixture.DemoPassword);
            builder.UseSetting("DataProtection:KeysPath", Path.Combine(Path.GetTempPath(), "talentflow-test-keys"));
            builder.UseSetting("Mail:Host", "127.0.0.1");
        }
    }
}
