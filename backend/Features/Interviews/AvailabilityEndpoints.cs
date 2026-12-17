using System.Security.Claims;

namespace TalentFlow;

public record AvailabilityInput(DateTimeOffset StartsAt, DateTimeOffset EndsAt);
public sealed record AvailabilityRow(Guid Id, Guid UserId, DateTime StartsAt, DateTime EndsAt, string Name) : IRow;
sealed record Slot(DateTime StartsAt, DateTime EndsAt);

public static class AvailabilityEndpoints
{
    public static void MapAvailability(this WebApplication app)
    {
        var api = app.MapGroup("/api/availability").RequireAuthorization("staff");
        api.MapGet("", (Store db, ClaimsPrincipal u) => db.List<AvailabilityRow>("""
            select a.id,a.user_id,a.starts_at,a.ends_at,u.name
            from availability a join users u on u.id=a.user_id
            where a.company_id=@company and a.ends_at>now() order by a.starts_at
            """, new { company = u.Company() }));
        api.MapPost("", async (AvailabilityInput input, Store db, ClaimsPrincipal u) =>
        {
            if (input.StartsAt <= DateTimeOffset.UtcNow || input.EndsAt <= input.StartsAt || input.EndsAt - input.StartsAt > TimeSpan.FromDays(1))
                throw new DomainError(400, "Disponibilité future de 24 h maximum requise.");
            await db.AddAvailability(u.Company(), u.UserId(), input);
            return Results.NoContent();
        }).RequireAuthorization("write");
        api.MapDelete("/{id:guid}", async (Guid id, Store db, ClaimsPrincipal u) =>
        {
            await db.RemoveAvailability(id, u.Company(), u.UserId());
            return Results.NoContent();
        }).RequireAuthorization("write");
    }
}

public sealed partial class Store
{
    // Availability changes lock the user row, like scheduling, so a slot cannot be removed
    // while an interview is being booked inside it.
    public Task AddAvailability(Guid company, Guid user, AvailabilityInput input) => Transaction(async tx =>
    {
        await tx.Execute("select id from users where id=@user for update", new { user });
        await tx.Execute(
            "insert into availability(user_id,company_id,starts_at,ends_at) values(@user,@company,@start,@end)",
            new { user, company, start = input.StartsAt.UtcDateTime, end = input.EndsAt.UtcDateTime });
    });

    public Task RemoveAvailability(Guid id, Guid company, Guid user) => Transaction(async tx =>
    {
        await tx.Execute("select id from users where id=@user for update", new { user });
        if (await tx.Execute("delete from availability where id=@id and user_id=@user and company_id=@company", new { id, user, company }) == 0)
            throw new DomainError(404, "Disponibilité introuvable.");
    });

    /// <summary>When an interviewer declared availability, the interview must fit inside one slot.</summary>
    static async Task CheckAvailability(Tx tx, Guid company, Guid user, DateTimeOffset start, DateTimeOffset end)
    {
        var slots = await tx.List<Slot>(
            "select starts_at,ends_at from availability where user_id=@user and company_id=@company and ends_at>now()",
            new { user, company });
        if (slots.Count > 0 && !slots.Any(s => s.StartsAt <= start.UtcDateTime && s.EndsAt >= end.UtcDateTime))
            throw new DomainError(409, "Ce créneau ne correspond pas aux disponibilités déclarées.");
    }
}
