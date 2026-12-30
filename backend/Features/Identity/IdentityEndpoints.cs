using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;

namespace TalentFlow;

public record Login(string Email, string Password);

public sealed record InvitationRow(Guid Id, string Email, string Name, string? Role, DateTime ExpiresAt, DateTime? UsedAt) : IRow;
public sealed record AuditRow(long Id, Guid ActorId, string Action, string TargetEmail, DateTime CreatedAt, string Actor) : IRow;
sealed record LoginAccount(Guid Id, Guid? CompanyId, string Email, string Name, string Role, string PasswordHash, bool Active, bool EmailVerified, int SessionVersion);
sealed record Membership(Guid CompanyId, string Role);

public static class IdentityEndpoints
{
    public static void MapIdentity(this WebApplication app)
    {
        var auth = app.MapGroup("/api/auth");
        auth.MapPost("/login", Login).RequirePublicRateLimit();
        auth.MapGet("/me", async (ClaimsPrincipal u, Store db) => Results.Ok(new
        {
            name = u.Identity!.Name,
            role = u.FindFirstValue(ClaimTypes.Role),
            id = u.FindFirstValue(ClaimTypes.NameIdentifier),
            companyId = u.CompanyOrNull(),
            companyName = u.CompanyOrNull() is Guid company ? await db.One<string>("select name from companies where id=@company", new { company }) : null,
            demo = u.IsDemoVisitor(),
        })).RequireAuthorization();
        auth.MapPost("/logout", async (HttpContext ctx) =>
        {
            await ctx.SignOutAsync();
            return Results.NoContent();
        }).RequireAuthorization();
        auth.MapPost("/register", async (RegisterInput input, Store db, IConfiguration config, MailRequestLimit mails) =>
        {
            if (await mails.Allow(input.Email)) await db.Register(input, BaseUrl(config));
            return Results.Ok(new { message = "Consultez votre email pour activer votre compte." });
        }).RequirePublicRateLimit();
        auth.MapPost("/verify-email", async (TokenPasswordInput input, Store db) =>
        {
            await db.VerifyEmail(input);
            return Results.NoContent();
        }).RequirePublicRateLimit();
        auth.MapPost("/forgot-password", async (EmailInput input, Store db, IConfiguration config, MailRequestLimit mails) =>
        {
            if (await mails.Allow(input.Email)) await db.RequestReset(input.Email, BaseUrl(config));
            return Results.Ok(new { message = "Si ce compte existe, un email de réinitialisation a été envoyé." });
        }).RequirePublicRateLimit();
        auth.MapPost("/reset-password", async (TokenPasswordInput input, Store db, LoginThrottle throttle) =>
        {
            // The mailbox owner proved their identity: earlier failed logins no longer block them.
            await throttle.Succeeded(await db.ResetPassword(input));
            return Results.NoContent();
        }).RequirePublicRateLimit();
        auth.MapPost("/accept-invitation", async (TokenPasswordInput input, Store db, LoginThrottle throttle) =>
        {
            // For an existing account this checks its password: limit guesses per invitation link.
            var attempt = "invite:" + input.Token;
            if (await throttle.IsBlocked(attempt)) throw new DomainError(429, "Trop de tentatives. Réessayez dans quelques minutes.");
            try { await db.AcceptInvite(input); }
            catch (DomainError)
            {
                await throttle.Failed(attempt);
                throw;
            }
            return Results.NoContent();
        }).RequirePublicRateLimit();

        var manager = app.MapGroup("/api/admin").RequireAuthorization("manager");
        manager.MapGet("/users", (Store db, ClaimsPrincipal u) => db.List<AdminUserRow>(
            "select id,name,email,role,active,session_version as version from company_users where company_id=@company order by name",
            new { company = u.Company() }));
        manager.MapGet("/invitations", (Store db, ClaimsPrincipal u) => db.List<InvitationRow>(
            "select id,email,name,role,expires_at,used_at from identity_tokens where company_id=@company and purpose='Invite' order by created_at desc",
            new { company = u.Company() }));
        manager.MapPost("/invitations", async (InviteInput input, Store db, ClaimsPrincipal u, IConfiguration config) =>
        {
            await db.Invite(u.Company(), u.UserId(), input, BaseUrl(config));
            return Results.NoContent();
        });
        manager.MapPatch("/users/{id:guid}", async (Guid id, UserChange input, Store db, ClaimsPrincipal u) =>
        {
            await db.UpdateUser(u.Company(), u.UserId(), id, input);
            return Results.NoContent();
        });
        manager.MapGet("/audit", (Store db, ClaimsPrincipal u) => db.List<AuditRow>("""
            select a.id,a.actor_id,a.action,a.target_email,a.created_at,u.name as actor
            from account_audit a join users u on u.id=a.actor_id
            where a.company_id=@company order by a.created_at desc limit 100
            """, new { company = u.Company() }));
    }

    /// <summary>
    /// Same answer and similar cost for unknown, inactive and wrong-password accounts.
    /// Repeated failures on one address are refused for a while, whatever the caller IP.
    /// </summary>
    static async Task<IResult> Login(Login input, Store db, LoginThrottle throttle, HttpContext ctx)
    {
        if (string.IsNullOrWhiteSpace(input.Email) || string.IsNullOrEmpty(input.Password) || input.Email.Length > 200 || input.Password.Length > 200)
            return Results.BadRequest(new { detail = "Email et mot de passe requis." });
        var email = input.Email.Trim().ToLowerInvariant();
        if (await throttle.IsBlocked(email))
            return Results.Problem("Trop de tentatives de connexion. Réessayez dans quelques minutes.", statusCode: 429);

        var user = await db.Find<LoginAccount>(
            "select id,company_id,email,name,role,password_hash,active,email_verified,session_version from users where email=@email",
            new { email });
        var valid = new PasswordHasher<string>().VerifyHashedPassword(email, user?.PasswordHash ?? Store.DummyHash, input.Password) != PasswordVerificationResult.Failed;
        if (!valid) await throttle.Failed(email);
        if (!valid || user is null || !user.Active || !user.EmailVerified) return Results.Unauthorized();

        var role = user.Role;
        var company = user.CompanyId;
        if (role != "Candidate")
        {
            var membership = await db.Find<Membership>(
                "select company_id,role from memberships where user_id=@Id and active order by (company_id=@CompanyId) desc,company_id",
                new { user.Id, user.CompanyId });
            if (membership is null) return Results.Unauthorized();
            (company, role) = (membership.CompanyId, membership.Role);
        }
        await throttle.Succeeded(email);

        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new(ClaimTypes.Name, user.Name),
            new(ClaimTypes.Role, role),
            new("version", user.SessionVersion.ToString()),
        };
        if (company is Guid id) claims.Add(new("company", id.ToString()));
        await ctx.SignInAsync(new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
        return Results.Ok(new { name = user.Name, role, id = user.Id, email = user.Email, companyId = company,
            companyName = company is Guid companyId ? await db.One<string>("select name from companies where id=@companyId", new { companyId }) : null });
    }

    public static string BaseUrl(IConfiguration config) => config["App:BaseUrl"] ?? "http://localhost:4200";
}
