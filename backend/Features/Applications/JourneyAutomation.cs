using System.Security.Claims;

namespace TalentFlow;

public sealed record JourneyPolicy(bool Enabled, int ReminderDays, int OverdueDays, int DayMask, int StartHour, int EndHour, DateOnly[] Holidays, int Version);
sealed record JourneyPolicyData(bool Enabled, int ReminderDays, int OverdueDays, int DayMask, int StartHour, int EndHour, string Holidays, int Version)
{
    public JourneyPolicy View() => new(Enabled, ReminderDays, OverdueDays, DayMask, StartHour, EndHour, System.Text.Json.JsonSerializer.Deserialize<DateOnly[]>(Holidays)!, Version);
}
public sealed record JourneyEventRow(Guid Id, Guid ApplicationId, int Cycle, string Kind, int RecipientCount, DateTime CreatedAt);
sealed record JourneyTarget(Guid ApplicationId, Guid CompanyId, Guid? CandidateId, Guid? ResponsibleUserId, string ActionOwner, DateTime DueAt, int Cycle, DateTime? CompletedAt, string Status, string Timezone);
sealed record JourneyRecipient(Guid Id, string Email, bool JourneyInApp, bool JourneyEmail, bool EmailUpdates, string Role);

public static class JourneyAutomationEndpoints
{
    public static void MapJourneyAutomation(this WebApplication app)
    {
        var group = app.MapGroup("/api/journey").RequireAuthorization("staff");
        group.MapGet("/policy", (Store db, ClaimsPrincipal u) => db.ReadJourneyPolicy(u.Company()));
        group.MapPut("/policy", async (JourneyPolicy input, Store db, ClaimsPrincipal u) =>
        {
            await db.SaveJourneyPolicy(u.Company(), u.UserId(), input);
            return Results.NoContent();
        }).RequireAuthorization("manager");
        group.MapGet("/events", (Store db, ClaimsPrincipal u, int? page, Guid? application) => db.JourneyEvents(u.Company(), Math.Clamp(page ?? 1, 1, 100000), application));
    }
}

/// <summary>Whole business dates in the company's timezone; weekends/holidays and send windows are explicit.</summary>
public static class JourneyClock
{
    public static bool IsBusinessDay(DateTime date, JourneyPolicy p) =>
        (p.DayMask & (1 << (((int)date.DayOfWeek + 6) % 7))) != 0 && !p.Holidays.Contains(DateOnly.FromDateTime(date));

    public static bool InWindow(DateTimeOffset now, string timezone, JourneyPolicy p)
    {
        var local = TimeZoneInfo.ConvertTime(now, LocalTime.Zone(timezone)).DateTime;
        return IsBusinessDay(local, p) && local.Hour >= p.StartHour && local.Hour < p.EndHour;
    }

    public static DateTimeOffset TriggerAt(DateTimeOffset due, string timezone, JourneyPolicy p, int businessDays)
    {
        var zone = LocalTime.Zone(timezone);
        var local = TimeZoneInfo.ConvertTime(due, zone).DateTime;
        var direction = Math.Sign(businessDays);
        for (var remaining = Math.Abs(businessDays); remaining > 0;)
        {
            local = local.AddDays(direction);
            if (IsBusinessDay(local, p)) remaining--;
        }
        while (!IsBusinessDay(local, p) || local.Hour >= p.EndHour)
            local = local.Date.AddDays(1).AddHours(p.StartHour);
        if (local.Hour < p.StartHour) local = local.Date.AddHours(p.StartHour);
        local = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        while (zone.IsInvalidTime(local)) local = local.AddMinutes(1);
        // On an ambiguous clock time choose the later UTC instant, avoiding an early reminder.
        var offset = zone.IsAmbiguousTime(local) ? zone.GetAmbiguousTimeOffsets(local).Min() : zone.GetUtcOffset(local);
        return new DateTimeOffset(local, offset).ToUniversalTime();
    }
}

public sealed partial class Store
{
    public static JourneyPolicy DefaultJourneyPolicy => new(false, 1, 0, 31, 9, 17, [], 0);
    const string JourneyPolicySql = "select enabled,reminder_days,overdue_days,day_mask,start_hour,end_hour,to_json(holidays)::text as holidays,version from journey_policies where company_id=@company";
    public async Task<JourneyPolicy> ReadJourneyPolicy(Guid company) =>
        (await Find<JourneyPolicyData>(JourneyPolicySql, new { company }))?.View() ?? DefaultJourneyPolicy;

    public Task SaveJourneyPolicy(Guid company, Guid actor, JourneyPolicy input)
    {
        if (input.ReminderDays is < 1 or > 10 || input.OverdueDays is < 0 or > 10 || input.DayMask is < 1 or > 127
            || input.StartHour is < 0 or > 22 || input.EndHour > 23 || input.EndHour <= input.StartHour
            || input.Holidays is null || input.Holidays.Length > 366 || input.Holidays.Distinct().Count() != input.Holidays.Length)
            throw new DomainError(400, "Vérifiez les jours ouvrés, horaires, jours exclus et délais (1–10 jours avant, 0–10 après).");
        return Transaction(async tx =>
        {
            await tx.Execute("select id from companies where id=@company for update", new { company });
            if (!await tx.Exists("select 1 from company_users where company_id=@company and id=@actor and active and role='Manager'", new { company, actor }))
                throw new DomainError(403, "Configuration réservée au responsable.");
            var version = await tx.Find<int?>("select version from journey_policies where company_id=@company", new { company });
            if ((version ?? 0) != input.Version) throw new DomainError(409, "La configuration a changé. Actualisez-la.");
            await tx.Execute("""
                insert into journey_policies(company_id,enabled,reminder_days,overdue_days,day_mask,start_hour,end_hour,holidays)
                values(@company,@Enabled,@ReminderDays,@OverdueDays,@DayMask,@StartHour,@EndHour,@Holidays)
                on conflict(company_id) do update set enabled=excluded.enabled,reminder_days=excluded.reminder_days,
                  overdue_days=excluded.overdue_days,day_mask=excluded.day_mask,start_hour=excluded.start_hour,
                  end_hour=excluded.end_hour,holidays=excluded.holidays,version=journey_policies.version+1
                """, new { company, input.Enabled, input.ReminderDays, input.OverdueDays, input.DayMask, input.StartHour, input.EndHour, input.Holidays });
            await tx.Execute("insert into account_audit(company_id,actor_id,action,target_email) values(@company,@actor,'JourneyPolicy','Configuration des relances')", new { company, actor });
        });
    }

    public Task<PageResult<JourneyEventRow>> JourneyEvents(Guid company, int page, Guid? application) => Transaction(async tx =>
    {
        if (application is Guid id && !await tx.Exists("select 1 from applications where id=@id and company_id=@company", new { id, company }))
            throw new DomainError(404, "Dossier introuvable.");
        var args = new { company, application, offset = (page - 1) * 20 };
        const string filter = "company_id=@company and (@application::uuid is null or application_id=@application)";
        var total = await tx.One<long>($"select count(*) from journey_events where {filter}", args);
        var items = await tx.List<JourneyEventRow>($"select id,application_id,cycle,kind,recipient_count,created_at from journey_events where {filter} order by created_at desc,id limit 20 offset @offset", args);
        return new PageResult<JourneyEventRow>(items, total, page, 20);
    });

    static Task<JourneyTarget> JourneyTargetFor(Tx tx, Guid application) => tx.One<JourneyTarget>("""
        select a.id as application_id,a.company_id,a.candidate_id,p.responsible_user_id,p.action_owner,p.due_at,p.cycle,p.completed_at,a.status,c.timezone
        from candidate_journey p join applications a on a.id=p.application_id join companies c on c.id=a.company_id where a.id=@application
        """, new { application });

    static async Task NotifyJourney(Tx tx, JourneyTarget target, string kind, DateTimeOffset now)
    {
        if (Pipeline.IsClosed(target.Status)) return;
        var eventId = await tx.Find<Guid?>("""
            insert into journey_events(application_id,company_id,cycle,kind,created_at)
            values(@ApplicationId,@CompanyId,@Cycle,@kind,@now)
            on conflict(application_id,cycle,kind) do nothing returning id
            """, new { target.ApplicationId, target.CompanyId, target.Cycle, kind, now = now.UtcDateTime });
        if (eventId is null) return;
        var recipients = await tx.List<JourneyRecipient>("""
            select u.id,u.email,u.journey_in_app,u.journey_email,u.email_updates,u.role from users u where u.active and (
              (u.id=@ResponsibleUserId and exists(select 1 from company_users m where m.id=u.id and m.company_id=@CompanyId and m.active and m.role in ('Manager','Recruiter')))
              or (not exists(select 1 from company_users m where m.id=@ResponsibleUserId and m.company_id=@CompanyId and m.active and m.role in ('Manager','Recruiter'))
                  and exists(select 1 from company_users m where m.id=u.id and m.company_id=@CompanyId and m.active and m.role='Manager'))
              or (@candidateReminder and u.id=@CandidateId and u.role='Candidate'))
            """, new { target.ResponsibleUserId, target.CompanyId, target.CandidateId, candidateReminder = target.ActionOwner == "Candidate" && kind != "CandidateCompleted" });
        var subject = kind switch { "BeforeDue" => "Une échéance de parcours approche", "Overdue" => "Un engagement de parcours est en retard", _ => "Le candidat a terminé son étape" };
        const string body = "Une action de candidature demande votre attention. Consultez votre espace TalentFlow pour connaître la suite.";
        var count = 0;
        var policy = (await tx.Find<JourneyPolicyData>(JourneyPolicySql, new { company = target.CompanyId }))?.View() ?? DefaultJourneyPolicy;
        var deliveryAt = JourneyClock.TriggerAt(now, target.Timezone, policy, 0).UtcDateTime;
        foreach (var recipient in recipients)
        {
            var email = recipient.JourneyEmail && (recipient.Role != "Candidate" || recipient.EmailUpdates);
            if (recipient.JourneyInApp)
                await tx.Execute("insert into notifications(user_id,company_id,application_id,subject,body) values(@Id,@CompanyId,@ApplicationId,@subject,@body)", new { recipient.Id, target.CompanyId, target.ApplicationId, subject, body });
            if (email)
                await tx.Execute("insert into mail_outbox(company_id,recipient,subject,body,journey_event_id,next_attempt) values(@CompanyId,@Email,@subject,@body,@eventId,@deliveryAt)", new { target.CompanyId, recipient.Email, subject, body, eventId, deliveryAt });
            if (recipient.JourneyInApp || email) count++;
        }
        await tx.Execute("update journey_events set recipient_count=@count where id=@eventId", new { count, eventId });
    }

    public async Task<int> ProcessJourneyAutomation(DateTimeOffset now, int batch = 100)
    {
        // Fair rotation prevents future/no-op entries from starving an older unprocessed dossier.
        var ids = await List<Guid>("""
            select p.application_id from candidate_journey p join applications a on a.id=p.application_id
            join journey_policies s on s.company_id=a.company_id
            where s.enabled and p.completed_at is null and a.status not in ('Hired','Rejected','Withdrawn')
              and not exists(select 1 from journey_events e where e.application_id=p.application_id and e.cycle=p.cycle and e.kind='Overdue')
            order by p.last_checked_at,p.due_at,p.application_id limit @batch
            """, new { batch = Math.Clamp(batch, 1, 500) });
        var failures = new List<Exception>();
        foreach (var application in ids)
        {
          try {
            await Transaction(async tx =>
            {
                // Same lock as closing, publishing and candidate completion. All effects commit atomically.
                if (!await tx.Exists("select 1 from candidate_journey where application_id=@application", new { application })) return;
                await tx.Execute("select id from applications where id=@application for update", new { application });
                if (!await tx.Exists("select 1 from candidate_journey where application_id=@application", new { application })) return;
                var target = await JourneyTargetFor(tx, application);
                var policy = (await tx.Find<JourneyPolicyData>(JourneyPolicySql, new { company = target.CompanyId }))?.View();
                await tx.Execute("update candidate_journey set last_checked_at=@now where application_id=@application", new { application, now = now.UtcDateTime });
                if (policy is null || !policy.Enabled || target.CompletedAt is not null || Pipeline.IsClosed(target.Status) || !JourneyClock.InWindow(now, target.Timezone, policy)) return;
                var due = new DateTimeOffset(DateTime.SpecifyKind(target.DueAt, DateTimeKind.Utc));
                var kind = now >= JourneyClock.TriggerAt(due, target.Timezone, policy, policy.OverdueDays) && now >= due ? "Overdue"
                    : now < due && now >= JourneyClock.TriggerAt(due, target.Timezone, policy, -policy.ReminderDays) ? "BeforeDue" : null;
                if (kind is not null) await NotifyJourney(tx, target, kind, now);
            });
          }
          catch (Exception e)
          {
              // One broken dossier must not block the rest of the batch. Its business effects rolled back.
              failures.Add(e);
              await Execute("update candidate_journey set last_checked_at=@now where application_id=@application", new { application, now = now.UtcDateTime });
          }
        }
        if (failures.Count > 0) throw new AggregateException("Journey batch requires retry", failures);
        return ids.Count;
    }
}

public sealed class JourneyAutomationWorker(Store db, LivePublisher live, ILogger<JourneyAutomationWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try
            {
                var started = DateTime.UtcNow;
                await db.ProcessJourneyAutomation(new DateTimeOffset(started));
                foreach (var company in await db.List<Guid>("select distinct company_id from journey_events where created_at>=@started and created_at<=now()", new { started })) await live.Publish(company, "applications");
            }
            catch (Exception e) when (!token.IsCancellationRequested)
            {
                log.LogError("Journey automation failed ({Type}); uncommitted events will be retried", e.GetType().Name);
            }
            try { await Task.Delay(TimeSpan.FromMinutes(1), token); }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { break; }
        }
    }
}
