using System.Globalization;

namespace TalentFlow;

/// <summary>Why an email is sent; decides which recipient preference applies.</summary>
public enum MailKind
{
    /// <summary>Activation, invitation and password reset links. Always sent.</summary>
    Account,
    /// <summary>Confirmations of the candidate's own actions. Always sent.</summary>
    Confirmation,
    /// <summary>New stage or journal message. Honours <c>users.email_updates</c>.</summary>
    ApplicationUpdate,
    /// <summary>Interview invitation, change or cancellation. Honours <c>users.email_interviews</c>.</summary>
    Interview,
}

public sealed partial class Store
{
    /// <summary>
    /// Records an in-app notification for the recipient's account (unless <paramref name="notify"/>
    /// is false) and queues the email in the outbox of the same transaction.
    /// </summary>
    static async Task QueueMail(Tx tx, Guid? companyId, string recipient, MailKind kind, string subject, string body, bool notify = true, Guid? applicationId = null)
    {
        if (notify)
        {
            await tx.Execute(
                "insert into notifications(user_id,company_id,application_id,subject,body) select id,@companyId,@applicationId,@subject,@body from users where email=@recipient",
                new { recipient, companyId, applicationId, subject, body });
        }
        var preference = kind switch
        {
            MailKind.ApplicationUpdate => "email_updates",
            MailKind.Interview => "email_interviews",
            _ => null,
        };
        if (preference is not null && await tx.Find<bool?>($"select {preference} from users where email=@recipient", new { recipient }) == false)
            return;
        await tx.Execute(
            "insert into mail_outbox(company_id,recipient,subject,body) values(@companyId,@recipient,@subject,@body)",
            new { companyId, recipient, subject, body });
    }
}

/// <summary>Formats interview slots in the company's time zone for emails and history.</summary>
public static class LocalTime
{
    public const string DefaultZone = "Africa/Casablanca";

    static readonly CultureInfo French = LoadFrench();

    static CultureInfo LoadFrench()
    {
        try { return CultureInfo.GetCultureInfo("fr-FR"); }
        catch (CultureNotFoundException) { return CultureInfo.InvariantCulture; }
    }

    public static bool IsKnownZone(string id) => TimeZoneInfo.TryFindSystemTimeZoneById(id, out _);

    public static TimeZoneInfo Zone(string? id) =>
        id is not null && TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone) ? zone : TimeZoneInfo.Utc;

    /// <summary>For example: « lundi 12 octobre 2026 de 14:00 à 15:00 (heure Africa/Casablanca) ».</summary>
    public static string Slot(DateTimeOffset start, DateTimeOffset end, string? timezone)
    {
        var zone = Zone(timezone);
        var from = TimeZoneInfo.ConvertTime(start, zone);
        var to = TimeZoneInfo.ConvertTime(end, zone);
        var day = from.ToString("dddd d MMMM yyyy", French);
        var until = from.Date == to.Date ? to.ToString("HH:mm", French) : to.ToString("dddd d MMMM yyyy 'à' HH:mm", French);
        var label = zone == TimeZoneInfo.Utc ? "UTC" : zone.Id;
        return $"{day} de {from.ToString("HH:mm", French)} à {until} (heure {label})";
    }
}
