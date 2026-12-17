using System.Net;
using System.Net.Http.Json;

namespace TalentFlow.Tests;
[Collection("database")]
public sealed class CsvRegressionTests(DatabaseFixture db)
{
    [Fact]
    public async Task Http_export_does_not_silently_stop_at_ten_thousand_rows()
    {
        var (company, _) = await db.Company("atlas");
        var job = await db.Store.One<Guid>("insert into jobs(company_id,title,location,description,state) values(@company,'CSV regression','Rabat','Test','Published') returning id", new { company });
        await db.Store.Execute("""
            insert into applications(company_id,job_id,name,email,message)
            select @company,@job,'Candidat','csv-' || n || '@example.test','' from generate_series(1,10002) n
            """, new { company, job });
        await using var factory = new ApiFactory(db);
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-TalentFlow", "web");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/auth/login", new { email = "manager@atlas.test", password = DatabaseFixture.DemoPassword })).StatusCode);
        var response = await client.GetAsync("/api/reports/csv?job=" + job);
        var csv = await response.Content.ReadAsStringAsync();
        Assert.Equal(10003, csv.Split('\n', StringSplitOptions.RemoveEmptyEntries).Length);
        Assert.Equal("false", response.Headers.GetValues("X-Export-Truncated").Single());
    }
}
