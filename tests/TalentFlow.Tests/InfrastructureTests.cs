using System.Text;
using Amazon.S3;
using Microsoft.Extensions.Logging.Abstractions;
using StackExchange.Redis;

namespace TalentFlow.Tests;

public sealed class RedisCounterTests(RedisFixture redis) : IClassFixture<RedisFixture>
{
    RedisCounterStore Counters(string configuration, MemoryCounterStore? fallback = null)
    {
        var options = ConfigurationOptions.Parse(configuration);
        options.AbortOnConnectFail = false;
        options.ConnectTimeout = 500;
        options.SyncTimeout = 500;
        options.AsyncTimeout = 500;
        return new RedisCounterStore(ConnectionMultiplexer.Connect(options), fallback ?? new MemoryCounterStore(), NullLogger<RedisCounterStore>.Instance);
    }

    [Fact]
    public async Task Two_instances_share_the_same_counter()
    {
        var key = "test:" + Guid.NewGuid();
        var first = Counters(redis.Configuration);
        var second = Counters(redis.Configuration);

        await first.Increment(key, TimeSpan.FromMinutes(1));
        await second.Increment(key, TimeSpan.FromMinutes(1));

        Assert.Equal(2, await first.Get(key));
        await second.Reset(key);
        Assert.Equal(0, await first.Get(key));
    }

    [Fact]
    public async Task The_window_expires()
    {
        var key = "test:" + Guid.NewGuid();
        var counters = Counters(redis.Configuration);

        await counters.Increment(key, TimeSpan.FromMilliseconds(300));
        await Task.Delay(700);

        Assert.Equal(0, await counters.Get(key));
        Assert.Equal(1, await counters.Increment(key, TimeSpan.FromMinutes(1)));
    }

    [Fact]
    public async Task An_unreachable_redis_falls_back_to_memory()
    {
        using var fallback = new MemoryCounterStore();
        var counters = Counters("127.0.0.1:1", fallback);

        Assert.Equal(1, await counters.Increment("test:down", TimeSpan.FromMinutes(1)));
        Assert.Equal(2, await counters.Increment("test:down", TimeSpan.FromMinutes(1)));
        Assert.Equal(2, await fallback.Get("test:down"));
    }
}

[Collection("database")]
public sealed class DocumentStorageTests(DatabaseFixture db, S3Fixture s3) : IClassFixture<S3Fixture>
{
    static readonly byte[] Pdf = Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n");

    Task<Guid> Candidate() => db.Store.One<Guid>(
        "insert into users(email,name,role,password_hash) values(@email,'Candidat stockage','Candidate',@hash) returning id",
        new { email = $"storage-{Guid.NewGuid():N}@example.test", hash = Store.DummyHash });

    Task<StoredDocument> Row(Guid id) => db.Store.One<StoredDocument>(
        "select filename,content,storage_key,sha256,scan_status from documents where id=@id", new { id });

    [Fact]
    public async Task Objects_round_trip_and_deleting_twice_is_harmless()
    {
        using var storage = await s3.NewBucket();

        await storage.Put("documents/a", Pdf);

        Assert.Equal(Pdf, await storage.Get("documents/a"));
        await storage.Delete("documents/a");
        await storage.Delete("documents/a");
        await Assert.ThrowsAsync<AmazonS3Exception>(() => storage.Get("documents/a"));
    }

    [Fact]
    public async Task External_documents_keep_only_the_key_and_hash_in_postgres()
    {
        using var storage = await s3.NewBucket();
        var store = new Store(db.Source, storage);

        var saved = await store.SaveDocument(await Candidate(), new PdfFile(Pdf, "cv.pdf"), "CV");

        var row = await Row(saved.Id);
        Assert.Null(row.Content);
        Assert.Equal($"documents/{saved.Id:N}", row.StorageKey);
        Assert.Equal(Pdf, await store.Content(row));
    }

    [Fact]
    public async Task A_tampered_object_is_refused()
    {
        using var storage = await s3.NewBucket();
        var store = new Store(db.Source, storage);
        var saved = await store.SaveDocument(await Candidate(), new PdfFile(Pdf, "cv.pdf"), "CV");

        await storage.Put($"documents/{saved.Id:N}", Encoding.ASCII.GetBytes("%PDF-1.4 altered %%EOF"));

        var error = await Assert.ThrowsAsync<DomainError>(async () => await store.Content(await Row(saved.Id)));
        Assert.Equal(500, error.Status);
    }

    [Fact]
    public async Task Deleting_a_document_removes_its_object_through_the_garbage_queue()
    {
        using var storage = await s3.NewBucket();
        var store = new Store(db.Source, storage);
        var owner = await Candidate();
        var saved = await store.SaveDocument(owner, new PdfFile(Pdf, "cv.pdf"), "CV");
        var key = $"documents/{saved.Id:N}";

        await store.DeleteDocument(saved.Id, owner);
        Assert.True(await db.Store.Exists("select 1 from storage_garbage where key=@key", new { key }));

        await store.CollectStorageGarbage(100);

        Assert.False(await db.Store.Exists("select 1 from storage_garbage where key=@key", new { key }));
        await Assert.ThrowsAsync<AmazonS3Exception>(() => storage.Get(key));
    }

    [Fact]
    public async Task Documents_stored_in_postgres_are_moved_to_the_bucket()
    {
        using var storage = await s3.NewBucket();
        var owner = await Candidate();
        var legacy = await new Store(db.Source).SaveDocument(owner, new PdfFile(Pdf, "ancien.pdf"), "CV");
        Assert.NotNull((await Row(legacy.Id)).Content);
        var store = new Store(db.Source, storage);

        while (await store.MoveDocumentsToStorage(50) > 0) { }

        var row = await Row(legacy.Id);
        Assert.Null(row.Content);
        Assert.Equal(Pdf, await store.Content(row));
    }

    [Fact]
    public async Task Replacing_someone_elses_document_uploads_nothing()
    {
        using var storage = await s3.NewBucket();
        var store = new Store(db.Source, storage);
        var owner = await Candidate();
        var before = await db.Store.One<long>("select count(*) from storage_garbage");

        // Ownership is checked before the upload, so nothing reaches the bucket.
        var other = await store.SaveDocument(await Candidate(), new PdfFile(Pdf, "autre.pdf"), "CV");
        var error = await Assert.ThrowsAsync<DomainError>(() => store.ReplaceDocument(other.Id, owner, new PdfFile(Pdf, "cv.pdf")));

        Assert.Equal(404, error.Status);
        Assert.Equal(before, await db.Store.One<long>("select count(*) from storage_garbage"));
    }
}
