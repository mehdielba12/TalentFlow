param([string]$BaseUrl='http://localhost:4200')
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$password=((Get-Content -LiteralPath (Join-Path $root '.env') | Where-Object {$_ -like 'DEMO_PASSWORD=*'}) -split '=',2)[1]
$headers=@{'X-TalentFlow'='web'}
$results=[System.Collections.Generic.List[object]]::new()
function Check([string]$Name,[bool]$Condition) {
 if(!$Condition){throw "FAIL: $Name"}
 $results.Add(@{test=$Name;passed=$true}); Write-Host "PASS: $Name"
}
function Call([string]$Path,[string]$Method='GET',$Body=$null,$Session=$null) {
 $params=@{Uri="$BaseUrl/api$Path";Method=$Method;Headers=$headers;SkipHttpErrorCheck=$true}
 if($null -ne $Body){$params.Body=$Body|ConvertTo-Json -Depth 10;$params.ContentType='application/json'}
 if($null -ne $Session){$params.WebSession=$Session}
 $response=Invoke-WebRequest @params
 $json=if($response.Content){try{$response.Content|ConvertFrom-Json}catch{$null}}else{$null}
 return @{Status=[int]$response.StatusCode;Json=$json}
}
function Login([string]$Email) {
 $session=[Microsoft.PowerShell.Commands.WebRequestSession]::new()
 $r=Call '/auth/login' 'POST' @{email=$Email;password=$password} $session
 Check "Login $Email" ($r.Status -eq 200)
 return $session
}
Check 'Health PostgreSQL' ((Call '/health').Status -eq 200)
Check 'Private API requires session' ((Call '/applications').Status -eq 401)
$manager=Login 'manager@atlas.test'
$viewer=Login 'viewer@atlas.test'
$other=Login 'manager@nova.test'
$job=(Call '/jobs' 'POST' @{title='Validation test';location='Casablanca';description='Offre fictive de validation.'} $manager)
Check 'Offer created in draft' ($job.Status -eq 200 -and $job.Json.state -eq 'Draft')
$id=$job.Json.id
$r=Call "/jobs/$id" 'PATCH' @{state='Published';version=1} $manager
Check 'Offer publication' ($r.Status -eq 200)
Check 'Stale offer version rejected' ((Call "/jobs/$id" 'PATCH' @{state='Closed';version=1} $manager).Status -eq 409)
Check 'Viewer cannot create offer' ((Call '/jobs' 'POST' @{title='x';location='x';description='x'} $viewer).Status -eq 403)
Check 'Cross-company offer mutation denied' ((Call "/jobs/$id" 'PATCH' @{state='Closed';version=2} $other).Status -eq 404)
Check 'Public listing contains published offer' ((Call '/public/atlas/jobs').Json.id -contains $id)
$email="candidate-$([guid]::NewGuid().ToString('N'))@example.test"
$payload=@{name='Candidat de validation';email=$email;message='Données fictives.'}
Check 'Application submission' ((Call "/public/jobs/$id/apply" 'POST' $payload).Status -eq 201)
Check 'Duplicate email rejected' ((Call "/public/jobs/$id/apply" 'POST' $payload).Status -eq 409)
$a=(Call '/applications' 'GET' $null $manager).Json | Where-Object email -eq $email
Check 'Cross-company list excludes candidate' (!((Call '/applications' 'GET' $null $other).Json.id -contains $a.id))
Check 'Cross-company history denied' ((Call "/applications/$($a.id)/history" 'GET' $null $other).Status -eq 404)
Check 'Invalid transition rejected' ((Call "/applications/$($a.id)/status" 'PATCH' @{status='Hired';version=1;note=''} $manager).Status -eq 409)
Check 'Shortlisting' ((Call "/applications/$($a.id)/status" 'PATCH' @{status='Shortlisted';version=1;note='Profil validé.'} $manager).Status -eq 204)
Check 'Stale candidate version rejected' ((Call "/applications/$($a.id)/status" 'PATCH' @{status='Rejected';version=1;note=''} $manager).Status -eq 409)
Check 'Interview stage' ((Call "/applications/$($a.id)/status" 'PATCH' @{status='Interview';version=2;note='Rencontre proposée.'} $manager).Status -eq 204)
$u=(Call '/users' 'GET' $null $manager).Json | Where-Object role -eq 'Manager' | Select-Object -First 1
$taskStart=[DateTime]::UtcNow.AddDays(30)
foreach($existing in (Call '/interviews' 'GET' $null $manager).Json){
 if($existing.interviewer_id -eq $u.id -and [DateTime]$existing.ends_at -ge $taskStart){$taskStart=([DateTime]$existing.ends_at).AddDays(1)}
}
$start=$taskStart.ToString('o');$end=$taskStart.AddHours(1).ToString('o')
$appointment=@{applicationId=$a.id;interviewerId=$u.id;startsAt=$start;endsAt=$end;location='Visioconférence'}
Check 'Interview scheduled' ((Call '/interviews' 'POST' $appointment $manager).Status -eq 204)
Check 'Overlapping interview rejected' ((Call '/interviews' 'POST' $appointment $manager).Status -eq 409)
$history=(Call "/applications/$($a.id)/history" 'GET' $null $manager).Json
Check 'History contains exactly committed events' ($history.Count -eq 4)
Check 'Offer stage' ((Call "/applications/$($a.id)/status" 'PATCH' @{status='Offered';version=3;note='Offre fictive.'} $manager).Status -eq 204)
Check 'Hiring stage' ((Call "/applications/$($a.id)/status" 'PATCH' @{status='Hired';version=4;note='Décision fictive.'} $manager).Status -eq 204)
Check 'Final stage immutable' ((Call "/applications/$($a.id)/status" 'PATCH' @{status='Rejected';version=5;note=''} $manager).Status -eq 409)
Check 'Dashboard counts scoped applications' ((Call '/dashboard' 'GET' $null $manager).Json.applications -eq @((Call '/applications' 'GET' $null $manager).Json).Count)
Check 'Closing offer' ((Call "/jobs/$id" 'PATCH' @{state='Closed';version=2} $manager).Status -eq 200)
Check 'Closed offer refuses application' ((Call "/public/jobs/$id/apply" 'POST' @{name='Second';email="second-$email";message=''}).Status -eq 409)
Check 'Logout' ((Call '/auth/logout' 'POST' @{} $manager).Status -eq 204)
Check 'Session invalid after logout' ((Call '/applications' 'GET' $null $manager).Status -eq 401)
New-Item -ItemType Directory -Path (Join-Path $root 'test-results') -Force | Out-Null
@{date=[DateTime]::UtcNow.ToString('o');checks=$results;count=$results.Count} | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $root 'test-results/api.json')
Write-Host "$($results.Count) checks passed. Fictitious validation records are retained."
