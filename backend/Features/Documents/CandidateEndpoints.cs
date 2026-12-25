using System.Security.Claims;

namespace TalentFlow;

public record CandidateApplyInput(string Message, Guid CvId, PassportSelection? Passport = null);

public sealed record CandidateApplicationRow(
    Guid Id, string Name, string Email, string Message, string Status, int Version, DateTime CreatedAt,
    Guid? CvId, string JobTitle, string Company, string? CvFilename) : IRow;
public sealed record CandidateInterviewRow(Guid Id, DateTime StartsAt, DateTime EndsAt, string Location, bool Cancelled, string JobTitle, string Company) : IRow;
public sealed record CandidateHistoryRow(long Id, string NewStatus, DateTime CreatedAt) : IRow;
public sealed record DocumentRow(Guid Id, string Filename, DateTime CreatedAt, string Kind, string ScanStatus) : IRow;
public sealed record DocumentRef(Guid Id, string Filename) : IRow;
sealed record CandidateAccount(string Name, string Email);

public static class CandidateEndpoints
{
    public static void MapCandidateDocuments(this WebApplication app)
    {
        var candidate = app.MapGroup("/api/candidate").RequireAuthorization("candidate");
        candidate.MapGet("/documents/usage", (Store db, ClaimsPrincipal u) => db.One<DocumentUsage>(
            "select count(*) as count,coalesce(sum(size_bytes),0)::bigint as bytes,25 as max_count,52428800::bigint as max_bytes from documents where owner_id=@user", new { user = u.UserId() }));

        candidate.MapGet("/applications", (Store db, ClaimsPrincipal u) => db.List<CandidateApplicationRow>("""
            select a.id,a.name,a.email,a.message,a.status,a.version,a.created_at,a.cv_id,j.title as job_title,c.name as company,d.filename as cv_filename
            from applications a join jobs j on j.id=a.job_id join companies c on c.id=a.company_id
            left join documents d on d.id=a.cv_id
            where a.candidate_id=@user order by a.created_at desc
            """, new { user = u.UserId() }));

        candidate.MapGet("/interviews", (Store db, ClaimsPrincipal u) => db.List<CandidateInterviewRow>("""
            select i.id,i.starts_at,i.ends_at,i.location,i.cancelled,j.title as job_title,c.name as company
            from interviews i join applications a on a.id=i.application_id join jobs j on j.id=a.job_id
            join companies c on c.id=a.company_id
            where a.candidate_id=@user order by i.starts_at
            """, new { user = u.UserId() }));

        candidate.MapGet("/applications/{id:guid}/history", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            await db.RequireCandidateApplication(id, u.UserId());
            // Internal notes and staff identities never leave the recruiter space.
            return await db.List<CandidateHistoryRow>(
                "select id,new_status,created_at from history where application_id=@id and old_status is distinct from new_status order by created_at,id",
                new { id });
        });

        candidate.MapGet("/documents", (Store db, ClaimsPrincipal u) => db.List<DocumentRow>(
            "select id,filename,created_at,kind,scan_status from documents where owner_id=@user order by created_at desc",
            new { user = u.UserId() }));

        candidate.MapPost("/documents", async (HttpContext ctx, Store db, DocumentScanner scanner) =>
        {
            var file = await PdfUpload.Read(ctx.Request, scanner);
            var form = await ctx.Request.ReadFormAsync();
            var kind = form["kind"].ToString() == "Attachment" ? "Attachment" : "CV";
            return await db.SaveDocument(ctx.User.UserId(), file, kind);
        }).AddEndpointFilter<DocumentUploadLimit>();

        candidate.MapPost("/jobs/{id:guid}/apply", async (Guid id, CandidateApplyInput input, Store db, ClaimsPrincipal u) =>
        {
            await db.ApplyAsCandidate(id, u.UserId(), input);
            return Results.Created("", new { message = "Candidature reçue." });
        });

        app.MapGet("/api/documents/{id:guid}", async (Guid id, Store db, ClaimsPrincipal u, HttpContext ctx, DocumentScanner scanner) =>
        {
            // Candidates read their own files; staff read files attached to their company's dossiers.
            const string columns = "d.filename,d.content,d.storage_key,d.sha256,d.scan_status";
            var document = u.IsInRole("Candidate")
                ? await db.Find<StoredDocument>($"select {columns} from documents d where d.id=@id and d.owner_id=@user", new { id, user = u.UserId() })
                : await db.Find<StoredDocument>($"""
                    select {columns} from documents d
                    where d.id=@id and (
                      exists(select 1 from applications a where a.cv_id=d.id and a.company_id=@company)
                      or exists(select 1 from application_documents ad join applications a on a.id=ad.application_id where ad.document_id=d.id and a.company_id=@company))
                    """, new { id, company = u.Company() });
            if (document is null) throw new DomainError(404, "Document introuvable.");
            var content = await db.Content(document);
            if (document.ScanStatus == "Legacy")
            {
                // Files stored before the antivirus existed are scanned on first download.
                await scanner.Check(content);
                await db.Execute("update documents set scan_status='Clean' where id=@id", new { id });
            }
            ctx.Response.Headers.CacheControl = "no-store";
            ctx.Response.Headers.XContentTypeOptions = "nosniff";
            return Results.File(content, "application/pdf", document.Filename);
        }).RequireAuthorization();
    }
}

public sealed partial class Store
{
    public async Task RequireCandidateApplication(Guid id, Guid candidate)
    {
        if (!await Exists("select 1 from applications where id=@id and candidate_id=@candidate", new { id, candidate }))
            throw new DomainError(404, "Dossier introuvable.");
    }

    public Task ApplyAsCandidate(Guid job, Guid candidate, CandidateApplyInput input)
    {
        if (input.Message is null || input.Message.Length > 4000) throw new DomainError(400, "Message limité à 4 000 caractères.");
        return Transaction(async tx =>
        {
            var offer = await tx.Find<OfferState>("select company_id,state,title from jobs where id=@job for update", new { job })
                ?? throw new DomainError(404, "Offre introuvable.");
            if (offer.State != "Published") throw new DomainError(409, "Cette offre est fermée.");
            // Visitors of the public demo can read every dossier of this company.
            if (await tx.Exists("select 1 from companies where id=@CompanyId and slug=@Slug", new { offer.CompanyId, DemoMode.Slug }))
                throw new DomainError(403, "Entreprise de démonstration : les candidatures réelles ne sont pas acceptées.");
            if (!await tx.Exists("select 1 from documents where id=@CvId and owner_id=@candidate", new { input.CvId, candidate }))
                throw new DomainError(400, "Choisissez votre CV PDF.");
            var account = await tx.One<CandidateAccount>("select name,email from users where id=@candidate and active and role='Candidate'", new { candidate });

            var id = await tx.One<Guid>("""
                insert into applications(company_id,job_id,name,email,message,candidate_id,cv_id)
                values(@CompanyId,@job,@Name,@Email,@message,@candidate,@CvId) returning id
                """, new { offer.CompanyId, job, account.Name, account.Email, message = input.Message.Trim(), candidate, input.CvId });
            if (input.Passport is not null) await CapturePassport(tx, id, candidate, input.Passport);
            await tx.Execute(
                "insert into history(application_id,actor,new_status,note) values(@id,'Candidat','Received','Candidature déposée')",
                new { id });
            await QueueMail(tx, offer.CompanyId, account.Email, MailKind.Confirmation, "Votre candidature a été reçue",
                $"Bonjour {account.Name},\nVotre candidature pour {offer.Title} a bien été reçue. Consultez votre espace candidat pour suivre les prochaines étapes.", applicationId: id);
            await tx.Execute("""
                insert into notifications(user_id,company_id,subject,body,application_id)
                select user_id,company_id,'Nouvelle candidature',@body,@id from memberships where company_id=@CompanyId and active
                """, new { offer.CompanyId, id, body = $"{account.Name} a postulé pour {offer.Title}." });
        });
    }
}
