import { readFileSync } from 'node:fs';

// Demo accounts' password: from the environment (CI container started with --env-file),
// otherwise from the local, ignored .env file at the repository root.
export const demoPassword =
  process.env.DEMO_PASSWORD ||
  readFileSync('../.env', 'utf8')
    .split(/\r?\n/)
    .find((line) => line.startsWith('DEMO_PASSWORD='))!
    .slice(14);
