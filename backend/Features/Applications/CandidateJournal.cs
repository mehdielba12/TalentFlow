using System.Security.Claims;

namespace TalentFlow;

public record JournalInput(string Kind, string Body, string Format, Guid? InterviewId, int Version);
public record JournalVersion(int Version);

public sealed record JournalEntryRow(
    Guid Id, string Kind, string Stage, string Body, string Format, Guid? InterviewId, int Version, DateTime CreatedAt, DateTime? PublishedAt) : IRow
{
    public const string Columns = "id,kind,stage,body,format,interview_id,version,created_at,published_at";
}
public sealed record JournalInterviewRow(Guid Id, DateTime StartsAt, DateTime EndsAt, string Location, bool Cancelled, string Interviewer) : IRow;
public sealed record JournalView(List<JournalEntryRow> Entries, List<JournalInterviewRow> Interviews);

sealed record JournalDossier(string Status, string Email, string Name, Guid? CandidateId);
sealed record JournalDraft(string Kind, Guid? InterviewId, int Version, DateTime? PublishedAt);

public static class CandidateJournalEndpoints
{
    public static void MapCandidateJournal(this WebApplication app)
    {
        var staff = app.MapGroup("/api/applications/{application:guid}/journal").RequireAuthorization("staff");
        staff.MapGet("", (Guid application, Store db, ClaimsPrincipal u) => db.ReadJournal(application, u.Company(), candidate: false));
        staff.MapPost("", (Guid application, JournalInput input, Store db, ClaimsPrincipal u) =>
            db.SaveJournal(application, u.Company(), null, input)).RequireAuthorization("write");
        staff.MapPut("/{id:guid}", (Guid application, Guid id, JournalInput input, Store db, ClaimsPrincipal u) =>
            db.SaveJournal(application, u.Company(), id, input)).RequireAuthorization("write");
        staff.MapPost("/{id:guid}/publish", async (Guid application, Guid id, JournalVersion input, Store db, ClaimsPrincipal u) =>
        {
            await db.PublishJournal(application, u.Company(), id, input.Version);
            return Results.NoContent();
        }).RequireAuthorization("write");

        app.MapGet("/api/candidate/applications/{application:guid}/journal", (Guid application, Store db, ClaimsPrincipal u) =>
            db.ReadJournal(application, u.UserId(), candidate: true)).RequireAuthorization("candidate");
    }
}

public sealed partial class Store
{
    static readonly string[] JournalKinds = ["Message", "Preparation", "Feedback"];
    static readonly string[] InterviewFormats = ["Video", "Phone", "Onsite"];

    /// <param name="scope">The company (staff) or the candidate account that must own the dossier.</param>
    public async Task<JournalView> ReadJournal(Guid application, Guid scope, bool candidate)
    {
        var owner = candidate ? "candidate_id" : "company_id";
        if (!await Exists($"select 1 from applications where id=@application and {owner}=@scope", new { application, scope }))
            throw new DomainError(404, "Dossier introuvable.");
        // Only deliberately published text enters the candidate journal. Internal notes,
        // interview evaluations and draft messages are never selected here.
        var entries = await List<JournalEntryRow>($"""
            select {JournalEntryRow.Columns} from candidate_journal
            where application_id=@application and (@staff or published_at is not null)
            order by coalesce(published_at,created_at),id
            """, new { application, staff = !candidate });
        var interviews = await List<JournalInterviewRow>("""
            select i.id,i.starts_at,i.ends_at,i.location,i.cancelled,u.name as interviewer
            from interviews i join users u on u.id=i.interviewer_id
            where i.application_id=@application order by i.starts_at,i.id
            """, new { application });
        return new JournalView(entries, interviews);
    }

    static void ValidateJournal(JournalInput input)
    {
        if (!JournalKinds.Contains(input.Kind) || string.IsNullOrWhiteSpace(input.Body) || input.Body.Length > 4000)
            throw new DomainError(400, "Choisissez un type et un texte de 1 à 4 000 caractères.");
        var validContext = input.Kind == "Preparation"
            ? input.InterviewId is not null && InterviewFormats.Contains(input.Format)
            : input.InterviewId is null && input.Format == "";
        if (!validContext) throw new DomainError(400, "Sélectionnez l’entretien et son format pour une préparation.");
    }

    static async Task ValidateJournalContext(Tx tx, Guid application, string status, string kind, Guid? interview)
    {
        if (status == "Withdrawn") throw new DomainError(409, "Cette candidature a été retirée.");
        if (kind == "Feedback" && status is not ("Hired" or "Rejected"))
            throw new DomainError(409, "Le feedback final est disponible après une décision de recrutement ou de refus.");
        if (kind == "Preparation" && (status is "Hired" or "Rejected"
                || await tx.Find<Guid?>(
                    "select id from interviews where id=@interview and application_id=@application and not cancelled and ends_at>now() for update",
                    new { interview, application }) is null))
            throw new DomainError(409, "Choisissez un entretien à venir et non annulé de ce dossier.");
    }

    public Task<JournalEntryRow> SaveJournal(Guid application, Guid company, Guid? id, JournalInput input)
    {
        ValidateJournal(input);
        return Transaction(async tx =>
        {
            var dossier = await tx.Find<JournalDossier>(
                "select status,email,name,candidate_id from applications where id=@application and company_id=@company for update",
                new { application, company }) ?? throw new DomainError(404, "Dossier introuvable.");
            if (dossier.CandidateId is null) throw new DomainError(409, "Ce dossier n’a pas de compte candidat pour consulter un journal.");
            await ValidateJournalContext(tx, application, dossier.Status, input.Kind, input.InterviewId);

            var args = new { application, input.Kind, body = input.Body.Trim(), input.Format, input.InterviewId, stage = dossier.Status, id, input.Version };
            var entry = await tx.Find<JournalEntryRow>(id is null ? $"""
                insert into candidate_journal(application_id,kind,body,format,interview_id,stage)
                values(@application,@Kind,@body,@Format,@InterviewId,@stage) returning {JournalEntryRow.Columns}
                """ : $"""
                update candidate_journal set kind=@Kind,body=@body,format=@Format,interview_id=@InterviewId,stage=@stage,version=version+1
                where id=@id and application_id=@application and version=@Version and published_at is null returning {JournalEntryRow.Columns}
                """, args);
            return entry ?? throw new DomainError(409, "Ce brouillon a changé ou a déjà été publié. Rechargez le journal.");
        });
    }

    public Task PublishJournal(Guid application, Guid company, Guid id, int version) => Transaction(async tx =>
    {
        var dossier = await tx.Find<JournalDossier>(
            "select status,email,name,candidate_id from applications where id=@application and company_id=@company for update",
            new { application, company }) ?? throw new DomainError(404, "Dossier introuvable.");
        if (dossier.CandidateId is null) throw new DomainError(409, "Compte candidat indisponible.");
        var draft = await tx.Find<JournalDraft>(
            "select kind,interview_id,version,published_at from candidate_journal where id=@id and application_id=@application for update",
            new { id, application }) ?? throw new DomainError(404, "Brouillon introuvable.");
        if (draft.Version != version || draft.PublishedAt is not null) throw new DomainError(409, "Ce brouillon a changé ou a déjà été publié.");
        await ValidateJournalContext(tx, application, dossier.Status, draft.Kind, draft.InterviewId);

        await tx.Execute("update candidate_journal set published_at=now(),version=version+1 where id=@id", new { id });
        // Generic email avoids copying candidate feedback into external mailboxes.
        await QueueMail(tx, company, dossier.Email, MailKind.ApplicationUpdate, "Mise à jour de votre candidature",
            $"Bonjour {dossier.Name},\nUn nouveau message de l’équipe vous attend dans le journal de votre candidature. Connectez-vous à votre espace candidat pour le consulter.", applicationId: application);
    });
}
