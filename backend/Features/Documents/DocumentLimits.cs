namespace TalentFlow;

public sealed class DocumentUploadLimit : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var attempts = await context.HttpContext.RequestServices.GetRequiredService<Store>().One<int>("""
            insert into document_upload_limits(user_id) values(@user)
            on conflict(user_id) do update set
              attempts=case when document_upload_limits.window_start<now()-interval '1 hour' then 1 else document_upload_limits.attempts+1 end,
              window_start=case when document_upload_limits.window_start<now()-interval '1 hour' then now() else document_upload_limits.window_start end
            returning attempts
            """, new { user = context.HttpContext.User.UserId() });
        if (attempts > 20)
        {
            context.HttpContext.Response.Headers.RetryAfter = "3600";
            return Results.Problem("Limite de 20 tentatives de dépôt par heure atteinte. Réessayez plus tard.", statusCode: 429);
        }
        return await next(context);
    }
}

public sealed record DocumentUsage(long Count, long Bytes, int MaxCount = 25, long MaxBytes = 52428800);
