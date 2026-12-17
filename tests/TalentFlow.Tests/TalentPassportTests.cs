using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Npgsql;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class TalentPassportTests(DatabaseFixture db)
{
    Store Store => db.Store;
    static PassportContent Content()
    {
        var project = new PassportProject(Guid.NewGuid(), "Dashboard Angular", "Visualiser les résultats d’une association.",
            "J’ai conçu les composants et les états de chargement.", "Une navigation plus claire.", ["Angular", "Compétence privée"], [new("Code du projet", "https://example.org/project")]);
        return new("PRÉSENTATION PRIVÉE", ["Angular", "Compétence privée"], [project, project with { Id = Guid.NewGuid(), Title = "PROJET PRIVÉ" }]);
    }
    static PassportSelection Select(PassportProfile profile, int revision = 0) => new(profile.Version, false, ["Angular"], [profile.Content.Projects[0].Id], revision);

    async Task<(Guid Candidate, Guid Application, string Email)> Candidate(Guid company)
    {
        var email = $"passport-{Guid.NewGuid():N}@example.test";
        var hash = new PasswordHasher<string>().HashPassword(email, DatabaseFixture.DemoPassword);
        var candidate = await Store.One<Guid>("insert into users(email,name,role,password_hash) values(@email,'Passport Candidate','Candidate',@hash) returning id", new { email, hash });
        var application = await db.Application(company, email: email);
        await Store.Execute("update applications set candidate_id=@candidate where id=@application", new { candidate, application });
        return (candidate, application, email);
    }

    [Fact]
    public async Task Sharing_selects_only_approved_elements_and_private_edits_do_not_change_the_snapshot()
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, application, _) = await Candidate(company);
        Assert.Equal(0, (await Store.ReadPassport(candidate)).Version);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        Assert.Null((await Store.ReadSharedPassport(application, company, false)).Latest);
        await Store.SharePassport(application, candidate, Select(profile));
        var shared = (await Store.ReadSharedPassport(application, company, false)).Latest!;
        Assert.Empty(shared.Content.Introduction);
        Assert.Equal(["Angular"], shared.Content.Skills);
        Assert.Single(shared.Content.Projects);
        Assert.Equal(["Angular"], shared.Content.Projects[0].Skills);
        Assert.DoesNotContain("PRIVÉ", JsonSerializer.Serialize(shared));
        await Store.SavePassport(candidate, new(new("Nouvelle présentation", [], []), 1));
        var unchanged = await Store.ReadPassportSnapshot(application, company, false, shared.Id);
        Assert.Equal("Dashboard Angular", unchanged.Content.Projects[0].Title);
        Assert.Equal(1, unchanged.SourceVersion);
        Assert.Equal(1, unchanged.Revision);
        Assert.Equal(shared.SharedAt, unchanged.SharedAt);
        await Assert.ThrowsAsync<PostgresException>(() => Store.Execute("update passport_snapshots set source_version=99 where id=@id", new { id = shared.Id }));
    }

    [Fact]
    public async Task Profile_and_share_versions_reject_stale_or_duplicate_publication()
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, application, _) = await Candidate(company);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        await Store.SavePassport(candidate, new(profile.Content with { Introduction = "Version suivante" }, 1));
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.SavePassport(candidate, new(Content(), 1)))).Status);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.SharePassport(application, candidate, Select(profile)))).Status);
        profile = await Store.ReadPassport(candidate);
        await Store.SharePassport(application, candidate, Select(profile));
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.SharePassport(application, candidate, Select(profile)))).Status);
        await Store.SharePassport(application, candidate, Select(profile, 1) with { ShareIntroduction = true });
        var history = await Store.ReadSharedPassport(application, candidate, true);
        Assert.Equal(2, history.Revisions.Count);
        Assert.Equal(2, history.Latest!.Revision);
        Assert.Equal("Version suivante", history.Latest.Content.Introduction);
    }

    [Fact]
    public async Task An_application_and_its_selected_passport_are_created_atomically()
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, _, email) = await Candidate(company);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        var cv = await Store.One<Guid>("insert into documents(owner_id,filename,content,sha256) values(@candidate,'cv.pdf',@bytes,'test') returning id", new { candidate, bytes = new byte[] { 37, 80, 68, 70 } });
        async Task<Guid> Job() => await Store.One<Guid>("insert into jobs(company_id,title,location,description,state) values(@company,'Passport role','Rabat','Fictif','Published') returning id", new { company });
        var job = await Job();
        await Store.ApplyAsCandidate(job, candidate, new("Exemple", cv, Select(profile)));
        var application = await Store.One<Guid>("select id from applications where job_id=@job and candidate_id=@candidate", new { job, candidate });
        Assert.Single((await Store.ReadSharedPassport(application, company, false)).Latest!.Content.Projects);
        var failedJob = await Job();
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.ApplyAsCandidate(failedJob, candidate, new("Stale", cv, Select(profile) with { Version = 99 })))).Status);
        Assert.False(await Store.Exists("select 1 from applications where job_id=@failedJob", new { failedJob }));
        Assert.False(await Store.Exists("select 1 from mail_outbox where body like '%Stale%' and recipient=@email", new { email }));
    }

    [Fact]
    public async Task Decision_sources_are_bound_to_the_exact_shared_project_and_revision()
    {
        var (company, manager) = await db.Company("atlas");
        var (candidate, application, _) = await Candidate(company);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        await Store.SharePassport(application, candidate, Select(profile));
        var snapshot = (await Store.ReadSharedPassport(application, company, false)).Latest!;
        await Store.SetupDecisionRoom(application, company, new(["Compétence Angular"], [manager], 0));
        var reference = new PassportReference(snapshot.Id, snapshot.Content.Projects[0].Id);
        await Store.SaveDecisionReview(application, company, manager, new([new(3, "Le candidat a expliqué son approche.", reference)], "Éléments observés", "Advance", 1, true));
        var project = profile.Content.Projects[0] with { Contribution = "NOUVELLE CONTRIBUTION" };
        profile = await Store.SavePassport(candidate, new(profile.Content with { Projects = [project] }, 1));
        await Store.SharePassport(application, candidate, Select(profile, 1));
        var review = (await Store.ReadDecisionRoom(application, company, manager))!.Reviews.Single();
        Assert.Equal(reference, review.Scores.Single().Source);
        var cited = await Store.ReadPassportSnapshot(application, company, false, review.Scores.Single().Source!.SnapshotId);
        Assert.DoesNotContain("NOUVELLE", cited.Content.Projects.Single().Contribution);
        Assert.Equal(1, cited.Revision);
    }

    [Fact]
    public async Task A_review_cannot_link_a_private_project_or_another_dossier_snapshot()
    {
        var (company, manager) = await db.Company("atlas");
        var (candidate, application, _) = await Candidate(company);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        await Store.SharePassport(application, candidate, Select(profile));
        var snapshot = (await Store.ReadSharedPassport(application, company, false)).Latest!;
        await Store.SetupDecisionRoom(application, company, new(["Angular"], [manager], 0));
        var hiddenProject = new PassportReference(snapshot.Id, profile.Content.Projects[1].Id);
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager, new([new(3, "Preuve", hiddenProject)], "Avis", "Advance", 1, false)))).Status);
        var (otherCandidate, otherApplication, _) = await Candidate(company);
        var otherProfile = await Store.SavePassport(otherCandidate, new(Content(), 0));
        await Store.SharePassport(otherApplication, otherCandidate, Select(otherProfile));
        var foreignSnapshot = (await Store.ReadSharedPassport(otherApplication, company, false)).Latest!;
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager,
            new([new(3, "Preuve", new(foreignSnapshot.Id, foreignSnapshot.Content.Projects[0].Id))], "Avis", "Advance", 1, false)))).Status);
    }

    [Theory]
    [InlineData("javascript:alert(1)")]
    [InlineData("data:text/html,test")]
    [InlineData("file:///C:/secret.pdf")]
    [InlineData("https://name:password@example.org/project")]
    public async Task Evidence_links_allow_only_web_urls_without_embedded_credentials(string url)
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, _, _) = await Candidate(company);
        var content = Content();
        content = content with { Projects = [content.Projects[0] with { Links = [new("Preuve", url)] }] };
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SavePassport(candidate, new(content, 0)))).Status);
    }

    [Fact]
    public async Task Selection_must_exist_in_the_saved_private_passport_and_closed_dossiers_cannot_be_updated()
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, application, _) = await Candidate(company);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SharePassport(application, candidate, Select(profile) with { ProjectIds = [Guid.NewGuid()] }))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SharePassport(application, candidate, Select(profile) with { Skills = ["Inventé"] }))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SharePassport(application, candidate, new(1, false, [], [])))).Status);
        await Store.SharePassport(application, candidate, Select(profile));
        await Store.Execute("update applications set status='Withdrawn' where id=@application", new { application });
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.SharePassport(application, candidate, Select(profile, 1)))).Status);
        Assert.NotNull((await Store.ReadSharedPassport(application, candidate, true)).Latest);
    }

    [Fact]
    public async Task Concurrent_shares_create_only_one_revision_for_the_same_expected_version()
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, application, _) = await Candidate(company);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        async Task<bool> Attempt()
        {
            try { await Store.SharePassport(application, candidate, Select(profile)); return true; }
            catch (DomainError error) when (error.Status == 409) { return false; }
        }
        var results = await Task.WhenAll(Attempt(), Attempt());
        Assert.Single(results, success => success);
        Assert.Single((await Store.ReadSharedPassport(application, candidate, true)).Revisions);
    }

    [Fact]
    public async Task Retention_erases_shared_data_but_account_deletion_also_erases_the_private_passport()
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, application, _) = await Candidate(company);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        await Store.SharePassport(application, candidate, Select(profile));
        await Store.Execute("update applications set status='Rejected',closed_at=now()-interval '4000 days' where id=@application", new { application });
        await Store.PurgeCompany(company);
        Assert.False(await Store.Exists("select 1 from passport_snapshots where application_id=@application", new { application }));
        Assert.Equal(1, (await Store.ReadPassport(candidate)).Version);
        await Store.DeleteAccount(candidate, DatabaseFixture.DemoPassword);
        Assert.False(await Store.Exists("select 1 from candidate_passports where candidate_id=@candidate", new { candidate }));
    }

    [Fact]
    public async Task Http_roles_and_dossier_ownership_protect_private_profiles_and_shared_revisions()
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, application, email) = await Candidate(company);
        var (_, _, otherEmail) = await Candidate(company);
        var profile = await Store.SavePassport(candidate, new(Content(), 0));
        await Store.SharePassport(application, candidate, Select(profile));
        var snapshot = (await Store.ReadSharedPassport(application, candidate, true)).Latest!;
        await using var factory = new ApiFactory(db);
        async Task<HttpClient> Login(string address)
        {
            var client = factory.CreateClient(); client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/auth/login", new { email = address, password = DatabaseFixture.DemoPassword })).StatusCode);
            return client;
        }
        using var staff = await Login("manager@atlas.test");
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/candidate/passport")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PutAsJsonAsync("/api/candidate/passport", new PassportInput(Content(), 1))).StatusCode);
        var shared = await staff.GetStringAsync($"/api/applications/{application}/passport");
        Assert.DoesNotContain("PRIVÉ", shared);
        Assert.DoesNotContain("candidateId", shared);
        using var otherCandidate = await Login(otherEmail);
        Assert.Equal(HttpStatusCode.NotFound, (await otherCandidate.GetAsync($"/api/candidate/applications/{application}/passport")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await otherCandidate.PostAsJsonAsync($"/api/candidate/applications/{application}/passport", Select(profile, 1))).StatusCode);
        using var outsider = await Login("manager@nova.test");
        Assert.Equal(HttpStatusCode.NotFound, (await outsider.GetAsync($"/api/applications/{application}/passport/{snapshot.Id}")).StatusCode);
        using var owner = await Login(email);
        var own = await owner.GetFromJsonAsync<JsonElement>("/api/candidate/passport");
        Assert.Equal(2, own.GetProperty("content").GetProperty("projects").GetArrayLength());
        Assert.Equal(HttpStatusCode.Forbidden, (await owner.GetAsync($"/api/applications/{application}/passport")).StatusCode);
    }
}
