using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using Microsoft.AspNetCore.DataProtection;

namespace TalentFlow;

sealed record CalendarDeletionJob(Guid Id, Guid UserId, string Provider, string EventId, string? RefreshToken);
public sealed record CalendarDeletionStatus(Guid Id, string Provider, int Attempts, DateTime NextAttempt, DateTime? DoneAt, string? LastError);

public static class CalendarDeletionEndpoints
{
    public static void MapCalendarDeletions(this WebApplication app)
    {
        var group = app.MapGroup("/api/operations/calendar-deletions").RequireAuthorization("manager");
        group.MapGet("", (Store db, ClaimsPrincipal u) => db.List<CalendarDeletionStatus>("""
            select id,provider,attempts,next_attempt,done_at,last_error from calendar_deletions
            where company_id=@company order by created_at desc limit 100
            """, new { company = u.Company() }));
        group.MapPost("/{id:guid}/retry", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            var changed = await db.Execute("""
                update calendar_deletions d set attempts=0,next_attempt=now(),last_error=null
                where d.id=@id and d.company_id=@company and done_at is null
                  and (d.refresh_token is not null or exists(select 1 from calendar_connections c where c.user_id=d.user_id and c.provider=d.provider))
                """, new { id, company = u.Company() });
            if (changed == 0) throw new DomainError(409, "Suppression terminée, introuvable ou reconnexion du calendrier nécessaire.");
            return Results.NoContent();
        });
    }
}

public sealed partial class Store
{
    static Task QueueCalendarDeletions(Tx tx, string where, object args) => tx.Execute($"""
        insert into calendar_deletions(company_id,user_id,provider,event_id,refresh_token)
        select i.company_id,e.user_id,e.provider,e.event_id,c.refresh_token
        from calendar_events e join interviews i on i.id=e.interview_id
        left join calendar_connections c on c.user_id=e.user_id and c.provider=e.provider
        where {where} on conflict(user_id,provider,event_id) do nothing
        """, args);

    public Task DisconnectCalendar(Guid user, string provider) => Transaction(async tx =>
    {
        await tx.Execute("select pg_advisory_xact_lock(724304)");
        // Serialize with a sync already sending an external request; only then capture its event ids.
        await tx.Execute("select id from interviews where id in(select interview_id from calendar_events where user_id=@user and provider=@provider) order by id for update", new { user, provider });
        await QueueCalendarDeletions(tx, "e.user_id=@user and e.provider=@provider", new { user, provider });
        await tx.Execute("delete from calendar_connections where user_id=@user and provider=@provider", new { user, provider });
        await tx.Execute("delete from calendar_sync where user_id=@user and provider=@provider", new { user, provider });
        await tx.Execute("delete from calendar_events where user_id=@user and provider=@provider", new { user, provider });
    });

    public Task SyncCalendarDeletion(CalendarClient client) => Transaction(async tx =>
    {
        if (!await tx.One<bool>("select pg_try_advisory_xact_lock(724304)")) return;
        // Never retain cleanup credentials indefinitely. Unresolved rows remain visible to operators.
        await tx.Execute("""
            update calendar_deletions set refresh_token=null,attempts=8,last_error='CredentialsExpired: reconnect calendar'
            where done_at is null and created_at<now()-interval '7 days' and refresh_token is not null;
            delete from calendar_deletions where done_at<now()-interval '30 days';
            """);
        var job = await tx.Find<CalendarDeletionJob>("""
            select id,user_id,provider,event_id,refresh_token from calendar_deletions
            where done_at is null and attempts<8 and next_attempt<=now()
            order by next_attempt,id limit 1 for update skip locked
            """);
        if (job is null) return;
        // The calendar advisory lock also serializes refresh-token rotation with normal sync.
        try
        {
            var protectedToken = await tx.Find<string>("select refresh_token from calendar_connections where user_id=@UserId and provider=@Provider", job)
                ?? await tx.Find<string>("select refresh_token from calendar_deletions where id=@Id", job);
            if (protectedToken is null) throw new InvalidOperationException("Credentials unavailable");
            var protector = client.Tokens(job.UserId, job.Provider);
            var token = await client.Token(job.Provider, new() { ["grant_type"] = "refresh_token", ["refresh_token"] = protector.Unprotect(protectedToken) });
            if (token.TryGetProperty("refresh_token", out var rotated))
            {
                var encrypted = protector.Protect(rotated.GetString()!);
                await tx.Execute("update calendar_deletions set refresh_token=@encrypted where user_id=@UserId and provider=@Provider and done_at is null and created_at>=now()-interval '7 days'", new { encrypted, job.UserId, job.Provider });
                await tx.Execute("update calendar_connections set refresh_token=@encrypted where user_id=@UserId and provider=@Provider", new { encrypted, job.UserId, job.Provider });
            }
            using var request = new HttpRequestMessage(HttpMethod.Delete,
                (job.Provider == "Google" ? GoogleEvents : MicrosoftEvents) + "/" + Uri.EscapeDataString(job.EventId));
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.GetProperty("access_token").GetString());
            using var response = await client.Http().SendAsync(request);
            if (!response.IsSuccessStatusCode && response.StatusCode is not (HttpStatusCode.NotFound or HttpStatusCode.Gone))
                throw new HttpRequestException("Calendar HTTP " + (int)response.StatusCode);
            await tx.Execute("update calendar_deletions set done_at=now(),refresh_token=null,last_error=null,attempts=attempts+1 where id=@Id", job);
        }
        catch (Exception e)
        {
            await tx.Execute("""
                update calendar_deletions set attempts=attempts+1,last_error=@error,
                  next_attempt=now()+make_interval(secs=>least(3600,30*power(2,attempts)::int)) where id=@Id
                """, new { job.Id, error = e is HttpRequestException ? e.Message : e.GetType().Name });
        }
    });
}
