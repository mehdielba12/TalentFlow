using System.Security.Claims;

namespace TalentFlow;

public record AttachDocument(Guid DocumentId);
public sealed record AttachedDocumentRow(Guid Id, string Filename, string Kind) : IRow;
sealed record WithdrawTarget(Guid CompanyId, string Name, string Email, string Status, int Version);

public static class DocumentManagement
{
    public static void MapDocumentManagement(this WebApplication app)
    {
        var api = app.MapGroup("/api/candidate").RequireAuthorization("candidate");
        api.MapDelete("/documents/{id:guid}", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            await db.DeleteDocument(id, u.UserId());
            return Results.NoContent();
        });
        // Submitted CVs are immutable snapshots: "replacing" stores a new version and
        // returns it, while applications keep pointing at the original file.
        api.MapPut("/documents/{id:guid}", async (Guid id, HttpContext ctx, Store db, DocumentScanner scanner) =>
        {
            var file = await PdfUpload.Read(ctx.Request, scanner);
            return await db.ReplaceDocument(id, ctx.User.UserId(), file);
        }).AddEndpointFilter<DocumentUploadLimit>();
        api.MapPost("/applications/{id:guid}/documents", async (Guid id, AttachDocument input, Store db, ClaimsPrincipal u) =>
        {
            await db.AttachDocument(id, u.UserId(), input.DocumentId);
            return Results.NoContent();
        });
        api.MapGet("/applications/{id:guid}/documents", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            await db.RequireCandidateApplication(id, u.UserId());
            return await db.AttachedDocuments(id);
        });
        api.MapPost("/applications/{id:guid}/withdraw", async (Guid id, VersionInput input, Store db, ClaimsPrincipal u) =>
        {
            await db.Withdraw(id, u.UserId(), input.Version);
            return Results.NoContent();
        });

        app.MapGet("/api/applications/{id:guid}/documents", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            await db.RequireOwned("applications", id, u.Company());
            return await db.AttachedDocuments(id);
        }).RequireAuthorization("staff");
    }
}

public sealed partial class Store
{
    public Task<List<AttachedDocumentRow>> AttachedDocuments(Guid application) => List<AttachedDocumentRow>(
        "select d.id,d.filename,d.kind from application_documents a join documents d on d.id=a.document_id where a.application_id=@application",
        new { application });

    public Task AttachDocument(Guid id, Guid owner, Guid document) => Transaction(async tx =>
    {
        if (await tx.Find<Guid?>("select id from documents where id=@document and owner_id=@owner for update", new { document, owner }) is null)
            throw new DomainError(404, "Document introuvable.");
        var status = await tx.Find<string>("select status from applications where id=@id and candidate_id=@owner for update", new { id, owner })
            ?? throw new DomainError(404, "Dossier introuvable.");
        if (Pipeline.IsClosed(status)) throw new DomainError(409, "Ce dossier est clôturé.");
        if (await tx.One<long>("select count(*) from application_documents where application_id=@id", new { id }) >= 5)
            throw new DomainError(400, "Cinq pièces jointes maximum.");
        await tx.Execute("insert into application_documents values(@id,@document) on conflict do nothing", new { id, document });
    });

    public Task Withdraw(Guid id, Guid owner, int version) => Transaction(async tx =>
    {
        // Lock the company's members first, in the same order as staff operations.
        await tx.Execute("""
            select user_id from memberships
            where company_id=(select company_id from applications where id=@id and candidate_id=@owner)
            order by user_id for update
            """, new { id, owner });
        var dossier = await tx.Find<WithdrawTarget>(
            "select company_id,name,email,status,version from applications where id=@id and candidate_id=@owner for update",
            new { id, owner }) ?? throw new DomainError(404, "Dossier introuvable.");
        if (dossier.Version != version || Pipeline.IsClosed(dossier.Status)) throw new DomainError(409, "Ce dossier est clôturé ou a changé.");

        await tx.Execute("update applications set status='Withdrawn',closed_at=now(),version=version+1 where id=@id", new { id });
        await tx.Execute("update interviews set cancelled=true,version=version+1 where application_id=@id and not cancelled and outcome='Pending'", new { id });
        await tx.Execute("""
            insert into history(application_id,actor,old_status,new_status,note)
            values(@id,'Candidat',@Status,'Withdrawn','Candidature retirée par le candidat')
            """, new { id, dossier.Status });
        await tx.Execute("""
            insert into notifications(user_id,company_id,subject,body,application_id)
            select user_id,company_id,'Candidature retirée',@Name,@id from memberships where company_id=@CompanyId and active
            """, new { dossier.Name, id, dossier.CompanyId });
        await QueueMail(tx, dossier.CompanyId, dossier.Email, MailKind.Confirmation, "Votre candidature a été retirée",
            "Votre retrait est confirmé. Les entretiens en attente sont annulés.", applicationId: id);
    });
}
