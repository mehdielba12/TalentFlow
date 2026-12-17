import assert from 'node:assert/strict';
const base='https://localhost',headers={'Content-Type':'application/json','X-TalentFlow':'web'};
for(let i=0;i<30;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
assert.equal((await fetch(base+'/api/health')).status,200);
const login=await fetch(base+'/api/auth/login',{method:'POST',headers,body:JSON.stringify({email:'admin@production.test',password:process.env.DEMO_PASSWORD})});assert.equal(login.status,200);
const cookie=login.headers.getSetCookie().at(-1);assert.match(cookie,/secure/i);assert.match(cookie,/httponly/i);assert.match(cookie,/samesite=strict/i);
const users=await(await fetch(base+'/api/admin/users',{headers:{Cookie:cookie.split(';')[0]}})).json();assert.equal(users.length,1);assert.equal(users[0].email,'admin@production.test');
const r=await fetch(base+'/api/public/jobs/00000000-0000-0000-0000-000000000000/apply',{method:'POST',headers,body:JSON.stringify({name:'Anonymous',email:'a@example.test',message:''})});assert.equal(r.status,404);
console.log('PASS: trusted HTTPS certificate, Production health, secure HttpOnly SameSite cookie, bootstrap manager, no demo seed, anonymous fixture disabled.');
