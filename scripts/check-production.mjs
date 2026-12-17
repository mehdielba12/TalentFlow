import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseEnv(text) {
  return Object.fromEntries(text.split(/\r?\n/).filter((line) => /^\s*[A-Z][A-Z0-9_]*=/.test(line)).map((line) => {
    const split = line.indexOf('=');
    return [line.slice(0, split).trim(), line.slice(split + 1).trim().replace(/^(['"])(.*)\1$/, '$2')];
  }));
}

export function validateProduction(env, read = (path) => readFileSync(resolve(path), 'utf8')) {
  const errors = [], warnings = [];
  const placeholder = /replace|change_me|example\.(com|test)|localhost|127\.0\.0\.1/i;
  for (const key of ['DOMAIN','ACME_EMAIL','DB_PASSWORD','ADMIN_EMAIL','ADMIN_PASSWORD','SMTP_HOST','MAIL_FROM','STORAGE_SECRET','REDIS_PASSWORD','RESTIC_REPOSITORY','RESTIC_PASSWORD','AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','ALERTMANAGER_CONFIG','ALERT_SMTP_PASSWORD_FILE']) {
    if (!env[key] || placeholder.test(env[key])) errors.push(`${key}: valeur réelle requise`);
  }
  for (const key of ['DB_PASSWORD','STORAGE_SECRET','REDIS_PASSWORD','RESTIC_PASSWORD']) if ((env[key]?.length || 0)<24) errors.push(`${key}: 24 caractères minimum`);
  if ((env.ADMIN_PASSWORD?.length || 0)<12) errors.push('ADMIN_PASSWORD: 12 caractères minimum');
  if (env.SMTP_STARTTLS !== 'true') errors.push('SMTP_STARTTLS: true requis');
  if (!/^s3:https:\/\//.test(env.RESTIC_REPOSITORY || '')) errors.push('RESTIC_REPOSITORY: dépôt S3 distant HTTPS requis');
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])$/i.test(env.DOMAIN || '') || !(env.DOMAIN || '').includes('.')) errors.push('DOMAIN: nom DNS requis');
  for (const provider of ['GOOGLE','MICROSOFT']) {
    if (!!env[provider+'_CLIENT_ID'] !== !!env[provider+'_CLIENT_SECRET']) errors.push(`${provider}: client ID et secret doivent être configurés ensemble`);
    if (!env[provider+'_CLIENT_ID']) warnings.push(`${provider}: calendrier désactivé ; aucune validation OAuth revendiquée`);
  }
  try {
    const config = read(env.ALERTMANAGER_CONFIG);
    if (placeholder.test(config) || /smtp_auth_password\s*:/.test(config) || !/smtp_require_tls:\s*true/.test(config)
        || !/smtp_auth_password_file:\s*\/run\/secrets\/alert_smtp_password/.test(config) || !/email_configs:/.test(config)) errors.push('Alertmanager: configuration TLS, destinataire réel et fichier de secret requis');
  } catch { errors.push('ALERTMANAGER_CONFIG: fichier illisible'); }
  try { if (read(env.ALERT_SMTP_PASSWORD_FILE).trim().length<12) errors.push('ALERT_SMTP_PASSWORD_FILE: secret absent ou trop court'); }
  catch { errors.push('ALERT_SMTP_PASSWORD_FILE: fichier illisible'); }
  return { errors: [...new Set(errors)], warnings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = resolve(process.argv[2] || '.env.production');
  if (!existsSync(path)) { console.error('Configuration de production absente. Consultez docs/production-readiness.md.'); process.exitCode=1; }
  else {
    const env = parseEnv(readFileSync(path,'utf8'));
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const result = validateProduction(env, (file) => readFileSync(resolve(root,file),'utf8'));
    for (const error of result.errors) console.error('ERREUR: ' + error);
    for (const warning of result.warnings) console.log('À VALIDER: ' + warning);
    if (result.errors.length) process.exitCode=1;
    else console.log('Configuration statique vérifiée. Aucun service distant contacté ; la checklist reste à exécuter.');
  }
}
