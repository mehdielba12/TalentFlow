using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;

namespace TalentFlow.Tests;

[Collection("database")]
public sealed class DecisionJourneyTests(DatabaseFixture db)
{
    Store Store => db.Store;
    static DecisionReviewInput Review(int version = 1, bool submit = true, int rating = 3) =>
        new([new(rating, "A expliqué son raisonnement avec un exemple concret.")], "Un exemple convaincant, un point à approfondir.", "Advance", version, submit);

    async Task<(Guid Company, Guid Manager, Guid Recruiter, Guid Application)> Room(bool two = true)
    {
        var (company, manager) = await db.Company("atlas");
        var recruiter = await Store.One<Guid>("select id from company_users where company_id=@company and email='recruiter@atlas.test'", new { company });
        var application = await db.Application(company, "Interview");
        await Store.SetupDecisionRoom(application, company, new(["Résolution de problèmes"], two ? [manager, recruiter] : [manager], 0));
        return (company, manager, recruiter, application);
    }

    async Task<(Guid Candidate, Guid Application, string Email)> Candidate(Guid company)
    {
        var email = $"journey-{Guid.NewGuid():N}@example.test";
        var hash = new PasswordHasher<string>().HashPassword(email, DatabaseFixture.DemoPassword);
        var candidate = await Store.One<Guid>("insert into users(email,name,role,password_hash) values(@email,'Candidate Journey','Candidate',@hash) returning id", new { email, hash });
        var application = await db.Application(company, email: email);
        await Store.Execute("update applications set candidate_id=@candidate where id=@application", new { candidate, application });
        return (candidate, application, email);
    }

    [Fact]
    public async Task Reviews_are_sealed_until_every_member_submits_and_conclusion_does_not_change_pipeline()
    {
        var (company, manager, recruiter, application) = await Room();
        await Store.SaveDecisionReview(application, company, manager, Review());
        var hidden = (await Store.ReadDecisionRoom(application, company, recruiter))!;
        Assert.False(hidden.Revealed);
        Assert.DoesNotContain(hidden.Reviews, r => r.UserId == manager);
        Assert.True(hidden.Panel.Single(m => m.UserId == manager).Submitted);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.ConcludeDecision(application, company, manager, new("Advance", "Trop tôt", hidden.Version)))).Status);
        await Store.SaveDecisionReview(application, company, recruiter, Review(submit: false));
        Assert.Empty((await Store.ReadDecisionRoom(application, company, Guid.NewGuid()))!.Reviews);
        await Store.SaveDecisionReview(application, company, recruiter, Review(version: 2, rating: 1));
        var room = (await Store.ReadDecisionRoom(application, company, manager))!;
        Assert.True(room.Revealed);
        Assert.Equal(2, room.Reviews.Count);
        Assert.Equal(403, (await Assert.ThrowsAsync<DomainError>(() => Store.ConcludeDecision(application, company, recruiter, new("Advance", "Non autorisé", room.Version)))).Status);
        await Store.ConcludeDecision(application, company, manager, new("Hold", "Clarifier le désaccord sur la résolution de problèmes.", room.Version));
        var final = (await Store.ReadDecisionRoom(application, company, manager))!;
        Assert.Equal("Hold", final.Conclusion);
        Assert.NotNull(final.DecidedAt);
        Assert.Equal("Interview", await Store.One<string>("select status from applications where id=@application", new { application }));
        Assert.Equal(0, await Store.One<long>("select count(*) from candidate_journal where application_id=@application", new { application }));
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.ConcludeDecision(application, company, manager, new("Reject", "Réécriture", final.Version)))).Status);
    }

    [Fact]
    public async Task Drafts_freeze_criteria_and_submitted_reviews_are_immutable()
    {
        var (company, manager, _, application) = await Room(false);
        await Store.SaveDecisionReview(application, company, manager, Review(submit: false));
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.SetupDecisionRoom(application, company, new(["Autre critère"], [manager], 2)))).Status);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager, Review()))).Status);
        await Store.SaveDecisionReview(application, company, manager, Review(version: 2));
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager, Review(version: 3)))).Status);
    }

    [Fact]
    public async Task A_review_requires_evidence_and_nonmembers_cannot_write()
    {
        var (company, manager, recruiter, application) = await Room(false);
        Assert.Equal(403, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, recruiter, Review()))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager,
            Review() with { Scores = [new(3, " ")] }))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager,
            Review() with { Scores = [new(0, "")] }))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager,
            Review() with { Scores = [new(5, "Excessif")] }))).Status);
    }

    [Fact]
    public async Task Replacement_clears_only_an_unsubmitted_draft_and_preserves_sealed_reviews()
    {
        var (company, manager, recruiter, application) = await Room();
        var replacement = await Store.One<Guid>("""
            insert into users(company_id,email,name,role,password_hash)
            values(@company,@email,'Remplaçant','Recruiter',@hash) returning id
            """, new { company, email = $"replacement-{Guid.NewGuid():N}@example.test", hash = Store.DummyHash });
        await Store.SaveDecisionReview(application, company, manager, Review());
        await Store.SaveDecisionReview(application, company, recruiter, Review(submit: false));
        var room = (await Store.ReadDecisionRoom(application, company, manager))!;
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.ReplaceDecisionMember(application, company, manager, new(manager, replacement, "Absent", room.Version)))).Status);
        await Store.ReplaceDecisionMember(application, company, manager, new(recruiter, replacement, "Changement de disponibilité", room.Version));
        Assert.Equal(403, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, recruiter, Review(version: 2)))).Status);
        var replaced = (await Store.ReadDecisionRoom(application, company, replacement))!;
        Assert.Empty(replaced.Reviews.Single().Scores);
        Assert.False(replaced.Revealed);
        await Store.SaveDecisionReview(application, company, replacement, Review(version: replaced.Reviews.Single().Version));
        Assert.True((await Store.ReadDecisionRoom(application, company, manager))!.Revealed);
    }

    [Fact]
    public async Task Reconfiguring_an_untouched_room_invalidates_forms_for_its_previous_criteria()
    {
        var (company, manager, _, application) = await Room(false);
        await Store.SetupDecisionRoom(application, company, new(["Nouveau critère de même longueur de grille"], [manager], 1));
        var stale = await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager, Review()));
        Assert.Equal(409, stale.Status);
        var room = (await Store.ReadDecisionRoom(application, company, manager))!;
        Assert.Equal(2, room.Reviews.Single().Version);
        await Store.SaveDecisionReview(application, company, manager, Review(version: 2));
        Assert.Equal("Nouveau critère de même longueur de grille", (await Store.ReadDecisionRoom(application, company, manager))!.Criteria.Single());
    }

    [Fact]
    public async Task Rooms_and_journeys_are_company_scoped()
    {
        var (company, manager, _, application) = await Room();
        var (other, outsider) = await db.Company("nova");
        Assert.Equal(404, (await Assert.ThrowsAsync<DomainError>(() => Store.ReadDecisionRoom(application, other, outsider))).Status);
        Assert.Equal(404, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, other, outsider, Review()))).Status);
        Assert.Equal(404, (await Assert.ThrowsAsync<DomainError>(() => Store.ReadJourney(application, other, false))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainError>(() => Store.SetupDecisionRoom(application, company, new(["Critère"], [outsider], 1)))).Status);
    }

    [Fact]
    public async Task Journey_publication_has_history_completion_hands_back_to_team_and_versions_protect_both()
    {
        var (company, _) = await db.Company("atlas");
        var (candidate, application, _) = await Candidate(company);
        var input = new JourneyInput("Préparer une étude de cas", "Apportez un exemple de projet.", "Candidate", DateTimeOffset.UtcNow.AddDays(3), 0);
        await Store.PublishJourney(application, company, input);
        var journey = await Store.ReadJourney(application, candidate, true);
        Assert.Equal("Candidate", journey.Plan!.ActionOwner);
        Assert.Equal(1, journey.Plan.Version);
        Assert.Contains((await Store.ReadJournal(application, candidate, true)).Entries, e => e.Body.Contains(input.NextStep) && e.PublishedAt is not null);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.PublishJourney(application, company, input))).Status);
        Assert.Equal(404, (await Assert.ThrowsAsync<DomainError>(() => Store.CompleteJourney(application, Guid.NewGuid(), 1))).Status);
        await Store.CompleteJourney(application, candidate, 1);
        Assert.NotNull((await Store.ReadJourney(application, candidate, true)).Plan!.CompletedAt);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.CompleteJourney(application, candidate, 1))).Status);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.PublishJourney(application, company, input with { Version = 1 }))).Status);
        Assert.Contains((await Store.JourneyAttentionPage(company, 1)).Items, a => a.ApplicationId == application && a.Kind == "CandidateReady");
        await Store.PublishJourney(application, company, input with { NextStep = "Retour de l’équipe", ActionOwner = "Team", Version = 2 });
        var updated = (await Store.ReadJourney(application, candidate, true)).Plan!;
        Assert.Null(updated.CompletedAt);
        Assert.Equal(3, updated.Version);
        Assert.Equal(3, (await Store.ReadJournal(application, candidate, true)).Entries.Count);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.CompleteJourney(application, candidate, 3))).Status);
        Assert.DoesNotContain((await Store.JourneyAttentionPage(company, 1)).Items, a => a.ApplicationId == application);
    }

    [Fact]
    public async Task Overdue_attention_ignores_closed_and_other_company_dossiers_and_private_decisions_never_enter_journey()
    {
        var (company, manager) = await db.Company("atlas");
        var (_, application, _) = await Candidate(company);
        await Store.PublishJourney(application, company, new("Réponse du recruteur", "Votre suivi sera actualisé ici.", "Team", DateTimeOffset.UtcNow.AddDays(1), 0));
        await Store.Execute("update candidate_journey set due_at=now()-interval '1 day' where application_id=@application", new { application });
        await Store.SetupDecisionRoom(application, company, new(["Un critère interne secret"], [manager], 0));
        await Store.SaveDecisionReview(application, company, manager, Review() with { Summary = "SYNTHÈSE PRIVÉE" });
        var (other, _) = await db.Company("nova");
        Assert.DoesNotContain((await Store.JourneyAttentionPage(other, 1)).Items, a => a.ApplicationId == application);
        Assert.Contains((await Store.JourneyAttentionPage(company, 1)).Items, a => a.ApplicationId == application && a.Kind == "Overdue");
        await Store.Execute("update applications set status='Rejected' where id=@application", new { application });
        Assert.DoesNotContain((await Store.JourneyAttentionPage(company, 1)).Items, a => a.ApplicationId == application);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.PublishJourney(application, company, new("Réouverture", "", "Team", DateTimeOffset.UtcNow.AddDays(1), 1)))).Status);
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainError>(() => Store.SaveDecisionReview(application, company, manager, Review(version: 2)))).Status);
    }

    [Fact]
    public async Task New_dossier_data_is_erased_by_existing_retention()
    {
        var (company, manager) = await db.Company("atlas");
        var (_, application, _) = await Candidate(company);
        await Store.PublishJourney(application, company, new("Étape à effacer", "", "Team", DateTimeOffset.UtcNow.AddDays(1), 0));
        await Store.SetupDecisionRoom(application, company, new(["Critère"], [manager], 0));
        await Store.SaveDecisionReview(application, company, manager, Review());
        await Store.Execute("update applications set status='Rejected',closed_at=now()-interval '4000 days' where id=@application", new { application });
        await Store.PurgeCompany(company);
        foreach (var table in new[] { "decision_rooms", "decision_reviews", "candidate_journey", "candidate_journal" })
            Assert.False(await Store.Exists($"select 1 from {table} where application_id=@application", new { application }));
    }

    [Fact]
    public async Task Http_enforces_roles_and_candidates_receive_only_public_journey_fields()
    {
        var (company, manager) = await db.Company("atlas");
        var (_, application, email) = await Candidate(company);
        await Store.PublishJourney(application, company, new("Étape publique", "Consignes publiques", "Candidate", DateTimeOffset.UtcNow.AddDays(1), 0));
        await Store.SetupDecisionRoom(application, company, new(["Critère confidentiel"], [manager], 0));
        await Store.SaveDecisionReview(application, company, manager, Review() with { Summary = "CONTENU CONFIDENTIEL" });
        await using var factory = new ApiFactory(db);
        async Task<HttpClient> Login(string address)
        {
            var client = factory.CreateClient();
            client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/auth/login", new { email = address, password = DatabaseFixture.DemoPassword })).StatusCode);
            return client;
        }
        using var candidate = await Login(email);
        Assert.Equal(HttpStatusCode.Forbidden, (await candidate.GetAsync($"/api/applications/{application}/decision")).StatusCode);
        var journey = await candidate.GetFromJsonAsync<JsonElement>($"/api/candidate/applications/{application}/journey");
        Assert.Equal("Étape publique", journey.GetProperty("plan").GetProperty("nextStep").GetString());
        Assert.DoesNotContain("CONFIDENTIEL", journey.GetRawText());
        var journal = await candidate.GetStringAsync($"/api/candidate/applications/{application}/journal");
        Assert.DoesNotContain("CONFIDENTIEL", journal);
        Assert.Equal(HttpStatusCode.NotFound, (await candidate.GetAsync($"/api/candidate/applications/{Guid.NewGuid()}/journey")).StatusCode);
        using var viewer = await Login("viewer@atlas.test");
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PutAsJsonAsync($"/api/applications/{application}/decision", new DecisionSetup(["x"], [manager], 0))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PutAsJsonAsync($"/api/applications/{application}/journey", new JourneyInput("x", "", "Team", DateTimeOffset.UtcNow.AddDays(1), 1))).StatusCode);
        using var recruiter = await Login("recruiter@atlas.test");
        Assert.Equal(HttpStatusCode.Forbidden, (await recruiter.PostAsJsonAsync($"/api/applications/{application}/decision/conclude", new DecisionConclusion("Advance", "Test", 2))).StatusCode);
        using var outsider = await Login("manager@nova.test");
        Assert.Equal(HttpStatusCode.NotFound, (await outsider.GetAsync($"/api/applications/{application}/decision")).StatusCode);
    }
}
