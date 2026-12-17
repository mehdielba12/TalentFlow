using System.Collections.Concurrent;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace TalentFlow;

public sealed record LiveMember(Guid User, Guid Company, string Version, string Role);
public sealed class LiveConnections
{
    internal readonly ConcurrentDictionary<string, LiveMember> Members = new();
}

[Authorize(Policy = "staff")]
public sealed class LiveHub(Store db, LiveConnections connections) : Hub
{
    public static string Group(Guid company) => $"company:{company:N}";
    public override async Task OnConnectedAsync()
    {
        var user = Context.User!;
        var member = new LiveMember(user.UserId(), user.Company(), user.FindFirstValue("version")!, user.FindFirstValue(ClaimTypes.Role)!);
        if (!await Allowed(db, member)) { Context.Abort(); return; }
        connections.Members[Context.ConnectionId] = member;
        await Groups.AddToGroupAsync(Context.ConnectionId, Group(member.Company));
        await base.OnConnectedAsync();
    }
    public override Task OnDisconnectedAsync(Exception? exception)
    {
        connections.Members.TryRemove(Context.ConnectionId, out _);
        return base.OnDisconnectedAsync(exception);
    }
    internal static Task<bool> Allowed(Store db, LiveMember member) => db.Exists("""
        select 1 from company_users where id=@User and company_id=@Company and active
        and role=@Role and session_version::text=@Version
        """, member);
}

public sealed class LivePublisher(Store db, LiveConnections connections, IHubContext<LiveHub> hub)
{
    public async Task Publish(Guid company, string kind)
    {
        // Revalidate even already-connected clients after role changes or deactivation.
        foreach (var (connection, member) in connections.Members.Where(m => m.Value.Company == company))
            if (!await LiveHub.Allowed(db, member))
            {
                await hub.Groups.RemoveFromGroupAsync(connection, LiveHub.Group(company));
                connections.Members.TryRemove(connection, out _);
            }
        await hub.Clients.Group(LiveHub.Group(company)).SendAsync("changed", new { kind });
    }
}
