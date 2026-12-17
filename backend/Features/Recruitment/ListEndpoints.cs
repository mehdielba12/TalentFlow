using System.Security.Claims;

namespace TalentFlow;

public sealed record AdminUserRow(Guid Id, string Name, string Email, string Role, bool Active, int Version) : IRow;
public sealed record SelectorRow(Guid Id, string Label);
public sealed record BoardColumn(string Stage, List<ApplicationRow> Items, long Total, int Page, int PageSize);

/// <summary>
/// Paginated, filterable recruiter lists. Every SQL fragment below is a constant chosen by
/// <c>kind</c> and <c>sort</c>; user input only reaches SQL through parameters.
/// </summary>
public static class ListEndpoints
{
    sealed record ListQuery(string Source, string Columns, string Date, string Search, string Filter, string Order, string Extra = "");

    public static void MapLists(this WebApplication app)
    {
        app.MapGet("/api/selectors/{kind}", async (string kind, string? q, Store db, ClaimsPrincipal u) =>
        {
            if (q?.Length > 200) throw new DomainError(400, "Recherche invalide.");
            var args = new { company = u.Company(), q = $"%{q?.Trim() ?? ""}%" };
            return kind switch
            {
                "jobs" => await db.List<SelectorRow>("select id,title as label from jobs where company_id=@company and title ilike @q order by title,id limit 50", args),
                "interviewers" => await db.List<SelectorRow>("select id,name as label from company_users where company_id=@company and active and role in ('Manager','Recruiter') and name ilike @q order by name,id limit 50", args),
                "candidates" => await db.List<SelectorRow>("select a.id,a.name || ' — ' || j.title as label from applications a join jobs j on j.id=a.job_id where a.company_id=@company and a.status='Interview' and (a.name ilike @q or j.title ilike @q) order by a.name,a.id limit 50", args),
                _ => throw new DomainError(404, "Sélecteur inconnu."),
            };
        }).RequireAuthorization("staff");
        app.MapGet("/api/applications/board", async (string? stage, int? page, string? q, Guid? job, DateTimeOffset? from, DateTimeOffset? to, string? sort, Store db, ClaimsPrincipal u) =>
        {
            var stages = stage is null ? Pipeline.Transitions.Keys.ToArray() : [stage];
            if (stages.Any(s => !Pipeline.Transitions.ContainsKey(s))) throw new DomainError(400, "Étape invalide.");
            var columns = new List<BoardColumn>();
            foreach (var value in stages)
            {
                var result = await ApplicationPage(db, u.Company(), page, 10, q, value, job, from, to, sort);
                columns.Add(new BoardColumn(value, result.Items, result.Total, result.Page, result.PageSize));
            }
            return columns;
        }).RequireAuthorization("staff");
        app.MapGet("/api/lists/{kind}", async (string kind, int? page, int? pageSize, string? q, string? state, string? sort,
            DateTimeOffset? from, DateTimeOffset? to, Guid? job, Store db, ClaimsPrincipal u) =>
        {
            if (kind == "users" && !u.IsInRole("Manager")) throw new DomainError(403, "Administration réservée au responsable.");
            var number = Math.Clamp(page ?? 1, 1, 100000);
            var size = Math.Clamp(pageSize ?? 10, 1, 50);
            if (q?.Length > 200 || from > to) throw new DomainError(400, "Filtres invalides.");
            var args = new
            {
                company = u.Company(),
                q = $"%{q?.Trim() ?? ""}%",
                state = state ?? "",
                from = from?.UtcDateTime,
                to = to?.UtcDateTime,
                job,
                size,
                offset = (number - 1) * size,
            };
            return kind switch
            {
                "jobs" => Results.Ok(await Read<JobRow>(db, Jobs(sort), args, number, size)),
                "applications" => Results.Ok(await Read<ApplicationRow>(db, Applications(sort), args, number, size)),
                "interviews" => Results.Ok(await Read<InterviewRow>(db, Interviews(sort), args, number, size)),
                "users" => Results.Ok(await Read<AdminUserRow>(db, Users(sort), args, number, size)),
                _ => throw new DomainError(404, "Liste inconnue."),
            };
        }).RequireAuthorization("staff");
    }

    internal static Task<PageResult<ApplicationRow>> ApplicationPage(Store db, Guid company, int? page, int? pageSize, string? q, string? state, Guid? job = null, DateTimeOffset? from = null, DateTimeOffset? to = null, string? sort = null)
    {
        if (q?.Length > 200 || page > 100000 || from > to) throw new DomainError(400, "Recherche invalide.");
        var number = Math.Max(1, page ?? 1);
        var size = Math.Clamp(pageSize ?? 10, 1, 50);
        return Read<ApplicationRow>(db, Applications(sort), new { company, q = $"%{q?.Trim() ?? ""}%", state = state ?? "", from = from?.UtcDateTime, to = to?.UtcDateTime, job, size, offset = (number - 1) * size }, number, size);
    }

    static async Task<PageResult<T>> Read<T>(Store db, ListQuery list, object args, int page, int size)
    {
        var where = $"""
            x.company_id=@company and {list.Search} and (@state='' or {list.Filter}=@state)
            and (@from::timestamptz is null or {list.Date}>=@from) and (@to::timestamptz is null or {list.Date}<@to){list.Extra}
            """;
        var items = await db.List<T>($"select {list.Columns} from {list.Source} where {where} order by {list.Order} limit @size offset @offset", args);
        var total = await db.One<long>($"select count(*) from {list.Source} where {where}", args);
        return new PageResult<T>(items, total, page, size);
    }

    static ListQuery Jobs(string? sort) => new(
        Source: "jobs x",
        Columns: JobRow.Columns,
        Date: "x.created_at",
        Search: "(x.title ilike @q or x.location ilike @q)",
        Filter: "x.state",
        Order: sort switch { "name" => "x.title asc,x.id", "oldest" => "x.created_at asc,x.id", _ => "x.created_at desc,x.id" });

    static ListQuery Applications(string? sort) => new(
        Source: ApplicationRow.Source,
        Columns: ApplicationRow.Columns,
        Date: "x.created_at",
        Search: ApplicationRow.Search,
        Filter: "x.status",
        Order: sort switch { "name" => "x.name asc,x.id", "oldest" => "x.created_at asc,x.id", _ => "x.created_at desc,x.id" },
        Extra: " and (@job::uuid is null or x.job_id=@job)");

    static ListQuery Interviews(string? sort) => new(
        Source: InterviewRow.Source,
        Columns: InterviewRow.Columns,
        Date: "x.starts_at",
        Search: "(a.name ilike @q or j.title ilike @q or u.name ilike @q)",
        Filter: "case when x.cancelled then 'Cancelled' else x.outcome end",
        Order: sort switch { "name" => "a.name asc,x.id", "newest" => "x.starts_at desc,x.id", _ => "x.starts_at asc,x.id" });

    static ListQuery Users(string? sort) => new(
        Source: "company_users x",
        Columns: "x.id,x.name,x.email,x.role,x.active,x.session_version as version",
        Date: "null::timestamptz",
        Search: "(x.name ilike @q or x.email ilike @q)",
        Filter: "x.role",
        Order: sort == "email" ? "x.email,x.id" : "x.name,x.id");
}
