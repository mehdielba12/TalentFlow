import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const base = 'http://localhost:4200/api', checks = [];
const password = readFileSync('.env','utf8').split(/\r?\n/).find(x=>x.startsWith('DEMO_PASSWORD=')).slice(14);
const user = randomUUID(), unrelatedUser = randomUUID(), job = randomUUID(), application = randomUUID(), secondApplication = randomUUID(), meeting = randomUUID(), email = `journal-${user}@example.test`;
const sql = text => execFileSync('docker',['compose','exec','-T','db','psql','-U','talentflow','-d','talentflow','-v','ON_ERROR_STOP=1','-At','-c',text],{encoding:'utf8'}).trim();
function check(name, ok) { assert.ok(ok,name); checks.push(name); console.log('PASS: '+name); }
class Client {
  cookie = '';
  async call(path,method='GET',body) {
    const r = await fetch(base+path,{method,headers:{Cookie:this.cookie,'X-TalentFlow':'web','Content-Type':'application/json'},body:body ? JSON.stringify(body):undefined});
    return { status:r.status, data:r.headers.get('content-type')?.includes('json')?await r.json():null, r };
  }
  async login(email) { const r=await this.call('/auth/login','POST',{email,password}); assert.equal(r.status,200); this.cookie=r.r.headers.getSetCookie().at(-1).split(';')[0]; }
}
const manager=new Client(),other=new Client(),viewer=new Client(),candidate=new Client(),unrelated=new Client(),anonymous=new Client();
const root=`/applications/${application}/journal`, mine=`/candidate/applications/${application}/journal`;
const message = (body='Bonjour, nous avons bien reçu votre candidature.') => ({kind:'Message',body,format:'',interviewId:null,version:0});
try {
  sql(`insert into users(id,name,email,role,password_hash) select '${user}','Journal fixture','${email}','Candidate',password_hash from users where email='manager@atlas.test';
    insert into users(id,name,email,role,password_hash) select '${unrelatedUser}','Unrelated journal fixture','journal-${unrelatedUser}@example.test','Candidate',password_hash from users where email='manager@atlas.test';
    insert into jobs(id,company_id,title,location,description,state) select '${job}',id,'Journal acceptance','Casablanca','Journal fixture','Published' from companies where slug='atlas';
    insert into applications(id,company_id,job_id,name,email,message,candidate_id) select '${application}',company_id,id,'Journal fixture','${email}','', '${user}' from jobs where id='${job}';
    insert into history(application_id,actor,new_status,note) values('${application}','Private recruiter','Received','SECRET internal note');
    insert into applications(id,company_id,job_id,name,email,message) select '${secondApplication}',company_id,id,'Other fixture','other-${user}@example.test','' from jobs where id='${job}';`);
  await manager.login('manager@atlas.test'); await other.login('manager@nova.test'); await viewer.login('viewer@atlas.test'); await candidate.login(email); await unrelated.login(`journal-${unrelatedUser}@example.test`);
  check('Anonymous journal blocked',(await anonymous.call(mine)).status===401);
  check('Cross-company read blocked',(await other.call(root)).status===404);
  check('Cross-company write blocked',(await other.call(root,'POST',message())).status===404);
  check('Other candidate blocked',(await unrelated.call(mine)).status===404);
  check('Candidate cannot write',(await candidate.call(root,'POST',message())).status===403);
  check('Viewer cannot save drafts',(await viewer.call(root,'POST',message())).status===403);
  check('Blank message rejected',(await manager.call(root,'POST',message(' '))).status===400);
  check('Oversize message rejected',(await manager.call(root,'POST',message('X'.repeat(4001)))).status===400);
  check('Unsupported kind rejected',(await manager.call(root,'POST',{...message(),kind:'InternalNote'})).status===400);
  check('Early final feedback rejected',(await manager.call(root,'POST',{...message(),kind:'Feedback'})).status===409);
  const draft=(await manager.call(root,'POST',message())).data;
  check('Draft created privately',draft.version===1&&draft.published_at===null);
  check('Draft visible to staff',(await viewer.call(root)).data.entries.length===1);
  check('Draft hidden from candidate',(await candidate.call(mine)).data.entries.length===0);
  check('No internal notes or actors exposed',!JSON.stringify((await candidate.call(mine)).data).includes('SECRET'));
  check('Stale draft edit rejected',(await manager.call(`${root}/${draft.id}`,'PUT',{...message(),version:0})).status===409);
  const edited=(await manager.call(`${root}/${draft.id}`,'PUT',{...message('Préparez une présentation de votre projet.'),version:1})).data;
  check('Draft editable with current version',edited.version===2);
  check('Viewer cannot publish',(await viewer.call(`${root}/${draft.id}/publish`,'POST',{version:2})).status===403);
  check('Cross-company publication blocked',(await other.call(`${root}/${draft.id}/publish`,'POST',{version:2})).status===404);
  check('Stale publication rejected',(await manager.call(`${root}/${draft.id}/publish`,'POST',{version:1})).status===409);
  const published=await Promise.all([manager.call(`${root}/${draft.id}/publish`,'POST',{version:2}),manager.call(`${root}/${draft.id}/publish`,'POST',{version:2})]);
  check('Concurrent publication occurs once',published.filter(x=>x.status===204).length===1&&published.filter(x=>x.status===409).length===1);
  check('Published message visible',(await candidate.call(mine)).data.entries[0].body===edited.body);
  check('Published message immutable',(await manager.call(`${root}/${draft.id}`,'PUT',{...message('Changed'),version:3})).status===409);
  check('Publication creates one notification',sql(`select count(*) from notifications where user_id='${user}'`)==='1');
  check('Email does not copy personal message',sql(`select count(*) from mail_outbox where recipient='${email}' and body like '%présentation%'`)==='0');
  await candidate.call('/notifications/preferences','PUT',{emailUpdates:false,emailInterviews:false});
  const quiet=(await manager.call(root,'POST',message('Second message'))).data;
  await manager.call(`${root}/${quiet.id}/publish`,'POST',{version:1});
  check('Publication respects email preference',sql(`select count(*) from mail_outbox where recipient='${email}'`)==='1');
  check('In-app notification retained when email disabled',sql(`select count(*) from notifications where user_id='${user}'`)==='2');
  sql(`update applications set status='Interview',version=2 where id='${application}';
    insert into interviews(id,company_id,application_id,interviewer_id,starts_at,ends_at,location,feedback) select '${meeting}',a.company_id,a.id,u.id,now()+interval '20 years',now()+interval '20 years 1 hour','Salle A','SECRET interview assessment' from applications a join users u on u.email='manager@atlas.test' where a.id='${application}';`);
  const preparation={kind:'Preparation',body:'Présentez votre projet en cinq minutes.',format:'Video',interviewId:meeting,version:0};
  check('Preparation requires correct meeting',(await manager.call(root,'POST',{...preparation,interviewId:randomUUID()})).status===409);
  check('Preparation rejects unknown format',(await manager.call(root,'POST',{...preparation,format:'Unknown'})).status===400);
  const prep=(await manager.call(root,'POST',preparation)).data;
  check('Preparation draft saved',prep.kind==='Preparation');
  await manager.call(`${root}/${prep.id}/publish`,'POST',{version:1});
  let journal=(await candidate.call(mine)).data;
  check('Preparation exposes format and interviewer',journal.entries.some(e=>e.format==='Video')&&journal.interviews[0].interviewer==='Responsable Atlas Digital');
  check('Interview assessment stays private',!JSON.stringify(journal).includes('SECRET'));
  sql(`update interviews set starts_at=starts_at+interval '1 day',ends_at=ends_at+interval '1 day',location='Salle B' where id='${meeting}'`);
  check('Journal tracks rescheduled meeting',(await candidate.call(mine)).data.interviews[0].location==='Salle B');
  const cancelledDraft=(await manager.call(root,'POST',preparation)).data;
  sql(`update interviews set cancelled=true where id='${meeting}'`);
  check('Cancelled meeting visible as cancelled',(await candidate.call(mine)).data.interviews[0].cancelled);
  check('Cancelled preparation cannot be published',(await manager.call(`${root}/${cancelledDraft.id}/publish`,'POST',{version:1})).status===409);
  sql(`update applications set status='Rejected',closed_at=now() where id='${application}'`);
  const feedback=(await manager.call(root,'POST',{...message('Votre présentation était claire. Approfondissez les tests pour votre prochaine candidature.'),kind:'Feedback'})).data;
  check('Final feedback starts private',!(await candidate.call(mine)).data.entries.some(e=>e.kind==='Feedback'));
  check('Approved final feedback published',(await manager.call(`${root}/${feedback.id}/publish`,'POST',{version:1})).status===204);
  check('Candidate reads final feedback',(await candidate.call(mine)).data.entries.some(e=>e.kind==='Feedback'));
  check('Account deletion works with journal',(await candidate.call('/account','DELETE',{password,confirmation:'SUPPRIMER'})).status===204);
  check('Privacy deletion cascades journal',sql(`select count(*) from candidate_journal where application_id='${application}'`)==='0');
  check('Deleted journal inaccessible',(await manager.call(root)).status===404);
  mkdirSync('test-results',{recursive:true});writeFileSync('test-results/journal.json',JSON.stringify({passed:checks.length,checks},null,2));
  console.log(`${checks.length} journal checks passed`);
} finally {
  // Only UUID fixtures created above; preserve all pre-existing candidates and messages.
  sql(`delete from calendar_sync where interview_id='${meeting}';delete from calendar_events where interview_id='${meeting}';delete from interviews where id='${meeting}';delete from history where application_id in ('${application}','${secondApplication}');delete from applications where id in ('${application}','${secondApplication}');delete from jobs where id='${job}';delete from notifications where user_id='${user}';delete from mail_outbox where recipient='${email}';delete from users where id in ('${user}','${unrelatedUser}');`);
}
