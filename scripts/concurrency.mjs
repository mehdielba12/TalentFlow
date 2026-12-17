import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
const base = process.env.TALENTFLOW_URL || "http://localhost:4200";
const password = readFileSync(new URL("../.env", import.meta.url), "utf8")
  .split(/\r?\n/)
  .find((x) => x.startsWith("DEMO_PASSWORD="))
  .slice(14);
let cookie = "";
const checks = [];
async function call(path, method = "GET", body) {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-TalentFlow": "web",
      Cookie: cookie,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return {
    status: response.status,
    json: text ? JSON.parse(text) : null,
    response,
  };
}
function check(name, condition) {
  assert.ok(condition, name);
  checks.push(name);
  console.log(`PASS: ${name}`);
}
const login = await call("/auth/login", "POST", {
  email: "manager@atlas.test",
  password,
});
assert.equal(login.status, 200);
cookie = login.response.headers.get("set-cookie").split(";")[0];
const job = await call("/jobs", "POST", {
  title: "Concurrent requests test",
  location: "Casablanca",
  description: "Fictitious acceptance test",
});
assert.equal(job.status, 200);
await call(`/jobs/${job.json.id}`, "PATCH", { state: "Published", version: 1 });
const applications = [];
for (let n = 0; n < 2; n++) {
  const email = `race-${randomUUID()}@example.test`;
  const submitted = await call(`/public/jobs/${job.json.id}/apply`, "POST", {
    name: `Race candidate ${n}`,
    email,
    message: "",
  });
  assert.equal(submitted.status, 201);
  const a = (await call("/applications")).json.find((x) => x.email === email);
  const statuses = await Promise.all(
    ["Shortlisted", "Rejected"].map((status) =>
      call(`/applications/${a.id}/status`, "PATCH", {
        status,
        version: 1,
        note: "Concurrent change",
      }),
    ),
  );
  check(
    `Concurrent transitions candidate ${n}: exactly one commit and one conflict`,
    statuses.filter((x) => x.status === 204).length === 1 &&
      statuses.filter((x) => x.status === 409).length === 1,
  );
  const history = (await call(`/applications/${a.id}/history`)).json;
  check(
    `Concurrent transition candidate ${n}: no ghost history`,
    history.length === 2,
  );
  // The first queued request is expected to win normally, but tests must not rely on ordering.
  const current = (await call("/applications")).json.find((x) => x.id === a.id);
  if (current.status === "Rejected") {
    const email2 = `interview-${randomUUID()}@example.test`;
    await call(`/public/jobs/${job.json.id}/apply`, "POST", {
      name: `Interview candidate ${n}`,
      email: email2,
      message: "",
    });
    const replacement = (await call("/applications")).json.find(
      (x) => x.email === email2,
    );
    await call(`/applications/${replacement.id}/status`, "PATCH", {
      status: "Shortlisted",
      version: 1,
      note: "",
    });
    a.id = replacement.id;
  }
  const interview = await call(`/applications/${a.id}/status`, "PATCH", {
    status: "Interview",
    version: 2,
    note: "",
  });
  assert.equal(interview.status, 204);
  applications.push(a.id);
}
const user = (await call("/users")).json.find((u) => u.role === "Manager");
const existing = (await call("/interviews")).json.filter(
  (i) => i.interviewer_id === user.id,
);
const latest = Math.max(
  Date.now() + 86400000 * 45,
  ...existing.map((i) => Date.parse(i.ends_at)),
);
const start = new Date(latest + 86400000);
const end = new Date(+start + 3600000);
const appointments = await Promise.all(
  applications.map((applicationId) =>
    call("/interviews", "POST", {
      applicationId,
      interviewerId: user.id,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      location: "Test concurrency",
    }),
  ),
);
check(
  "Two different candidates, same interviewer: exactly one reservation",
  appointments.filter((x) => x.status === 204).length === 1 &&
    appointments.filter((x) => x.status === 409).length === 1,
);
const after = await call("/interviews", "POST", {
  applicationId: applications[0],
  interviewerId: user.id,
  startsAt: end.toISOString(),
  endsAt: new Date(+end + 3600000).toISOString(),
  location: "Adjacent slot",
});
check("Adjacent interviews allowed", after.status === 204);
check(
  "Malformed application returns 400",
  (await call(`/public/jobs/${job.json.id}/apply`, "POST", { name: "x" }))
    .status === 400,
);
const unsafe = await fetch(`${base}/api/jobs`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({ title: "x", location: "x", description: "x" }),
});
check("Private mutation without custom header refused", unsafe.status === 403);
await call(`/jobs/${job.json.id}`, "PATCH", { state: "Closed", version: 2 });
mkdirSync(new URL("../test-results/", import.meta.url), { recursive: true });
writeFileSync(
  new URL("../test-results/concurrency.json", import.meta.url),
  JSON.stringify(
    { date: new Date().toISOString(), checks, count: checks.length },
    null,
    2,
  ),
);
console.log(`${checks.length} concurrency and security checks passed.`);
