using Npgsql;

namespace TalentFlow.Tests;

[Collection("database")]
public class StoreTests(DatabaseFixture db)
{
    Store Store => db.Store;

    [Fact]
    public async Task Migrations_are_recorded_once_and_rerunning_is_harmless()
    {
        await Store.Migrate();

        var applied = await Store.One<long>("select count(*) from schema_migrations");
        Assert.Equal(Migrations.Discover(AppContext.BaseDirectory).Count, applied);
    }

    [Fact]
    public async Task A_modified_applied_migration_stops_startup()
    {
        var directory = Directory.CreateTempSubdirectory("talentflow-altered").FullName;
        try
        {
            foreach (var migration in Migrations.Discover(AppContext.BaseDirectory))
                File.Copy(migration.Path, Path.Combine(directory, Path.GetFileName(migration.Path)));
            File.AppendAllText(Path.Combine(directory, "schema.sql"), "\n-- edited after release\n");

            var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Store.Migrate(directory));
            Assert.Contains("Migration 1 was modified", error.Message);
        }
        finally { Directory.Delete(directory, recursive: true); }
    }

    [Fact]
    public async Task A_company_cannot_change_another_company_dossier()
    {
        var (atlas, atlasManager) = await db.Company("atlas");
        var (nova, _) = await db.Company("nova");
        var novaApplication = await db.Application(nova);

        var error = await Assert.ThrowsAsync<DomainError>(() =>
            Store.ChangeStatus(novaApplication, atlas, atlasManager, new StatusChange("Shortlisted", 1, "")));

        Assert.Equal(404, error.Status);
        Assert.Equal("Received", await Store.One<string>("select status from applications where id=@novaApplication", new { novaApplication }));
    }

    [Fact]
    public async Task A_status_change_writes_history_and_queues_the_candidate_email()
    {
        var (atlas, manager) = await db.Company("atlas");
        var email = $"status-{Guid.NewGuid():N}@example.test";
        var application = await db.Application(atlas, email: email);

        await Store.ChangeStatus(application, atlas, manager, new StatusChange("Shortlisted", 1, "Profil retenu"));

        Assert.Equal(("Shortlisted", 2), await Store.One<(string, int)>("select status,version from applications where id=@application", new { application }));
        Assert.Equal("Profil retenu", await Store.One<string>(
            "select note from history where application_id=@application and new_status='Shortlisted'", new { application }));
        Assert.Equal(1, await Store.One<long>("select count(*) from mail_outbox where recipient=@email", new { email }));
    }

    [Theory]
    [InlineData("Interview", 1)] // skips Shortlisted
    [InlineData("Shortlisted", 7)] // stale version
    public async Task Invalid_or_stale_changes_conflict(string status, int version)
    {
        var (atlas, manager) = await db.Company("atlas");
        var application = await db.Application(atlas);

        var error = await Assert.ThrowsAsync<DomainError>(() => Store.ChangeStatus(application, atlas, manager, new StatusChange(status, version, "")));

        Assert.Equal(409, error.Status);
    }

    [Fact]
    public async Task Application_update_emails_respect_the_candidate_preference()
    {
        var (atlas, manager) = await db.Company("atlas");
        var email = $"quiet-{Guid.NewGuid():N}@example.test";
        await Store.Execute("""
            insert into users(email,name,role,password_hash,email_updates) values(@email,'Candidat discret','Candidate',@hash,false)
            """, new { email, hash = Store.DummyHash });
        var application = await db.Application(atlas, email: email);

        await Store.ChangeStatus(application, atlas, manager, new StatusChange("Shortlisted", 1, ""));

        Assert.Equal(0, await Store.One<long>("select count(*) from mail_outbox where recipient=@email", new { email }));
        Assert.Equal(1, await Store.One<long>(
            "select count(*) from notifications n join users u on u.id=n.user_id where u.email=@email", new { email }));
    }

    [Fact]
    public async Task Overlapping_interviews_for_one_interviewer_are_refused()
    {
        var (atlas, manager) = await db.Company("atlas");
        var first = await db.Application(atlas, "Interview");
        var second = await db.Application(atlas, "Interview");
        var start = new DateTimeOffset(DateTime.UtcNow.Date.AddDays(30).AddHours(9), TimeSpan.Zero);

        await Store.Schedule(atlas, manager, new InterviewInput(first, manager, start, start.AddHours(1), "Salle A"));
        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            Store.Schedule(atlas, manager, new InterviewInput(second, manager, start.AddMinutes(30), start.AddHours(2), "Salle B")));

        Assert.Equal(PostgresErrorCodes.ExclusionViolation, error.SqlState);
    }

    [Fact]
    public async Task Interview_email_uses_the_company_time_zone()
    {
        var (atlas, manager) = await db.Company("atlas");
        var email = $"interview-{Guid.NewGuid():N}@example.test";
        var application = await db.Application(atlas, "Interview", email);
        var start = new DateTimeOffset(DateTime.UtcNow.Year + 1, 10, 12, 13, 0, 0, TimeSpan.Zero);
        await Store.Execute("update companies set timezone='Asia/Tokyo' where id=@atlas", new { atlas });
        try
        {
            await Store.Schedule(atlas, manager, new InterviewInput(application, manager, start, start.AddHours(1), "Visio"));
        }
        finally
        {
            await Store.Execute($"update companies set timezone='{LocalTime.DefaultZone}' where id=@atlas", new { atlas });
        }

        var body = await Store.One<string>("select body from mail_outbox where recipient=@email", new { email });
        Assert.Contains("de 22:00 à 23:00 (heure Asia/Tokyo)", body);
    }

    [Theory]
    [InlineData("Shortlisted", 1, 409)] // not at the interview stage
    [InlineData("Interview", -1, 400)] // slot in the past
    public async Task Scheduling_requires_the_interview_stage_and_a_future_slot(string status, int days, int expected)
    {
        var (atlas, manager) = await db.Company("atlas");
        var application = await db.Application(atlas, status);
        var start = DateTimeOffset.UtcNow.AddDays(days);

        var error = await Assert.ThrowsAsync<DomainError>(() =>
            Store.Schedule(atlas, manager, new InterviewInput(application, manager, start, start.AddHours(1), "Salle A")));

        Assert.Equal(expected, error.Status);
    }

    [Fact]
    public async Task A_viewer_cannot_be_the_interviewer()
    {
        var (atlas, manager) = await db.Company("atlas");
        var viewer = await Store.One<Guid>("select id from users where email='viewer@atlas.test'");
        var application = await db.Application(atlas, "Interview");
        var start = DateTimeOffset.UtcNow.AddDays(40);

        var error = await Assert.ThrowsAsync<DomainError>(() =>
            Store.Schedule(atlas, manager, new InterviewInput(application, viewer, start, start.AddHours(1), "Salle A")));

        Assert.Equal(400, error.Status);
    }
}
