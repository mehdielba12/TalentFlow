using Microsoft.Extensions.Caching.Memory;
using StackExchange.Redis;

namespace TalentFlow;

/// <summary>
/// Fixed-window counters shared by the login throttle and the public rate limit. With Redis
/// every API instance sees the same counts; without it each instance counts on its own.
/// </summary>
public interface ICounterStore
{
    /// <summary>Adds one and returns the count. The window starts with the first increment.</summary>
    Task<long> Increment(string key, TimeSpan window);
    Task<long> Get(string key);
    Task Reset(string key);
}

public sealed class MemoryCounterStore : ICounterStore, IDisposable
{
    readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 100_000 });

    sealed class Counter
    {
        public long Value;
    }

    public Task<long> Increment(string key, TimeSpan window)
    {
        var counter = cache.GetOrCreate(key, entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = window;
            entry.Size = 1;
            return new Counter();
        })!;
        return Task.FromResult(Interlocked.Increment(ref counter.Value));
    }

    public Task<long> Get(string key) =>
        Task.FromResult(cache.TryGetValue(key, out Counter? counter) ? Interlocked.Read(ref counter!.Value) : 0);

    public Task Reset(string key)
    {
        cache.Remove(key);
        return Task.CompletedTask;
    }

    public void Dispose() => cache.Dispose();
}

/// <summary>
/// Redis counters (INCR + PEXPIRE in one script). If Redis is unreachable the instance falls
/// back to its own memory counters instead of refusing or allowing every request.
/// </summary>
public sealed class RedisCounterStore(IConnectionMultiplexer redis, MemoryCounterStore fallback, ILogger<RedisCounterStore> log) : ICounterStore
{
    const string Prefix = "talentflow:";
    static readonly LuaScript IncrementScript = LuaScript.Prepare(
        "local n = redis.call('INCR', @key) if n == 1 then redis.call('PEXPIRE', @key, @window) end return n");

    long lastWarning;

    public Task<long> Increment(string key, TimeSpan window) => Run(
        async db => (long)await db.ScriptEvaluateAsync(IncrementScript, new { key = (RedisKey)(Prefix + key), window = (long)window.TotalMilliseconds }),
        () => fallback.Increment(key, window));

    public Task<long> Get(string key) => Run(
        async db => (long?)await db.StringGetAsync(Prefix + key) ?? 0,
        () => fallback.Get(key));

    public Task Reset(string key) => Run(
        async db => await db.KeyDeleteAsync(Prefix + key) ? 1L : 0L,
        async () => { await fallback.Reset(key); return 0L; });

    async Task<long> Run(Func<IDatabase, Task<long>> action, Func<Task<long>> local)
    {
        try
        {
            return await action(redis.GetDatabase());
        }
        catch (Exception e) when (e is RedisException or TimeoutException)
        {
            // At most one warning per minute while Redis is down.
            var now = Environment.TickCount64;
            var last = Interlocked.Read(ref lastWarning);
            if (now - last > 60_000 && Interlocked.CompareExchange(ref lastWarning, now, last) == last)
                log.LogWarning("Redis unavailable ({Type}); counting in memory on this instance.", e.GetType().Name);
            return await local();
        }
    }
}
