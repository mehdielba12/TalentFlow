using System.Net.Http.Json;
using System.Text.Json;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class ReportChartTests(DatabaseFixture db)
{
    [Fact]
    public async Task Chart_fields_follow_company_job_and_cohort_dates_and_measure_completed_stays()
    {
        var (company, _) = await db.Company("atlas");
        var (other, _) = await db.Company("nova");
        var application = await db.Application(company, "Hired");
        var excluded = await db.Application(company);
        await db.Application(other);
        var job = await db.Store.One<Guid>("select job_id from applications where id=@application", new { application });
        var start = DateTime.UtcNow.Date.AddDays(-5);
        await db.Store.Execute("update applications set created_at=@start,closed_at=@end where id=@application", new { application, start, end = start.AddDays(4) });
        await db.Store.Execute("""
            insert into history(application_id,actor,new_status,note,created_at) values
              (@application,'Test','Received','',@start),
              (@application,'Test','Shortlisted','',@second),
              (@application,'Test','Hired','',@third)
            """, new { application, start, second = start.AddDays(1.5), third = start.AddDays(4) });
        var report = await db.Store.Report(company, start.ToString("O"), start.AddDays(1).ToString("O"), job);
        Assert.Equal(1, report.Summary.Total);
        Assert.Equal(new DailyCount(start.ToString("yyyy-MM-dd"), 1), Assert.Single(report.Trend));
        Assert.Equal(new StatusCount("Hired", 1), Assert.Single(report.Statuses));
        var top = Assert.Single(report.Jobs);
        Assert.Equal(job, top.JobId);
        Assert.Equal(1, top.Applications);
        Assert.Equal(1, top.Hired);
        Assert.Contains(new StageDuration("Received", 1.5m), report.StageDays);
        Assert.Contains(new StageDuration("Shortlisted", 2.5m), report.StageDays);
        Assert.DoesNotContain(report.StageDays, s => s.Stage == "Hired");
        var empty = await db.Store.Report(company, start.AddDays(-10).ToString("O"), start.AddDays(-9).ToString("O"), job);
        Assert.Empty(empty.Trend);
        Assert.Empty(empty.Statuses);
        Assert.Empty(empty.Jobs);
        Assert.Empty(empty.StageDays);

        await using var factory = new ApiFactory(db);
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
        (await client.PostAsJsonAsync("/api/auth/login", new { email = "recruiter@atlas.test", password = DatabaseFixture.DemoPassword })).EnsureSuccessStatusCode();
        var json = await client.GetFromJsonAsync<JsonElement>("/api/reports?job=" + job);
        Assert.Equal(job, json.GetProperty("jobs")[0].GetProperty("job_id").GetGuid());
        Assert.True(json.TryGetProperty("stageDays", out _));
        Assert.True(json.TryGetProperty("daily", out _));
        Assert.True(json.TryGetProperty("todayInterviews", out _));
    }

    [Fact]
    public async Task Default_trend_is_thirty_utc_days_without_changing_summary_or_daily()
    {
        var (company, _) = await db.Company("atlas");
        var application = await db.Application(company);
        var job = await db.Store.One<Guid>("select job_id from applications where id=@application", new { application });
        await db.Store.Execute("update applications set created_at=@created where id=@application", new { application, created = DateTime.UtcNow.Date.AddDays(-30) });
        var report = await db.Store.Report(company, null, null, job);
        Assert.Equal(1, report.Summary.Total);
        Assert.Empty(report.Daily);
        Assert.Empty(report.Trend);
        await db.Store.Execute("update applications set created_at=@created where id=@application", new { application, created = DateTime.UtcNow.Date.AddDays(-29) });
        Assert.Single((await db.Store.Report(company, null, null, job)).Trend);
    }
}
