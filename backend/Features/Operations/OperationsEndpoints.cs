using System.Globalization;
using System.Security.Claims;

namespace TalentFlow;

public sealed record MailHealthRow(long Pending, long Failed) : IRow;
public sealed record CalendarHealthRow(long Failed) : IRow;
public sealed record BackupRow(DateTime CreatedAt) : IRow;
sealed record QueueGauges(long MailPending, long MailFailed, long CalendarFailed, long StoragePendingDeletions, long DocumentsInDatabase, decimal BackupLastSuccess);

public static class OperationsEndpoints
{
    public static void MapOperations(this WebApplication app)
    {
        // Scraped by Prometheus on the internal network; Nginx only exposes /api/.
        app.MapGet("/metrics", async (Store db, RequestMetrics metrics) =>
        {
            var gauges = await db.One<QueueGauges>("""
                select (select count(*) from mail_outbox where sent_at is null and cancelled_at is null) as mail_pending,
                  (select count(*) from mail_outbox where sent_at is null and cancelled_at is null and attempts>=8) as mail_failed,
                  ((select count(*) from calendar_sync where done_at is null and attempts>=8)+(select count(*) from calendar_deletions where done_at is null and attempts>=8)) as calendar_failed,
                  (select count(*) from storage_garbage) as storage_pending_deletions,
                  (select count(*) from documents where storage_key is null) as documents_in_database,
                  coalesce((select extract(epoch from max(created_at)) from operations_events where kind='Backup'),0) as backup_last_success
                """);
            var text = metrics.Render() + string.Join("", new (string Name, object Value)[]
            {
                ("mail_pending", gauges.MailPending),
                ("mail_failed", gauges.MailFailed),
                ("calendar_failed", gauges.CalendarFailed),
                ("storage_pending_deletions", gauges.StoragePendingDeletions),
                ("documents_in_database", gauges.DocumentsInDatabase),
                ("backup_last_success", gauges.BackupLastSuccess),
            }.Select(g => $"talentflow_{g.Name} {Convert.ToString(g.Value, CultureInfo.InvariantCulture)}\n"));
            return Results.Text(text, "text/plain; version=0.0.4");
        });

        app.MapGet("/api/operations", async (Store db, ClaimsPrincipal u) =>
        {
            var company = u.Company();
            return new
            {
                mail = await db.List<MailHealthRow>(
                    "select count(*) filter(where sent_at is null and cancelled_at is null) as pending,count(*) filter(where sent_at is null and cancelled_at is null and attempts>=8) as failed from mail_outbox where company_id=@company",
                    new { company }),
                calendar = await db.List<CalendarHealthRow>(
                    "select ((select count(*) from calendar_sync s join interviews i on i.id=s.interview_id where i.company_id=@company and s.done_at is null and s.attempts>=8)+(select count(*) from calendar_deletions where company_id=@company and done_at is null and attempts>=8)) as failed",
                    new { company }),
                backups = await db.List<BackupRow>("select created_at from operations_events where kind='Backup' order by created_at desc limit 5"),
            };
        }).RequireAuthorization("manager");
    }
}
