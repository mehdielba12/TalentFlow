using System.Security.Claims;

namespace TalentFlow;

public static class CandidateLists
{
    public static void MapCandidateLists(this WebApplication app)
    {
        app.MapGet("/api/candidate/selectors/documents", (string? q, Store db, ClaimsPrincipal u) =>
            db.List<DocumentRow>("select id,filename,created_at,kind,scan_status from documents where owner_id=@user and filename ilike @q order by created_at desc,id limit 50", new { user = u.UserId(), q = $"%{q?.Trim() ?? ""}%" })).RequireAuthorization("candidate");
        app.MapGet("/api/candidate/lists/{kind}", async (string kind, int? page, int? pageSize, string? q, string? state, string? sort, DateTimeOffset? from, DateTimeOffset? to, Store db, ClaimsPrincipal u) =>
        {
            if (q?.Length > 200 || from > to) throw new DomainError(400, "Filtres invalides.");
            var number = Math.Clamp(page ?? 1, 1, 100000);
            var size = Math.Clamp(pageSize ?? 10, 1, 50);
            var args = new { user = u.UserId(), q = $"%{q?.Trim() ?? ""}%", state = state ?? "", from = from?.UtcDateTime, to = to?.UtcDateTime, offset = (number - 1) * size, size };
            var (source, columns, owner, search, filter, date, name) = kind switch
            {
                "applications" => ("applications x join jobs j on j.id=x.job_id join companies c on c.id=x.company_id left join documents d on d.id=x.cv_id", "x.id,x.name,x.email,x.message,x.status,x.version,x.created_at,x.cv_id,j.title as job_title,c.name as company,d.filename as cv_filename", "x.candidate_id", "j.title ilike @q or c.name ilike @q", "x.status", "x.created_at", "j.title"),
                "interviews" => ("interviews x join applications a on a.id=x.application_id join jobs j on j.id=a.job_id join companies c on c.id=x.company_id", "x.id,x.starts_at,x.ends_at,x.location,x.cancelled,j.title as job_title,c.name as company", "a.candidate_id", "j.title ilike @q or c.name ilike @q", "case when x.cancelled then 'Cancelled' else 'Pending' end", "x.starts_at", "j.title"),
                "documents" => ("documents x", "x.id,x.filename,x.created_at,x.kind,x.scan_status", "x.owner_id", "x.filename ilike @q", "x.kind", "x.created_at", "x.filename"),
                _ => throw new DomainError(404, "Liste inconnue."),
            };
            var where = $"{owner}=@user and ({search}) and (@state='' or {filter}=@state) and (@from::timestamptz is null or {date}>=@from) and (@to::timestamptz is null or {date}<@to)";
            var order = sort == "name" ? $"{name},x.id" : $"{date} {(sort == "oldest" ? "asc" : "desc")},x.id";
            var sql = $"select {columns} from {source} where {where} order by {order} limit @size offset @offset";
            var total = await db.One<long>($"select count(*) from {source} where {where}", args);
            return kind switch
            {
                "applications" => Results.Ok(new PageResult<CandidateApplicationRow>(await db.List<CandidateApplicationRow>(sql, args), total, number, size)),
                "interviews" => Results.Ok(new PageResult<CandidateInterviewRow>(await db.List<CandidateInterviewRow>(sql, args), total, number, size)),
                _ => Results.Ok(new PageResult<DocumentRow>(await db.List<DocumentRow>(sql, args), total, number, size)),
            };
        }).RequireAuthorization("candidate");
    }
}
