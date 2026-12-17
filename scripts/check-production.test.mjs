import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv, validateProduction } from './check-production.mjs';

test('the checked-in example is rejected instead of claiming production readiness', () => {
  const result=validateProduction(parseEnv(readFileSync(new URL('../.env.production.example',import.meta.url),'utf8')),()=>{throw new Error('missing');});
  assert.ok(result.errors.length>5);
  assert.ok(result.errors.some((e)=>e.startsWith('ALERTMANAGER_CONFIG')));
});
test('coherent static configuration passes without contacting any provider or printing secrets',()=>{
  const secret='test-only-strong-placeholder-value-123';
  const env=Object.fromEntries(['DB_PASSWORD','STORAGE_SECRET','REDIS_PASSWORD','RESTIC_PASSWORD','ADMIN_PASSWORD','AWS_SECRET_ACCESS_KEY'].map((k)=>[k,secret]));
  Object.assign(env,{DOMAIN:'talent.acme.org',ACME_EMAIL:'ops@acme.org',ADMIN_EMAIL:'admin@acme.org',SMTP_HOST:'smtp.acme.org',SMTP_STARTTLS:'true',MAIL_FROM:'talent@acme.org',AWS_ACCESS_KEY_ID:'test-access-id',RESTIC_REPOSITORY:'s3:https://backup.acme.org/talent',ALERTMANAGER_CONFIG:'config',ALERT_SMTP_PASSWORD_FILE:'secret'});
  const result=validateProduction(env,(path)=>path==='secret'?secret:'smtp_require_tls: true\nsmtp_auth_password_file: /run/secrets/alert_smtp_password\nemail_configs:\n  - to: ops@acme.org');
  assert.deepEqual(result.errors,[]);
  assert.equal(result.warnings.length,2);
  assert.ok(!JSON.stringify(result).includes(secret));
});
