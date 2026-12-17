using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;

namespace TalentFlow;

/// <param name="Timezone">IANA zone (for example Africa/Casablanca). Omitted: unchanged.</param>
public record CompanyEdit(string Name, string Description, string Website, int RetentionDays, int Version, string? Timezone = null);

public sealed record WorkspaceRow(Guid Id, string Slug, string Name, string Role) : IRow;
public sealed record CompanyProfileRow(Guid Id, string Name, string Slug, string Description, string Website, int Version, int RetentionDays, bool HasLogo, string Timezone) : IRow;
public sealed record PublicProfileRow(string Name, string Description, string Website, bool HasLogo) : IRow;
sealed record WorkspaceAccess(string Role, string Name, int SessionVersion);
sealed record Logo(byte[] Content, string ContentType);

public static class WorkspaceEndpoints
{
    const int MaxLogoBytes = 512_000;
    static readonly byte[] PngSignature = [137, 80, 78, 71, 13, 10, 26, 10];

    public static void MapWorkspace(this WebApplication app)
    {
        var api = app.MapGroup("/api").RequireAuthorization();
        api.MapGet("/workspaces", (Store db, ClaimsPrincipal u) => db.List<WorkspaceRow>("""
            select c.id,c.slug,c.name,m.role from memberships m join companies c on c.id=m.company_id
            where m.user_id=@user and m.active order by c.name
            """, new { user = u.UserId() }));

        // A colleague working for several companies switches the company of the session.
        api.MapPost("/workspaces/{id:guid}/switch", async (Guid id, Store db, HttpContext ctx) =>
        {
            var user = ctx.User.UserId();
            var access = await db.Find<WorkspaceAccess>("""
                select m.role,u.name,u.session_version from memberships m join users u on u.id=m.user_id
                where m.user_id=@user and m.company_id=@id and m.active and u.active
                """, new { user, id }) ?? throw new DomainError(403, "Accès à cette entreprise refusé.");
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, user.ToString()),
                new Claim(ClaimTypes.Name, access.Name),
                new Claim(ClaimTypes.Role, access.Role),
                new Claim("version", access.SessionVersion.ToString()),
                new Claim("company", id.ToString()),
            };
            await ctx.SignInAsync(new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
            return Results.NoContent();
        });

        var staff = app.MapGroup("/api/company").RequireAuthorization("staff");
        staff.MapGet("", (Store db, ClaimsPrincipal u) => db.One<CompanyProfileRow>(
            "select id,name,slug,description,website,version,retention_days,logo is not null as has_logo,timezone from companies where id=@company",
            new { company = u.Company() }));

        staff.MapPut("", async (CompanyEdit input, Store db, ClaimsPrincipal u) =>
        {
            Validate(input);
            var updated = await db.Execute("""
                update companies set name=@name,description=@description,website=@website,retention_days=@RetentionDays,
                  timezone=coalesce(@Timezone,timezone),version=version+1
                where id=@company and version=@Version
                """, new { name = input.Name.Trim(), description = input.Description.Trim(), website = input.Website.Trim(), input.RetentionDays, input.Timezone, company = u.Company(), input.Version });
            if (updated == 0) throw new DomainError(409, "L'entreprise a changé. Actualisez.");
            return Results.NoContent();
        }).RequireAuthorization("manager");

        staff.MapPost("/logo", async (HttpContext ctx, Store db) =>
        {
            if (!ctx.Request.HasFormContentType) throw new DomainError(400, "Image PNG ou JPEG requise.");
            var file = (await ctx.Request.ReadFormAsync()).Files.GetFile("file");
            if (file is null || file.Length > MaxLogoBytes || file.Length < 12) throw new DomainError(400, "Logo limité à 500 Ko.");
            var content = new byte[file.Length];
            await using (var stream = file.OpenReadStream()) await stream.ReadExactlyAsync(content);
            // The content type is derived from the signature, never from the client.
            var png = content.AsSpan(0, 8).SequenceEqual(PngSignature);
            var jpeg = content[0] == 0xFF && content[1] == 0xD8 && content[2] == 0xFF;
            if (!png && !jpeg) throw new DomainError(400, "Image PNG/JPEG requise.");
            await db.Execute("update companies set logo=@content,logo_type=@type,version=version+1 where id=@company",
                new { content, type = png ? "image/png" : "image/jpeg", company = ctx.User.Company() });
            return Results.NoContent();
        }).RequireAuthorization("manager");

        app.MapGet("/api/public/{slug}/company", async (string slug, Store db) =>
        {
            var profile = await db.Find<PublicProfileRow>(
                "select name,description,website,logo is not null as has_logo from companies where slug=@slug", new { slug });
            return profile is null ? Results.NotFound() : Results.Ok(profile);
        });
        app.MapGet("/api/public/{slug}/logo", async (string slug, Store db) =>
        {
            var logo = await db.Find<Logo>("select logo as content,logo_type as content_type from companies where slug=@slug and logo is not null", new { slug });
            return logo is null ? Results.NotFound() : Results.File(logo.Content, logo.ContentType);
        });
    }

    static void Validate(CompanyEdit input)
    {
        var websiteValid = input.Website is not null && input.Website.Length <= 300
            && (input.Website.Length == 0 || Uri.TryCreate(input.Website, UriKind.Absolute, out var url) && url.Scheme is "https" or "http");
        if (string.IsNullOrWhiteSpace(input.Name) || input.Name.Length > 150
            || input.Description is null || input.Description.Length > 3000
            || !websiteValid || input.RetentionDays is < 30 or > 3650)
            throw new DomainError(400, "Informations d'entreprise invalides.");
        if (input.Timezone is not null && (input.Timezone.Length > 64 || !LocalTime.IsKnownZone(input.Timezone)))
            throw new DomainError(400, "Fuseau horaire inconnu.");
    }
}
