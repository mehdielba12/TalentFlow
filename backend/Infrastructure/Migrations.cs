using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace TalentFlow;

public sealed record Migration(int Version, string Path);

public static partial class Migrations
{
    [GeneratedRegex(@"^schema(\d*)\.sql$", RegexOptions.IgnoreCase)]
    private static partial Regex FileName();

    /// <summary>
    /// Finds <c>schema.sql</c> (version 1) and <c>schemaN.sql</c> files. Versions must be
    /// contiguous so a missing file cannot silently skip a migration.
    /// </summary>
    public static List<Migration> Discover(string directory)
    {
        var migrations = Directory.EnumerateFiles(directory, "schema*.sql")
            .Select(path => (path, match: FileName().Match(System.IO.Path.GetFileName(path))))
            .Where(file => file.match.Success)
            .Select(file => new Migration(file.match.Groups[1].Value is "" ? 1 : int.Parse(file.match.Groups[1].Value), file.path))
            .OrderBy(m => m.Version)
            .ToList();
        for (var i = 0; i < migrations.Count; i++)
        {
            if (migrations[i].Version != i + 1)
                throw new InvalidOperationException($"Migration {i + 1} is missing; found {System.IO.Path.GetFileName(migrations[i].Path)}.");
        }
        if (migrations.Count == 0) throw new InvalidOperationException($"No migration found in {directory}.");
        return migrations;
    }

    public static string Checksum(string sql) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sql)));
}

public sealed partial class Store
{
    /// <summary>
    /// Applies pending migrations under a PostgreSQL advisory lock, so concurrent API
    /// instances never run the same migration twice. Applied files are immutable.
    /// </summary>
    public Task Migrate(string? directory = null) => Transaction(async tx =>
    {
        await tx.Execute("select pg_advisory_xact_lock(724301)");
        await tx.Execute("create table if not exists schema_migrations(version integer primary key,checksum text not null,applied_at timestamptz not null default now())");
        var migrations = Migrations.Discover(directory ?? AppContext.BaseDirectory);
        var applied = (await tx.List<(int Version, string Checksum)>("select version,checksum from schema_migrations"))
            .ToDictionary(m => m.Version, m => m.Checksum);
        var newest = applied.Keys.DefaultIfEmpty(0).Max();
        if (newest > migrations.Count)
            throw new InvalidOperationException($"Database is at migration {newest} but this build only knows {migrations.Count}. Deploy a newer build.");
        foreach (var migration in migrations)
        {
            var sql = await File.ReadAllTextAsync(migration.Path);
            var checksum = Migrations.Checksum(sql);
            if (applied.TryGetValue(migration.Version, out var existing))
            {
                if (existing != checksum)
                    throw new InvalidOperationException($"Migration {migration.Version} was modified after application. Add a new migration instead.");
                continue;
            }
            await tx.Execute(sql);
            await tx.Execute("insert into schema_migrations(version,checksum) values(@Version,@checksum)", new { migration.Version, checksum });
        }
    });

    public async Task Initialize(IConfiguration config, IHostEnvironment environment)
    {
        await Migrate();
        if (environment.IsDevelopment()) await SeedDemo(config);
        else await BootstrapProduction(config);
        if (DemoMode.Enabled(config)) await SeedPublicDemo();
    }
}
