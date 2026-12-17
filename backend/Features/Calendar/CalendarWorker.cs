using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.DataProtection;

namespace TalentFlow;

public sealed class CalendarWorker(Store db, CalendarClient client, ILogger<CalendarWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try { await db.SyncCalendarDeletion(client); await db.SyncCalendar(client); }
            catch (Exception e) { log.LogWarning("Calendar worker: {Type}", e.GetType().Name); }
            try { await Task.Delay(TimeSpan.FromSeconds(15), token); }
            catch (OperationCanceledException) { break; }
        }
    }
}

sealed record CalendarJob(Guid Id, Guid InterviewId, Guid UserId, string Provider);
sealed record CalendarInterview(Guid Id, Guid CompanyId, Guid InterviewerId, DateTime StartsAt, DateTime EndsAt, string Location, bool Cancelled, int Version, string Name);

public sealed partial class Store
{
    const string GoogleEvents = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
    const string MicrosoftEvents = "https://graph.microsoft.com/v1.0/me/events";

    /// <summary>
    /// Processes one queued calendar change: creates, updates or deletes the interviewer's
    /// external event. Failures are retried with exponential backoff (8 attempts).
    /// </summary>
    public Task SyncCalendar(CalendarClient client) => Transaction(async tx =>
    {
        if (!await tx.One<bool>("select pg_try_advisory_xact_lock(724304)")) return;
        var job = await tx.Find<CalendarJob>("""
            select id,interview_id,user_id,provider from calendar_sync
            where done_at is null and next_attempt<=now() and attempts<8
            order by next_attempt limit 1 for update skip locked
            """);
        if (job is null) return;
        try
        {
            await SyncEvent(tx, client, job);
            await tx.Execute("update calendar_sync set done_at=now(),last_error=null where id=@Id", new { job.Id });
        }
        catch (Exception e)
        {
            await tx.Execute("""
                update calendar_sync set attempts=attempts+1,last_error=@error,
                  next_attempt=now()+make_interval(secs=>least(3600,30*power(2,attempts)::int))
                where id=@Id
                """, new { job.Id, error = e is HttpRequestException ? e.Message : e.GetType().Name });
        }
    });

    static async Task SyncEvent(Tx tx, CalendarClient client, CalendarJob job)
    {
        var interview = await tx.Find<CalendarInterview>("""
            select i.id,i.company_id,i.interviewer_id,i.starts_at,i.ends_at,i.location,i.cancelled,i.version,a.name
            from interviews i join applications a on a.id=i.application_id where i.id=@InterviewId for update of i
            """, new { job.InterviewId });
        var refreshToken = await tx.Find<string>(
            "select refresh_token from calendar_connections where user_id=@UserId and provider=@Provider", new { job.UserId, job.Provider });
        if (interview is null || refreshToken is null) return;

        var existingEvent = await tx.Find<string>(
            "select event_id from calendar_events where interview_id=@InterviewId and user_id=@UserId and provider=@Provider",
            new { job.InterviewId, job.UserId, job.Provider });
        var hasAccess = await tx.Exists(
            "select 1 from company_users where id=@UserId and company_id=@CompanyId and active and role in ('Manager','Recruiter')",
            new { job.UserId, interview.CompanyId });
        // The event disappears when the interview is cancelled, reassigned or the user lost access.
        var remove = interview.Cancelled || interview.InterviewerId != job.UserId || !hasAccess;
        if (remove && existingEvent is null) return;

        var google = job.Provider == "Google";
        var protector = client.Tokens(job.UserId, job.Provider);
        var token = await client.Token(job.Provider, new() { ["grant_type"] = "refresh_token", ["refresh_token"] = protector.Unprotect(refreshToken) });
        if (token.TryGetProperty("refresh_token", out var rotated))
        {
            await tx.Execute("update calendar_connections set refresh_token=@token where user_id=@UserId and provider=@Provider",
                new { token = protector.Protect(rotated.GetString()!), job.UserId, job.Provider });
        }

        var http = client.Http();
        var root = google ? GoogleEvents : MicrosoftEvents;
        // A deterministic id makes a retried creation idempotent on Google's side.
        var eventId = existingEvent ?? interview.Id.ToString("N") + job.UserId.ToString("N");
        var method = remove ? HttpMethod.Delete : existingEvent is null ? HttpMethod.Post : google ? HttpMethod.Put : HttpMethod.Patch;
        var body = EventPayload(google, eventId, interview);
        if (!google && method == HttpMethod.Patch) body.Remove("transactionId");
        var authorization = new AuthenticationHeaderValue("Bearer", token.GetProperty("access_token").GetString());

        using var request = new HttpRequestMessage(method, method == HttpMethod.Post ? root : root + "/" + Uri.EscapeDataString(eventId));
        request.Headers.Authorization = authorization;
        if (!remove) request.Content = JsonContent.Create(body);
        using var response = await http.SendAsync(request);

        var googleDuplicate = google && method == HttpMethod.Post && response.StatusCode == HttpStatusCode.Conflict;
        if (googleDuplicate)
        {
            // A prior request may have reached Google before a network/DB failure.
            // Its deterministic id lets us update the same event to the latest version.
            using var recover = new HttpRequestMessage(HttpMethod.Put, root + "/" + Uri.EscapeDataString(eventId)) { Content = JsonContent.Create(body) };
            recover.Headers.Authorization = authorization;
            using var recovered = await http.SendAsync(recover);
            if (!recovered.IsSuccessStatusCode) throw new HttpRequestException("Calendar HTTP " + (int)recovered.StatusCode);
        }
        if (!remove && response.StatusCode == HttpStatusCode.NotFound)
        {
            // The event was deleted on the provider: forget it so the next sync recreates it.
            await tx.Execute("delete from calendar_events where interview_id=@Id and user_id=@UserId and provider=@Provider",
                new { interview.Id, job.UserId, job.Provider });
        }
        if (!(response.IsSuccessStatusCode || (remove && response.StatusCode == HttpStatusCode.NotFound) || googleDuplicate))
            throw new HttpRequestException("Calendar HTTP " + (int)response.StatusCode);

        if (remove)
        {
            await tx.Execute("delete from calendar_events where interview_id=@Id and provider=@Provider and user_id=@UserId",
                new { interview.Id, job.Provider, job.UserId });
            return;
        }
        if (response.IsSuccessStatusCode)
        {
            using var result = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            eventId = result.RootElement.GetProperty("id").GetString()!;
        }
        await tx.Execute("""
            insert into calendar_events(interview_id,provider,user_id,event_id,synced_version) values(@Id,@Provider,@UserId,@eventId,@Version)
            on conflict(interview_id,provider,user_id) do update set event_id=excluded.event_id,synced_version=excluded.synced_version
            """, new { interview.Id, job.Provider, job.UserId, eventId, interview.Version });
    }

    /// <summary>Only the candidate name, place and time leave TalentFlow; never notes or emails.</summary>
    static JsonObject EventPayload(bool google, string eventId, CalendarInterview interview)
    {
        var title = "Entretien TalentFlow — " + interview.Name;
        var start = interview.StartsAt.ToUniversalTime();
        var end = interview.EndsAt.ToUniversalTime();
        object payload = google
            ? new
            {
                id = eventId,
                summary = title,
                location = interview.Location,
                start = new { dateTime = start.ToString("O"), timeZone = "UTC" },
                end = new { dateTime = end.ToString("O"), timeZone = "UTC" },
            }
            : new
            {
                transactionId = eventId,
                subject = title,
                location = new { displayName = interview.Location },
                start = new { dateTime = start.ToString("s"), timeZone = "UTC" },
                end = new { dateTime = end.ToString("s"), timeZone = "UTC" },
            };
        return JsonSerializer.SerializeToNode(payload)!.AsObject();
    }
}
