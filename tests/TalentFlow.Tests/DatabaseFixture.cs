using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Npgsql;
using Testcontainers.PostgreSql;

namespace TalentFlow.Tests;

/// <summary>
/// One migrated database seeded like the local demo (Atlas and Nova), shared by the
/// integration tests. Set <c>TALENTFLOW_TEST_DB</c> to an admin connection string to use an
/// existing PostgreSQL server; otherwise Testcontainers starts postgres:17. Either way the
/// tests run in a temporary database that is dropped afterwards.
/// </summary>
public sealed class DatabaseFixture : IAsyncLifetime
{
    public const string DemoPassword = "integration-demo-password";

    PostgreSqlContainer? container;
    NpgsqlDataSource? admin;
    string database = "";

    public string ConnectionString { get; private set; } = "";
    public NpgsqlDataSource Source { get; private set; } = null!;
    public Store Store { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        var adminConnection = Environment.GetEnvironmentVariable("TALENTFLOW_TEST_DB");
        if (string.IsNullOrEmpty(adminConnection))
        {
            container = new PostgreSqlBuilder().WithImage("postgres:17").Build();
            await container.StartAsync();
            adminConnection = container.GetConnectionString();
        }
        admin = NpgsqlDataSource.Create(adminConnection);
        database = "talentflow_test_" + Guid.NewGuid().ToString("N");
        await using (var command = admin.CreateCommand($"create database {database}")) await command.ExecuteNonQueryAsync();

        ConnectionString = new NpgsqlConnectionStringBuilder(adminConnection) { Database = database }.ConnectionString;
        Source = NpgsqlDataSource.Create(ConnectionString);
        Store = new Store(Source);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["DemoPassword"] = DemoPassword }).Build();
        await Store.Initialize(config, new TestEnvironment());
    }

    public async Task DisposeAsync()
    {
        await Source.DisposeAsync();
        NpgsqlConnection.ClearAllPools();
        if (admin is not null)
        {
            await using (var command = admin.CreateCommand($"drop database if exists {database} with (force)")) await command.ExecuteNonQueryAsync();
            await admin.DisposeAsync();
        }
        if (container is not null) await container.DisposeAsync();
    }

    public Task<(Guid Company, Guid Manager)> Company(string slug) => Store.One<(Guid, Guid)>(
        "select c.id,u.id from companies c join users u on u.company_id=c.id where c.slug=@slug and u.role='Manager' and u.email like 'manager@%'",
        new { slug });

    /// <summary>Creates a published job and an application at the given stage.</summary>
    public async Task<Guid> Application(Guid company, string status = "Received", string? email = null)
    {
        var job = await Store.One<Guid>(
            "insert into jobs(company_id,title,location,description,state) values(@company,'Poste de test','Casablanca','Offre fictive','Published') returning id",
            new { company });
        return await Store.One<Guid>("""
            insert into applications(company_id,job_id,name,email,message,status)
            values(@company,@job,'Candidat de test',@email,'',@status) returning id
            """, new { company, job, email = email ?? $"candidate-{Guid.NewGuid():N}@example.test", status });
    }
}

[CollectionDefinition("database")]
public sealed class DatabaseCollection : ICollectionFixture<DatabaseFixture> { }

sealed class TestEnvironment : IHostEnvironment
{
    public string EnvironmentName { get; set; } = "Development";
    public string ApplicationName { get; set; } = "TalentFlow.Tests";
    public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
    public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
}

/// <summary>The real API pipeline (middleware, authorization, JSON) over the test database.</summary>
public sealed class ApiFactory(DatabaseFixture database) : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.UseSetting("ConnectionStrings:Database", database.ConnectionString);
        builder.UseSetting("DemoPassword", DatabaseFixture.DemoPassword);
        builder.UseSetting("DataProtection:KeysPath", Path.Combine(Path.GetTempPath(), "talentflow-test-keys"));
        builder.UseSetting("Mail:Host", "127.0.0.1");
        builder.UseSetting("Scanner:Host", "127.0.0.1");
    }
}
