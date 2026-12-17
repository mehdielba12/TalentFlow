import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const base = 'http://localhost:4200/api';
const password = readFileSync(new URL('../.env',import.meta.url),'utf8').split(/\r?\n/).find(x=>x.startsWith('DEMO_PASSWORD=')).slice(14);
let cookie = '';
async function call(path, method='GET', body) {
  const response=await fetch(base+path,{method,headers:{Cookie:cookie,'X-TalentFlow':'web','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  assert.ok(response.ok,`${method} ${path}: ${response.status}`);
  return {response,data:response.headers.get('content-type')?.includes('json')?await response.json():null};
}
const login=await call('/auth/login','POST',{email:'manager@atlas.test',password});
cookie=login.response.headers.getSetCookie().at(-1).split(';')[0];
const applications=(await call('/applications')).data;
for (const [email,kind,body] of [
  ['salma.demo@talentflow.test','Message','Bonjour Salma, merci pour votre candidature ! Nous allons examiner votre projet et vos expériences. Vous retrouverez ici nos prochaines nouvelles.'],
  ['youssef.demo@talentflow.test','Preparation','Bonjour Youssef, préparez une présentation de cinq minutes de votre projet : le besoin, vos choix techniques et une difficulté que vous avez résolue. Gardez une démonstration prête et préparez vos questions pour l’équipe.'],
  ['ines.demo@talentflow.test','Feedback','Bonjour Ines, votre présentation claire et vos exemples de tests ont particulièrement convaincu l’équipe. Nous avons apprécié votre façon d’expliquer vos choix techniques. Bienvenue chez Atlas Digital !'],
]) {
  const application=applications.find(a=>a.email===email);
  if (!application) { console.log('Candidate demo missing; run node scripts/seed-demo.mjs first.'); continue; }
  const path=`/applications/${application.id}/journal`, journal=(await call(path)).data;
  let entry=journal.entries.find(e=>e.body===body&&e.kind===kind);
  if (entry?.published_at) continue;
  let interviewId=null;
  if (kind==='Preparation') {
    interviewId=journal.interviews.find(i=>!i.cancelled&&Date.parse(i.ends_at)>Date.now())?.id;
    if (!interviewId) { console.log('No upcoming demo interview; preparation skipped.'); continue; }
  }
  if (!entry) entry=(await call(path,'POST',{kind,body,format:kind==='Preparation'?'Video':'',interviewId,version:0})).data;
  await call(`${path}/${entry.id}/publish`,'POST',{version:entry.version});
}
console.log('Candidate journals prepared for the three fictitious demo profiles.');
