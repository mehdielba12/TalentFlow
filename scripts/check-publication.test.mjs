import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  fileProblem,
  localSecrets,
  secretLocations,
  checkPublication,
} from "./check-publication.mjs";

test("private documents, env variants and keys are rejected; templates and product sources remain publishable", () => {
  for (const file of [
    "output/cv/private.pdf",
    "tmp/cv/portrait.jpg",
    ".env",
    ".env.staging",
    "deploy/secrets/mail",
    ".claude/launch.json",
    "backend/bin/a.dll",
    "server.key",
    "db.dump",
    "appsettings.Production.local.json",
  ])
    assert.ok(fileProblem(file), file);
  for (const file of [
    ".env.example",
    ".env.production.example",
    "backend/schema14.sql",
    "docs/screenshots/demo.png",
    "frontend/src/app/app.ts",
  ])
    assert.equal(fileProblem(file), null, file);
});

test("copied local secrets are reported by location without exposing the value", () => {
  const value = "unit-test-only-credential-64829";
  const secrets = localSecrets(
    `DB_PASSWORD="${value}"\nDOMAIN=talent.example\nSMTP_TOKEN=replace-me`,
  );
  assert.deepEqual(secrets, [value]);
  const result = secretLocations(
    "example.txt",
    `configuration\nsecret=${value}`,
    secrets,
  );
  assert.equal(result[0].line, 2);
  assert.ok(!JSON.stringify(result).includes(value));
});

test("tracked ignored credentials still block; ignored untracked personal data never enters snapshot", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talentflow-publication-"));
  execFileSync("git", ["init", "-q"], { cwd });
  writeFileSync(join(cwd, ".gitignore"), ".env\noutput/\ntmp/\n");
  writeFileSync(join(cwd, ".env"), "DB_PASSWORD=local-test-only-64829");
  writeFileSync(join(cwd, "app.ts"), 'export const product = "TalentFlow";');
  mkdirSync(join(cwd, "output"));
  writeFileSync(join(cwd, "output", "private.pdf"), "private");
  assert.equal(checkPublication(cwd, "tmp/snapshot").problems.length, 0);
  assert.equal(
    readFileSync(join(cwd, "tmp/snapshot/app.ts"), "utf8"),
    'export const product = "TalentFlow";',
  );
  assert.throws(() => readFileSync(join(cwd, "tmp/snapshot/.env")));
  assert.throws(() => checkPublication(cwd, "../unsafe"));
  writeFileSync(join(cwd, "leaked.txt"), "DB_PASSWORD=local-test-only-64829");
  const leaked = checkPublication(cwd);
  assert.ok(
    leaked.problems.some((p) => p.file === "leaked.txt" && p.line === 1),
  );
  assert.ok(!JSON.stringify(leaked).includes("local-test-only-64829"));
  execFileSync("git", ["add", "-f", ".env"], { cwd });
  assert.ok(checkPublication(cwd).problems.some((p) => p.file === ".env"));
});
