import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const base=process.env.TALENTFLOW_URL||'http://localhost:4200';
const pwd=readFileSync(new URL('../.env',import.meta.url),'utf8').split(/\r?\n/).find(x=>x.startsWith('DEMO_PASSWORD=')).slice(14);
const root=new URL('../',import.meta.url);let cookie='';
async function call(path,method='GET',body){const r=await fetch(base+'/api'+path,{method,headers:{Cookie:cookie,'X-TalentFlow':'web','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {r,data:r.headers.get('content-type')?.includes('json')?await r.json():null};}
const login=await call('/auth/login','POST',{email:'manager@atlas.test',password:pwd});assert.equal(login.r.status,200);cookie=login.r.headers.getSetCookie().at(-1).split(';')[0];
const email='retry-'+randomUUID().slice(0,8)+'@example.test';
const compose=(...args)=>execFileSync('docker',['compose',...args],{cwd:root,stdio:'pipe'});
let item;
try {
 compose('stop','mailpit');
 assert.equal((await call('/admin/invitations','POST',{name:'Retry validation',email,role:'Viewer'})).r.status,204);
 for(let n=0;n<40;n++){item=(await call('/admin/notifications')).data.find(x=>x.recipient===email);if(item?.attempts>0)break;await new Promise(r=>setTimeout(r,500));}
 assert.ok(item&&item.attempts>0&&!item.sent_at);console.log('PASS: SMTP outage keeps transaction and schedules retry.');
 // Controlled fixture: exercise the final failure state without waiting for all backoff intervals.
 compose('exec','-T','db','psql','-U','talentflow','-d','talentflow','-c',`update mail_outbox set attempts=8 where id='${item.id}' and sent_at is null`);
 assert.equal((await call('/admin/notifications/'+item.id+'/retry','POST',{})).r.status,204);
 console.log('PASS: manager can requeue a failed email.');
}finally {compose('start','mailpit');}
for(let n=0;n<60;n++){item=(await call('/admin/notifications')).data.find(x=>x.recipient===email);if(item.sent_at)break;await new Promise(r=>setTimeout(r,500));}
assert.ok(item.sent_at);console.log('PASS: email delivered after SMTP recovery.');
writeFileSync(new URL('../test-results/mail-retry.json',import.meta.url),JSON.stringify({date:new Date().toISOString(),outageRetained:true,manualRetry:true,recovered:true},null,2));
