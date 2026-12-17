using System.Security.Claims;

namespace TalentFlow;

public record NotificationPreferences(bool EmailUpdates, bool EmailInterviews, bool JourneyInApp = true, bool JourneyEmail = false);
public sealed record NotificationPreferencesRow(bool EmailUpdates, bool EmailInterviews, bool JourneyInApp, bool JourneyEmail) : IRow;
public sealed record NotificationRow(Guid Id, string Subject, string Body, DateTime? ReadAt, DateTime CreatedAt) : IRow;
public sealed record NotificationCounts(long Total, long Unread) : IRow;
public sealed record NotificationPage(List<NotificationRow> Items, int Page, NotificationCounts Counts);

public static class NotificationCenter
{
    const int PageSize = 20;
    // Candidates see all their notifications; staff only those of the current company
    // (plus personal ones without company).
    const string Visible = "user_id=@user and (@candidate or company_id is null or company_id=@company)";

    public static void MapNotificationCenter(this WebApplication app)
    {
        var api = app.MapGroup("/api/notifications").RequireAuthorization();

        api.MapGet("", async (Store db, ClaimsPrincipal u, int? page, bool? unread) =>
        {
            var number = Math.Clamp(page ?? 1, 1, 100000);
            var args = new { user = u.UserId(), company = u.CompanyOrNull(), candidate = u.IsInRole("Candidate"), unread = unread ?? false, offset = (number - 1) * PageSize };
            var items = await db.List<NotificationRow>($"""
                select id,subject,body,read_at,created_at from notifications
                where {Visible} and (not @unread or read_at is null)
                order by created_at desc,id limit {PageSize} offset @offset
                """, args);
            var counts = await db.One<NotificationCounts>(
                $"select count(*) as total,count(*) filter(where read_at is null) as unread from notifications where {Visible}", args);
            return new NotificationPage(items, number, counts);
        });

        api.MapPost("/{id:guid}/read", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            var updated = await db.Execute($"update notifications set read_at=now() where id=@id and {Visible}",
                new { id, user = u.UserId(), company = u.CompanyOrNull(), candidate = u.IsInRole("Candidate") });
            if (updated == 0) throw new DomainError(404, "Notification introuvable.");
            return Results.NoContent();
        });

        api.MapPost("/read-all", async (Store db, ClaimsPrincipal u) =>
        {
            await db.Execute($"update notifications set read_at=now() where read_at is null and {Visible}",
                new { user = u.UserId(), company = u.CompanyOrNull(), candidate = u.IsInRole("Candidate") });
            return Results.NoContent();
        });

        api.MapGet("/preferences", (Store db, ClaimsPrincipal u) => db.One<NotificationPreferencesRow>(
            "select email_updates,email_interviews,journey_in_app,journey_email from users where id=@user", new { user = u.UserId() }));

        api.MapPut("/preferences", async (NotificationPreferences input, Store db, ClaimsPrincipal u) =>
        {
            await db.Execute("update users set email_updates=@EmailUpdates,email_interviews=@EmailInterviews,journey_in_app=@JourneyInApp,journey_email=@JourneyEmail where id=@user",
                new { input.EmailUpdates, input.EmailInterviews, input.JourneyInApp, input.JourneyEmail, user = u.UserId() });
            return Results.NoContent();
        });
    }
}
