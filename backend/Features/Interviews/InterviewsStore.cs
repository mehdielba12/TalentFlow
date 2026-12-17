namespace TalentFlow;

public record InterviewInput(Guid ApplicationId, Guid InterviewerId, DateTimeOffset StartsAt, DateTimeOffset EndsAt, string Location);

sealed record InterviewCandidate(string Status, string Email, string Name);

public sealed partial class Store
{
    static void ValidateSlot(DateTimeOffset start, DateTimeOffset end, string? location)
    {
        if (end <= start || start <= DateTimeOffset.UtcNow || end - start > TimeSpan.FromHours(8)
            || string.IsNullOrWhiteSpace(location) || location.Length > 300)
            throw new DomainError(400, "Choisissez un créneau futur de moins de huit heures et un lieu.");
    }

    static Task<string> CompanyZone(Tx tx, Guid company) =>
        tx.One<string>("select timezone from companies where id=@company", new { company });

    public Task Schedule(Guid company, Guid actor, InterviewInput input)
    {
        ValidateSlot(input.StartsAt, input.EndsAt, input.Location);
        return Transaction(async tx =>
        {
            // Serialize scheduling per interviewer before locking candidates. Concurrent
            // GiST exclusion checks may otherwise deadlock; the SQL constraint remains
            // the final safeguard against overlapping appointments.
            if (await tx.Find<Guid?>(
                    "select id from company_users where id=@InterviewerId and company_id=@company and active and role in ('Manager','Recruiter') for update",
                    new { input.InterviewerId, company }) is null)
                throw new DomainError(400, "Interviewer non disponible dans cette entreprise.");
            var candidate = await tx.Find<InterviewCandidate>(
                "select status,email,name from applications where id=@ApplicationId and company_id=@company for update",
                new { input.ApplicationId, company }) ?? throw new DomainError(404, "Dossier introuvable.");
            if (candidate.Status != "Interview") throw new DomainError(409, "La candidature doit être à l'étape entretien.");
            await CheckAvailability(tx, company, input.InterviewerId, input.StartsAt, input.EndsAt);

            await tx.Execute("""
                insert into interviews(company_id,application_id,interviewer_id,starts_at,ends_at,location)
                values(@company,@ApplicationId,@InterviewerId,@start,@end,@location)
                """, new { company, input.ApplicationId, input.InterviewerId, start = input.StartsAt.UtcDateTime, end = input.EndsAt.UtcDateTime, location = input.Location.Trim() });
            var slot = LocalTime.Slot(input.StartsAt, input.EndsAt, await CompanyZone(tx, company));
            await tx.Execute("""
                insert into history(application_id,actor,old_status,new_status,note)
                values(@ApplicationId,(select name from users where id=@actor),'Interview','Interview',@note)
                """, new { input.ApplicationId, actor, note = $"Entretien planifié le {slot}" });
            await QueueMail(tx, company, candidate.Email, MailKind.Interview, "Invitation à un entretien",
                $"Bonjour {candidate.Name},\nVotre entretien aura lieu le {slot}.\nLieu : {input.Location.Trim()}\nVotre espace candidat affiche aussi ce créneau dans votre fuseau horaire.", applicationId: input.ApplicationId);
        });
    }
}
