using System.Security.Claims;

namespace TalentFlow;

public record JourneyInput(string NextStep, string Details, string ActionOwner, DateTimeOffset DueAt, int Version, Guid? ResponsibleUserId = null);
public sealed record JourneyRow(string NextStep, string Details, string ActionOwner, DateTime DueAt, DateTime PublishedAt, DateTime? CompletedAt, int Version, Guid? ResponsibleUserId, int Cycle);
public record JourneyView(JourneyRow? Plan, string Status);
public record JourneyAttention(Guid ApplicationId, string Name, string JobTitle, string NextStep, DateTime DueAt, string Kind, Guid? ResponsibleUserId, string? ResponsibleName);

public static class CandidateJourneyEndpoints
{
    public static void MapCandidateJourney(this WebApplication app)
    {
        var staff = app.MapGroup("/api/applications").RequireAuthorization("staff");
        staff.MapGet("/{application:guid}/journey", (Guid application, Store db, ClaimsPrincipal u) => db.ReadJourney(application, u.Company(), false));
        staff.MapPut("/{application:guid}/journey", async (Guid application, JourneyInput input, Store db, ClaimsPrincipal u) =>
        {
            await db.PublishJourney(application, u.Company(), input, u.UserId());
            return Results.NoContent();
        }).RequireAuthorization("write");
        staff.MapGet("/journey/attention", async (Store db, ClaimsPrincipal u, int? page, bool? mine, bool? urgent, Guid? responsible) =>
        {
            var current = Math.Clamp(page ?? 1, 1, 100000);
            return await db.JourneyAttentionPage(u.Company(), current, mine == true ? u.UserId() : responsible, urgent != false);
        });
        var candidate = app.MapGroup("/api/candidate/applications/{application:guid}/journey").RequireAuthorization("candidate");
        candidate.MapGet("", (Guid application, Store db, ClaimsPrincipal u) => db.ReadJourney(application, u.UserId(), true));
        candidate.MapPost("/complete", async (Guid application, JournalVersion input, Store db, ClaimsPrincipal u, LivePublisher live, ILoggerFactory logs) =>
        {
            var company = await db.Find<Guid?>("select company_id from applications where id=@application and candidate_id=@user", new { application, user = u.UserId() });
            await db.CompleteJourney(application, u.UserId(), input.Version);
            if (company is Guid id)
                try { await live.Publish(id, "applications"); }
                catch (Exception e) { logs.CreateLogger("Journey").LogWarning("Journey live notification failed ({Type})", e.GetType().Name); }
            return Results.NoContent();
        });
    }
}

public sealed partial class Store
{
    const string JourneyColumns = "next_step,details,action_owner,due_at,published_at,completed_at,version,responsible_user_id,cycle";
    public Task<JourneyView> ReadJourney(Guid application, Guid scope, bool candidate) => Transaction(async tx =>
    {
        var owner = candidate ? "candidate_id" : "company_id";
        var status = await tx.Find<string>($"select status from applications where id=@application and {owner}=@scope for update", new { application, scope })
            ?? throw new DomainError(404, "Dossier introuvable.");
        var plan = await tx.Find<JourneyRow>($"select {JourneyColumns} from candidate_journey where application_id=@application", new { application });
        if (candidate && plan is not null) plan = plan with { ResponsibleUserId = null };
        return new JourneyView(plan, status);
    });

    public Task PublishJourney(Guid application, Guid company, JourneyInput input, Guid? actor = null)
    {
        if (string.IsNullOrWhiteSpace(input.NextStep) || input.NextStep.Length > 300 || input.Details is null || input.Details.Length > 1500
            || input.ActionOwner is not ("Team" or "Candidate") || input.DueAt <= DateTimeOffset.UtcNow || input.DueAt > DateTimeOffset.UtcNow.AddDays(365))
            throw new DomainError(400, "Précisez la prochaine étape, son responsable et une échéance future dans l’année.");
        return Transaction(async tx =>
        {
            var status = await LockDecisionDossier(tx, application, company);
            if (!await tx.Exists("select 1 from applications where id=@application and candidate_id is not null", new { application }))
                throw new DomainError(409, "Ce dossier n’a pas de compte candidat pour consulter un parcours partagé.");
            var version = await tx.Find<int?>("select version from candidate_journey where application_id=@application", new { application });
            if ((version ?? 0) != input.Version) throw new DomainError(409, "Le parcours a changé. Actualisez-le avant de publier.");
            var responsible = input.ResponsibleUserId ?? actor ?? await tx.Find<Guid?>("select responsible_user_id from candidate_journey where application_id=@application", new { application });
            if (responsible is Guid member && !await tx.Exists("select 1 from company_users where id=@member and company_id=@company and active and role in ('Manager','Recruiter')", new { member, company }))
                throw new DomainError(400, "Choisissez un responsable actif de votre entreprise.");
            await tx.Execute("""
                insert into candidate_journey(application_id,next_step,details,action_owner,due_at,responsible_user_id)
                values(@application,@next,@details,@ActionOwner,@due,@responsible)
                on conflict(application_id) do update set next_step=excluded.next_step,details=excluded.details,
                  action_owner=excluded.action_owner,due_at=excluded.due_at,responsible_user_id=excluded.responsible_user_id,
                  published_at=now(),completed_at=null,version=candidate_journey.version+1,cycle=candidate_journey.cycle+1,last_checked_at='-infinity'
                """, new { application, next = input.NextStep.Trim(), details = input.Details.Trim(), input.ActionOwner, due = input.DueAt.UtcDateTime, responsible });
            // Published promises remain in the existing candidate journal when the current next step changes.
            var zone = await CompanyZone(tx, company);
            var deadline = $"{TimeZoneInfo.ConvertTime(input.DueAt, LocalTime.Zone(zone)):dd/MM/yyyy HH:mm} (heure {zone})";
            var owner = input.ActionOwner == "Team" ? "L’équipe" : "Vous";
            await tx.Execute("""
                insert into candidate_journal(application_id,kind,stage,body,published_at)
                values(@application,'Message',@status,@body,now())
                """, new { application, status, body = $"Prochaine étape : {input.NextStep.Trim()}\nAction attendue de : {owner}.\nÉchéance : {deadline}.\n{input.Details.Trim()}" });
            var dossier = await tx.One<(string Email, string Name)>("select email,name from applications where id=@application", new { application });
            await QueueMail(tx, company, dossier.Email, MailKind.ApplicationUpdate, "Mise à jour de votre candidature",
                $"Bonjour {dossier.Name},\nVotre prochaine étape a été actualisée. Consultez votre journal de candidature.", applicationId: application);
        });
    }

    public Task CompleteJourney(Guid application, Guid candidate, int version) => Transaction(async tx =>
    {
        var status = await tx.Find<string>("select status from applications where id=@application and candidate_id=@candidate for update", new { application, candidate })
            ?? throw new DomainError(404, "Dossier introuvable.");
        if (Pipeline.IsClosed(status)) throw new DomainError(409, "Ce parcours est terminé.");
        var changed = await tx.Execute("""
            update candidate_journey set completed_at=now(),version=version+1
            where application_id=@application and version=@version and action_owner='Candidate' and completed_at is null
            """, new { application, version });
        if (changed != 1) throw new DomainError(409, "L’étape a changé, est déjà terminée ou relève de l’équipe. Actualisez le parcours.");
        var step = await tx.One<string>("select next_step from candidate_journey where application_id=@application", new { application });
        await tx.Execute("""
            insert into candidate_journal(application_id,kind,stage,body,published_at)
            values(@application,'Message',@status,@body,now())
            """, new { application, status, body = $"Étape terminée par le candidat : {step}.\nLe relais est passé à l’équipe de recrutement." });
        await NotifyJourney(tx, await JourneyTargetFor(tx, application), "CandidateCompleted", DateTimeOffset.UtcNow);
    });

    public Task<PageResult<JourneyAttention>> JourneyAttentionPage(Guid company, int page, Guid? responsible = null, bool urgent = true) => Transaction(async tx =>
    {
        const string filter = "a.company_id=@company and (@responsible::uuid is null or p.responsible_user_id=@responsible) and a.status not in ('Hired','Rejected','Withdrawn') and (not @urgent or p.completed_at is not null or p.due_at<now())";
        var total = await tx.One<long>($"select count(*) from candidate_journey p join applications a on a.id=p.application_id where {filter}", new { company, responsible, urgent });
        var items = await tx.List<JourneyAttention>($"""
            select a.id as application_id,a.name,j.title as job_title,p.next_step,p.due_at,
              case when p.completed_at is not null then 'CandidateReady' when p.due_at<now() then 'Overdue' else 'Upcoming' end as kind,p.responsible_user_id,u.name as responsible_name
            from candidate_journey p join applications a on a.id=p.application_id join jobs j on j.id=a.job_id
            left join users u on u.id=p.responsible_user_id
            where {filter} order by p.due_at,a.id limit 10 offset @offset
            """, new { company, responsible, urgent, offset = (page - 1) * 10 });
        return new PageResult<JourneyAttention>(items, total, page, 10);
    });
}
