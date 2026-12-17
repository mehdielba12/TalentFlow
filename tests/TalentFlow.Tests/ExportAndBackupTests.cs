using Microsoft.AspNetCore.Http;
using Npgsql;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class ExportAndBackupTests(DatabaseFixture db)
{
    [Fact]
    public async Task Csv_streams_more_than_ten_thousand_rows_and_declares_truncation()
    {
        var (company, _) = await db.Company("atlas");
        var job = await db.Store.One<Guid>("insert into jobs(company_id,title,location,description,state) values(@company,'Export','Rabat','Test','Published') returning id", new { company });
        await db.Store.Execute("""
            insert into applications(company_id,job_id,name,email,message)
            select @company,@job,'=FORMULA','export-' || n || '@example.test','' from generate_series(1,10002) n
            """, new { company, job });
        var context = new DefaultHttpContext();
        context.Response.Body = new MemoryStream();
        await db.Store.WriteReportCsv(context, company, null, null, job, 10001);
        Assert.Equal("true", context.Response.Headers["X-Export-Truncated"].ToString());
        Assert.Equal("10002", context.Response.Headers["X-Export-Total"].ToString());
        context.Response.Body.Position = 0;
        var csv = await new StreamReader(context.Response.Body).ReadToEndAsync();
        Assert.Equal(10002, csv.Split('\n', StringSplitOptions.RemoveEmptyEntries).Length); // header plus 10001 dossiers
        Assert.Contains("'\u003dFORMULA", csv);
        var complete = new DefaultHttpContext();
        complete.Response.Body = new MemoryStream();
        await db.Store.WriteReportCsv(complete, company, null, null, job);
        Assert.Equal("false", complete.Response.Headers["X-Export-Truncated"].ToString());
    }

    [Fact]
    public async Task Garbage_collection_waits_for_the_backup_lock()
    {
        var storage = new TestStorage();
        var store = new Store(db.Source, storage);
        var key = "backup-test-" + Guid.NewGuid().ToString("N");
        await store.Execute("insert into storage_garbage(key,created_at) values(@key,now()-interval '1 year')", new { key });
        await using var backup = await db.Source.OpenConnectionAsync();
        await using (var command = new NpgsqlCommand("select pg_advisory_lock(724303)", backup)) await command.ExecuteNonQueryAsync();
        var collection = store.CollectStorageGarbage(1);
        try
        {
            await Task.Delay(200);
            Assert.False(collection.IsCompleted);
            Assert.Empty(storage.Deleted);
        }
        finally { await using var release = new NpgsqlCommand("select pg_advisory_unlock(724303)", backup); await release.ExecuteNonQueryAsync(); }
        await collection.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Contains(key, storage.Deleted);
    }

    sealed class TestStorage : IDocumentStorage
    {
        public bool External => true;
        public List<string> Deleted { get; } = [];
        public Task Put(string key, byte[] content, CancellationToken token = default) => Task.CompletedTask;
        public Task<byte[]> Get(string key, CancellationToken token = default) => Task.FromResult(Array.Empty<byte>());
        public Task Delete(string key, CancellationToken token = default) { Deleted.Add(key); return Task.CompletedTask; }
    }
}
