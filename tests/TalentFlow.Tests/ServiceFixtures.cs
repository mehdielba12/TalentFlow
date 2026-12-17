using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Util;
using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;
using Microsoft.Extensions.Configuration;
using Testcontainers.Redis;

namespace TalentFlow.Tests;

/// <summary>
/// Redis for the shared counters: <c>TALENTFLOW_TEST_REDIS</c> (StackExchange.Redis
/// configuration string) or a Testcontainers redis:8.6.7-alpine.
/// </summary>
public sealed class RedisFixture : IAsyncLifetime
{
    RedisContainer? container;

    public string Configuration { get; private set; } = "";

    public async Task InitializeAsync()
    {
        var configured = Environment.GetEnvironmentVariable("TALENTFLOW_TEST_REDIS");
        if (!string.IsNullOrEmpty(configured))
        {
            Configuration = configured;
            return;
        }
        container = new RedisBuilder().WithImage("redis:8.6.7-alpine").Build();
        await container.StartAsync();
        Configuration = container.GetConnectionString();
    }

    public async Task DisposeAsync()
    {
        if (container is not null) await container.DisposeAsync();
    }
}

/// <summary>
/// S3-compatible storage: <c>TALENTFLOW_TEST_S3_URL</c> and <c>TALENTFLOW_TEST_S3_SECRET</c>
/// (access key "talentflow"), or the SeaweedFS image used by docker compose.
/// Every test gets its own bucket.
/// </summary>
public sealed class S3Fixture : IAsyncLifetime
{
    const string AccessKey = "talentflow";
    IContainer? container;
    string url = "", secret = "";
    readonly List<string> buckets = [];

    public async Task InitializeAsync()
    {
        url = Environment.GetEnvironmentVariable("TALENTFLOW_TEST_S3_URL") ?? "";
        secret = Environment.GetEnvironmentVariable("TALENTFLOW_TEST_S3_SECRET") ?? "";
        if (url.Length > 0) return;

        secret = Guid.NewGuid().ToString("N");
        container = new ContainerBuilder()
            .WithImage("chrislusf/seaweedfs:4.47")
            .WithEntrypoint("/bin/sh", "/storage/start.sh")
            .WithResourceMapping(new FileInfo(StartScript()), "/storage/")
            .WithEnvironment("S3_ACCESS_KEY", AccessKey)
            .WithEnvironment("S3_SECRET_KEY", secret)
            .WithPortBinding(8333, true)
            .WithPortBinding(9333, true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilHttpRequestIsSucceeded(r => r.ForPort(9333).ForPath("/cluster/status")))
            .Build();
        await container.StartAsync();
        url = $"http://{container.Hostname}:{container.GetMappedPublicPort(8333)}";
        // Master readiness does not imply that the S3 gateway/filer is accepting authenticated requests.
        using var readiness = new AmazonS3Client(new BasicAWSCredentials(AccessKey, secret),
            new AmazonS3Config { ServiceURL = url, ForcePathStyle = true, AuthenticationRegion = "us-east-1", Timeout = TimeSpan.FromSeconds(3) });
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        while (true)
        {
            try { await readiness.ListBucketsAsync(new Amazon.S3.Model.ListBucketsRequest(), deadline.Token); break; }
            catch (Exception e) when (!deadline.IsCancellationRequested && e is HttpRequestException or AmazonS3Exception or IOException or OperationCanceledException)
            { await Task.Delay(500, deadline.Token); }
        }
    }

    public async Task DisposeAsync()
    {
        if (container is not null)
        {
            await container.DisposeAsync();
            return;
        }
        // Shared server: remove the test buckets and their objects.
        using var client = new AmazonS3Client(new BasicAWSCredentials(AccessKey, secret),
            new AmazonS3Config { ServiceURL = url, ForcePathStyle = true, AuthenticationRegion = "us-east-1" });
        foreach (var bucket in buckets) await AmazonS3Util.DeleteS3BucketWithObjectsAsync(client, bucket);
    }

    /// <summary>A storage client on a new, empty bucket.</summary>
    public async Task<S3Storage> NewBucket()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Storage:S3:ServiceUrl"] = url,
            ["Storage:S3:AccessKey"] = AccessKey,
            ["Storage:S3:SecretKey"] = secret,
            ["Storage:S3:Bucket"] = "test-" + Guid.NewGuid().ToString("N")[..12],
        }).Build();
        buckets.Add(config["Storage:S3:Bucket"]!);
        var storage = new S3Storage(config);
        await storage.EnsureBucket();
        return storage;
    }

    static string StartScript()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var script = Path.Combine(directory.FullName, "deploy", "storage", "start.sh");
            if (File.Exists(script)) return script;
        }
        throw new FileNotFoundException("deploy/storage/start.sh not found above the test directory.");
    }
}
