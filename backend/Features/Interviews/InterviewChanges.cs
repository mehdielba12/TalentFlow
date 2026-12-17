using System.Security.Claims;

namespace TalentFlow;

public record InterviewEdit(Guid InterviewerId, DateTimeOffset StartsAt, DateTimeOffset EndsAt, string Location, int Version);
public record VersionInput(int Version);
public record FeedbackInput(string Outcome, string Feedback, int Version);

sealed record InterviewState(Guid ApplicationId, Guid InterviewerId, DateTime StartsAt, bool Cancelled, string Outcome, int Version);

public static class InterviewChangeEndpoints
{
    public static void MapInterviewChanges(this WebApplication app)
    {
        var group = app.MapGroup("/api/interviews").RequireAuthorization("write");
        group.MapPut("/{id:guid}", async (Guid id, InterviewEdit input, Store db, ClaimsPrincipal u) =>
        {
            await db.Reschedule(id, u.Company(), u.UserId(), input);
            return Results.NoContent();
        });
        group.MapPost("/{id:guid}/cancel", async (Guid id, VersionInput input, Store db, ClaimsPrincipal u) =>
        {
            await db.CancelInterview(id, u.Company(), u.UserId(), input.Version);
            return Results.NoContent();
        });
        group.MapPost("/{id:guid}/feedback", async (Guid id, FeedbackInput input, Store db, ClaimsPrincipal u) =>
        {
            await db.RecordFeedback(id, u.Company(), u.UserId(), input);
            return Results.NoContent();
        });
    }
}

public sealed partial class Store
{
    static readonly string[] Outcomes = ["Positive", "Negative", "Neutral"];

    public Task Reschedule(Guid id, Guid company, Guid actor, InterviewEdit edit)
    {
        if (edit.StartsAt <= DateTimeOffset.UtcNow || edit.EndsAt <= edit.StartsAt || edit.EndsAt - edit.StartsAt > TimeSpan.FromHours(8)
            || string.IsNullOrWhiteSpace(edit.Location) || edit.Location.Length > 300)
            throw new DomainError(400, "Créneau futur valide et lieu requis.");
        return ChangeInterview(id, company, actor, edit.Version, edit.InterviewerId, async (tx, current, candidate) =>
        {
            if (current.Outcome != "Pending" || candidate.Status != "Interview") throw new DomainError(409, "Cet entretien ne peut plus être replanifié.");
            if (!await tx.Exists(
                    "select 1 from company_users where id=@InterviewerId and company_id=@company and active and role in ('Manager','Recruiter')",
                    new { edit.InterviewerId, company }))
                throw new DomainError(400, "Interviewer invalide.");
            await tx.Execute(
                "update interviews set interviewer_id=@InterviewerId,starts_at=@start,ends_at=@end,location=@location,version=version+1 where id=@id",
                new { edit.InterviewerId, start = edit.StartsAt.UtcDateTime, end = edit.EndsAt.UtcDateTime, location = edit.Location.Trim(), id });
            await CheckAvailability(tx, company, edit.InterviewerId, edit.StartsAt, edit.EndsAt);
            var slot = LocalTime.Slot(edit.StartsAt, edit.EndsAt, await CompanyZone(tx, company));
            return ($"Entretien replanifié le {slot}", $"Votre entretien a été replanifié le {slot}.\nLieu : {edit.Location.Trim()}");
        });
    }

    public Task CancelInterview(Guid id, Guid company, Guid actor, int version) =>
        ChangeInterview(id, company, actor, version, null, async (tx, current, _) =>
        {
            if (current.Outcome != "Pending") throw new DomainError(409, "Un entretien évalué ne peut plus être annulé.");
            await tx.Execute("update interviews set cancelled=true,version=version+1 where id=@id", new { id });
            return ("Entretien annulé", "Votre entretien a été annulé. Consultez votre espace candidat pour les prochaines informations.");
        });

    public Task RecordFeedback(Guid id, Guid company, Guid actor, FeedbackInput feedback)
    {
        if (feedback.Feedback is null || feedback.Feedback.Length > 4000 || !Outcomes.Contains(feedback.Outcome))
            throw new DomainError(400, "Résultat et feedback valides requis.");
        return ChangeInterview(id, company, actor, feedback.Version, null, async (tx, current, _) =>
        {
            if (current.StartsAt > DateTime.UtcNow) throw new DomainError(409, "L'entretien n'a pas encore commencé.");
            await tx.Execute(
                "update interviews set outcome=@Outcome,feedback=@text,version=version+1 where id=@id",
                new { feedback.Outcome, text = feedback.Feedback.Trim(), id });
            // Evaluations are internal: no email to the candidate.
            return ("Évaluation d'entretien enregistrée", (string?)null);
        });
    }

    /// <summary>
    /// Locks interviewers (current and new, in id order), then the dossier, then the interview,
    /// checks the version, applies <paramref name="change"/>, writes history and emails the candidate.
    /// </summary>
    Task ChangeInterview(Guid id, Guid company, Guid actor, int version, Guid? newInterviewer,
        Func<Tx, InterviewState, InterviewCandidate, Task<(string Note, string? Mail)>> change) => Transaction(async tx =>
    {
        var initial = await tx.Find<InterviewState>(
            "select application_id,interviewer_id,starts_at,cancelled,outcome,version from interviews where id=@id and company_id=@company",
            new { id, company }) ?? throw new DomainError(404, "Entretien introuvable.");
        var interviewers = new[] { initial.InterviewerId, newInterviewer ?? initial.InterviewerId }.Distinct().Order().ToArray();
        await tx.Execute("select id from company_users where id=any(@interviewers) and company_id=@company order by id for update", new { interviewers, company });
        var candidate = await tx.One<InterviewCandidate>(
            "select status,email,name from applications where id=@ApplicationId and company_id=@company for update",
            new { initial.ApplicationId, company });
        var current = await tx.One<InterviewState>(
            "select application_id,interviewer_id,starts_at,cancelled,outcome,version from interviews where id=@id and company_id=@company for update",
            new { id, company });
        if (current.Version != version) throw new DomainError(409, "Cet entretien a changé. Actualisez le planning.");
        if (current.Cancelled) throw new DomainError(409, "Cet entretien est annulé.");

        var (note, mail) = await change(tx, current, candidate);
        await tx.Execute("""
            insert into history(application_id,actor,old_status,new_status,note)
            values(@ApplicationId,(select name from users where id=@actor),@Status,@Status,@note)
            """, new { current.ApplicationId, actor, candidate.Status, note });
        if (mail is not null)
            await QueueMail(tx, company, candidate.Email, MailKind.Interview, note, $"Bonjour {candidate.Name},\n{mail}", applicationId: current.ApplicationId);
    });
}
