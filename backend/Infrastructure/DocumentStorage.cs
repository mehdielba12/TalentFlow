using System.Net;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;

namespace TalentFlow;

/// <summary>
/// Where CV contents live. <see cref="DatabaseStorage"/> keeps them in <c>documents.content</c>;
/// <see cref="S3Storage"/> writes them to any S3-compatible bucket and PostgreSQL only keeps
/// the key and the SHA-256 used to check every download.
/// </summary>
public interface IDocumentStorage
{
    bool External { get; }
    Task Put(string key, byte[] content, CancellationToken token = default);
    Task<byte[]> Get(string key, CancellationToken token = default);
    /// <summary>Removing a missing object succeeds, so retries are safe.</summary>
    Task Delete(string key, CancellationToken token = default);
}

public sealed class DatabaseStorage : IDocumentStorage
{
    public bool External => false;

    public Task Put(string key, byte[] content, CancellationToken token = default) => throw Unavailable();
    public Task<byte[]> Get(string key, CancellationToken token = default) => throw Unavailable();
    public Task Delete(string key, CancellationToken token = default) => throw Unavailable();

    static DomainError Unavailable() =>
        new(503, "Le stockage des documents n'est pas configuré. Contactez l'équipe.");
}

public sealed class S3Storage : IDocumentStorage, IDisposable
{
    readonly AmazonS3Client client;
    readonly string bucket;
    readonly ServerSideEncryptionMethod? encryption;

    public S3Storage(IConfiguration config)
    {
        var section = config.GetSection("Storage:S3");
        bucket = section["Bucket"] ?? "talentflow-documents";
        encryption = section["ServerSideEncryption"] is { Length: > 0 } method ? ServerSideEncryptionMethod.FindValue(method) : null;
        var options = new AmazonS3Config
        {
            ForcePathStyle = section.GetValue("ForcePathStyle", true),
            AuthenticationRegion = section["Region"] ?? "us-east-1",
            // Many S3-compatible servers do not support the SDK's default trailing checksums.
            RequestChecksumCalculation = RequestChecksumCalculation.WHEN_REQUIRED,
            ResponseChecksumValidation = ResponseChecksumValidation.WHEN_REQUIRED,
            Timeout = TimeSpan.FromSeconds(30),
        };
        if (section["ServiceUrl"] is { Length: > 0 } url) options.ServiceURL = url;
        var credentials = new BasicAWSCredentials(
            section["AccessKey"] ?? throw new InvalidOperationException("Storage:S3:AccessKey is required."),
            section["SecretKey"] ?? throw new InvalidOperationException("Storage:S3:SecretKey is required."));
        client = new AmazonS3Client(credentials, options);
    }

    public bool External => true;

    /// <summary>Creates the private bucket on first start (local S3 servers start empty).</summary>
    public async Task EnsureBucket(CancellationToken token = default)
    {
        try
        {
            await client.PutBucketAsync(new PutBucketRequest { BucketName = bucket }, token);
        }
        catch (AmazonS3Exception e) when (e.StatusCode == HttpStatusCode.Conflict)
        {
            // BucketAlreadyOwnedByYou / BucketAlreadyExists: nothing to do.
        }
    }

    public async Task Put(string key, byte[] content, CancellationToken token = default)
    {
        using var stream = new MemoryStream(content, writable: false);
        var request = new PutObjectRequest
        {
            BucketName = bucket,
            Key = key,
            InputStream = stream,
            ContentType = "application/pdf",
            AutoCloseStream = false,
        };
        if (encryption is not null) request.ServerSideEncryptionMethod = encryption;
        await client.PutObjectAsync(request, token);
    }

    public async Task<byte[]> Get(string key, CancellationToken token = default)
    {
        using var response = await client.GetObjectAsync(bucket, key, token);
        using var buffer = new MemoryStream(response.ContentLength > 0 ? (int)response.ContentLength : 0);
        await response.ResponseStream.CopyToAsync(buffer, token);
        return buffer.ToArray();
    }

    public Task Delete(string key, CancellationToken token = default) =>
        client.DeleteObjectAsync(bucket, key, token);

    public void Dispose() => client.Dispose();
}
