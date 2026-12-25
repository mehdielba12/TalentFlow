using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;

namespace TalentFlow;

public record DeleteAccount(string Password, string Confirmation);
public sealed record RetentionRow(Guid Id, string Name, string Status, DateTime? ClosedAt) : IRow;
sealed record DeletableAccount(string Email, string Name, string PasswordHash);
sealed record ExpiredApplication(Guid Id, string Email);

public static class PrivacyEndpoints
{
    const string Expired = "company_id=@company and closed_at<now()-((select retention_days from companies where id=@company)*interval '1 day')";

    public static void MapPrivacy(this WebApplication app)
    {
        app.MapDelete("/api/account", async ([FromBody] DeleteAccount input, Store db, HttpContext ctx) =>
        {
            if (input.Confirmation != "SUPPRIMER") throw new DomainError(400, "Saisissez SUPPRIMER pour confirmer.");
            await db.DeleteAccount(ctx.User.UserId(), input.Password);
            await ctx.SignOutAsync();
            return Results.NoContent();
        }).RequireAuthorization();

        app.MapPost("/api/company/retention/preview", (Store db, ClaimsPrincipal u) => db.List<RetentionRow>(
            $"select id,name,status,closed_at from applications where {Expired} order by closed_at",
            new { company = u.Company() })).RequireAuthorization("manager");

        app.MapPost("/api/company/retention/run", async (Store db, ClaimsPrincipal u) =>
            Results.Ok(new { purged = await db.PurgeCompany(u.Company()) })).RequireAuthorization("manager");
    }

    internal static string ExpiredApplications => Expired;
}

public sealed partial class Store
{
    /// <summary>Deletes dossiers with their interviews, calendar traces, history and attachments.</summary>
    static async Task EraseApplications(Tx tx, Guid[] ids)
    {
        if (ids.Length == 0) return;
        await tx.Execute("select pg_advisory_xact_lock(724304)");
        await tx.Execute("select id from interviews where application_id=any(@ids) order by id for update", new { ids });
        await QueueCalendarDeletions(tx, "i.application_id=any(@ids)", new { ids });
        await tx.Execute("delete from calendar_sync where interview_id in(select id from interviews where application_id=any(@ids))", new { ids });
        await tx.Execute("delete from calendar_events where interview_id in(select id from interviews where application_id=any(@ids))", new { ids });
        await tx.Execute("delete from interviews where application_id=any(@ids)", new { ids });
        await tx.Execute("delete from history where application_id=any(@ids)", new { ids });
        await tx.Execute("delete from application_documents where application_id=any(@ids)", new { ids });
        await tx.Execute("delete from applications where id=any(@ids)", new { ids });
    }

    public Task DeleteAccount(Guid user, string password) => Transaction(async tx =>
    {
        await tx.Execute("select id from companies where id in(select company_id from memberships where user_id=@user) order by id for update", new { user });
        var account = await tx.One<DeletableAccount>("select email,name,password_hash from users where id=@user for update", new { user });
        if (string.IsNullOrEmpty(password)
            || new PasswordHasher<string>().VerifyHashedPassword(account.Email, account.PasswordHash, password) == PasswordVerificationResult.Failed)
            throw new DomainError(400, "Mot de passe incorrect.");
        if (await tx.Exists("""
                select 1 from memberships m
                where m.user_id=@user and m.active and m.role='Manager'
                  and not exists(select 1 from company_users other where other.company_id=m.company_id and other.id<>@user and other.active and other.role='Manager')
                """, new { user }))
            throw new DomainError(409, "Transférez votre rôle de responsable avant de supprimer le compte.");

        var applications = await tx.List<Guid>("select id from applications where candidate_id=@user for update", new { user });
        await EraseApplications(tx, applications.ToArray());
        await tx.Execute("delete from candidate_passports where candidate_id=@user", new { user });
        await tx.Execute("delete from document_upload_limits where user_id=@user", new { user });
        await DiscardContents(tx, "owner_id=@user", new { user });
        await tx.Execute("delete from documents where owner_id=@user", new { user });
        await tx.Execute("delete from notifications where user_id=@user", new { user });
        await tx.Execute("delete from identity_tokens where user_id=@user or email=@Email", new { user, account.Email });
        await tx.Execute("delete from mail_outbox where recipient=@Email", new { account.Email });
        await tx.Execute("select pg_advisory_xact_lock(724304)");
        await tx.Execute("select id from interviews where interviewer_id=@user order by id for update", new { user });
        await QueueCalendarDeletions(tx, "e.user_id=@user", new { user });
        await tx.Execute("delete from calendar_events where user_id=@user", new { user });
        await tx.Execute("delete from calendar_sync where user_id=@user", new { user });
        await tx.Execute("delete from calendar_connections where user_id=@user", new { user });
        await tx.Execute("delete from availability where user_id=@user", new { user });
        await tx.Execute("update interviews set cancelled=true,version=version+1 where interviewer_id=@user and starts_at>now()", new { user });
        await tx.Execute("update memberships set active=false where user_id=@user", new { user });
        await tx.Execute("update account_audit set target_email='Compte supprimé' where target_email=@Email", new { account.Email });
        await tx.Execute("""
            update history set actor='Utilisateur supprimé'
            where actor=@Name and application_id in(select id from applications where company_id in(select company_id from memberships where user_id=@user))
            """, new { user, account.Name });
        // Retain only an anonymous inactive identifier for historical staff foreign keys.
        await tx.Execute("""
            update users set name='Utilisateur supprimé',email=@email,password_hash=@hash,active=false,email_verified=false,session_version=session_version+1
            where id=@user
            """, new { email = $"deleted-{user:N}@invalid.test", hash = DummyHash, user });
    });

    public Task<int> PurgeCompany(Guid company) => Transaction(async tx =>
    {
        await tx.Execute("select id from companies where id=@company for update", new { company });
        var expired = await tx.List<ExpiredApplication>(
            $"select id,email from applications where {PrivacyEndpoints.ExpiredApplications} for update", new { company });
        await EraseApplications(tx, expired.Select(a => a.Id).ToArray());
        foreach (var application in expired)
            await tx.Execute("delete from mail_outbox where company_id=@company and recipient=@Email", new { company, application.Email });
        await tx.Execute("insert into operations_events(kind,detail) values('Retention',@detail)",
            new { detail = $"{expired.Count} dossiers expirés supprimés" });
        return expired.Count;
    });
}

public sealed class RetentionWorker(Store db, ILogger<RetentionWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                foreach (var company in await db.List<Guid>("select id from companies"))
                {
                    // One failing company must not postpone the deletion owed by the others.
                    try { await db.PurgeCompany(company); }
                    catch (Exception e) { log.LogError("Retention error for company {Company}: {Type}", company, e.GetType().Name); }
                }
            }
            catch (Exception e) { log.LogError("Retention error: {Type}", e.GetType().Name); }
            try { await Task.Delay(TimeSpan.FromHours(24), stoppingToken); }
            catch (OperationCanceledException) { break; }
        }
    }
}
