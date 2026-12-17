using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;

namespace TalentFlow.Tests;

public class PipelineTests
{
    [Theory]
    [InlineData("Received", "Shortlisted")]
    [InlineData("Shortlisted", "Interview")]
    [InlineData("Interview", "Offered")]
    [InlineData("Offered", "Hired")]
    [InlineData("Received", "Rejected")]
    [InlineData("Offered", "Rejected")]
    public void Allows_forward_steps_and_rejection(string from, string to) => Assert.True(Pipeline.Allows(from, to));

    [Theory]
    [InlineData("Received", "Interview")] // skipping a stage
    [InlineData("Interview", "Shortlisted")] // going back
    [InlineData("Hired", "Rejected")]
    [InlineData("Rejected", "Received")]
    [InlineData("Withdrawn", "Received")]
    [InlineData("Unknown", "Received")]
    public void Refuses_other_transitions(string from, string to) => Assert.False(Pipeline.Allows(from, to));

    [Fact]
    public void Closed_statuses_have_no_transition()
    {
        foreach (var status in Pipeline.Closed)
        {
            Assert.True(Pipeline.IsClosed(status));
            Assert.Empty(Pipeline.Transitions[status]);
        }
    }
}

public class MigrationDiscoveryTests : IDisposable
{
    readonly string directory = Directory.CreateTempSubdirectory("talentflow-migrations").FullName;

    public void Dispose() => Directory.Delete(directory, recursive: true);

    void Write(string name) => File.WriteAllText(Path.Combine(directory, name), "select 1;");

    [Fact]
    public void Orders_files_by_version_and_ignores_other_files()
    {
        Write("schema10.sql");
        Write("schema.sql");
        Write("schema2.sql");
        for (var i = 3; i <= 9; i++) Write($"schema{i}.sql");
        Write("schema-notes.sql");
        Write("README.md");

        var versions = Migrations.Discover(directory).Select(m => m.Version);

        Assert.Equal(Enumerable.Range(1, 10), versions);
    }

    [Fact]
    public void Rejects_a_gap_between_versions()
    {
        Write("schema.sql");
        Write("schema3.sql");

        var error = Assert.Throws<InvalidOperationException>(() => Migrations.Discover(directory));
        Assert.Contains("Migration 2 is missing", error.Message);
    }

    [Fact]
    public void The_api_ships_contiguous_migrations()
    {
        var migrations = Migrations.Discover(AppContext.BaseDirectory);
        Assert.True(migrations.Count >= 8);
    }
}

public class LocalTimeTests
{
    [Fact]
    public void Writes_the_slot_in_the_company_time_zone()
    {
        // Tokyo has no daylight saving time: 13:00 UTC is always 22:00 there.
        var start = new DateTimeOffset(2026, 10, 12, 13, 0, 0, TimeSpan.Zero);

        var text = LocalTime.Slot(start, start.AddHours(1), "Asia/Tokyo");

        Assert.Contains("de 22:00 à 23:00", text);
        Assert.Contains("Asia/Tokyo", text);
    }

    [Fact]
    public void Shows_both_days_when_the_slot_crosses_midnight()
    {
        var start = new DateTimeOffset(2026, 10, 12, 14, 30, 0, TimeSpan.Zero);

        var text = LocalTime.Slot(start, start.AddHours(1), "Asia/Tokyo");

        Assert.Contains("23:30", text);
        Assert.Contains("13 octobre 2026 à 00:30", text);
    }

    [Fact]
    public void Falls_back_to_utc_for_an_unknown_zone()
    {
        var start = new DateTimeOffset(2026, 10, 12, 13, 0, 0, TimeSpan.Zero);

        var text = LocalTime.Slot(start, start.AddHours(1), "Mars/Olympus");

        Assert.Contains("13:00", text);
        Assert.Contains("UTC", text);
        Assert.False(LocalTime.IsKnownZone("Mars/Olympus"));
    }
}

public class RowJsonTests
{
    sealed record SampleRow(Guid JobId, string CvFilename) : IRow;
    sealed record SampleInput(Guid JobId, string CvFilename);

    static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        TypeInfoResolver = new DefaultJsonTypeInfoResolver().WithAddedModifier(RowJson.SnakeCaseRows),
    };

    [Fact]
    public void Rows_keep_the_snake_case_contract()
    {
        var json = JsonSerializer.Serialize(new SampleRow(Guid.Empty, "cv.pdf"), Options);
        Assert.Contains("\"job_id\"", json);
        Assert.Contains("\"cv_filename\"", json);
    }

    [Fact]
    public void Other_records_stay_camel_case()
    {
        var json = JsonSerializer.Serialize(new SampleInput(Guid.Empty, "cv.pdf"), Options);
        Assert.Contains("\"jobId\"", json);
        Assert.Contains("\"cvFilename\"", json);
    }
}

public class LoginThrottleTests
{
    [Fact]
    public async Task Blocks_an_address_after_repeated_failures()
    {
        using var counters = new MemoryCounterStore();
        var throttle = new LoginThrottle(counters);
        for (var i = 0; i < LoginThrottle.MaxFailures - 1; i++) await throttle.Failed("a@example.test");
        Assert.False(await throttle.IsBlocked("a@example.test"));

        await throttle.Failed("a@example.test");

        Assert.True(await throttle.IsBlocked("a@example.test"));
        Assert.False(await throttle.IsBlocked("b@example.test"));
    }

    [Fact]
    public async Task A_successful_login_resets_the_counter()
    {
        using var counters = new MemoryCounterStore();
        var throttle = new LoginThrottle(counters);
        for (var i = 0; i < LoginThrottle.MaxFailures - 1; i++) await throttle.Failed("a@example.test");

        await throttle.Succeeded("a@example.test");
        await throttle.Failed("a@example.test");

        Assert.False(await throttle.IsBlocked("a@example.test"));
    }
}

public class RequestMetricsTests
{
    [Fact]
    public void Renders_legacy_counters_and_a_route_histogram()
    {
        var metrics = new RequestMetrics();
        metrics.Add("GET", "/api/jobs", 200, TimeSpan.FromMilliseconds(30));
        metrics.Add("GET", "/api/jobs", 500, TimeSpan.FromSeconds(2));

        var text = metrics.Render();

        Assert.Contains("talentflow_requests_total 2", text);
        Assert.Contains("talentflow_errors_total 1", text);
        Assert.Contains("talentflow_http_request_duration_seconds_bucket{method=\"GET\",route=\"/api/jobs\",status=\"2xx\",le=\"0.05\"} 1", text);
        Assert.Contains("talentflow_http_request_duration_seconds_bucket{method=\"GET\",route=\"/api/jobs\",status=\"2xx\",le=\"0.025\"} 0", text);
        Assert.Contains("talentflow_http_request_duration_seconds_count{method=\"GET\",route=\"/api/jobs\",status=\"5xx\"} 1", text);
    }
}

public class PdfUploadTests
{
    [Fact]
    public void Recognises_the_pdf_signature_and_trailer()
    {
        Assert.True(PdfUpload.IsPdf(Encoding.ASCII.GetBytes("%PDF-1.4\nbody\n%%EOF\n")));
        Assert.False(PdfUpload.IsPdf(Encoding.ASCII.GetBytes("<html>not a pdf %%EOF</html>")));
        Assert.False(PdfUpload.IsPdf(Encoding.ASCII.GetBytes("%PDF-1.4 truncated file")));
    }

    [Theory]
    [InlineData("C:\\Users\\me\\cv.pdf", "cv.pdf")]
    [InlineData("../../etc/cv.pdf", "cv.pdf")]
    [InlineData("my \"best\"\ncv.pdf", "my bestcv.pdf")]
    public void Keeps_a_safe_base_name(string uploaded, string expected) => Assert.Equal(expected, PdfUpload.SafeName(uploaded));
}
