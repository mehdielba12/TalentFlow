using System.Security.Claims;

namespace TalentFlow;

public record JobInput(string Title, string Location, string Description);
public record JobEditInput(string Title, string Location, string Description, int Version);
public record JobChange(string State, int Version);

public sealed record DashboardRow(string Company, long PublishedJobs, long Applications, long Received, long Hired, long Upcoming) : IRow;
public sealed record StaffRow(Guid Id, string Name, string Role) : IRow;
public sealed record JobRow(Guid Id, string Title, string Location, string Description, string State, int Version, DateTime CreatedAt, long Applications) : IRow
{
    public const string Columns = "x.id,x.title,x.location,x.description,x.state,x.version,x.created_at,(select count(*) from applications a where a.job_id=x.id) as applications";
}
public sealed record InterviewRow(
    Guid Id, Guid ApplicationId, Guid InterviewerId, DateTime StartsAt, DateTime EndsAt, string Location,
    bool Cancelled, int Version, string Feedback, string Outcome, string Candidate, string JobTitle, string Interviewer) : IRow
{
    public const string Columns = "x.id,x.application_id,x.interviewer_id,x.starts_at,x.ends_at,x.location,x.cancelled,x.version,x.feedback,x.outcome,a.name as candidate,j.title as job_title,u.name as interviewer";
    public const string Source = "interviews x join applications a on a.id=x.application_id join jobs j on j.id=a.job_id join users u on u.id=x.interviewer_id";
}
public sealed record PublicCompanyRow(string Slug, string Name) : IRow;
public sealed record PublicJobRow(Guid Id, string Title, string Location, string Description, string Company) : IRow;
public sealed record PipelineView(IReadOnlyDictionary<string, string[]> Transitions, string[] Closed);
public sealed record PageResult<T>(List<T> Items, long Total, int Page, int PageSize);

public static class RecruitmentEndpoints
{
    static readonly string[] JobStates = ["Draft", "Published", "Closed"];

    public static void MapRecruitment(this WebApplication app)
    {
        var api = app.MapGroup("/api").RequireAuthorization("staff");

        api.MapGet("/dashboard", (Store db, ClaimsPrincipal u) => db.One<DashboardRow>("""
            select (select name from companies where id=@company) as company,
              (select count(*) from jobs where company_id=@company and state='Published') as published_jobs,
              count(*) as applications,
              count(*) filter(where status='Received') as received,
              count(*) filter(where status='Hired') as hired,
              (select count(*) from interviews where company_id=@company and starts_at>now() and not cancelled) as upcoming
            from applications where company_id=@company
            """, new { company = u.Company() }));

        api.MapGet("/users", (Store db, ClaimsPrincipal u) => db.List<StaffRow>(
            "select id,name,role from company_users where company_id=@company and active order by name", new { company = u.Company() }));

        api.MapGet("/pipeline", () => new PipelineView(Pipeline.Transitions, Pipeline.Closed));

        MapJobs(api);
        MapApplications(api);

        api.MapGet("/interviews", (Store db, ClaimsPrincipal u) => db.List<InterviewRow>(
            $"select {InterviewRow.Columns} from {InterviewRow.Source} where x.company_id=@company order by x.starts_at",
            new { company = u.Company() }));
        api.MapPost("/interviews", async (InterviewInput input, Store db, ClaimsPrincipal u) =>
        {
            await db.Schedule(u.Company(), u.UserId(), input);
            return Results.NoContent();
        }).RequireAuthorization("write");

        MapPublic(app);
    }

    static void MapJobs(RouteGroupBuilder api)
    {
        api.MapGet("/jobs", (Store db, ClaimsPrincipal u) => db.List<JobRow>(
            $"select {JobRow.Columns} from jobs x where x.company_id=@company order by x.created_at desc", new { company = u.Company() }));

        api.MapPost("/jobs", (JobInput input, Store db, ClaimsPrincipal u) =>
        {
            ValidateJob(input.Title, input.Location, input.Description);
            return db.One<JobRow>($"""
                with x as (
                  insert into jobs(company_id,title,location,description,state) values(@company,@title,@location,@description,'Draft') returning *
                ) select {JobRow.Columns} from x
                """, new { company = u.Company(), title = input.Title.Trim(), location = input.Location.Trim(), description = input.Description.Trim() });
        }).RequireAuthorization("write");

        api.MapPut("/jobs/{id:guid}", async (Guid id, JobEditInput input, Store db, ClaimsPrincipal u) =>
        {
            ValidateJob(input.Title, input.Location, input.Description);
            var job = await db.Find<JobRow>($"""
                with x as (
                  update jobs set title=@title,location=@location,description=@description,version=version+1
                  where id=@id and company_id=@company and version=@Version returning *
                ) select {JobRow.Columns} from x
                """, new { id, company = u.Company(), input.Version, title = input.Title.Trim(), location = input.Location.Trim(), description = input.Description.Trim() });
            if (job is null) await db.MissingOrConflict("jobs", id, u.Company());
            return job;
        }).RequireAuthorization("write");

        api.MapPatch("/jobs/{id:guid}", async (Guid id, JobChange input, Store db, ClaimsPrincipal u) =>
        {
            if (!JobStates.Contains(input.State)) throw new DomainError(400, "État d'offre invalide.");
            var job = await db.Find<JobRow>($"""
                with x as (
                  update jobs set state=@State,version=version+1 where id=@id and company_id=@company and version=@Version returning *
                ) select {JobRow.Columns} from x
                """, new { id, company = u.Company(), input.State, input.Version });
            if (job is null) await db.MissingOrConflict("jobs", id, u.Company());
            return job;
        }).RequireAuthorization("write");
    }

    static void MapApplications(RouteGroupBuilder api)
    {
        api.MapGet("/applications/{id:guid}", async (Guid id, Store db, ClaimsPrincipal u) =>
            await db.Find<ApplicationRow>($"select {ApplicationRow.Columns} from {ApplicationRow.Source} where x.id=@id and x.company_id=@company", new { id, company = u.Company() })
                ?? throw new DomainError(404, "Dossier introuvable."));
        api.MapGet("/applications", (Store db, ClaimsPrincipal u) => db.List<ApplicationRow>(
            $"select {ApplicationRow.Columns} from {ApplicationRow.Source} where x.company_id=@company order by x.created_at desc",
            new { company = u.Company() }));

        // Kept for existing clients; /api/lists/applications offers the same page with more filters.
        api.MapGet("/applications/page", async (Store db, ClaimsPrincipal u, HttpContext ctx, int? page, int? pageSize, string? q, string? status) =>
        {
            ctx.Response.Headers["Deprecation"] = "true";
            return await ListEndpoints.ApplicationPage(db, u.Company(), page, pageSize, q, status);
        });

        api.MapGet("/applications/{id:guid}/history", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            await db.RequireOwned("applications", id, u.Company());
            return await db.List<HistoryRow>(
                "select id,application_id,actor,old_status,new_status,note,created_at from history where application_id=@id order by created_at,id",
                new { id });
        });

        api.MapPatch("/applications/{id:guid}/status", async (Guid id, StatusChange input, Store db, ClaimsPrincipal u) =>
        {
            await db.ChangeStatus(id, u.Company(), u.UserId(), input);
            return Results.NoContent();
        }).RequireAuthorization("write");
    }

    static void MapPublic(WebApplication app)
    {
        app.MapGet("/api/public/{slug}/locations", (string slug, Store db) => db.List<string>("select distinct j.location from jobs j join companies c on c.id=j.company_id where c.slug=@slug and j.state='Published' order by j.location", new { slug }));
        app.MapGet("/api/public/{slug}/jobs/page", async (string slug, int? page, int? pageSize, string? q, string? location, string? sort, DateTimeOffset? from, DateTimeOffset? to, Store db) =>
        {
            if (q?.Length > 200 || location?.Length > 150 || from > to) throw new DomainError(400, "Filtres invalides.");
            var number = Math.Clamp(page ?? 1, 1, 100000);
            var size = Math.Clamp(pageSize ?? 10, 1, 50);
            var args = new { slug, q = $"%{q?.Trim() ?? ""}%", location = location ?? "", from = from?.UtcDateTime, to = to?.UtcDateTime, size, offset = (number - 1) * size };
            const string source = "jobs j join companies c on c.id=j.company_id";
            const string where = "c.slug=@slug and j.state='Published' and (j.title ilike @q or j.location ilike @q) and (@location='' or j.location=@location) and (@from::timestamptz is null or j.created_at>=@from) and (@to::timestamptz is null or j.created_at<@to)";
            var order = sort == "name" ? "j.title,j.id" : $"j.created_at {(sort == "oldest" ? "asc" : "desc")},j.id";
            var items = await db.List<PublicJobRow>($"select j.id,j.title,j.location,j.description,c.name as company from {source} where {where} order by {order} limit @size offset @offset", args);
            var total = await db.One<long>($"select count(*) from {source} where {where}", args);
            return new PageResult<PublicJobRow>(items, total, number, size);
        });
        app.MapGet("/api/public/companies", (Store db) => db.List<PublicCompanyRow>("select slug,name from companies order by name"));

        app.MapGet("/api/public/{slug}/jobs", (string slug, Store db) => db.List<PublicJobRow>("""
            select j.id,j.title,j.location,j.description,c.name as company
            from jobs j join companies c on c.id=j.company_id
            where c.slug=@slug and j.state='Published' order by j.created_at desc
            """, new { slug }));

        // Compatibility fixture endpoint exists only in the local demo. Production submissions
        // require a confirmed candidate account and a privately owned CV.
        if (!app.Environment.IsDevelopment()) return;
        app.MapPost("/api/public/jobs/{id:guid}/apply", async (Guid id, ApplyInput input, Store db) =>
        {
            if (string.IsNullOrWhiteSpace(input.Name) || input.Name.Length > 120
                || string.IsNullOrWhiteSpace(input.Email) || input.Email.Length > 200 || !System.Net.Mail.MailAddress.TryCreate(input.Email, out _)
                || input.Message is null || input.Message.Length > 4000)
                throw new DomainError(400, "Vérifiez le nom, l'adresse email et le message (4 000 caractères maximum).");
            await db.Apply(id, input);
            return Results.Created("", new { message = "Candidature reçue." });
        }).RequirePublicRateLimit();
    }

    static void ValidateJob(string title, string location, string description)
    {
        if (string.IsNullOrWhiteSpace(title) || title.Length > 150
            || string.IsNullOrWhiteSpace(location) || location.Length > 150
            || string.IsNullOrWhiteSpace(description) || description.Length > 10000)
            throw new DomainError(400, "Titre, localisation et description sont obligatoires et doivent respecter les tailles maximales.");
    }
}
