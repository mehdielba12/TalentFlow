// Fails when a stylesheet or component holds a raw hex colour outside src/styles/tokens.css.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
const hex = /#[0-9a-f]{3,8}\b/gi;
const offenders = walk('src')
  .filter((file) => /\.(css|ts|html)$/.test(file) && !file.endsWith(join('styles', 'tokens.css')))
  .flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        /\.(css)$/.test(file) || /(color|fill|stroke|background)\s*[:=]/i.test(line)
          ? (line.match(hex) ?? []).map((value) => `${file}:${index + 1} ${value}`)
          : [],
      ),
  );
if (offenders.length) {
  console.error(`Raw colours outside tokens.css:\n${offenders.join('\n')}`);
  process.exit(1);
}
console.log('Design tokens: no raw colour outside tokens.css.');
