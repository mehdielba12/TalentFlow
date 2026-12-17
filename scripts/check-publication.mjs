import { execFileSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  copyFileSync,
  lstatSync,
} from "node:fs";
import { dirname, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const examples = new Set([".env.example", ".env.production.example"]);
const editorTemplates = new Set(
  ["extensions.json", "launch.json", "mcp.json", "tasks.json"].map(
    (name) => `frontend/.vscode/${name}`,
  ),
);

// Inspect tracked files too: adding a tracked credential to .gitignore does not remove it.
export function fileProblem(file) {
  const name = file.replaceAll("\\", "/");
  if (examples.has(name) || editorTemplates.has(name)) return null;
  if (
    /(^|\/)(\.env(?:\.[^/]+)?|credentials\.json|service-account[^/]*\.json|appsettings\.(?:Local|[^/]+\.local)\.json)$/i.test(
      name,
    )
  )
    return "local credentials";
  if (
    /^(output|tmp|artifacts|backups|test-results|playwright-report|deploy\/secrets)\//i.test(
      name,
    )
  )
    return "private or generated artifacts";
  if (
    /(^|\/)(\.claude|\.codex|\.idea|\.vscode|node_modules|bin|obj|dist|\.angular|__pycache__)\//.test(
      name,
    )
  )
    return "local tooling or build output";
  if (
    /\.(pem|key|pfx|p12|dump|bak|sqlite3?)$/i.test(name) ||
    /(^|\/)~\$/.test(name)
  )
    return "key, database export or temporary document";
  if (name === "deploy/monitoring/alertmanager.production.yml")
    return "private alert configuration";
  return null;
}

export function localSecrets(text) {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || !/(PASSWORD|SECRET|TOKEN|PRIVATE_KEY)/i.test(match[1]))
      return [];
    const value = match[2].replace(/^(['"])(.*)\1$/, "$2");
    return value.length >= 12 &&
      !/^(change|replace|example|placeholder)/i.test(value)
      ? [value]
      : [];
  });
}

// Return locations only. Secret text must never reach logs or the report.
export function secretLocations(file, text, secrets) {
  return text.split(/\r?\n/).flatMap((line, index) =>
    secrets.some((secret) => line.includes(secret))
      ? [
          {
            file,
            line: index + 1,
            problem: "local secret copied into publishable file",
          },
        ]
      : [],
  );
}

export function checkPublication(cwd = root, snapshot) {
  const files = [
    ...new Set(
      execFileSync(
        "git",
        ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        { cwd, maxBuffer: 32 * 1024 * 1024 },
      )
        .toString()
        .split("\0")
        .filter(Boolean),
    ),
  ];
  const secrets = [".env", ".env.production"].flatMap((file) =>
    existsSync(resolve(cwd, file))
      ? localSecrets(readFileSync(resolve(cwd, file), "utf8"))
      : [],
  );
  const problems = [];
  const accepted = [];
  for (const file of files) {
    const path = resolve(cwd, file);
    if (!existsSync(path)) continue; // Pending deletions do not enter the publication snapshot.
    const problem = fileProblem(file);
    if (problem) {
      problems.push({ file, problem });
      continue;
    }
    const info = lstatSync(path);
    if (!info.isFile()) {
      problems.push({ file, problem: "unsupported file type" });
      continue;
    }
    if (info.size > 10 * 1024 * 1024) {
      problems.push({
        file,
        problem: "file exceeds 10 MiB; review before publication",
      });
      continue;
    }
    const bytes = readFileSync(path);
    if (!bytes.includes(0))
      problems.push(...secretLocations(file, bytes.toString("utf8"), secrets));
    accepted.push(file);
  }
  if (snapshot && problems.length === 0) {
    const target = resolve(cwd, snapshot);
    const insideTmp = relative(resolve(cwd, "tmp"), target);
    if (!insideTmp || insideTmp.startsWith("..") || isAbsolute(insideTmp))
      throw new Error("Snapshot must be a new directory beneath tmp/.");
    if (existsSync(target))
      throw new Error(
        "Snapshot directory already exists; choose a new destination.",
      );
    mkdirSync(target, { recursive: true });
    for (const file of accepted) {
      const destination = resolve(target, file);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(resolve(cwd, file), destination);
    }
  }
  return { files: accepted.length, problems };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--snapshot"))
    throw new Error(
      "Usage: node scripts/check-publication.mjs [--snapshot tmp/new-directory]",
    );
  const result = checkPublication(root, args[1]);
  console.log(JSON.stringify(result, null, 2));
  if (result.problems.length) process.exitCode = 1;
}
