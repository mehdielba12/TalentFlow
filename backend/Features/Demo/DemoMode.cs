using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;

namespace TalentFlow;

public sealed record DemoStatus(bool Enabled);
sealed record DemoVisitor(Guid Id, Guid CompanyId, string Name, string Role, int SessionVersion);

/// <summary>
/// Public showcase, off unless <c>Demo:Enabled</c> is true: a fictitious company that visitors
/// browse through a read-only (Viewer) session, without an account. Its members have random
/// passwords and unverified addresses, so nobody can sign in or request a reset as one of them.
/// </summary>
public static class DemoMode
{
    /// <summary>Reserved for the showcase company; real applications to it are refused.</summary>
    public const string Slug = "atlas-demo";
    public const string VisitorEmail = "visiteur@atlas-demo.test";

    const string VisitorClaim = "demo";

    public static bool Enabled(IConfiguration config) => config.GetValue("Demo:Enabled", false);

    /// <summary>
    /// Every visitor shares one account, so even what a Viewer may change for themselves (preferences,
    /// read notifications) is refused: one visitor never alters what the next one sees.
    /// </summary>
    public static void UseDemoReadOnly(this WebApplication app) => app.Use(async (ctx, next) =>
    {
        var write = ctx.Request.Method is "POST" or "PUT" or "PATCH" or "DELETE";
        // Leaving, signing in for real and the live connection's handshake stay possible.
        var allowed = ctx.Request.Path.StartsWithSegments("/api/auth") || ctx.Request.Path.StartsWithSegments("/api/demo")
            || ctx.Request.Path.StartsWithSegments("/api/live");
        if (write && !allowed && ctx.User.HasClaim(VisitorClaim, "true"))
            throw new DomainError(403, "La démonstration est en lecture seule.");
        await next();
    });

    public static void MapDemo(this WebApplication app)
    {
        app.MapGet("/api/demo", (IConfiguration config) => new DemoStatus(Enabled(config)));
        app.MapPost("/api/demo/session", async (Store db, IConfiguration config, HttpContext ctx) =>
        {
            if (!Enabled(config)) throw new DomainError(404, "Démonstration indisponible.");
            var visitor = await db.Find<DemoVisitor>("""
                select u.id,m.company_id,u.name,m.role,u.session_version from users u
                join memberships m on m.user_id=u.id join companies c on c.id=m.company_id
                where u.email=@VisitorEmail and c.slug=@Slug and u.active and m.active and m.role='Viewer'
                """, new { VisitorEmail, Slug }) ?? throw new DomainError(503, "Démonstration en préparation. Réessayez dans un instant.");
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, visitor.Id.ToString()),
                new Claim(ClaimTypes.Name, visitor.Name),
                new Claim(ClaimTypes.Role, visitor.Role),
                new Claim("version", visitor.SessionVersion.ToString()),
                new Claim("company", visitor.CompanyId.ToString()),
                new Claim(VisitorClaim, "true"),
            };
            await ctx.SignInAsync(new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
            return Results.NoContent();
        }).RequirePublicRateLimit();
    }
}

public sealed partial class Store
{
    sealed record DemoJob(string Title, string Location, string State, string Description);
    sealed record DemoDossier(int Job, string Name, string Status, int DaysAgo, string Message);

    static readonly DemoJob[] DemoJobs =
    [
        new("Développeur Full Stack .NET / Angular", "Casablanca · Hybride", "Published",
            "Concevez des applications métier en C#, Angular et PostgreSQL au sein d'une équipe de six personnes. Vous participez aux choix techniques, aux revues de code et à la mise en production."),
        new("Product Designer", "Rabat · Hybride", "Published",
            "Transformez des besoins métier en parcours simples : entretiens utilisateurs, maquettes, tests et système de design partagé avec les développeurs."),
        new("Data Analyst", "Télétravail · Maroc", "Published",
            "Construisez les indicateurs suivis par nos équipes : modélisation SQL, tableaux de bord et analyses expliquées à des interlocuteurs non techniques."),
        new("Ingénieur DevOps", "Tanger · Sur site", "Closed",
            "Automatisez les déploiements, la supervision et les sauvegardes de nos services conteneurisés."),
    ];

    static readonly DemoDossier[] DemoDossiers =
    [
        new(0, "Salma Bennani", "Received", 0, "Je souhaite rejoindre une équipe qui prend soin de la qualité de son code."),
        new(1, "Omar Chraibi", "Received", 1, "Mon portfolio présente trois refontes menées de la recherche aux tests."),
        new(2, "Lina Fassi", "Received", 2, "J'analyse aujourd'hui les ventes d'un réseau de magasins avec SQL et Python."),
        new(0, "Mehdi Ouazzani", "Shortlisted", 5, "Trois ans d'expérience sur ASP.NET Core et Angular."),
        new(1, "Imane Kettani", "Shortlisted", 7, "J'ai créé le système de design d'une application bancaire."),
        new(0, "Youssef Alaoui", "Interview", 9, "Je recherche un poste où développer aussi bien l'API que l'interface."),
        new(1, "Sara Lahlou", "Interview", 12, "La recherche utilisateur est au centre de ma pratique."),
        new(2, "Anas Berrada", "Interview", 13, "J'aime rendre des chiffres compréhensibles et utiles."),
        new(0, "Nour Idrissi", "Offered", 18, "Votre produit correspond au type de projet que je souhaite faire évoluer."),
        new(2, "Hamza Skalli", "Offered", 20, "Cinq ans d'expérience en analyse de données."),
        new(0, "Ines El Amrani", "Hired", 32, "Passionnée par les applications métier fiables."),
        new(3, "Rayan Tahiri", "Hired", 41, "Docker, Terraform et supervision au quotidien."),
        new(3, "Khadija Mansouri", "Rejected", 38, "Je souhaite évoluer de l'administration système vers le DevOps."),
        new(0, "Adam Naciri", "Rejected", 24, "Développeur junior motivé, formé à C# et TypeScript."),
        new(1, "Yasmine Filali", "Withdrawn", 21, "Designer indépendante, disponible immédiatement."),
    ];

    static readonly string[] DemoStages = ["Received", "Shortlisted", "Interview", "Offered", "Hired"];

    /// <summary>Creates the showcase company once. Every person and dossier is fictitious.</summary>
    public Task SeedPublicDemo() => Transaction(async tx =>
    {
        await tx.Execute("select pg_advisory_xact_lock(724305)");
        if (await tx.Exists("select 1 from companies where slug=@Slug", new { DemoMode.Slug })) return;
        var company = await tx.One<Guid>("""
            insert into companies(slug,name,description) values(@Slug,'Atlas Digital (démo)',@description) returning id
            """, new { DemoMode.Slug, description = "Entreprise fictive : ses offres et ses candidatures servent uniquement à découvrir TalentFlow." });

        async Task<Guid> Member(string email, string name, string role) => await tx.One<Guid>("""
            insert into users(company_id,email,name,role,password_hash,email_verified)
            values(@company,@email,@name,@role,@hash,false) returning id
            """, new { company, email, name, role, hash = new PasswordHasher<string>().HashPassword(email, Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N")) });
        const string manager = "Karim Tazi", recruiter = "Nadia Alami";
        await Member("manager@atlas-demo.test", manager, "Manager");
        var interviewer = await Member("recruiter@atlas-demo.test", recruiter, "Recruiter");
        await Member(DemoMode.VisitorEmail, "Visiteur", "Viewer");

        var now = DateTime.UtcNow;
        var jobs = new List<Guid>();
        foreach (var job in DemoJobs)
            jobs.Add(await tx.One<Guid>("""
                insert into jobs(company_id,title,location,description,state,created_at)
                values(@company,@Title,@Location,@Description,@State,@created) returning id
                """, new { company, job.Title, job.Location, job.Description, job.State, created = now.AddDays(-45) }));

        for (var index = 0; index < DemoDossiers.Length; index++)
        {
            var dossier = DemoDossiers[index];
            var created = now.AddDays(-dossier.DaysAgo).AddHours(-2);
            // Refused and withdrawn dossiers leave the pipeline after the shortlist.
            string[] path = DemoStages.Contains(dossier.Status)
                ? DemoStages[..(Array.IndexOf(DemoStages, dossier.Status) + 1)]
                : ["Received", "Shortlisted", dossier.Status];
            DateTime At(int step) => created.AddHours(step * dossier.DaysAgo * 24.0 / path.Length);
            var application = await tx.One<Guid>("""
                insert into applications(company_id,job_id,name,email,message,status,version,created_at,closed_at)
                values(@company,@job,@Name,@email,@Message,@Status,@version,@created,@closed) returning id
                """, new
            {
                company, job = jobs[dossier.Job], dossier.Name, email = $"candidat{index + 1}@atlas-demo.test", dossier.Message, dossier.Status,
                version = path.Length, created, closed = Pipeline.IsClosed(dossier.Status) ? At(path.Length - 1) : (DateTime?)null,
            });
            for (var step = 0; step < path.Length; step++)
                await tx.Execute("""
                    insert into history(application_id,actor,old_status,new_status,note,created_at)
                    values(@application,@actor,@old,@status,@note,@at)
                    """, new
                {
                    application, old = step == 0 ? null : path[step - 1], status = path[step], at = At(step),
                    actor = step == 0 || path[step] == "Withdrawn" ? "Candidat" : path[step] is "Offered" or "Hired" ? manager : recruiter,
                    note = step == 0 ? "Candidature déposée" : path[step] == "Withdrawn" ? "Candidature retirée par le candidat" : "",
                });

            var past = dossier.Status is "Offered" or "Hired";
            if (past || dossier.Status == "Interview")
            {
                // One distinct hour per dossier: slots of the same interviewer never overlap, even once moved by whole days.
                var start = (past ? At(2) : now).Date.AddDays(past ? 1 : 1 + index % 4).AddHours(5 + index);
                await tx.Execute("""
                    insert into interviews(company_id,application_id,interviewer_id,starts_at,ends_at,location,outcome,feedback)
                    values(@company,@application,@interviewer,@start,@end,'Visioconférence',@outcome,@feedback)
                    """, new
                {
                    company, application, interviewer, start, end = start.AddMinutes(45),
                    outcome = past ? "Positive" : "Pending",
                    feedback = past ? "Échanges clairs, exemples concrets et bonne compréhension du poste." : "",
                });
            }
            if (dossier.Status is "Shortlisted" or "Offered")
                await tx.Execute("""
                    insert into candidate_journey(application_id,next_step,details,action_owner,due_at,published_at,responsible_user_id)
                    values(@application,@next,@details,'Team',@due,@at,@interviewer)
                    """, new
                {
                    application, interviewer, at = At(path.Length - 1), due = now.AddDays(index % 3).AddHours(6),
                    next = dossier.Status == "Offered" ? "Finaliser la proposition" : "Proposer un créneau d'entretien",
                    details = "Exemple de prochaine étape partagée avec la personne candidate.",
                });
        }
    });

    /// <summary>
    /// Moves every showcase date forward by whole days, so upcoming interviews and recent
    /// applications stay plausible however long the site has been online.
    /// </summary>
    public Task<int> RefreshPublicDemo() => Transaction(async tx =>
    {
        await tx.Execute("select pg_advisory_xact_lock(724305)");
        var company = await tx.Find<Guid?>("select id from companies where slug=@Slug", new { DemoMode.Slug });
        if (company is null) return 0;
        var days = await tx.One<int>(
            "select coalesce(floor(extract(epoch from now()-max(created_at))/86400),0)::int from applications where company_id=@company", new { company });
        if (days <= 0) return 0;
        var args = new { company, days };
        await tx.Execute("update jobs set created_at=created_at+make_interval(days=>@days) where company_id=@company", args);
        await tx.Execute("update history set created_at=created_at+make_interval(days=>@days) where application_id in(select id from applications where company_id=@company)", args);
        await tx.Execute("update candidate_journey set due_at=due_at+make_interval(days=>@days),published_at=published_at+make_interval(days=>@days) where application_id in(select id from applications where company_id=@company)", args);
        await tx.Execute("update interviews set starts_at=starts_at+make_interval(days=>@days),ends_at=ends_at+make_interval(days=>@days) where company_id=@company", args);
        await tx.Execute("update applications set created_at=created_at+make_interval(days=>@days),closed_at=closed_at+make_interval(days=>@days) where company_id=@company", args);
        return days;
    });
}

public sealed class DemoWorker(Store db, IConfiguration config, ILogger<DemoWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken token)
    {
        if (!DemoMode.Enabled(config)) return;
        while (!token.IsCancellationRequested)
        {
            try { await db.RefreshPublicDemo(); }
            catch (Exception e) { log.LogWarning("Demo refresh failed: {Type}", e.GetType().Name); }
            try { await Task.Delay(TimeSpan.FromHours(1), token); }
            catch (OperationCanceledException) { break; }
        }
    }
}
