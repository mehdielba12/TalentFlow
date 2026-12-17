using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class JourneyAutomationTests(DatabaseFixture db)
{
    static readonly DateTimeOffset Due = DateTimeOffset.Parse("2030-01-08T12:00:00Z");
    static JourneyPolicy Policy => new(true, 1, 0, 31, 9, 17, [], 0);

    async Task<(Guid Company, Guid Manager, Guid Candidate, Guid Application)> Setup(string owner = "Candidate")
    {
        var key = Guid.NewGuid().ToString("N");
        var company = await db.Store.One<Guid>("insert into companies(slug,name,timezone) values(@key,'Automation','UTC') returning id", new { key });
        var manager = await db.Store.One<Guid>("insert into users(company_id,email,name,role,password_hash) values(@company,@email,'Automation Manager','Manager',@hash) returning id",
            new { company, email = $"manager-{key}@example.test", hash = new PasswordHasher<string>().HashPassword("test", DatabaseFixture.DemoPassword) });
        var candidate = await db.Store.One<Guid>("insert into users(email,name,role,password_hash) values(@email,'Candidate','Candidate',@hash) returning id",
            new { email = $"candidate-{key}@example.test", hash = new PasswordHasher<string>().HashPassword("test", DatabaseFixture.DemoPassword) });
        var application = await db.Application(company);
        await db.Store.Execute("update applications set candidate_id=@candidate where id=@application", new { candidate, application });
        await db.Store.PublishJourney(application, company, new("Préparer la rencontre", "Informations publiques", owner, DateTimeOffset.UtcNow.AddDays(3), 0, manager), manager);
        await db.Store.Execute("update candidate_journey set due_at=@due where application_id=@application", new { application, due = Due.UtcDateTime });
        await db.Store.SaveJourneyPolicy(company, manager, Policy);
        return (company, manager, candidate, application);
    }

    [Fact]
    public async Task Reminders_are_atomic_and_unique_under_concurrency_and_repeated_worker_runs()
    {
        var (company, _, _, application) = await Setup();
        var before = Due.AddDays(-1);
        await Task.WhenAll(db.Store.ProcessJourneyAutomation(before), db.Store.ProcessJourneyAutomation(before));
        await db.Store.ProcessJourneyAutomation(before);
        var events = await db.Store.JourneyEvents(company, 1, application);
        Assert.Single(events.Items);
        Assert.Equal("BeforeDue", events.Items[0].Kind);
        Assert.Equal(2, events.Items[0].RecipientCount);
        await db.Store.ProcessJourneyAutomation(Due.AddMinutes(1));
        await db.Store.ProcessJourneyAutomation(Due.AddHours(1));
        Assert.Equal(2, (await db.Store.JourneyEvents(company, 1, application)).Total);
        Assert.Equal(2, await db.Store.One<long>("select count(*) from notifications where application_id=@application and subject='Une échéance de parcours approche'", new { application }));
    }

    [Fact]
    public async Task Preferences_are_honoured_and_completion_notifies_only_the_responsible_staff_once()
    {
        var (company, manager, candidate, application) = await Setup();
        await db.Store.Execute("update users set journey_in_app=false,journey_email=false where id=@candidate", new { candidate });
        await db.Store.Execute("update users set journey_email=true where id=@manager", new { manager });
        await db.Store.ProcessJourneyAutomation(Due.AddDays(-1));
        Assert.Equal(1, (await db.Store.JourneyEvents(company, 1, application)).Items[0].RecipientCount);
        async Task Complete() { try { await db.Store.CompleteJourney(application, candidate, 1); } catch (DomainError e) { Assert.Equal(409, e.Status); } }
        await Task.WhenAll(Complete(), Complete());
        Assert.Single((await db.Store.JourneyEvents(company, 1, application)).Items, e => e.Kind == "CandidateCompleted");
        Assert.Equal(1, await db.Store.One<long>("select count(*) from notifications where application_id=@application and user_id=@manager and subject='Le candidat a terminé son étape'", new { application, manager }));
        Assert.Equal(0, await db.Store.One<long>("select count(*) from notifications where application_id=@application and user_id=@candidate and subject='Le candidat a terminé son étape'", new { application, candidate }));
        Assert.Null((await db.Store.ReadJourney(application, candidate, true)).Plan!.ResponsibleUserId);
    }

    [Fact]
    public async Task Closed_dossiers_do_not_trigger_and_queued_journey_mail_is_cancelled_before_smtp()
    {
        var (company, manager, _, application) = await Setup("Team");
        await db.Store.Execute("update users set journey_email=true where id=@manager", new { manager });
        // Due date in the past only for eligibility of the outbox; the deterministic worker clock is separate.
        await db.Store.ProcessJourneyAutomation(Due.AddDays(-1));
        await db.Store.ChangeStatus(application, company, manager, new("Rejected", 1, "Clôture"));
        await db.Store.ProcessJourneyAutomation(Due.AddDays(1));
        Assert.Single((await db.Store.JourneyEvents(company, 1, application)).Items);
        await db.Store.Execute("update mail_outbox set next_attempt=now()-interval '1 day' where journey_event_id in(select id from journey_events where application_id=@application)", new { application });
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?> { ["Mail:Host"]="127.0.0.1", ["Mail:Port"]="1" }).Build();
        var dispatcher = new MailDispatcher(db.Source, config, NullLogger<MailDispatcher>.Instance);
        for (var i = 0; i < 100; i++)
        {
            if (await db.Store.One<long>("select count(*) from mail_outbox where journey_event_id in(select id from journey_events where application_id=@application) and cancelled_at is null", new { application }) == 0) break;
            await dispatcher.Dispatch(CancellationToken.None);
        }
        Assert.Equal(1, await db.Store.One<long>("select count(*) from mail_outbox where journey_event_id in(select id from journey_events where application_id=@application) and cancelled_at is not null and sent_at is null and attempts=0", new { application }));
    }

    [Fact]
    public async Task Republishing_starts_a_new_cycle_and_cross_company_responsible_is_rejected()
    {
        var (company, manager, _, application) = await Setup();
        await db.Store.ProcessJourneyAutomation(Due.AddDays(-1));
        var (_, foreignManager) = await db.Company("nova");
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => db.Store.PublishJourney(application, company, new("Suite", "", "Team", DateTimeOffset.UtcNow.AddDays(2), 1, foreignManager), manager))).Status);
        await db.Store.PublishJourney(application, company, new("Suite", "", "Team", DateTimeOffset.UtcNow.AddDays(2), 1, manager), manager);
        await db.Store.Execute("update candidate_journey set due_at=@due where application_id=@application", new { application, due = Due.UtcDateTime });
        await db.Store.ProcessJourneyAutomation(Due.AddDays(-1));
        Assert.Equal(2, (await db.Store.JourneyEvents(company, 1, application)).Total);
        var (nova, _) = await db.Company("nova");
        Assert.Equal(404, (await Assert.ThrowsAsync<DomainError>(() => db.Store.JourneyEvents(nova, 1, application))).Status);
        Assert.Contains((await db.Store.JourneyAttentionPage(company, 1, manager, false)).Items, x => x.ApplicationId == application);
        Assert.DoesNotContain((await db.Store.JourneyAttentionPage(company, 1, foreignManager, false)).Items, x => x.ApplicationId == application);
    }

    [Fact]
    public async Task Disabled_policy_weekends_and_holidays_do_not_send_and_stale_policy_is_rejected()
    {
        var (company, manager, _, application) = await Setup();
        var p = await db.Store.ReadJourneyPolicy(company);
        await db.Store.SaveJourneyPolicy(company, manager, p with { Holidays = [new(2030,1,7)] });
        await db.Store.ProcessJourneyAutomation(Due.AddDays(-1));
        Assert.Empty((await db.Store.JourneyEvents(company, 1, application)).Items);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => db.Store.SaveJourneyPolicy(company, manager, p))).Status);
        p = await db.Store.ReadJourneyPolicy(company);
        await db.Store.SaveJourneyPolicy(company, manager, p with { Enabled = false });
        await db.Store.ProcessJourneyAutomation(Due.AddDays(1));
        Assert.Empty((await db.Store.JourneyEvents(company, 1, application)).Items);
    }

    [Fact]
    public async Task Http_permissions_protect_policy_history_and_other_company_dossiers()
    {
        var (_, _, _, application) = await Setup();
        await using var factory = new ApiFactory(db);
        var viewer = factory.CreateClient(); viewer.DefaultRequestHeaders.Add("X-TalentFlow", "web");
        Assert.Equal(HttpStatusCode.OK, (await viewer.PostAsJsonAsync("/api/auth/login", new { email="viewer@atlas.test", password=DatabaseFixture.DemoPassword })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PutAsJsonAsync("/api/journey/policy", Policy)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.GetAsync($"/api/journey/events?application={application}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.GetAsync("/api/operations/calendar-deletions")).StatusCode);
    }

    [Fact]
    public void Business_clock_uses_company_days_windows_and_dst()
    {
        var monday = DateTimeOffset.Parse("2030-01-07T12:00:00Z");
        Assert.Equal(DateTimeOffset.Parse("2030-01-04T12:00:00Z"), JourneyClock.TriggerAt(monday, "UTC", Policy, -1));
        Assert.False(JourneyClock.InWindow(monday.AddDays(-1), "UTC", Policy));
        Assert.Equal(DateTimeOffset.Parse("2030-01-07T09:00:00Z"), JourneyClock.TriggerAt(monday.AddDays(-1), "UTC", Policy, 0));
        var dst = JourneyClock.TriggerAt(DateTimeOffset.Parse("2030-03-31T01:30:00Z"), "Europe/Paris", Policy with { DayMask=127, StartHour=0, EndHour=23 }, 0);
        Assert.Equal(DateTimeOffset.Parse("2030-03-31T01:30:00Z"), dst);
    }

    [Fact]
    public async Task A_failed_notification_rolls_back_its_event_and_retries_without_blocking_other_dossiers()
    {
        var (company, _, _, application) = await Setup();
        var (otherCompany, _, _, other) = await Setup();
        await db.Store.Execute($"""
            create function test_journey_failure() returns trigger language plpgsql as $$
            begin if NEW.application_id='{application}'::uuid then raise exception 'Injected notification failure'; end if; return NEW; end $$;
            create trigger test_journey_failure before insert on notifications for each row execute function test_journey_failure();
            """);
        try
        {
            await Assert.ThrowsAsync<AggregateException>(() => db.Store.ProcessJourneyAutomation(Due.AddDays(-1)));
            Assert.Empty((await db.Store.JourneyEvents(company,1,application)).Items);
            Assert.Single((await db.Store.JourneyEvents(otherCompany,1,other)).Items);
        }
        finally { await db.Store.Execute("drop trigger test_journey_failure on notifications; drop function test_journey_failure()"); }
        await db.Store.ProcessJourneyAutomation(Due.AddDays(-1));
        Assert.Single((await db.Store.JourneyEvents(company,1,application)).Items);
    }
}
