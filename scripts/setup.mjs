import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Creates .env with random local secrets, or adds the secrets that a newer version
// needs to an existing .env. Existing values are never changed.
const path = fileURLToPath(new URL("../.env", import.meta.url));
const secrets = {
  COMPOSE_PROFILES: () => 'core',
  DB_PASSWORD: () => randomBytes(24).toString("hex"),
  DEMO_PASSWORD: () => randomBytes(16).toString("hex"),
  STORAGE_SECRET: () => randomBytes(24).toString("hex"),
  REDIS_PASSWORD: () => randomBytes(24).toString("hex"),
};
if (!existsSync(path)) writeFileSync(path, "", { mode: 0o600 });
const current = readFileSync(path, "utf8");
const present = new Set(current.split(/\r?\n/).map((line) => line.split("=")[0]));
const missing = Object.keys(secrets).filter((name) => !present.has(name));
if (missing.length) {
  const prefix = current.length && !current.endsWith("\n") ? "\n" : "";
  appendFileSync(path, prefix + missing.map((name) => `${name}=${secrets[name]()}\n`).join(""));
}
console.log(
  missing.length
    ? `Local configuration ready. Added to .env: ${missing.join(", ")}. Existing values preserved.`
    : "Local configuration ready. Demo password is in .env; existing configuration preserved.",
);
