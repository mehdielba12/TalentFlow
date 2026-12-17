import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('production overlay has durable backup, private monitoring and separate alert secrets',()=>{
  const env={...process.env,RESTIC_REPOSITORY:'s3:https://backup.acme.org/talent',RESTIC_PASSWORD:'test-only-configuration-secret',AWS_ACCESS_KEY_ID:'test-id',AWS_SECRET_ACCESS_KEY:'test-secret',ALERTMANAGER_CONFIG:'./deploy/monitoring/alertmanager.production.yml.example',ALERT_SMTP_PASSWORD_FILE:'./deploy/monitoring/alertmanager.production.yml.example'};
  const result=spawnSync('docker',['compose','--env-file','.env.production.example','-f','docker-compose.production.yml','-f','docker-compose.production-ops.yml','--profile','operations','config','--format','json'],{env,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const config=JSON.parse(result.stdout);
  assert.ok(config.services.backup.volumes.some((v)=>v.source==='keys' && v.read_only));
  assert.ok(config.services.backup.volumes.some((v)=>v.source==='backup_scratch'));
  assert.equal(config.services.prometheus.ports,undefined);
  assert.equal(config.services.alertmanager.ports,undefined);
  assert.ok(config.services.alertmanager.volumes.some((v)=>v.target==='/run/secrets/alert_smtp_password' && v.read_only));
  assert.equal(config.services.mailpit,undefined);
});

test('Alertmanager accepts the production template after supplying fictitious values, without sending mail',()=>{
  const dir=mkdtempSync(join(tmpdir(),'talentflow-alert-config-'));
  const config=join(dir,'config.yml'),secret=join(dir,'password');
  try {
    writeFileSync(config,readFileSync(new URL('../deploy/monitoring/alertmanager.production.yml.example',import.meta.url),'utf8')
      .replaceAll('CHANGE_ME_SMTP_HOST','smtp.acme.org').replaceAll('CHANGE_ME_SENDER','talent@acme.org').replaceAll('CHANGE_ME_USERNAME','test-user').replaceAll('CHANGE_ME_OPERATOR_EMAIL','ops@acme.org'));
    writeFileSync(secret,'fictitious-test-secret');
    const result=spawnSync('docker',['run','--rm','--entrypoint','/bin/amtool','-v',config+':/etc/alertmanager/alertmanager.yml:ro','-v',secret+':/run/secrets/alert_smtp_password:ro','prom/alertmanager:v0.28.1','check-config','/etc/alertmanager/alertmanager.yml'],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr+result.stdout);
  } finally { unlinkSync(config); unlinkSync(secret); rmdirSync(dir); }
});
