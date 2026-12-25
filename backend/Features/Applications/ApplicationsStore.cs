namespace TalentFlow;

public static class Pipeline
{
    public static readonly IReadOnlyDictionary<string, string[]> Transitions = new Dictionary<string, string[]>
    {
        ["Received"] = ["Shortlisted", "Rejected"],
        ["Shortlisted"] = ["Interview", "Rejected"],
        ["Interview"] = ["Offered", "Rejected"],
        ["Offered"] = ["Hired", "Rejected"],
        ["Withdrawn"] = [],
        ["Hired"] = [],
        ["Rejected"] = [],
    };

    public static readonly string[] Closed = ["Hired", "Rejected", "Withdrawn"];

    public static bool Allows(string oldStatus, string newStatus) =>
        Transitions.TryGetValue(oldStatus, out var allowed) && allowed.Contains(newStatus);

    public static bool IsClosed(string status) => Closed.Contains(status);

    /// <summary>Stage name written in candidate emails.</summary>
    public static string Label(string status) => status switch
    {
        "Received" => "Candidature reçue",
        "Shortlisted" => "Présélection",
        "Interview" => "Entretien",
        "Offered" => "Offre",
        "Hired" => "Recrutement",
        "Rejected" => "Candidature non retenue",
        "Withdrawn" => "Candidature retirée",
        _ => status,
    };
}

public record StatusChange(string Status, int Version, string Note);
public record ApplyInput(string Name, string Email, string Message);

public sealed record ApplicationRow(
    Guid Id, Guid JobId, string Name, string Email, string Message, string Status, int Version,
    DateTime CreatedAt, DateTime? ClosedAt, Guid? CandidateId, Guid? CvId, string JobTitle, string? CvFilename) : IRow
{
    /// <summary>Column list matching the constructor, over <see cref="Source"/>.</summary>
    public const string Columns = "x.id,x.job_id,x.name,x.email,x.message,x.status,x.version,x.created_at,x.closed_at,x.candidate_id,x.cv_id,j.title as job_title,d.filename as cv_filename";
    public const string Source = "applications x join jobs j on j.id=x.job_id left join documents d on d.id=x.cv_id";
    /// <summary>One ILIKE per column so the trigram indexes can serve the search.</summary>
    public const string Search = "(x.name ilike @q or x.email ilike @q or j.title ilike @q)";
}

public sealed record HistoryRow(long Id, Guid ApplicationId, string Actor, string? OldStatus, string NewStatus, string Note, DateTime CreatedAt) : IRow;

sealed record StatusTarget(string Status, int Version, string Email, string Name);
sealed record OfferState(Guid CompanyId, string State, string Title);

public sealed partial class Store
{
    /// <summary>Local demo fixture only: anonymous application without account or CV.</summary>
    public Task Apply(Guid job, ApplyInput input) => Transaction(async tx =>
    {
        var offer = await tx.Find<OfferState>("select company_id,state,title from jobs where id=@job for update", new { job })
            ?? throw new DomainError(404, "Offre introuvable.");
        if (offer.State != "Published") throw new DomainError(409, "Cette offre n'accepte plus de candidatures.");
        var id = await tx.One<Guid>(
            "insert into applications(company_id,job_id,name,email,message) values(@CompanyId,@job,@name,@email,@message) returning id",
            new { offer.CompanyId, job, name = input.Name.Trim(), email = input.Email.Trim().ToLowerInvariant(), message = input.Message.Trim() });
        await tx.Execute(
            "insert into history(application_id,actor,old_status,new_status,note) values(@id,'Candidat',null,'Received','Candidature déposée')",
            new { id });
    });

    public Task ChangeStatus(Guid id, Guid company, Guid actor, StatusChange input)
    {
        if (input.Note is null || input.Note.Length > 2000) throw new DomainError(400, "La note ne peut dépasser 2 000 caractères.");
        return Transaction(async tx =>
        {
            // A refusal also cancels interviews: lock the members first, in the same order as scheduling.
            if (input.Status == "Rejected")
                await tx.Execute("select user_id from memberships where company_id=@company order by user_id for update", new { company });
            var current = await tx.Find<StatusTarget>(
                "select status,version,email,name from applications where id=@id and company_id=@company for update",
                new { id, company }) ?? throw new DomainError(404, "Dossier introuvable.");
            if (current.Version != input.Version) throw new DomainError(409, "Ce dossier a changé. Rechargez-le avant de réessayer.");
            if (!Pipeline.Allows(current.Status, input.Status)) throw new DomainError(409, "Cette transition n'est pas autorisée.");

            await tx.Execute("""
                update applications set status=@Status,version=version+1,
                  closed_at=case when @Status in ('Hired','Rejected') then now() else null end
                where id=@id
                """, new { input.Status, id });
            await tx.Execute("""
                insert into history(application_id,actor,old_status,new_status,note)
                values(@id,(select name from users where id=@actor),@old,@Status,@note)
                """, new { id, actor, old = current.Status, input.Status, note = input.Note.Trim() });
            // An interview that has already started keeps waiting for its evaluation.
            if (input.Status == "Rejected")
                await tx.Execute("update interviews set cancelled=true,version=version+1 where application_id=@id and not cancelled and outcome='Pending' and starts_at>now()", new { id });
            await QueueMail(tx, company, current.Email, MailKind.ApplicationUpdate, "Mise à jour de votre candidature",
                $"Bonjour {current.Name},\nUne nouvelle étape est disponible dans votre espace candidat : {Pipeline.Label(input.Status)}. Les notes internes ne sont pas incluses dans cet email.", applicationId: id);
        });
    }
}
