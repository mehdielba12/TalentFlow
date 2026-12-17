using System.Globalization;
using System.Security.Claims;
using System.Text;
using System.Data;
using Dapper;

namespace TalentFlow;

public sealed record ReportSummary(long Total, long Hired, decimal AverageDays) : IRow;
public sealed record FunnelStep(string Stage, long Entered, decimal Conversion) : IRow;
public sealed record DailyCount(string Day, long Count) : IRow;
public sealed record StatusCount(string Status, long Count) : IRow;
public sealed record JobCount(Guid JobId, string Title, long Applications, long Hired) : IRow;
public sealed record StageDuration(string Stage, decimal Days) : IRow;
public sealed record RecruitmentReport(ReportSummary Summary, List<FunnelStep> Funnel, List<DailyCount> Daily, long TodayInterviews,
    List<DailyCount> Trend, List<StatusCount> Statuses, List<JobCount> Jobs, List<StageDuration> StageDays);
public sealed record ReportRow(string Name, string Email, string Title, string Status, DateTime CreatedAt, DateTime? ClosedAt);
sealed record StageCount(string Stage, long Entered);

public static class ReportEndpoints
{
    public static void MapReports(this WebApplication app)
    {
        var api = app.MapGroup("/api/reports").RequireAuthorization("staff");
        api.MapGet("", (Store db, ClaimsPrincipal u, string? from, string? to, Guid? job) => db.Report(u.Company(), from, to, job));

        api.MapGet("/csv", async (HttpContext context, Store db, ClaimsPrincipal u, string? from, string? to, Guid? job) =>
            await db.WriteReportCsv(context, u.Company(), from, to, job));

        api.MapGet("/pdf", async (Store db, ClaimsPrincipal u, string? from, string? to, Guid? job) =>
        {
            var report = await db.Report(u.Company(), from, to, job);
            var lines = new List<string>
            {
                "TalentFlow - Rapport de recrutement",
                $"Genere le {DateTime.UtcNow:yyyy-MM-dd HH:mm} UTC",
                $"Candidatures : {report.Summary.Total}",
                $"Recrutements : {report.Summary.Hired}",
                $"Duree moyenne du recrutement : {report.Summary.AverageDays} jours",
                "",
                "Transitions et conversion :",
            };
            lines.AddRange(report.Funnel.Select(step => $"{step.Stage} : {step.Entered} dossiers - conversion {step.Conversion}%"));
            return Results.File(ReportPdf.Build(lines), "application/pdf", "rapport-recrutement.pdf");
        });
    }

    /// <summary>Quotes a CSV cell and neutralises spreadsheet formulas (=, +, -, @).</summary>
    internal static string Cell(object? value)
    {
        var text = value?.ToString() ?? "";
        if (text.TrimStart() is ['=' or '+' or '-' or '@', ..]) text = "'" + text;
        return "\"" + text.Replace("\"", "\"\"") + "\"";
    }
}

public sealed partial class Store
{
    const string ReportWhere = "a.company_id=@company and (@from::timestamptz is null or a.created_at>=@from) and (@to::timestamptz is null or a.created_at<@to) and (@job::uuid is null or a.job_id=@job)";
    static readonly string[] FunnelStages = ["Received", "Shortlisted", "Interview", "Offered", "Hired"];

    static object ReportArgs(Guid company, string? from, string? to, Guid? job)
    {
        DateTime? Parse(string? value)
        {
            if (string.IsNullOrEmpty(value)) return null;
            if (!DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var date)) throw new DomainError(400, "Date invalide.");
            return date.UtcDateTime;
        }
        var start = Parse(from);
        var end = Parse(to);
        if (start > end) throw new DomainError(400, "Intervalle invalide.");
        return new { company, from = start, to = end, job };
    }

    public async Task WriteReportCsv(HttpContext context, Guid company, string? from, string? to, Guid? job, int limit = 50000)
    {
        limit = Math.Clamp(limit, 1, 100000);
        var args = new DynamicParameters(ReportArgs(company, from, to, job));
        args.Add("limit", limit);
        await using var connection = await source.OpenConnectionAsync(context.RequestAborted);
        await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.RepeatableRead, context.RequestAborted);
        var total = await connection.QuerySingleAsync<long>(new CommandDefinition($"select count(*) from applications a where {ReportWhere}", args, transaction, cancellationToken: context.RequestAborted));
        context.Response.ContentType = "text/csv; charset=utf-8";
        context.Response.Headers.ContentDisposition = "attachment; filename=candidatures.csv";
        context.Response.Headers["X-Export-Truncated"] = total > limit ? "true" : "false";
        context.Response.Headers["X-Export-Limit"] = limit.ToString(CultureInfo.InvariantCulture);
        context.Response.Headers["X-Export-Total"] = total.ToString(CultureInfo.InvariantCulture);
        await using var writer = new StreamWriter(context.Response.Body, new UTF8Encoding(true), 65536, leaveOpen: true);
        await writer.WriteLineAsync("Nom,Email,Poste,Statut,Reçue le,Clôturée le");
        await foreach (var row in connection.QueryUnbufferedAsync<ReportRow>(
            $"select a.name,a.email,j.title,a.status,a.created_at,a.closed_at from applications a join jobs j on j.id=a.job_id where {ReportWhere} order by a.created_at desc,a.id limit @limit", args, transaction).WithCancellation(context.RequestAborted))
        {
            await writer.WriteLineAsync(string.Join(',', new object?[] { row.Name, row.Email, row.Title, row.Status, row.CreatedAt.ToString("O"), row.ClosedAt?.ToString("O") }.Select(ReportEndpoints.Cell)));
        }
        await writer.FlushAsync(context.RequestAborted);
        await transaction.CommitAsync(context.RequestAborted);
    }

    /// <summary>Volume, hires, average time to hire and stage-to-stage conversion.</summary>
    public async Task<RecruitmentReport> Report(Guid company, string? from, string? to, Guid? job)
    {
        var args = ReportArgs(company, from, to, job);
        var summary = await One<ReportSummary>($"""
            select count(*) as total,count(*) filter(where status='Hired') as hired,
              coalesce(round(avg(extract(epoch from (closed_at-created_at))/86400) filter(where status='Hired')::numeric,1),0) as average_days
            from applications a where {ReportWhere}
            """, args);
        var reached = (await List<StageCount>(
                $"select h.new_status as stage,count(distinct a.id) as entered from applications a join history h on h.application_id=a.id where {ReportWhere} group by h.new_status",
                args))
            .ToDictionary(s => s.Stage, s => s.Entered);
        var funnel = new List<FunnelStep>();
        var previous = summary.Total;
        foreach (var stage in FunnelStages)
        {
            var entered = reached.GetValueOrDefault(stage);
            funnel.Add(new FunnelStep(stage, entered, previous == 0 ? 0 : Math.Round(100m * entered / previous, 1)));
            previous = entered;
        }
        var daily = await List<DailyCount>($"select to_char(a.created_at at time zone 'UTC','YYYY-MM-DD') as day,count(*) as count from applications a where {ReportWhere} and a.created_at>=(date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')-interval '6 days' group by day order by day", args);
        var today = await One<long>("select count(*) from interviews i join companies c on c.id=i.company_id where i.company_id=@company and not i.cancelled and (i.starts_at at time zone c.timezone)::date=(now() at time zone c.timezone)::date", new { company });
        var trendArgs = new DynamicParameters(args);
        // Preserve the existing cohort filters. Only an entirely unspecified range defaults to 30 UTC days.
        trendArgs.Add("defaultRange", string.IsNullOrEmpty(from) && string.IsNullOrEmpty(to));
        var trend = await List<DailyCount>($"""
            select to_char(a.created_at at time zone 'UTC','YYYY-MM-DD') as day,count(*) as count
            from applications a where {ReportWhere}
              and (not @defaultRange or (a.created_at >= (date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')-interval '29 days'
                and a.created_at < (date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')+interval '1 day'))
            group by day order by day
            """, trendArgs);
        var statuses = await List<StatusCount>($"select a.status,count(*) as count from applications a where {ReportWhere} group by a.status order by a.status", args);
        var jobs = await List<JobCount>($"""
            select a.job_id,j.title,count(*) as applications,count(*) filter(where a.status='Hired') as hired
            from applications a join jobs j on j.id=a.job_id and j.company_id=a.company_id
            where {ReportWhere} group by a.job_id,j.title order by applications desc,j.title,a.job_id limit 6
            """, args);
        // Only completed stays are measured; an open stage has no observed exit yet.
        // The date range selects applications, not individual history events.
        var stageDays = await List<StageDuration>($"""
            with stays as (
              select h.new_status as stage,h.created_at,
                lead(h.created_at) over(partition by h.application_id order by h.created_at,h.id) as exited_at
              from applications a join history h on h.application_id=a.id where {ReportWhere}
            )
            select stage,round(avg(extract(epoch from (exited_at-created_at))/86400)::numeric,1) as days
            from stays where exited_at is not null group by stage order by days desc,stage
            """, args);
        return new RecruitmentReport(summary, funnel, daily, today, trend, statuses, jobs, stageDays);
    }
}

/// <summary>Minimal one-page PDF (Helvetica, ASCII) without a third-party library.</summary>
public static class ReportPdf
{
    public static byte[] Build(IEnumerable<string> lines)
    {
        static string Safe(string s) => new(s.Normalize(NormalizationForm.FormD)
            .Where(c => c < 128 && c != '(' && c != ')' && c != '\\' && !char.IsControl(c)).ToArray());
        var stream = "BT /F1 12 Tf 50 780 Td " + string.Join(" 0 -24 Td ", lines.Select(l => $"({Safe(l)}) Tj")) + " ET";
        var objects = new[]
        {
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            $"<< /Length {Encoding.ASCII.GetByteCount(stream)} >>\nstream\n{stream}\nendstream",
        };
        var text = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objects.Length; i++)
        {
            offsets.Add(Encoding.ASCII.GetByteCount(text.ToString()));
            text.Append($"{i + 1} 0 obj\n{objects[i]}\nendobj\n");
        }
        var start = Encoding.ASCII.GetByteCount(text.ToString());
        text.Append("xref\n0 6\n0000000000 65535 f \n");
        foreach (var offset in offsets) text.Append($"{offset:0000000000} 00000 n \n");
        text.Append($"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(text.ToString());
    }
}
