using System.Security.Claims;
using System.Text.Json;

namespace TalentFlow;

public record DecisionSetup(string[] Criteria, Guid[] Panel, int Version);
public record CriterionScore(int Rating, string Evidence, PassportReference? Source = null);
public record DecisionReviewInput(CriterionScore[] Scores, string Summary, string Recommendation, int Version, bool Submit);
public record DecisionConclusion(string Conclusion, string Reason, int Version);
public record DecisionReplacement(Guid PreviousUserId, Guid UserId, string Reason, int Version);
public record DecisionMember(Guid UserId, string Name, bool Active, bool Submitted);
public record DecisionReview(Guid UserId, CriterionScore[] Scores, string Summary, string Recommendation, int Version, DateTime? SubmittedAt);
public record DecisionRoomView(string[] Criteria, List<DecisionMember> Panel, List<DecisionReview> Reviews,
    int Version, bool Revealed, string? Conclusion, string Reason, string? DecidedBy, DateTime? DecidedAt);
sealed record DecisionRoomData(string Criteria, int Version, string? Conclusion, string Reason, string? DecidedBy, DateTime? DecidedAt);
sealed record DecisionReviewData(Guid UserId, string Name, bool Active, string Scores, string Summary, string Recommendation, int Version, DateTime? SubmittedAt);

public static class DecisionRoomEndpoints
{
    public static void MapDecisionRoom(this WebApplication app)
    {
        var group = app.MapGroup("/api/applications/{application:guid}/decision").RequireAuthorization("staff");
        group.MapGet("", (Guid application, Store db, ClaimsPrincipal u) => db.ReadDecisionRoom(application, u.Company(), u.UserId()));
        group.MapPut("", async (Guid application, DecisionSetup input, Store db, ClaimsPrincipal u) =>
        {
            await db.SetupDecisionRoom(application, u.Company(), input);
            return Results.NoContent();
        }).RequireAuthorization("write");
        group.MapPut("/review", async (Guid application, DecisionReviewInput input, Store db, ClaimsPrincipal u) =>
        {
            await db.SaveDecisionReview(application, u.Company(), u.UserId(), input);
            return Results.NoContent();
        }).RequireAuthorization("write");
        group.MapPost("/conclude", async (Guid application, DecisionConclusion input, Store db, ClaimsPrincipal u) =>
        {
            await db.ConcludeDecision(application, u.Company(), u.UserId(), input);
            return Results.NoContent();
        }).RequireAuthorization("manager");
        group.MapPost("/panel", async (Guid application, DecisionReplacement input, Store db, ClaimsPrincipal u) =>
        {
            await db.ReplaceDecisionMember(application, u.Company(), u.UserId(), input);
            return Results.NoContent();
        }).RequireAuthorization("manager");
    }
}

public sealed partial class Store
{
    static readonly string[] DecisionRecommendations = ["Advance", "Hold", "Reject"];

    // Also serializes reads against writes: panel visibility must come from one consistent snapshot.
    public Task<DecisionRoomView?> ReadDecisionRoom(Guid application, Guid company, Guid actor) => Transaction(async tx =>
    {
        await LockDecisionDossier(tx, application, company, false);
        var room = await tx.Find<DecisionRoomData>("""
            select r.criteria::text,r.version,r.conclusion,r.reason,u.name as decided_by,r.decided_at
            from decision_rooms r left join users u on u.id=r.decided_by where r.application_id=@application
            """, new { application });
        if (room is null) return null;
        var reviews = await tx.List<DecisionReviewData>("""
            select r.user_id,u.name,coalesce(m.active and m.role in ('Manager','Recruiter'),false) as active,
              r.scores::text,r.summary,r.recommendation,r.version,r.submitted_at
            from decision_reviews r join users u on u.id=r.user_id
            left join company_users m on m.id=r.user_id and m.company_id=@company
            where r.application_id=@application order by u.name,r.user_id
            """, new { application, company });
        var revealed = reviews.Count > 0 && reviews.All(r => r.SubmittedAt is not null);
        // Never send someone else's draft, even when the submitted reviews are revealed.
        return new DecisionRoomView(JsonSerializer.Deserialize<string[]>(room.Criteria)!,
            reviews.Select(r => new DecisionMember(r.UserId, r.Name, r.Active, r.SubmittedAt is not null)).ToList(),
            reviews.Where(r => r.UserId == actor || revealed && r.SubmittedAt is not null)
                .Select(r => new DecisionReview(r.UserId, JsonSerializer.Deserialize<CriterionScore[]>(r.Scores)!,
                    r.Summary, r.Recommendation, r.Version, r.SubmittedAt)).ToList(),
            room.Version, revealed, room.Conclusion, room.Reason, room.DecidedBy, room.DecidedAt);
    });

    static async Task<string> LockDecisionDossier(Tx tx, Guid application, Guid company, bool writable = true)
    {
        var status = await tx.Find<string>("select status from applications where id=@application and company_id=@company for update", new { application, company })
            ?? throw new DomainError(404, "Dossier introuvable.");
        if (writable && Pipeline.IsClosed(status)) throw new DomainError(409, "Ce parcours est terminé ; son suivi reste consultable.");
        return status;
    }

    public Task SetupDecisionRoom(Guid application, Guid company, DecisionSetup input)
    {
        if (input.Criteria is null || input.Criteria.Length is < 1 or > 8
            || input.Criteria.Any(c => string.IsNullOrWhiteSpace(c) || c.Length > 120)
            || input.Criteria.Select(c => c.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).Count() != input.Criteria.Length
            || input.Panel is null || input.Panel.Length is < 1 or > 8 || input.Panel.Distinct().Count() != input.Panel.Length)
            throw new DomainError(400, "Choisissez de 1 à 8 critères distincts et de 1 à 8 évaluateurs.");
        return Transaction(async tx =>
        {
            await LockDecisionDossier(tx, application, company);
            var room = await tx.Find<(int Version, DateTime? DecidedAt)?>(
                "select version,decided_at from decision_rooms where application_id=@application", new { application });
            if ((room?.Version ?? 0) != input.Version || room?.DecidedAt is not null)
                throw new DomainError(409, "La salle a changé ou sa conclusion est déjà enregistrée. Actualisez-la.");
            if (await tx.Exists("select 1 from decision_reviews where application_id=@application and (scores<>'[]'::jsonb or submitted_at is not null)", new { application }))
                throw new DomainError(409, "Les critères et la commission sont figés dès le premier brouillon d’évaluation.");
            var eligible = await tx.List<Guid>("select id from company_users where company_id=@company and id=any(@panel) and active and role in ('Manager','Recruiter')", new { company, panel = input.Panel });
            if (eligible.Count != input.Panel.Length) throw new DomainError(400, "Chaque évaluateur doit être un recruteur actif de cette entreprise.");
            await tx.Execute("""
                insert into decision_rooms(application_id,criteria) values(@application,cast(@criteria as jsonb))
                on conflict(application_id) do update set criteria=excluded.criteria,version=decision_rooms.version+1
                """, new { application, criteria = JsonSerializer.Serialize(input.Criteria.Select(c => c.Trim())) });
            await tx.Execute("delete from decision_reviews where application_id=@application", new { application });
            foreach (var user in input.Panel)
                await tx.Execute("insert into decision_reviews(application_id,user_id,version) values(@application,@user,@revision)", new { application, user, revision = (room?.Version ?? 0) + 1 });
        });
    }

    public Task SaveDecisionReview(Guid application, Guid company, Guid actor, DecisionReviewInput input) => Transaction(async tx =>
    {
        await LockDecisionDossier(tx, application, company);
        var room = await tx.Find<DecisionRoomData>("select criteria::text,version,conclusion,reason,null::text as decided_by,decided_at from decision_rooms where application_id=@application", new { application })
            ?? throw new DomainError(404, "Ouvrez d’abord une salle de décision.");
        if (room.DecidedAt is not null) throw new DomainError(409, "La conclusion est déjà enregistrée.");
        var review = await tx.Find<(int Version, DateTime? SubmittedAt)?>("select version,submitted_at from decision_reviews where application_id=@application and user_id=@actor", new { application, actor })
            ?? throw new DomainError(403, "Vous ne faites pas partie de cette commission.");
        if (review.Version != input.Version || review.SubmittedAt is not null)
            throw new DomainError(409, "Cette évaluation a changé ou a déjà été remise.");
        var criteria = JsonSerializer.Deserialize<string[]>(room.Criteria)!;
        if (input.Scores is null || input.Scores.Length != criteria.Length
            || input.Scores.Any(s => s is null || s.Rating is < 0 or > 4 || s.Evidence is null || s.Evidence.Length > 1200)
            || input.Summary is null || input.Summary.Length > 2000
            || input.Recommendation is null || input.Recommendation != "" && !DecisionRecommendations.Contains(input.Recommendation))
            throw new DomainError(400, "Évaluation invalide. Utilisez 0 (non observé) à 4, avec des preuves de 1 200 caractères maximum.");
        if (input.Submit && (!DecisionRecommendations.Contains(input.Recommendation) || string.IsNullOrWhiteSpace(input.Summary)
            || input.Scores.All(s => s.Rating == 0) || input.Scores.Any(s => s.Rating > 0 && string.IsNullOrWhiteSpace(s.Evidence))))
            throw new DomainError(400, "Pour remettre votre avis, renseignez une synthèse, une recommandation et une preuve pour chaque critère observé.");
        await ValidatePassportSources(tx, application, input.Scores);
        await tx.Execute("""
            update decision_reviews set scores=cast(@scores as jsonb),summary=@summary,recommendation=@Recommendation,
              version=version+1,submitted_at=case when @Submit then now() else null end
            where application_id=@application and user_id=@actor
            """, new { application, actor, scores = JsonSerializer.Serialize(input.Scores.Select(s => s with { Evidence = s.Evidence.Trim() })),
                summary = input.Summary.Trim(), input.Recommendation, input.Submit });
        await tx.Execute("update decision_rooms set version=version+1 where application_id=@application", new { application });
    });

    public Task ConcludeDecision(Guid application, Guid company, Guid actor, DecisionConclusion input) => Transaction(async tx =>
    {
        var status = await LockDecisionDossier(tx, application, company);
        if (!DecisionRecommendations.Contains(input.Conclusion) || string.IsNullOrWhiteSpace(input.Reason) || input.Reason.Length > 4000)
            throw new DomainError(400, "Une conclusion et sa justification sont requises.");
        if (!await tx.Exists("select 1 from company_users where id=@actor and company_id=@company and active and role='Manager'", new { actor, company }))
            throw new DomainError(403, "Seul un responsable peut conclure la salle.");
        if (!await tx.Exists("select 1 from decision_reviews where application_id=@application", new { application })
            || await tx.Exists("select 1 from decision_reviews where application_id=@application and submitted_at is null", new { application }))
            throw new DomainError(409, "Chaque membre doit remettre son avis avant la conclusion.");
        var changed = await tx.Execute("""
            update decision_rooms set conclusion=@Conclusion,reason=@reason,decided_by=@actor,decided_at=now(),version=version+1
            where application_id=@application and version=@Version and decided_at is null
            """, new { application, actor, input.Conclusion, reason = input.Reason.Trim(), input.Version });
        if (changed != 1) throw new DomainError(409, "La salle a changé ou est déjà conclue. Actualisez-la.");
        // The conclusion records human deliberation; it does not implicitly change the pipeline or publish feedback.
        await tx.Execute("""
            insert into history(application_id,actor,old_status,new_status,note)
            values(@application,(select name from users where id=@actor),@status,@status,@note)
            """, new { application, actor, status, note = $"Decision Room · {input.Conclusion} : {input.Reason.Trim()}" });
    });

    public Task ReplaceDecisionMember(Guid application, Guid company, Guid actor, DecisionReplacement input) => Transaction(async tx =>
    {
        var status = await LockDecisionDossier(tx, application, company);
        if (!await tx.Exists("select 1 from company_users where id=@actor and company_id=@company and active and role='Manager'", new { actor, company }))
            throw new DomainError(403, "Seul un responsable peut remplacer un évaluateur.");
        if (string.IsNullOrWhiteSpace(input.Reason) || input.Reason.Length > 1000 || input.UserId == input.PreviousUserId)
            throw new DomainError(400, "Choisissez un remplaçant et justifiez le changement.");
        if (!await tx.Exists("select 1 from decision_rooms where application_id=@application and version=@Version and decided_at is null", new { application, input.Version }))
            throw new DomainError(409, "La salle a changé ou est déjà conclue.");
        if (!await tx.Exists("select 1 from company_users where id=@UserId and company_id=@company and active and role in ('Manager','Recruiter')", new { input.UserId, company })
            || await tx.Exists("select 1 from decision_reviews where application_id=@application and user_id=@UserId", new { application, input.UserId }))
            throw new DomainError(400, "Choisissez un recruteur actif qui ne siège pas déjà dans cette commission.");
        var changed = await tx.Execute("""
            update decision_reviews set user_id=@UserId,scores='[]',summary='',recommendation='',version=@revision
            where application_id=@application and user_id=@PreviousUserId and submitted_at is null
            """, new { application, input.UserId, input.PreviousUserId, revision = input.Version + 1 });
        if (changed != 1) throw new DomainError(409, "Un avis remis ne peut pas être remplacé.");
        await tx.Execute("update decision_rooms set version=version+1 where application_id=@application", new { application });
        await tx.Execute("""
            insert into history(application_id,actor,old_status,new_status,note)
            values(@application,(select name from users where id=@actor),@status,@status,@note)
            """, new { application, actor, status, note = $"Decision Room · remplacement d’un évaluateur : {input.Reason.Trim()}" });
    });
}
