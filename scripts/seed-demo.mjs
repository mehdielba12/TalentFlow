import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base=process.env.TALENTFLOW_URL||'http://localhost:4200',mail=process.env.MAILPIT_URL||'http://localhost:8025';
const password=readFileSync(new URL('../.env',import.meta.url),'utf8').split(/\r?\n/).find(x=>x.startsWith('DEMO_PASSWORD=')).slice(14);
const people=[{name:'Salma Bennani',email:'salma.demo@talentflow.test',status:'Received'},{name:'Youssef Alaoui',email:'youssef.demo@talentflow.test',status:'Interview'},{name:'Ines El Amrani',email:'ines.demo@talentflow.test',status:'Hired'}];
let cookie='';
async function call(path,method='GET',body){const headers={'X-TalentFlow':'web',Cookie:cookie};if(body&&!(body instanceof FormData))headers['Content-Type']='application/json';const r=await fetch(base+'/api'+path,{method,headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined});return{r,data:r.headers.get('content-type')?.includes('json')?await r.json():null};}
async function login(email){cookie='';const result=await call('/auth/login','POST',{email,password});if(result.r.ok)cookie=result.r.headers.getSetCookie().at(-1).split(';')[0];return result.r.ok;}
async function verify(email){for(let n=0;n<40;n++){const list=await(await fetch(mail+'/api/v1/messages')).json();for(const item of list.messages.filter(m=>m.To.some(t=>t.Address===email))){const msg=await(await fetch(mail+'/api/v1/message/'+item.ID)).json();const token=msg.Text.match(/verify-email\?token=([A-F0-9]+)/)?.[1];if(token)return token;}await new Promise(r=>setTimeout(r,500));}throw Error('Demo activation email missing');}
function pdf(name){
 const text=`BT /F1 22 Tf 50 790 Td (${name}) Tj /F1 12 Tf 0 -35 Td (DEMONSTRATION - PROFIL FICTIF) Tj 0 -40 Td (Developpement C#, ASP.NET Core, Angular et PostgreSQL) Tj 0 -25 Td (Projet de portfolio : TalentFlow ATS) Tj 0 -50 Td (Ce CV est une donnee de demonstration uniquement.) Tj ET`;
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`];
 let result='%PDF-1.4\n',offsets=[0];objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(result));result+=`${i+1} 0 obj\n${o}\nendobj\n`;});const start=Buffer.byteLength(result);result+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');result+=`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;return Buffer.from(result);
}
const job=(await call('/public/atlas/jobs')).data.find(j=>j.title==='Développeur Full Stack .NET / Angular');assert.ok(job,'Original demo job must exist');
for(const person of people){
 if(!await login(person.email)){cookie='';assert.equal((await call('/auth/register','POST',person)).r.status,200);assert.equal((await call('/auth/verify-email','POST',{token:await verify(person.email),password})).r.status,204);assert.ok(await login(person.email));}
 const docs=(await call('/candidate/documents')).data;let cv=docs.find(d=>d.filename==='CV-demo.pdf');if(!cv){const form=new FormData();form.append('file',new Blob([pdf(person.name)],{type:'application/pdf'}),'CV-demo.pdf');const r=await call('/candidate/documents','POST',form);assert.equal(r.r.status,200);cv=r.data;}
 const applications=(await call('/candidate/applications')).data;if(!applications.some(a=>a.job_title===job.title)){assert.equal((await call('/candidate/jobs/'+job.id+'/apply','POST',{cvId:cv.id,message:'Profil fictif pour la démonstration de TalentFlow.'})).r.status,201);}
}
assert.ok(await login('manager@atlas.test'));
for(const person of people){let app=(await call('/applications')).data.find(a=>a.email===person.email&&a.job_id===job.id);const stages=['Received','Shortlisted','Interview','Offered','Hired'];for(const status of stages.slice(stages.indexOf(app.status)+1,stages.indexOf(person.status)+1)){assert.equal((await call('/applications/'+app.id+'/status','PATCH',{status,version:app.version,note:'Démonstration : progression du dossier fictif.'})).r.status,204);app=(await call('/applications')).data.find(a=>a.id===app.id);}
 if(person.status==='Interview'&&!(await call('/interviews')).data.some(i=>i.application_id===app.id&&!i.cancelled)){const u=(await call('/users')).data.find(u=>u.role==='Recruiter');const start=new Date();start.setUTCDate(start.getUTCDate()+3);start.setUTCHours(10,0,0,0);assert.equal((await call('/interviews','POST',{applicationId:app.id,interviewerId:u.id,startsAt:start.toISOString(),endsAt:new Date(+start+3600000).toISOString(),location:'Visioconférence — démonstration'})).r.status,204);}
}
console.log('Three fictitious candidate accounts with valid PDFs and varied pipeline stages are ready. Password: existing DEMO_PASSWORD in .env.');
