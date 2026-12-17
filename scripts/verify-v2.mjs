import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const base=process.env.TALENTFLOW_URL||'http://localhost:4200', mail=process.env.MAILPIT_URL||'http://localhost:8025';
const password=readFileSync(new URL('../.env',import.meta.url),'utf8').split(/\r?\n/).find(x=>x.startsWith('DEMO_PASSWORD=')).slice(14);
const checks=[],suffix=randomUUID().slice(0,8),newPassword='Validation-'+randomUUID();
const check=(name,condition)=>{assert.ok(condition,name);checks.push(name);console.log('PASS: '+name);};
class Client{
 cookie='';
 async call(path,method='GET',body){
  const headers={'X-TalentFlow':'web',Cookie:this.cookie};if(body && !(body instanceof FormData))headers['Content-Type']='application/json';
  const r=await fetch(base+'/api'+path,{method,headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
  const type=r.headers.get('content-type')||'';const data=type.includes('json')?await r.json():await r.arrayBuffer();
  return {status:r.status,data,r};
 }
 async login(email,pwd=password){this.cookie='';const r=await this.call('/auth/login','POST',{email,password:pwd});assert.equal(r.status,200);this.cookie=r.r.headers.getSetCookie().at(-1).split(';')[0];return r.data;}
}
async function token(email,route){
 for(let i=0;i<40;i++){
  const list=await(await fetch(mail+'/api/v1/messages')).json();
  for(const item of list.messages.filter(m=>m.To.some(t=>t.Address===email))){
   const msg=await(await fetch(mail+'/api/v1/message/'+item.ID)).json();
   const found=(msg.Text||'').match(new RegExp(route+'\\?token=([a-fA-F0-9]+)'));if(found)return found[1];
  }
  await new Promise(r=>setTimeout(r,500));
 }throw Error('Expected transactional email did not arrive');
}
async function candidate(name){
 const c=new Client(),email=`${name.toLowerCase().replaceAll(' ','-')}-${suffix}@example.test`;
 check('Register '+name,(await c.call('/auth/register','POST',{name,email})).status===200);
 check('Unverified account cannot login '+name,(await c.call('/auth/login','POST',{email,password:newPassword})).status===401);
 const t=await token(email,'verify-email');
 check('Confirm email and set password '+name,(await c.call('/auth/verify-email','POST',{token:t,password:newPassword})).status===204);
 check('Activation token is single use '+name,(await c.call('/auth/verify-email','POST',{token:t,password:newPassword})).status===400);
 await c.login(email,newPassword);return {c,email};
}
const manager=new Client(),otherTenant=new Client(),viewer=new Client();await manager.login('manager@atlas.test');await otherTenant.login('manager@nova.test');await viewer.login('viewer@atlas.test');
const a=await candidate('Candidate validation'),b=await candidate('Second candidate');
const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
const form=new FormData();form.append('file',new Blob([pdf],{type:'application/pdf'}),'cv-validation.pdf');
const doc=await a.c.call('/candidate/documents','POST',form);check('Private PDF uploaded',doc.status===200);
check('Owner downloads identical PDF',Buffer.from((await a.c.call('/documents/'+doc.data.id)).data).equals(pdf));
check('Other candidate cannot read CV',(await b.c.call('/documents/'+doc.data.id)).status===404);
check('Staff cannot read CV before an application',(await manager.call('/documents/'+doc.data.id)).status===404);
const invalid=new FormData();invalid.append('file',new Blob(['not a PDF']),'fake.pdf');check('Reject invalid PDF',(await a.c.call('/candidate/documents','POST',invalid)).status===400);
const oversized=new FormData();oversized.append('file',new Blob([new Uint8Array(5*1024*1024+1)]),'huge.pdf');check('Reject oversized PDF',[400,413].includes((await a.c.call('/candidate/documents','POST',oversized)).status));
const job=(await manager.call('/jobs','POST',{title:'V2 acceptance '+suffix,location:'Casablanca',description:'Fictitious isolated acceptance record'})).data;
check('Edit job',(await manager.call('/jobs/'+job.id,'PUT',{title:job.title+' updated',location:job.location,description:job.description,version:1})).status===200);
check('Reject stale job edit',(await manager.call('/jobs/'+job.id,'PUT',{title:job.title,location:job.location,description:job.description,version:1})).status===409);
await manager.call('/jobs/'+job.id,'PATCH',{state:'Published',version:2});
check('Candidate submits with own CV',(await a.c.call('/candidate/jobs/'+job.id+'/apply','POST',{message:'Motivation',cvId:doc.data.id})).status===201);
check('Duplicate application rejected',(await a.c.call('/candidate/jobs/'+job.id+'/apply','POST',{message:'Duplicate',cvId:doc.data.id})).status===409);
check('Cannot submit another candidate CV',(await b.c.call('/candidate/jobs/'+job.id+'/apply','POST',{message:'',cvId:doc.data.id})).status===400);
const app=(await manager.call('/applications')).data.find(x=>x.job_id===job.id);
check('Recruiting company can download CV',(await manager.call('/documents/'+doc.data.id)).status===200);
check('Other tenant cannot download CV',(await otherTenant.call('/documents/'+doc.data.id)).status===404);
check('Candidate cannot access staff dashboard',(await a.c.call('/dashboard')).status===403);
check('Viewer cannot edit job',(await viewer.call('/jobs/'+job.id,'PUT',{title:job.title,location:job.location,description:job.description,version:3})).status===403);
await manager.call('/applications/'+app.id+'/status','PATCH',{status:'Shortlisted',version:1,note:'PRIVATE recruiting note'});
check('Candidate follows pipeline',(await a.c.call('/candidate/applications')).data.some(x=>x.id===app.id&&x.status==='Shortlisted'));
const history=(await a.c.call('/candidate/applications/'+app.id+'/history')).data;
check('Candidate history excludes internal notes and actors',history.length===2&&history.every(x=>!('note'in x)&&!('actor'in x)));
check('Other candidate cannot read history',(await b.c.call('/candidate/applications/'+app.id+'/history')).status===404);
const paged=(await manager.call('/applications/page?q='+encodeURIComponent(a.email)+'&pageSize=1')).data;
check('Server pagination and filtering',paged.total===1&&paged.items.length===1&&paged.pageSize===1);
await manager.call('/applications/'+app.id+'/status','PATCH',{status:'Interview',version:2,note:''});
const users=(await manager.call('/users')).data,interviewer=users.find(x=>x.role==='Recruiter');
const start=new Date(Date.now()+(30+parseInt(suffix,16)%20000)*86400000),end=new Date(+start+3600000);
check('Schedule interview',(await manager.call('/interviews','POST',{applicationId:app.id,interviewerId:interviewer.id,startsAt:start.toISOString(),endsAt:end.toISOString(),location:'Video call'})).status===204);
let interview=(await manager.call('/interviews')).data.find(x=>x.application_id===app.id);
check('No feedback on future interview',(await manager.call('/interviews/'+interview.id+'/feedback','POST',{outcome:'Positive',feedback:'Test',version:1})).status===409);
const edit={interviewerId:interviewer.id,startsAt:new Date(+start+7200000).toISOString(),endsAt:new Date(+end+7200000).toISOString(),location:'Updated video call',version:1};
const edits=await Promise.all([manager.call('/interviews/'+interview.id,'PUT',edit),manager.call('/interviews/'+interview.id,'PUT',edit)]);
check('Concurrent interview changes detect stale version',edits.map(x=>x.status).sort().join(',')==='204,409');
check('Cancel interview',(await manager.call('/interviews/'+interview.id+'/cancel','POST',{version:2})).status===204);
check('Cancelled slot can be reused',(await manager.call('/interviews','POST',{applicationId:app.id,interviewerId:interviewer.id,startsAt:edit.startsAt,endsAt:edit.endsAt,location:'Replacement'})).status===204);
check('Candidate sees cancelled interview without feedback',(await a.c.call('/candidate/interviews')).data.some(x=>x.cancelled&&!('feedback'in x)));
const replacement=(await manager.call('/interviews')).data.find(x=>x.application_id===app.id&&!x.cancelled);
// Fixture setup only: move this uniquely identified test interview into the past.
assert.match(replacement.id,/^[a-f0-9-]{36}$/);
const past=new Date(Date.now()-(30+parseInt(suffix,16)%20000)*86400000).toISOString();
execFileSync('docker',['compose','exec','-T','db','psql','-U','talentflow','-d','talentflow','-c',`update interviews set starts_at='${past}',ends_at='${past}'::timestamptz+interval '1 hour' where id='${replacement.id}'`],{cwd:new URL('../',import.meta.url),stdio:'pipe'});
check('Record feedback after an interview',(await manager.call('/interviews/'+replacement.id+'/feedback','POST',{outcome:'Positive',feedback:'PRIVATE interview assessment',version:1})).status===204);
check('Candidate cannot read interview assessment',(await a.c.call('/candidate/interviews')).data.every(x=>!('feedback'in x)&&!('outcome'in x)));
const inviteEmail=`colleague-${suffix}@example.test`;
check('Manager invites colleague',(await manager.call('/admin/invitations','POST',{name:'Invited colleague',email:inviteEmail,role:'Recruiter'})).status===204);
const inviteToken=await token(inviteEmail,'accept-invitation'),colleague=new Client();
check('Invitation accepted',(await colleague.call('/auth/accept-invitation','POST',{token:inviteToken,password:newPassword})).status===204);
check('Invitation single use',(await colleague.call('/auth/accept-invitation','POST',{token:inviteToken,password:newPassword})).status===400);
await colleague.login(inviteEmail,newPassword);
let adminUsers=(await manager.call('/admin/users')).data,invited=adminUsers.find(x=>x.email===inviteEmail),self=adminUsers.find(x=>x.email==='manager@atlas.test');
check('Last manager protected',(await manager.call('/admin/users/'+self.id,'PATCH',{role:'Viewer',active:true,version:self.version})).status===409);
check('Role changes',(await manager.call('/admin/users/'+invited.id,'PATCH',{role:'Viewer',active:true,version:invited.version})).status===204);
check('Role change revokes existing session',(await colleague.call('/auth/me')).status===401);
await colleague.login(inviteEmail,newPassword);invited=(await manager.call('/admin/users')).data.find(x=>x.email===inviteEmail);
check('Deactivate user',(await manager.call('/admin/users/'+invited.id,'PATCH',{role:'Viewer',active:false,version:invited.version})).status===204);
check('Deactivation revokes session',(await colleague.call('/auth/me')).status===401);
check('Deactivated login rejected',(await colleague.call('/auth/login','POST',{email:inviteEmail,password:newPassword})).status===401);
check('Request reset',(await a.c.call('/auth/forgot-password','POST',{email:a.email})).status===200);
const resetToken=await token(a.email,'reset-password'),resetPassword='Reset-'+randomUUID();
check('Reset password',(await a.c.call('/auth/reset-password','POST',{token:resetToken,password:resetPassword})).status===204);
check('Reset revokes session',(await a.c.call('/auth/me')).status===401);
check('Reset token single use',(await a.c.call('/auth/reset-password','POST',{token:resetToken,password:resetPassword})).status===400);
await a.c.login(a.email,resetPassword);check('New password authenticates',(await a.c.call('/auth/me')).status===200);
check('Audit records access changes',(await manager.call('/admin/audit')).data.some(x=>x.target_email===inviteEmail));
await manager.call('/jobs/'+job.id,'PATCH',{state:'Closed',version:3});
mkdirSync(new URL('../test-results/',import.meta.url),{recursive:true});writeFileSync(new URL('../test-results/v2.json',import.meta.url),JSON.stringify({date:new Date().toISOString(),checks},null,2));
console.log(`${checks.length} v2 checks passed.`);
