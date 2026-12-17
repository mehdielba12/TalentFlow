using System.Security.Claims;
using System.Text.Json;

namespace TalentFlow;

public record PassportLink(string Label, string Url);
public record PassportProject(Guid Id, string Title, string Context, string Contribution, string Result, string[] Skills, PassportLink[] Links);
public record PassportContent(string Introduction, string[] Skills, PassportProject[] Projects);
public record PassportInput(PassportContent Content, int Version);
public record PassportProfile(PassportContent Content, int Version, DateTime? UpdatedAt);
public record PassportSelection(int Version, bool ShareIntroduction, string[] Skills, Guid[] ProjectIds, int ExpectedRevision = 0);
public record PassportRevision(Guid Id, int Revision, int SourceVersion, DateTime SharedAt);
public record PassportSnapshot(Guid Id, int Revision, int SourceVersion, DateTime SharedAt, PassportContent Content);
public record PassportSharing(PassportSnapshot? Latest, List<PassportRevision> Revisions);
public record PassportReference(Guid SnapshotId, Guid ProjectId);
sealed record PassportData(string Content, int Version, DateTime UpdatedAt);
sealed record PassportSnapshotData(Guid Id, int Revision, int SourceVersion, DateTime SharedAt, string Content);

public static class TalentPassportEndpoints
{
    public static void MapTalentPassport(this WebApplication app)
    {
        var candidate = app.MapGroup("/api/candidate").RequireAuthorization("candidate");
        candidate.MapGet("/passport", (Store db, ClaimsPrincipal u) => db.ReadPassport(u.UserId()));
        candidate.MapPut("/passport", (PassportInput input, Store db, ClaimsPrincipal u) => db.SavePassport(u.UserId(), input));
        candidate.MapGet("/applications/{application:guid}/passport", (Guid application, Store db, ClaimsPrincipal u) =>
            db.ReadSharedPassport(application, u.UserId(), true));
        candidate.MapGet("/applications/{application:guid}/passport/{snapshot:guid}", (Guid application, Guid snapshot, Store db, ClaimsPrincipal u) =>
            db.ReadPassportSnapshot(application, u.UserId(), true, snapshot));
        candidate.MapPost("/applications/{application:guid}/passport", async (Guid application, PassportSelection input, Store db, ClaimsPrincipal u) =>
        {
            await db.SharePassport(application, u.UserId(), input);
            return Results.NoContent();
        });
        var staff = app.MapGroup("/api/applications/{application:guid}/passport").RequireAuthorization("staff");
        staff.MapGet("", (Guid application, Store db, ClaimsPrincipal u) => db.ReadSharedPassport(application, u.Company(), false));
        staff.MapGet("/{snapshot:guid}", (Guid application, Guid snapshot, Store db, ClaimsPrincipal u) =>
            db.ReadPassportSnapshot(application, u.Company(), false, snapshot));
    }
}

public sealed partial class Store
{
    static readonly JsonSerializerOptions PassportJson = new(JsonSerializerDefaults.Web);
    static readonly PassportContent EmptyPassport = new("", [], []);
    static PassportContent DecodePassport(string content) => JsonSerializer.Deserialize<PassportContent>(content, PassportJson)!;
    static PassportSnapshot PassportView(PassportSnapshotData row) => new(row.Id, row.Revision, row.SourceVersion, row.SharedAt, DecodePassport(row.Content));

    public async Task<PassportProfile> ReadPassport(Guid candidate)
    {
        var profile = await Find<PassportData>("select content::text,version,updated_at from candidate_passports where candidate_id=@candidate", new { candidate });
        return profile is null ? new(EmptyPassport, 0, null) : new(DecodePassport(profile.Content), profile.Version, profile.UpdatedAt);
    }

    static PassportContent ValidatePassport(PassportContent content)
    {
        if (content is null || content.Introduction is null || content.Introduction.Length > 1000
            || content.Skills is null || content.Skills.Length > 20 || content.Skills.Any(s => string.IsNullOrWhiteSpace(s) || s.Length > 60)
            || content.Skills.Select(s => s.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).Count() != content.Skills.Length
            || content.Projects is null || content.Projects.Length > 12 || content.Projects.Any(p => p is null)
            || content.Projects.Select(p => p.Id).Distinct().Count() != content.Projects.Length)
            throw new DomainError(400, "Présentation de 1 000 caractères maximum, 20 compétences distinctes et 12 projets maximum.");
        var skills = content.Skills.Select(s => s.Trim()).ToArray();
        var projects = new List<PassportProject>();
        foreach (var p in content.Projects)
        {
            if (p.Id == Guid.Empty || string.IsNullOrWhiteSpace(p.Title) || p.Title.Length > 120
                || string.IsNullOrWhiteSpace(p.Context) || p.Context.Length > 1000
                || string.IsNullOrWhiteSpace(p.Contribution) || p.Contribution.Length > 1500
                || p.Result is null || p.Result.Length > 1000 || p.Skills is null || p.Skills.Length > 20
                || p.Skills.Any(s => s is null || !skills.Contains(s.Trim(), StringComparer.OrdinalIgnoreCase))
                || p.Skills.Select(s => s.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).Count() != p.Skills.Length
                || p.Links is null || p.Links.Length > 3)
                throw new DomainError(400, "Chaque projet demande un titre, un contexte et votre contribution. Choisissez ses compétences dans votre liste.");
            if (p.Links.Any(l => l is null || string.IsNullOrWhiteSpace(l.Label) || l.Label.Length > 80 || l.Url is null || l.Url.Length > 1500
                || !Uri.TryCreate(l.Url.Trim(), UriKind.Absolute, out var uri) || uri.Scheme is not ("https" or "http") || uri.UserInfo.Length > 0))
                throw new DomainError(400, "Les preuves doivent être des liens HTTP ou HTTPS avec un libellé, sans identifiants dans l’URL.");
            projects.Add(new(p.Id, p.Title.Trim(), p.Context.Trim(), p.Contribution.Trim(), p.Result.Trim(),
                p.Skills.Select(s => skills.First(k => k.Equals(s.Trim(), StringComparison.OrdinalIgnoreCase))).ToArray(),
                p.Links.Select(l => new PassportLink(l.Label.Trim(), l.Url.Trim())).ToArray()));
        }
        return new(content.Introduction.Trim(), skills, projects.ToArray());
    }

    public Task<PassportProfile> SavePassport(Guid candidate, PassportInput input)
    {
        var content = ValidatePassport(input.Content);
        return Transaction(async tx =>
        {
            if (!await tx.Exists("select 1 from users where id=@candidate and role='Candidate' and active for update", new { candidate }))
                throw new DomainError(404, "Compte candidat introuvable.");
            var version = await tx.Find<int?>("select version from candidate_passports where candidate_id=@candidate", new { candidate });
            if ((version ?? 0) != input.Version) throw new DomainError(409, "Votre Passport a changé. Rechargez-le avant de réenregistrer.");
            var saved = await tx.One<PassportData>("""
                insert into candidate_passports(candidate_id,content) values(@candidate,cast(@json as jsonb))
                on conflict(candidate_id) do update set content=excluded.content,version=candidate_passports.version+1,updated_at=now()
                returning content::text,version,updated_at
                """, new { candidate, json = JsonSerializer.Serialize(content, PassportJson) });
            return new PassportProfile(DecodePassport(saved.Content), saved.Version, saved.UpdatedAt);
        });
    }

    static async Task RequirePassportDossier(Tx tx, Guid application, Guid scope, bool candidate)
    {
        var owner = candidate ? "candidate_id" : "company_id";
        if (!await tx.Exists($"select 1 from applications where id=@application and {owner}=@scope for share", new { application, scope }))
            throw new DomainError(404, "Dossier introuvable.");
    }

    public Task<PassportSharing> ReadSharedPassport(Guid application, Guid scope, bool candidate) => Transaction(async tx =>
    {
        await RequirePassportDossier(tx, application, scope, candidate);
        var revisions = await tx.List<PassportRevision>("select id,revision,source_version,shared_at from passport_snapshots where application_id=@application order by revision desc", new { application });
        var latest = await tx.Find<PassportSnapshotData>("select id,revision,source_version,shared_at,content::text from passport_snapshots where application_id=@application order by revision desc limit 1", new { application });
        return new PassportSharing(latest is null ? null : PassportView(latest), revisions);
    });

    public Task<PassportSnapshot> ReadPassportSnapshot(Guid application, Guid scope, bool candidate, Guid snapshot) => Transaction(async tx =>
    {
        await RequirePassportDossier(tx, application, scope, candidate);
        var row = await tx.Find<PassportSnapshotData>("select id,revision,source_version,shared_at,content::text from passport_snapshots where application_id=@application and id=@snapshot", new { application, snapshot })
            ?? throw new DomainError(404, "Version partagée introuvable.");
        return PassportView(row);
    });

    public Task SharePassport(Guid application, Guid candidate, PassportSelection input) => Transaction(async tx =>
    {
        var status = await tx.Find<string>("select status from applications where id=@application and candidate_id=@candidate for update", new { application, candidate })
            ?? throw new DomainError(404, "Dossier introuvable.");
        if (Pipeline.IsClosed(status)) throw new DomainError(409, "Ce parcours est terminé. Les versions partagées restent consultables.");
        await CapturePassport(tx, application, candidate, input);
    });

    // Caller holds the dossier lock (or has just inserted it). Profile SHARE lock serializes a capture against private edits.
    static async Task CapturePassport(Tx tx, Guid application, Guid candidate, PassportSelection input)
    {
        var profile = await tx.Find<PassportData>("select content::text,version,updated_at from candidate_passports where candidate_id=@candidate for share", new { candidate })
            ?? throw new DomainError(409, "Enregistrez d’abord votre Talent Passport.");
        if (profile.Version != input.Version) throw new DomainError(409, "Votre Passport a changé. Relisez votre sélection avant de la partager.");
        var current = await tx.One<int>("select coalesce(max(revision),0) from passport_snapshots where application_id=@application", new { application });
        if (current != input.ExpectedRevision) throw new DomainError(409, "Une nouvelle version est déjà partagée. Actualisez le dossier.");
        if (current >= 50) throw new DomainError(409, "Ce dossier a atteint sa limite de 50 versions partagées.");
        var content = DecodePassport(profile.Content);
        if (input.Skills is null || input.Skills.Length > 20 || input.Skills.Distinct(StringComparer.OrdinalIgnoreCase).Count() != input.Skills.Length
            || input.Skills.Any(s => s is null || !content.Skills.Contains(s)) || input.ProjectIds is null || input.ProjectIds.Length > 12
            || input.ProjectIds.Distinct().Count() != input.ProjectIds.Length
            || input.ProjectIds.Any(id => !content.Projects.Any(p => p.Id == id)))
            throw new DomainError(400, "Sélectionnez uniquement des compétences et projets présents dans votre Passport enregistré.");
        var shared = new PassportContent(input.ShareIntroduction ? content.Introduction : "", input.Skills,
            content.Projects.Where(p => input.ProjectIds.Contains(p.Id)).Select(p => p with { Skills = p.Skills.Where(input.Skills.Contains).ToArray() }).ToArray());
        if (shared.Introduction.Length == 0 && shared.Skills.Length == 0 && shared.Projects.Length == 0)
            throw new DomainError(400, "Choisissez au moins un élément à partager.");
        await tx.Execute("""
            insert into passport_snapshots(application_id,revision,source_version,content)
            values(@application,@revision,@source,cast(@json as jsonb))
            """, new { application, revision = current + 1, source = profile.Version, json = JsonSerializer.Serialize(shared, PassportJson) });
    }

    static async Task ValidatePassportSources(Tx tx, Guid application, CriterionScore[] scores)
    {
        var sources = scores.Where(s => s.Source is not null).Select(s => s.Source!).ToArray();
        foreach (var group in sources.GroupBy(s => s.SnapshotId))
        {
            var json = await tx.Find<string>("select content::text from passport_snapshots where id=@id and application_id=@application", new { id = group.Key, application })
                ?? throw new DomainError(400, "La preuve doit provenir d’une version du Passport partagée avec ce dossier.");
            var content = DecodePassport(json);
            if (group.Any(s => !content.Projects.Any(p => p.Id == s.ProjectId)))
                throw new DomainError(400, "Ce projet n’existe pas dans cette version partagée.");
        }
    }
}
