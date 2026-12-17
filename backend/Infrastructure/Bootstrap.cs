using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Identity;

namespace TalentFlow;

public sealed partial class Store
{
    /// <summary>Creates the first company and manager of an empty production database.</summary>
    private async Task BootstrapProduction(IConfiguration config)
    {
        if (await Exists("select 1 from companies")) return;
        var email = NormalizeEmail(config["Bootstrap:Email"]);
        var password = config["Bootstrap:Password"];
        CheckPassword(password);
        var name = config["Bootstrap:Name"] ?? "Responsable";
        var slug = config["Bootstrap:CompanySlug"] ?? "entreprise";
        var companyName = config["Bootstrap:CompanyName"] ?? "Mon entreprise";
        if (!Regex.IsMatch(slug, "^[a-z0-9-]{2,60}$") || name.Length > 120 || companyName.Length > 150)
            throw new InvalidOperationException("Invalid bootstrap configuration.");

        await Transaction(async tx =>
        {
            await tx.Execute("select pg_advisory_xact_lock(724302)");
            if (await tx.Exists("select 1 from companies")) return;
            var company = await tx.One<Guid>("insert into companies(slug,name) values(@slug,@companyName) returning id", new { slug, companyName });
            var hash = new PasswordHasher<string>().HashPassword(email, password!);
            await tx.Execute(
                "insert into users(company_id,name,email,role,password_hash) values(@company,@name,@email,'Manager',@hash)",
                new { company, name, email, hash });
        });
    }

    /// <summary>
    /// Local demonstration data: two fictional companies with one account per role.
    /// Existing accounts are never modified, so changing DemoPassword keeps old passwords.
    /// </summary>
    private async Task SeedDemo(IConfiguration config)
    {
        var password = config["DemoPassword"];
        if (string.IsNullOrEmpty(password) || password.Length < 12)
            throw new InvalidOperationException("Development requires DemoPassword (at least 12 characters).");
        foreach (var (slug, name) in new[] { ("atlas", "Atlas Digital"), ("nova", "Nova Studio") })
        {
            var company = await One<Guid>(
                "insert into companies(slug,name) values(@slug,@name) on conflict(slug) do update set slug=excluded.slug returning id",
                new { slug, name });
            foreach (var (role, display) in new[] { ("Manager", "Responsable"), ("Recruiter", "Recruteur"), ("Viewer", "Lecteur") })
            {
                var email = $"{role.ToLowerInvariant()}@{slug}.test";
                var hash = new PasswordHasher<string>().HashPassword(email, password);
                await Execute("""
                    insert into users(company_id,email,name,role,password_hash) values(@company,@email,@displayName,@role,@hash)
                    on conflict(email) do nothing
                    """, new { company, email, displayName = $"{display} {name}", role, hash });
            }
            await Execute("""
                insert into jobs(company_id,title,location,description,state)
                select @company,'Développeur Full Stack .NET / Angular','Casablanca · Hybride',
                  'Rejoignez notre équipe pour concevoir des applications métier en C#, Angular et PostgreSQL. Nous cherchons une personne curieuse, attentive à la qualité et capable de travailler en équipe.','Published'
                where not exists(select 1 from jobs where company_id=@company)
                """, new { company });
        }
    }
}
