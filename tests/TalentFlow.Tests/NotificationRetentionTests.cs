namespace TalentFlow.Tests;

[Collection("database")]
public sealed class NotificationRetentionTests(DatabaseFixture db)
{
    [Fact]
    public async Task Receipt_and_withdrawal_confirmations_belong_to_the_application()
    {
        var store = db.Store;
        var (company, _) = await db.Company("atlas");
        var email = $"confirm-{Guid.NewGuid():N}@example.test";
        var candidate = await store.One<Guid>("""
            insert into users(email,name,role,password_hash) values(@email,'Candidat','Candidate',@hash) returning id
            """, new { email, hash = Store.DummyHash });
        var document = await store.SaveDocument(candidate, new PdfFile("%PDF-1.4\n%%EOF"u8.ToArray(), "cv.pdf"), "CV");
        var job = await store.One<Guid>("""
            insert into jobs(company_id,title,location,description,state) values(@company,'Poste','Rabat','Description','Published') returning id
            """, new { company });
        await store.ApplyAsCandidate(job, candidate, new CandidateApplyInput("", document.Id));
        var application = await store.One<Guid>("select id from applications where job_id=@job and candidate_id=@candidate", new { job, candidate });
        await store.Withdraw(application, candidate, 1);
        Assert.Equal(2, await store.One<long>("select count(*) from notifications where user_id=@candidate and company_id=@company and application_id=@application", new { candidate, company, application }));
        await store.Execute("update applications set closed_at=now()-interval '4000 days' where id=@application", new { application });
        await store.PurgeCompany(company);
        Assert.Equal(0, await store.One<long>("select count(*) from notifications where user_id=@candidate", new { candidate }));
    }

    [Fact]
    public async Task Legacy_cleanup_preserves_linked_and_unrelated_personal_notifications()
    {
        var store = db.Store;
        var (company, manager) = await db.Company("atlas");
        var application = await db.Application(company);
        var linked = await store.One<Guid>("""
            insert into notifications(user_id,company_id,application_id,subject,body)
            values(@manager,@company,@application,'Mise à jour de votre candidature','Liée') returning id
            """, new { manager, company, application });
        var personal = await store.One<Guid>("""
            insert into notifications(user_id,subject,body) values(@manager,'Préférences enregistrées','Personnelle') returning id
            """, new { manager });
        var legacy = new List<Guid>();
        foreach (var subject in new[] { "Mise à jour de votre candidature", "Invitation à un entretien", "Entretien replanifié le 15 octobre 2026", "Entretien annulé", "Votre candidature a été reçue", "Votre candidature a été retirée", "Nouvelle candidature", "Candidature retirée" })
            legacy.Add(await store.One<Guid>("insert into notifications(user_id,subject,body) values(@manager,@subject,'Ancienne') returning id", new { manager, subject }));

        await store.Execute(await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "schema10.sql")));

        Assert.Equal(0, await store.One<long>("select count(*) from notifications where id=any(@ids)", new { ids = legacy.ToArray() }));
        Assert.Equal(2, await store.One<long>("select count(*) from notifications where id=any(@ids)", new { ids = new[] { linked, personal } }));
    }

    [Fact]
    public async Task Purge_removes_all_business_notifications_only_for_the_expired_application()
    {
        var store = db.Store;
        var (company, manager) = await db.Company("atlas");
        var email = $"retention-{Guid.NewGuid():N}@example.test";
        var candidate = await store.One<Guid>("""
            insert into users(email,name,role,password_hash) values(@email,'Candidat','Candidate',@hash) returning id
            """, new { email, hash = Store.DummyHash });
        var expired = await db.Application(company, email: email);
        var retained = await db.Application(company, email: email);
        await store.Execute("update applications set candidate_id=@candidate where id=any(@ids)", new { candidate, ids = new[] { expired, retained } });

        foreach (var (application, day) in new[] { (expired, 200), (retained, 201) })
        {
            await store.ChangeStatus(application, company, manager, new StatusChange("Shortlisted", 1, ""));
            await store.ChangeStatus(application, company, manager, new StatusChange("Interview", 2, ""));
            var start = new DateTimeOffset(DateTime.UtcNow.Date.AddDays(day).AddHours(9), TimeSpan.Zero);
            await store.Schedule(company, manager, new InterviewInput(application, manager, start, start.AddHours(1), "Salle A"));
            var interview = await store.One<Guid>("select id from interviews where application_id=@application", new { application });
            await store.Reschedule(interview, company, manager, new InterviewEdit(manager, start.AddHours(2), start.AddHours(3), "Salle B", 1));
            await store.CancelInterview(interview, company, manager, 2);
            foreach (var kind in new[] { "Message", "Preparation", "Feedback" })
            {
                // Preparation needs an upcoming active interview; final feedback needs a final stage.
                if (kind == "Preparation") await store.Execute("update interviews set cancelled=false where id=@interview", new { interview });
                if (kind == "Feedback") await store.ChangeStatus(application, company, manager, new StatusChange("Rejected", 3, ""));
                var entry = await store.SaveJournal(application, company, null,
                    new JournalInput(kind, "Information candidat", kind == "Preparation" ? "Onsite" : "", kind == "Preparation" ? interview : null, 1));
                await store.PublishJournal(application, company, entry.Id, entry.Version);
            }
        }

        // Three stage changes, scheduling, rescheduling, cancellation and three published journal entries.
        Assert.Equal(9, await store.One<long>("select count(*) from notifications where user_id=@candidate and application_id=@expired and company_id=@company", new { candidate, expired, company }));
        var retainedCount = await store.One<long>("select count(*) from notifications where user_id=@candidate and application_id=@retained", new { candidate, retained });
        Assert.Equal(9, retainedCount);
        await store.Execute("update applications set closed_at=now()-interval '4000 days' where id=@expired", new { expired });

        await store.PurgeCompany(company);

        Assert.Equal(0, await store.One<long>("select count(*) from notifications where application_id=@expired", new { expired }));
        Assert.Equal(retainedCount, await store.One<long>("select count(*) from notifications where user_id=@candidate", new { candidate }));
        Assert.True(await store.Exists("select 1 from applications where id=@retained", new { retained }));
    }
}
