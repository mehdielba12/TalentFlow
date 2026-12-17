using System.Security.Cryptography;

namespace TalentFlow;

public sealed record StoredDocument(string Filename, byte[]? Content, string? StorageKey, string Sha256, string ScanStatus);
sealed record DatabaseDocument(Guid Id, byte[] Content);

/// <summary>
/// CV persistence. With external storage the object is written before its row and removed
/// through <c>storage_garbage</c> after the row is gone, so a committed row always has its
/// content and a deleted row never leaves a reachable CV behind.
/// </summary>
public sealed partial class Store
{
    static string ObjectKey(Guid document) => $"documents/{document:N}";

    static string Hash(byte[] content) => Convert.ToHexString(SHA256.HashData(content));

    public Task<DocumentRef> SaveDocument(Guid owner, PdfFile file, string kind) =>
        InsertDocument(owner, file, null, kind);

    /// <summary>Submitted CVs are immutable: replacing stores a new version of the same kind.</summary>
    public async Task<DocumentRef> ReplaceDocument(Guid id, Guid owner, PdfFile file)
    {
        var kind = await Find<string>("select kind from documents where id=@id and owner_id=@owner", new { id, owner })
            ?? throw new DomainError(404, "Document introuvable.");
        return await InsertDocument(owner, file, id, kind);
    }

    async Task<DocumentRef> InsertDocument(Guid owner, PdfFile file, Guid? replaces, string kind)
    {
        var id = Guid.NewGuid();
        string? key = null;
        if (file.Content.Length is < 1 or > PdfUpload.MaxBytes) throw new DomainError(400, "Document limité à 5 Mo.");
        try
        {
            return await Transaction(async tx =>
            {
                if (!await tx.Exists("select 1 from users where id=@owner and active", new { owner })) throw new DomainError(403, "Compte inactif.");
                await tx.Execute("select id from users where id=@owner for update", new { owner });
                // Recheck after the lock: account deletion may have completed while waiting.
                if (!await tx.Exists("select 1 from users where id=@owner and active", new { owner })) throw new DomainError(403, "Compte inactif.");
                var usage = await tx.One<(long Count, long Bytes)>("select count(*),coalesce(sum(size_bytes),0)::bigint from documents where owner_id=@owner", new { owner });
                if (usage.Count >= 25 || usage.Bytes + file.Content.Length > 50L * 1024 * 1024)
                    throw new DomainError(429, "Votre espace est limité à 25 documents et 50 Mo. Supprimez les fichiers devenus inutiles avant un nouveau dépôt.");
                if (replaces is Guid original
                    && await tx.Find<Guid?>("select id from documents where id=@original and owner_id=@owner for update", new { original, owner }) is null)
                    throw new DomainError(404, "Document introuvable.");
                if (storage.External) { key = ObjectKey(id); await storage.Put(key, file.Content); }
                return await tx.One<DocumentRef>("""
                    insert into documents(id,owner_id,filename,content,storage_key,sha256,kind,scan_status,size_bytes)
                    values(@id,@owner,@Filename,@content,@key,@hash,@kind,'Clean',@size) returning id,filename
                    """, new { id, owner, file.Filename, content = key is null ? file.Content : null, key, hash = Hash(file.Content), kind, size = file.Content.Length });
            });
        }
        catch when (key is not null)
        {
            await Execute("insert into storage_garbage(key) values(@key) on conflict do nothing", new { key });
            throw;
        }
    }

    /// <summary>Reads the content and checks it against the SHA-256 recorded at upload.</summary>
    public async Task<byte[]> Content(StoredDocument document)
    {
        var content = document.StorageKey is null ? document.Content! : await storage.Get(document.StorageKey);
        if (!string.Equals(Hash(content), document.Sha256, StringComparison.OrdinalIgnoreCase))
            throw new DomainError(500, "Ce document est endommagé. Contactez l'équipe.");
        return content;
    }

    public Task DeleteDocument(Guid id, Guid owner) => Transaction(async tx =>
    {
        if (await tx.Find<Guid?>("select id from documents where id=@id and owner_id=@owner for update", new { id, owner }) is null)
            throw new DomainError(404, "Document introuvable.");
        await tx.Execute("update applications set cv_id=null,version=version+1 where cv_id=@id", new { id });
        await tx.Execute("delete from application_documents where document_id=@id", new { id });
        await DiscardContents(tx, "id=@id", new { id });
        await tx.Execute("delete from documents where id=@id", new { id });
    });

    /// <summary>Queues the bucket objects of the matching documents for deletion.</summary>
    static Task DiscardContents(Tx tx, string where, object args) => tx.Execute(
        $"insert into storage_garbage(key) select storage_key from documents where {where} and storage_key is not null on conflict do nothing", args);

    /// <summary>Moves CVs still stored in PostgreSQL to the bucket. Returns how many moved.</summary>
    public async Task<int> MoveDocumentsToStorage(int batch, CancellationToken token = default)
    {
        if (!storage.External) return 0;
        return await Transaction(async tx =>
        {
            var documents = await tx.List<DatabaseDocument>(
                "select id,content from documents where storage_key is null order by created_at limit @batch for update skip locked", new { batch });
            foreach (var document in documents)
            {
                // Same key on retry: a crash between upload and update only rewrites the object.
                var key = ObjectKey(document.Id);
                await storage.Put(key, document.Content, token);
                await tx.Execute("update documents set storage_key=@key,content=null where id=@Id", new { key, document.Id });
            }
            return documents.Count;
        });
    }

    /// <summary>Deletes queued objects from the bucket, with backoff on failure.</summary>
    public async Task<int> CollectStorageGarbage(int batch, CancellationToken token = default)
    {
        if (!storage.External) return 0;
        return await Transaction(async tx =>
        {
        // Backup holds this lock while exporting a DB snapshot and copying its S3 keys.
        await tx.Execute("select pg_advisory_xact_lock(724303)");
        var keys = await tx.List<string>(
            "select key from storage_garbage where next_attempt<=now() order by created_at limit @batch", new { batch });
        foreach (var key in keys)
        {
            try
            {
                await storage.Delete(key, token);
                await tx.Execute("delete from storage_garbage where key=@key", new { key });
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                await tx.Execute("""
                    update storage_garbage set attempts=attempts+1,
                      next_attempt=now()+make_interval(secs=>least(3600,30*power(2,attempts)::int))
                    where key=@key
                    """, new { key });
            }
        }
        return keys.Count;
        });
    }
}

public sealed class StorageWorker(Store db, IDocumentStorage storage, ILogger<StorageWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken token)
    {
        if (!storage.External) return;
        while (!token.IsCancellationRequested)
        {
            var busy = false;
            try
            {
                busy = await db.MoveDocumentsToStorage(10, token) > 0;
                busy |= await db.CollectStorageGarbage(20, token) > 0;
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogWarning("Storage worker: {Type}", e.GetType().Name);
            }
            try { await Task.Delay(busy ? TimeSpan.FromSeconds(1) : TimeSpan.FromSeconds(30), token); }
            catch (OperationCanceledException) { break; }
        }
    }
}
