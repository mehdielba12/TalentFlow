using System.Collections.Concurrent;
using System.Globalization;
using System.Text;

namespace TalentFlow;

/// <summary>
/// Prometheus counters plus a request-duration histogram per method, route template and
/// status class. Route templates (not raw paths) keep the label cardinality bounded.
/// </summary>
public sealed class RequestMetrics
{
    static readonly double[] Bounds = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

    long requests, errors, microseconds;
    readonly ConcurrentDictionary<(string Method, string Route, string Status), Series> series = new();

    sealed class Series
    {
        public readonly long[] Buckets = new long[Bounds.Length];
        public long Count, Microseconds;
    }

    public void Add(string method, string route, int status, TimeSpan elapsed)
    {
        var micros = (long)elapsed.TotalMicroseconds;
        Interlocked.Increment(ref requests);
        if (status >= 500) Interlocked.Increment(ref errors);
        Interlocked.Add(ref microseconds, micros);

        var item = series.GetOrAdd((method, route, $"{status / 100}xx"), _ => new Series());
        for (var i = 0; i < Bounds.Length; i++)
        {
            if (elapsed.TotalSeconds <= Bounds[i]) Interlocked.Increment(ref item.Buckets[i]);
        }
        Interlocked.Increment(ref item.Count);
        Interlocked.Add(ref item.Microseconds, micros);
    }

    public string Render()
    {
        var text = new StringBuilder();
        text.Append("# TYPE talentflow_requests_total counter\n")
            .Append(CultureInfo.InvariantCulture, $"talentflow_requests_total {Interlocked.Read(ref requests)}\n")
            .Append("# TYPE talentflow_errors_total counter\n")
            .Append(CultureInfo.InvariantCulture, $"talentflow_errors_total {Interlocked.Read(ref errors)}\n")
            .Append("# TYPE talentflow_request_seconds_total counter\n")
            .Append(CultureInfo.InvariantCulture, $"talentflow_request_seconds_total {Seconds(Interlocked.Read(ref microseconds))}\n")
            .Append("# TYPE talentflow_http_request_duration_seconds histogram\n");
        foreach (var ((method, route, status), item) in series.OrderBy(s => s.Key.Route).ThenBy(s => s.Key.Method).ThenBy(s => s.Key.Status))
        {
            var labels = $"method=\"{Escape(method)}\",route=\"{Escape(route)}\",status=\"{status}\"";
            for (var i = 0; i < Bounds.Length; i++)
                text.Append(CultureInfo.InvariantCulture, $"talentflow_http_request_duration_seconds_bucket{{{labels},le=\"{Bounds[i]}\"}} {Interlocked.Read(ref item.Buckets[i])}\n");
            var count = Interlocked.Read(ref item.Count);
            text.Append(CultureInfo.InvariantCulture, $"talentflow_http_request_duration_seconds_bucket{{{labels},le=\"+Inf\"}} {count}\n")
                .Append(CultureInfo.InvariantCulture, $"talentflow_http_request_duration_seconds_sum{{{labels}}} {Seconds(Interlocked.Read(ref item.Microseconds))}\n")
                .Append(CultureInfo.InvariantCulture, $"talentflow_http_request_duration_seconds_count{{{labels}}} {count}\n");
        }
        return text.ToString();
    }

    static string Seconds(long micros) => (micros / 1_000_000d).ToString(CultureInfo.InvariantCulture);

    static string Escape(string value) => value.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n");
}
