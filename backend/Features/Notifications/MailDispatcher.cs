using System.Net;
using System.Net.Mail;
using System.Security.Claims;
using Dapper;
using Npgsql;

namespace TalentFlow;

sealed record OutboxMessage(Guid Id, string Recipient, string Subject, string Body, int Attempts);
sealed record OutboxCandidate(Guid Id, Guid? JourneyEventId);
sealed record JourneyMailWindow(string Timezone, int DayMask, int StartHour, int EndHour, string Holidays);

/// <summary>
/// Sends one outbox email per call. Delivery is "at least once": the row is locked while
/// sending and marked sent in the same transaction. Failures back off exponentially.
/// </summary>
public sealed class MailDispatcher(NpgsqlDataSource source, IConfiguration config, ILogger<MailDispatcher> logger)
{
    public async Task<int> Dispatch(CancellationToken token)
    {
        await using var connection = await source.OpenConnectionAsync(token);
        await using var transaction = await connection.BeginTransactionAsync(token);
        var candidate = await connection.QueryFirstOrDefaultAsync<OutboxCandidate>(new CommandDefinition("""
            select id,journey_event_id from mail_outbox where sent_at is null and cancelled_at is null and attempts<8 and next_attempt<=now()
            order by created_at,id limit 1
            """, transaction: transaction, cancellationToken: token));
        if (candidate is null) return 0;
        // Same lock order as closing/purging a dossier, before claiming its outbox row.
        if (candidate.JourneyEventId is Guid eventId)
            await connection.ExecuteAsync(new CommandDefinition("select id from applications where id=(select application_id from journey_events where id=@eventId) for update",
                new { eventId }, transaction, cancellationToken: token));
        var message = await connection.QueryFirstOrDefaultAsync<OutboxMessage>(new CommandDefinition("""
            select id,recipient,subject,body,attempts from mail_outbox
            where id=@Id and sent_at is null and cancelled_at is null and attempts<8 and next_attempt<=now()
            order by created_at for update skip locked limit 1
            """, new { candidate.Id }, transaction: transaction, cancellationToken: token));
        if (message is null) return 0;
        if (candidate.JourneyEventId is Guid journeyEvent)
        {
            var valid = await connection.ExecuteScalarAsync<bool>(new CommandDefinition("""
                select exists(select 1 from journey_events e join applications a on a.id=e.application_id
                  join candidate_journey p on p.application_id=a.id join users u on u.email=@Recipient
                  where e.id=@journeyEvent and e.cycle=p.cycle and a.status not in ('Hired','Rejected','Withdrawn')
                    and u.active and u.journey_email and (u.role<>'Candidate' or u.email_updates)
                    and (u.role='Candidate' and a.candidate_id=u.id or exists(select 1 from company_users m where m.id=u.id and m.company_id=a.company_id and m.active and m.role in ('Manager','Recruiter')))
                    and (e.kind='CandidateCompleted' or (p.completed_at is null
                      and exists(select 1 from journey_policies s where s.company_id=a.company_id and s.enabled)
                      and (e.kind<>'BeforeDue' or p.due_at>now()))))
                """, new { journeyEvent, message.Recipient }, transaction, cancellationToken: token));
            if (!valid)
            {
                await connection.ExecuteAsync(new CommandDefinition("update mail_outbox set cancelled_at=now() where id=@Id", message, transaction, cancellationToken: token));
                await transaction.CommitAsync(token);
                return 1;
            }
            var window = await connection.QuerySingleAsync<JourneyMailWindow>(new CommandDefinition("""
                select c.timezone,coalesce(p.day_mask,31) as day_mask,coalesce(p.start_hour,9) as start_hour,
                  coalesce(p.end_hour,17) as end_hour,coalesce(to_json(p.holidays)::text,'[]') as holidays
                from journey_events e join companies c on c.id=e.company_id left join journey_policies p on p.company_id=c.id where e.id=@journeyEvent
                """, new { journeyEvent }, transaction, cancellationToken: token));
            var policy = new JourneyPolicy(true,1,0,window.DayMask,window.StartHour,window.EndHour,System.Text.Json.JsonSerializer.Deserialize<DateOnly[]>(window.Holidays)!,0);
            var now = DateTimeOffset.UtcNow;
            if (!JourneyClock.InWindow(now, window.Timezone, policy))
            {
                await connection.ExecuteAsync(new CommandDefinition("update mail_outbox set next_attempt=@next where id=@Id",
                    new { message.Id, next = JourneyClock.TriggerAt(now, window.Timezone, policy, 0).UtcDateTime }, transaction, cancellationToken: token));
                await transaction.CommitAsync(token);
                return 1;
            }
        }
        try
        {
            await Send(message, token);
            await connection.ExecuteAsync(new CommandDefinition(
                "update mail_outbox set sent_at=now(),attempts=attempts+1,last_error=null where id=@Id",
                new { message.Id }, transaction, cancellationToken: token));
        }
        // Any delivery failure must count as an attempt: an uncaught one (malformed address, network
        // error) would roll back and leave the oldest message blocking the whole queue.
        catch (Exception e) when (e is not (OperationCanceledException or NpgsqlException))
        {
            logger.LogWarning("Mail delivery failed for outbox message {Id}, attempt {Attempt} ({Type})", message.Id, message.Attempts + 1, e.GetType().Name);
            await connection.ExecuteAsync(new CommandDefinition(
                "update mail_outbox set attempts=attempts+1,last_error=@error,next_attempt=now()+(@delay * interval '1 second') where id=@Id",
                new { message.Id, error = e.GetType().Name, delay = Math.Min(3600, Math.Pow(2, message.Attempts) * 5) }, transaction, cancellationToken: token));
        }
        await transaction.CommitAsync(token);
        return 1;
    }

    async Task Send(OutboxMessage outbox, CancellationToken token)
    {
        var host = config["Mail:Host"] ?? throw new InvalidOperationException("SMTP host not configured.");
        using var smtp = new SmtpClient(host, config.GetValue("Mail:Port", 1025))
        {
            EnableSsl = config.GetValue("Mail:StartTls", false),
            Timeout = 15000,
        };
        if (!string.IsNullOrEmpty(config["Mail:Username"])) smtp.Credentials = new NetworkCredential(config["Mail:Username"], config["Mail:Password"]);
        using var message = new MailMessage(config["Mail:From"] ?? "talentflow@localhost.test", outbox.Recipient, outbox.Subject, outbox.Body);
        // Stable per outbox row: lets mail servers and tests spot a duplicate delivery.
        message.Headers.Add("X-TalentFlow-Message-Id", outbox.Id.ToString());
        message.Headers.Add("Message-ID", $"<{outbox.Id:N}@{message.From!.Host}>");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        try { await smtp.SendMailAsync(message, timeout.Token); }
        catch (OperationCanceledException) when (!token.IsCancellationRequested) { throw new SmtpException("SMTP timeout"); }
    }
}

public sealed class MailWorker(MailDispatcher dispatcher, ILogger<MailWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                if (await dispatcher.Dispatch(stoppingToken) == 0) await Task.Delay(1000, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception e)
            {
                logger.LogError("Mail worker encountered {Type}", e.GetType().Name);
                await Task.Delay(5000, stoppingToken);
            }
        }
    }
}

public sealed record OutboxRow(Guid Id, string Recipient, string Subject, int Attempts, DateTime? SentAt, DateTime NextAttempt, string? LastError, DateTime CreatedAt, DateTime? CancelledAt) : IRow;

public static class NotificationEndpoints
{
    public static void MapNotificationAdmin(this WebApplication app)
    {
        var admin = app.MapGroup("/api/admin/notifications").RequireAuthorization("manager");
        admin.MapGet("", (Store db, ClaimsPrincipal u) => db.List<OutboxRow>("""
            select id,recipient,subject,attempts,sent_at,next_attempt,last_error,created_at,cancelled_at
            from mail_outbox where company_id=@company order by created_at desc limit 100
            """, new { company = u.Company() }));
        admin.MapPost("/{id:guid}/retry", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            var retried = await db.Execute(
                "update mail_outbox set attempts=0,next_attempt=now(),last_error=null where id=@id and company_id=@company and sent_at is null and cancelled_at is null",
                new { id, company = u.Company() });
            if (retried == 0) throw new DomainError(404, "Message introuvable ou déjà envoyé.");
            return Results.NoContent();
        });
    }
}
