using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Identity;

namespace TalentFlow;

public record RegisterInput(string Name, string Email, string? Password);
public record TokenInput(string Token);
public record EmailInput(string Email);
public record TokenPasswordInput(string Token, string Password);
public record InviteInput(string Name, string Email, string Role);
public record UserChange(string Role, bool Active, int Version);

sealed record IdentityToken(Guid Id, Guid? UserId, Guid? CompanyId, string Email, string Name, string? Role);
sealed record ExistingAccount(Guid Id, Guid? CompanyId, string Name, string Role, bool Active, bool EmailVerified, string PasswordHash);
sealed record CompanyMember(string Email, string Role, bool Active, int SessionVersion);

public sealed partial class Store
{
    public static readonly string DummyHash = new PasswordHasher<string>().HashPassword("dummy", Guid.NewGuid().ToString());
    static readonly string[] StaffRoles = ["Manager", "Recruiter", "Viewer"];

    public static string NormalizeEmail(string? email)
    {
        if (string.IsNullOrWhiteSpace(email) || email.Length > 200 || !MailAddress.TryCreate(email.Trim(), out var parsed) || parsed.Address != email.Trim())
            throw new DomainError(400, "Adresse email invalide.");
        return email.Trim().ToLowerInvariant();
    }

    public static void CheckPassword(string? password)
    {
        if (string.IsNullOrEmpty(password) || password.Length < 12 || password.Length > 200)
            throw new DomainError(400, "Utilisez un mot de passe de 12 à 200 caractères.");
    }

    /// <summary>
    /// The name is copied into emails sent to an address nobody has confirmed yet: without links or
    /// line breaks, the form cannot be used to send someone else's message from this domain.
    /// </summary>
    public static string CheckName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Length > 120) throw new DomainError(400, "Nom requis (120 caractères maximum).");
        if (name.Any(char.IsControl) || name.Contains('/') || name.Contains('@') || LinkLike().IsMatch(name))
            throw new DomainError(400, "Le nom ne peut pas contenir de lien ni d'adresse.");
        return name.Trim();
    }

    /// <summary>« exemple.com », which mail readers turn into a link; « J. Martin » and « J.Martin » stay valid.</summary>
    [GeneratedRegex(@"[\p{L}\d-]{3,}\.\p{L}{2,}")]
    private static partial Regex LinkLike();

    static string TokenHash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    /// <summary>Stores only the hash of a single-use token and emails the link containing it.</summary>
    static async Task TokenMail(Tx tx, Guid? company, Guid? user, string purpose, string email, string name, string role, string baseUrl)
    {
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var hours = purpose switch { "Invite" => 168, "Verify" => 24, _ => 1 };
        await tx.Execute("""
            insert into identity_tokens(token_hash,purpose,user_id,company_id,email,name,role,expires_at)
            values(@hash,@purpose,@user,@company,@email,@name,@role,now()+(@hours * interval '1 hour'))
            """, new { hash = TokenHash(token), purpose, user, company, email, name, role, hours });
        var title = purpose switch
        {
            "Invite" => "Invitation à votre espace TalentFlow",
            "Verify" => "Confirmez votre adresse email TalentFlow",
            _ => "Réinitialisez votre mot de passe TalentFlow",
        };
        var route = purpose switch { "Verify" => "verify-email", "Invite" => "accept-invitation", _ => "reset-password" };
        await QueueMail(tx, company, email, MailKind.Account, title,
            $"Bonjour {name},\n\n{title} :\n{baseUrl.TrimEnd('/')}/{route}?token={token}\n\nSi vous n'avez pas demandé ce message, ignorez-le.",
            notify: false);
    }

    static async Task<IdentityToken> ConsumeToken(Tx tx, string? token, string purpose)
    {
        if (string.IsNullOrEmpty(token) || token.Length != 64) throw new DomainError(400, "Lien invalide ou expiré.");
        var item = await tx.Find<IdentityToken>("""
            select id,user_id,company_id,email,name,role from identity_tokens
            where token_hash=@hash and purpose=@purpose and expires_at>now() and used_at is null for update
            """, new { hash = TokenHash(token), purpose }) ?? throw new DomainError(400, "Lien invalide ou expiré.");
        await tx.Execute("update identity_tokens set used_at=now() where id=@Id", new { item.Id });
        return item;
    }

    public Task Register(RegisterInput input, string baseUrl)
    {
        var email = NormalizeEmail(input.Email);
        var name = CheckName(input.Name);
        return Transaction(async tx =>
        {
            var existing = await tx.Find<ExistingAccount>(
                "select id,company_id,name,role,active,email_verified,password_hash from users where email=@email for update", new { email });
            if (existing is not null)
            {
                // Registration does not reveal whether a verified address already exists.
                if (existing.Role == "Candidate" && !existing.EmailVerified)
                    await TokenMail(tx, null, existing.Id, "Verify", email, name, "Candidate", baseUrl);
                return;
            }
            // The random password is replaced when the candidate confirms the address.
            var hash = new PasswordHasher<string>().HashPassword(email, Convert.ToHexString(RandomNumberGenerator.GetBytes(32)));
            var id = await tx.One<Guid>("""
                insert into users(email,name,role,password_hash,active,email_verified)
                values(@email,@name,'Candidate',@hash,false,false) returning id
                """, new { email, name, hash });
            await TokenMail(tx, null, id, "Verify", email, name, "Candidate", baseUrl);
        });
    }

    public Task VerifyEmail(TokenPasswordInput input)
    {
        CheckPassword(input.Password);
        return Transaction(async tx =>
        {
            var item = await ConsumeToken(tx, input.Token, "Verify");
            var hash = new PasswordHasher<string>().HashPassword(item.Email, input.Password);
            var updated = await tx.Execute(
                "update users set email_verified=true,active=true,password_hash=@hash,session_version=session_version+1 where id=@UserId and not email_verified",
                new { item.UserId, hash });
            if (updated == 0) throw new DomainError(400, "Ce compte est déjà confirmé.");
            // Applications sent with this address before the account existed become visible to it.
            await tx.Execute("update applications set candidate_id=@UserId where email=@Email and candidate_id is null", new { item.UserId, item.Email });
        });
    }

    public Task RequestReset(string? address, string baseUrl)
    {
        var email = NormalizeEmail(address);
        return Transaction(async tx =>
        {
            var user = await tx.Find<ExistingAccount>(
                "select id,company_id,name,role,active,email_verified,password_hash from users where email=@email and active and email_verified for update",
                new { email });
            if (user is null) return;
            await tx.Execute("update identity_tokens set used_at=now() where user_id=@Id and purpose='Reset' and used_at is null", new { user.Id });
            await TokenMail(tx, user.CompanyId, user.Id, "Reset", email, user.Name, user.Role, baseUrl);
        });
    }

    /// <summary>Returns the address of the account whose password was changed.</summary>
    public Task<string> ResetPassword(TokenPasswordInput input)
    {
        CheckPassword(input.Password);
        return Transaction(async tx =>
        {
            var item = await ConsumeToken(tx, input.Token, "Reset");
            var hash = new PasswordHasher<string>().HashPassword(item.Email, input.Password);
            if (await tx.Execute(
                    "update users set password_hash=@hash,session_version=session_version+1 where id=@UserId and active and email_verified",
                    new { hash, item.UserId }) == 0)
                throw new DomainError(400, "Ce compte ne peut pas être réinitialisé.");
            await tx.Execute("update identity_tokens set used_at=now() where user_id=@UserId and used_at is null", new { item.UserId });
            return item.Email;
        });
    }

    public Task Invite(Guid company, Guid actor, InviteInput input, string baseUrl)
    {
        var email = NormalizeEmail(input.Email);
        if (!StaffRoles.Contains(input.Role)) throw new DomainError(400, "Rôle invalide.");
        var name = CheckName(input.Name);
        return Transaction(async tx =>
        {
            await tx.Execute("select id from companies where id=@company for update", new { company });
            if (await tx.Exists("select 1 from users where email=@email and role='Candidate'", new { email }))
                throw new DomainError(409, "Cette adresse appartient à un compte candidat.");
            if (await tx.Exists("select 1 from users u join memberships m on m.user_id=u.id where u.email=@email and m.company_id=@company", new { email, company }))
                throw new DomainError(409, "Ce collègue appartient déjà à cette entreprise.");
            await tx.Execute("update identity_tokens set used_at=now() where email=@email and company_id=@company and purpose='Invite' and used_at is null", new { email, company });
            await TokenMail(tx, company, null, "Invite", email, name, input.Role, baseUrl);
            await tx.Execute(
                "insert into account_audit(company_id,actor_id,action,target_email) values(@company,@actor,'Invitation',@email)",
                new { company, actor, email });
        });
    }

    public Task AcceptInvite(TokenPasswordInput input)
    {
        CheckPassword(input.Password);
        return Transaction(async tx =>
        {
            var item = await ConsumeToken(tx, input.Token, "Invite");
            var existing = await tx.Find<ExistingAccount>(
                "select id,company_id,name,role,active,email_verified,password_hash from users where email=@Email for update", new { item.Email });
            if (existing is not null)
            {
                // A colleague already working for another company joins with the same account.
                if (existing.Role == "Candidate" || !existing.Active
                    || new PasswordHasher<string>().VerifyHashedPassword(item.Email, existing.PasswordHash, input.Password) == PasswordVerificationResult.Failed)
                    throw new DomainError(400, "Utilisez le mot de passe de votre compte existant.");
                await tx.Execute("insert into memberships(user_id,company_id,role) values(@Id,@CompanyId,@Role)",
                    new { existing.Id, item.CompanyId, item.Role });
                return;
            }
            var hash = new PasswordHasher<string>().HashPassword(item.Email, input.Password);
            await tx.Execute("insert into users(company_id,email,name,role,password_hash) values(@CompanyId,@Email,@Name,@Role,@hash)",
                new { item.CompanyId, item.Email, item.Name, item.Role, hash });
        });
    }

    public Task UpdateUser(Guid company, Guid actor, Guid target, UserChange input)
    {
        if (!StaffRoles.Contains(input.Role)) throw new DomainError(400, "Rôle invalide.");
        return Transaction(async tx =>
        {
            await tx.Execute("select id from companies where id=@company for update", new { company });
            var current = await tx.Find<CompanyMember>(
                "select email,role,active,session_version from company_users where id=@target and company_id=@company for update",
                new { target, company }) ?? throw new DomainError(404, "Utilisateur introuvable.");
            if (current.SessionVersion != input.Version) throw new DomainError(409, "Le compte a été modifié. Actualisez la liste.");
            if (current.Role == "Manager" && current.Active && (!input.Active || input.Role != "Manager")
                && await tx.One<long>("select count(*) from company_users where company_id=@company and active and role='Manager'", new { company }) <= 1)
                throw new DomainError(409, "Conservez au moins un responsable actif.");

            await tx.Execute("update memberships set role=@Role,active=@Active where user_id=@target and company_id=@company",
                new { input.Role, input.Active, target, company });
            // Calendar events follow access: re-sync this user's interviews so the worker adds
            // or removes external events according to the new role.
            await tx.Execute("""
                insert into calendar_sync(interview_id,user_id,provider)
                select i.id,@target,c.provider from interviews i join calendar_connections c on c.user_id=@target
                where i.company_id=@company and (i.interviewer_id=@target
                  or exists(select 1 from calendar_events e where e.interview_id=i.id and e.user_id=@target and e.provider=c.provider))
                """, new { target, company });
            await tx.Execute("update users set session_version=session_version+1 where id=@target", new { target });
            await tx.Execute(
                "insert into account_audit(company_id,actor_id,action,target_email) values(@company,@actor,@action,@Email)",
                new { company, actor, action = $"Rôle {input.Role}, actif {input.Active}", current.Email });
        });
    }
}
