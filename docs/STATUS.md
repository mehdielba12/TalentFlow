# TalentFlow — current reference

Finalization update, 21 October 2026: **Journey Automation & SLA**, durable external
calendar cleanup, document quotas, report selector search and network/live recovery.
The current source contains **fourteen immutable migrations**. See
[journey-automation.md](journey-automation.md) and [production-readiness.md](production-readiness.md).
Automation is opt-in per company; journey emails are opt-in per account. No commit,
push, remote CI run or public deployment was performed in this session.

### Finalization validation — 21 October 2026

| Check | Actual result | Scope |
|---|---|---|
| Release xUnit, SDK container | **105 passed, 0 failed, 0 skipped** | Temporary PostgreSQL; real Redis/S3; quotas, cleanup, concurrency, preferences and existing features |
| Frontend Vitest | **45 passed**, 12 files | Includes scope isolation and the restored-public-route/live-invalidation regressions |
| Full Playwright | **39 passed (3.8 min)** | Chromium, responsive layouts and both themes; Passport/Decision/Journey retained |
| Calendar/scanner contracts | **12 checks passed** | Mock providers, real ClamAV and isolated DB |
| Standalone S3 on Windows | **1 passed** | After exposing the test control port and waiting for authenticated S3 readiness |
| Production configuration contracts | **4 passed** | Compose model and Alertmanager syntax only; no external delivery |
| Production Docker build | Passed; **446.04 kB initial** | Unchanged 450/458 kB budgets |
| Final calendar interface clarification | **2 gallery checks passed** | 1366/390, after the final production rebuild |
| npm and NuGet vulnerable dependency queries | **No reported vulnerabilities** | Includes transitive dependencies; targeted overrides documented |

The older NU1903 notes below describe historical
restores; the current test dependency was remediated. External production checks, single-instance
SignalR and SMTP delivery semantics remain as documented.

Feature update, 21 October 2026: **Talent Passport** adds a private candidate portfolio,
explicit per-application sharing, immutable dated copies and exact project references
in Decision Room reviews. See [talent-passport.md](talent-passport.md). That revision
introduced migration **twelve**; the verification records below describe their dated sources.

### Talent Passport validation — 21 October 2026

Revision: `df49a1f` plus the existing local working tree and Passport changes.
Migration 12 was applied by the rebuilt local API. No commit, push or public
deployment was performed.

| Check | Actual result | Scope |
|---|---|---|
| Release xUnit against real PostgreSQL, Redis and S3 | **94 passed, 0 failed, 0 skipped** | Includes 13 Passport cases: privacy, atomic apply, immutable snapshots, exact review references, conflicts, retention and HTTP roles |
| Frontend Vitest | **34 passed**, 9 files | Includes selection consent, account/dossier isolation and explicit recovery of a stale private editor |
| Full Playwright suite | **37 passed (4.8 min)** | Chromium; existing recruitment/journey flows plus private Passport creation, selected sharing, update and pinned review evidence |
| Passport scenario recheck on final web image | **1 passed (20.4 s)** | Adds a second-editor conflict and explicit reload of the persisted private profile |
| Production Angular build, host / Docker | Passed, **449.55 kB initial** | Feature components loaded on demand; 450/458 kB budgets unchanged |
| Design token lint / whitespace checks | Passed | Existing tokens used by all Passport styles |

Passport screenshots in `test-results/talent-passport/` were inspected at 360 px in
light/dark and with a cited older project. The last editor conflict recovery
adjustment was verified by Vitest and a production rebuild. The local web image was
updated with the final interface; the extended Passport browser scenario passed
again after that update. These local checks do not claim external URL verification, a remote
CI run or a public deployment. The pre-existing test dependency advisories remain
as documented below.

Feature update, 21 October 2026: **Decision Room** (independent sealed panel reviews,
evidence comparison and manager conclusion) and **Candidate Journey** (published
next steps, deadlines, candidate completion and recruiter attention queue).
See [decision-journey.md](decision-journey.md). That feature revision introduced
migration 11; historical verification tables below describe their dated versions.

### Decision Room / Candidate Journey validation — 21 October 2026

Revision: `df49a1f` plus the existing uncommitted working tree and these features.
The local Docker API/web images were rebuilt and started with migration 11.

| Check | Actual result | Scope |
|---|---|---|
| Release xUnit, SDK container, real PostgreSQL/Redis/S3 | **81 passed, 0 failed, 0 skipped** | Includes 10 Decision/Journey cases; temporary DB and test buckets |
| Frontend Vitest | **30 passed**, 8 files | Includes context isolation, closed journeys, Kanban reload and pending-search navigation regressions |
| Full Playwright suite, final local Docker images | **36 passed (3.5 min)** | Chromium; staff/candidate flows, sealed reviews, candidate handoff, live updates, real Kanban drag, layouts 360–1920 px and both themes |
| Production Angular build, host and Compose | Passed, **448.27 kB initial** | Below the 450 kB warning and 458 kB hard limit |
| `npm run lint:tokens` | Passed | New feature styles use the existing design tokens |
| `git diff --check` and new component formatting | Passed | Local source checks |

The final browser run exercised independent manager/recruiter/candidate sessions,
sealed reviews, a human conclusion, a published journey, candidate completion and
the recruiter attention queue. Screenshots at 360 px in light/dark are under
`test-results/decision-journey/`. Historical frontend test counts below predate these features.

The browser checks also exposed two existing issues, now corrected with regressions:
the Kanban effect subscribed to its own returned columns and kept reloading; a
pending debounced search could navigate back to a route after the user left it.
Room reconfiguration now advances member review versions, preventing an old form
from attaching evidence to a new set of criteria. The pre-existing test dependency
advisories described below remain outside this feature change.

Frontend update, 21 October 2026: complete interface refresh and native CSS 3D signature.
The platform verification record below remains dated 15 October 2026.

Updated 15 October 2026. This is the reference for the current working tree. Historical
V1/V2/V3 reports are in [archive/](archive/); their old test counts and deployment claims
must not be used as validation of this version. Work since Phase 1 is deliberately
uncommitted at the user's request; the base commit is `df49a1f`.

## Features and architecture

TalentFlow is a multi-company recruitment platform: public careers, candidate accounts
and private CVs, application pipeline/history, candidate journal with reviewed messages,
interviews, invitations/roles, calendar integrations, notifications, retention, reports
and operations. Roles are Candidate, Viewer, Recruiter and Manager. Private scopes come
from the authenticated session. SQL constraints, transactions, version checks and the
interviewer exclusion constraint remain the final safeguards.

The backend is one feature-organized ASP.NET Core 10 application using PostgreSQL 17
and Dapper. Immutable, checksum-verified migrations are discovered by filename.
Redis, S3/SeaweedFS, ClamAV and SMTP outbox are supported. SignalR runs in the same
application and requires a staff session; clients cannot choose a company group.
Connections are revalidated before each company broadcast. Broadcasts contain only
resource invalidations, never candidate data. Clients reconnect when their workspace
changes. One API instance is the supported live-update deployment; multiple instances
would require a deliberately designed distribution mechanism.

Angular 21 uses lazy feature routes, Signals for domain stores and HttpClient/RxJS for
HTTP. `SessionStore`, `JobsStore`, `ApplicationsStore`, `InterviewsStore`, `DocumentsStore`,
`InvitationsStore` and `UiStore` own their state. `TalentFlowState` remains a compatibility
facade for the existing templates and coordinates navigation/forms. Responses started
under a previous private company scope are rejected rather than rendered.

Recruiter, public and candidate lists use the same `items`, `total`, `page`, `pageSize`
contract, with page size at most 50. Search is debounced by 300 ms and filters are saved
in URL query parameters; candidate lists namespace their parameters. List URLs are also
remembered during in-app navigation and cleared on logout or workspace change. Selectors return
at most 50 lightweight results and support a `q` search. Kanban has its own per-stage
pages and load-more controls, with CDK drag/drop, optimistic updates and rollback.
Keyboard users can use each card's stage controls and confirm from the dossier.
Interview calendars load the requested day/week with paging, and highlight overlaps
with the draft slot; SQL still rejects conflicting bookings. Dashboard charts use
report data rather than extrapolating from a partial list.

Existing array GET endpoints and `/applications/page` remain deprecated compatibility
aliases because acceptance scripts and external fixtures still call them. New UI code
uses paginated routes. `/applications/page` delegates to the same list implementation.

The UI has skeletons, actionable empty states, dismissible success/error toasts,
reload/retry for conflicts/network errors, versioned undo of job state changes, inline
job title editing, existing light/dark CSS themes and reduced-motion support.

CSV is streamed from a repeatable-read DB snapshot, capped at 50,000 rows (hard maximum
100,000 in the writer). `X-Export-Truncated`, `X-Export-Limit`, `X-Export-Total` explicitly
describe the result; the UI warns when filtering is needed. Formula cells are neutralized.

## Run locally

Prerequisites: Docker Desktop with Linux containers, Node.js 24 and PowerShell 7 for
the PowerShell verification scripts. A host .NET SDK is optional.

```powershell
node scripts/setup.mjs
# Default profile is core; setup preserves existing settings and secrets.
docker compose --profile core up -d --build
```

The **core** stack is PostgreSQL, API, web and Mailpit. It uses inline PostgreSQL
document storage and in-memory counters, with no antivirus bypass: PDF uploads return
503 until the full stack's scanner is available. This mode is for fast UI/auth/pipeline
work, not an end-to-end CV demonstration. Web: http://localhost:4200; local inbox:
http://localhost:8025. The generated `DEMO_PASSWORD` is in ignored `.env`.

```powershell
# Full document and integration stack, including Redis, S3 and ClamAV:
docker compose -f docker-compose.yml -f docker-compose.full.yml --profile full up -d --build
# Add monitoring:
docker compose -f docker-compose.yml -f docker-compose.full.yml -f docker-compose.monitoring.yml --profile full --profile monitoring up -d
# Add backup; configure protected Restic/S3 credentials first:
docker compose -f docker-compose.yml -f docker-compose.full.yml -f docker-compose.backup.yml --profile full --profile backup up -d backup
```

Profiles select services; the full override also selects the S3/Redis providers. Always
include it for the full stack. Production uses the separate `docker-compose.production.yml`.
Switching storage providers on an existing database is not a migration back to inline
storage: keep S3 available for rows whose content already lives there. Use a fresh
local project/DB for a genuinely independent core-only test.

Atlas/Nova demo accounts and offers are seeded only in Development. Candidate demo data:
`node scripts/seed-demo.mjs` after ClamAV is healthy. Production bootstraps one configured
company (default slug `entreprise`) and manager on an empty DB; the UI resolves a route
company or the first public company, and handles an empty list.

## Test

```powershell
cd frontend
npm ci
npm test
npm run build
$env:TALENTFLOW_URL='http://localhost:4200'
$env:MAILPIT_URL='http://localhost:8025'
npm run e2e
```

Playwright requires a browser (`npx playwright install chromium`) or use
`./scripts/browser-tests.ps1` from the repository root. Run the full profile for browser
tests, and wait for ClamAV health. The script builds the pinned browser image and saves
results/screenshots/traces in ignored `test-results/` and `playwright-report/`.

Backend using the existing full stack; the fixtures create/drop isolated test databases:

```powershell
docker run --rm --network talentflow_default --env-file .env -v "${PWD}:/repo" -w /repo mcr.microsoft.com/dotnet/sdk:10.0 sh -c 'TALENTFLOW_TEST_DB="Host=db;Username=talentflow;Password=$DB_PASSWORD;Database=talentflow" TALENTFLOW_TEST_REDIS="redis:6379,password=$REDIS_PASSWORD" TALENTFLOW_TEST_S3_URL=http://storage:8333 TALENTFLOW_TEST_S3_SECRET="$STORAGE_SECRET" dotnet test tests/TalentFlow.Tests/TalentFlow.Tests.csproj -c Release'
```

With a host .NET 10 SDK and Docker, `dotnet test tests/TalentFlow.Tests/TalentFlow.Tests.csproj`
uses Testcontainers when connection variables are absent. Run acceptance suites
sequentially against the shared demo DB. `scripts/load-test.mjs` exists; its small local
read test is not production sizing. Retention is configurable per company (30–3650 days).

## Deploy and recover

Copy `.env.production.example` to a protected `.env.production`; set public domain,
initial manager, SMTP, storage, Redis and OAuth settings as needed. Run
`docker compose --env-file .env.production -f docker-compose.production.yml up -d --build`.
Caddy terminates HTTPS; only the proxy exposes public ports. Keep PostgreSQL, Redis,
S3, ClamAV and `/metrics` private. Nginx forwards WebSocket upgrades for `/api/live`.
Keep `/keys` persistent and protected. SMTP is at least once; a crash can duplicate an
email. Real OAuth, external SMTP, public TLS and off-machine recovery need validation
with the operator's credentials/environment. No deployment or push was performed here.

Backups export one PostgreSQL snapshot and every S3 object it references, while the
same advisory lock prevents physical GC. Restic encrypts the verified snapshot and
keys. Full procedure and the executable reference/hash check: [restore.md](restore.md).

## Validation record

The dated command/results table for the final working tree is maintained below after
the full verification run. The CI workflow runs backend xUnit, frontend Vitest/build,
Playwright, API acceptance, concurrency, calendar, monitoring and recovery checks.
Remote GitHub CI has not been executed by this session.

### Changes by phase

1. Critical fixes (previously committed): company resolution, independent session restore,
   application-owned notifications, migration 10 and regressions.
2. Angular-builder Vitest/jsdom setup, working `npm test` and `npm run e2e`, initialization,
   network, scope-isolation and session tests; xUnit executed through Docker.
3. Screen-specific bounded reads, shared pagination for staff/public/candidate screens,
   lightweight searchable selectors, independently paginated Kanban and targeted list
   invalidation. Deprecated aliases are kept for the verified acceptance clients.
4. Seven focused Signal stores, template compatibility facade, centralized HttpClient
   interceptor, expiry handling and conflict/network recovery. Regression coverage also
   prevents stale private responses from redirecting after logout and repeated row emissions
   from causing a reload loop.
5. URL-backed debounced filters, CDK drag/drop with versioned rollback and keyboard
   alternatives, inline titles, safe versioned job-state undo, toasts, company-scoped
   SignalR invalidation, independent day/week calendar, backend dashboard metrics,
   lazy routes and accessibility/responsive checks. Dashboard “today” uses the company's
   time zone; charts explicitly use UTC. The initial bundle limit is enforced at 458 kB.
6. Streaming CSV with explicit limit metadata and UI feedback, consistent logical S3
   backups, executable manifest/reference/hash verification and isolated recovery drills,
   Docker core/full/monitoring/backup profiles.
7. This reference, archived historical docs, concise README, recovery procedure and CI
   updated for frontend unit tests/build as well as the existing backend/browser suites.

### Dated verification — 15 October 2026

Revision for all rows: **`df49a1f` + uncommitted working-tree changes**. No new commits,
pushes or deployments were made for phases 2–7. Docker was available; .NET ran in the
SDK container because the host has no .NET SDK.

| Command / check | Actual result | Practical limits |
|---|---|---|
| `frontend: npm ci` in Docker | Passed; cross-platform lockfile repaired and used by both images | No claim of a remote CI run |
| `frontend: npm test` | `Test Files 5 passed (5)` / `Tests 14 passed (14)` | jsdom unit tests; browser coverage below |
| `frontend: npm run build` | Passed; **409.72 kB raw**, 106.20 kB estimated transfer | Enforced 458 kB initial maximum; lazy chunks load later |
| Full Compose image builds | API Release publish and Angular build passed; services healthy | Local Docker environment |
| SDK-container xUnit Release suite | `Failed: 0, Passed: 69, Skipped: 0, Total: 69, Duration: 37 s` | Temporary PostgreSQL DB, real Redis/S3; test-only NuGet advisories noted below |
| Full Playwright suite | `18 passed (1.6m)` | Chromium; includes real drag/drop, live updates/isolation, mobile 360px, layouts 390/768/1366/1920px, focus, contrast and reduced motion |
| `scripts/verify.ps1` | `30 checks passed` | Local full stack and fictitious data |
| `scripts/concurrency.mjs` | `8 concurrency and security checks passed` | Controlled races, not scale testing |
| `scripts/verify-v2.mjs` | `50 v2 checks passed` | Local SMTP inbox and antivirus |
| `scripts/verify-v3.mjs` | `59 V3 checks passed` | OAuth/cloud configuration not real external accounts |
| `scripts/verify-journal.mjs` | `40 journal checks passed` | Local full stack |
| `scripts/load-test.mjs` | 300 reads / concurrency 20 / 0 errors / p95 **64.4 ms** | Small local DB, hardware/cache dependent; not production sizing |
| `tests/backup/test_manifest.py` in backup image | `Ran 2 tests ... OK` | Corruption, missing files, traversal, duplicate keys |
| `scripts/verify-backup-s3.ps1` | 2 scheduled snapshots; DB + keys restored; **8/8** external references and SHA-256 verified | Temporary local Moto repository; restored artifacts removed |
| Isolated `core` startup | Exactly API/DB/web/Mailpit; `/api/health` ready | New temporary project/volumes, removed after test; uploads still fail closed without scanner |
| `actionlint` and backup shell/Python syntax | Passed | Static validation, not GitHub execution |
| Desktop/mobile screenshot inspection | Dashboard mobile and Kanban desktop inspected | Fictitious test data; local screenshots under `test-results/final-browser/ui/` |

Evidence is in ignored `test-results/` logs and JSON files and `playwright-report/`.
Regression tests were also run against exported pre-fix code: CSV returned 10,001
lines instead of 10,003; GC completed while the backup lock was held. Both fail on
that baseline and pass on the new code. The timezone regression first returned 0
instead of 1 for an interview in the company's current day across UTC midnight.

### Remaining limits

- NuGet restore reports NU1903 for **test-transitive SSH.NET 2024.2.0**:
  GHSA-mggc-4xg6-vcxf and GHSA-q939-rpr3-3284. Dependency remediation was not bundled
  into these functional phases; passing tests are not a security audit.
- External OAuth/SMTP/S3 providers, public HTTPS deployment and remote GitHub CI were
  not exercised. Production settings need operator credentials and environment validation.
- Live invalidation is for a single API instance. SMTP remains at least once.
- Core is a fast development profile; use full for CV upload/scan and complete acceptance.
- Deprecated array endpoints remain for existing scripts. The UI uses bounded pages;
  remove those aliases only after migrating their identified clients.
