/* AI Academic Digital Twin — local scratch-only live workflow verification.
 * Run from the project root: node /path/to/verify-live-workflows.cjs
 * Requires project Playwright and Prisma, Next.js :3000, FastAPI :8000,
 * saved /tmp/adt-student-state.json, optionally faculty state.
 * All writes are confined to the academic_twin_acceptance scratch database.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const ROOT = process.cwd();
const OUT = '/tmp/adt-live-e2e';
fs.mkdirSync(OUT, {recursive:true});
const requireLocal = p => require(require.resolve(p, {paths:[ROOT]}));
const {chromium} = requireLocal('playwright');
const {PrismaClient} = requireLocal('@prisma/client');
const dotenv = requireLocal('dotenv');
const env = fs.existsSync('.env.local') ? dotenv.parse(fs.readFileSync('.env.local')) : {};
const expectedDb = 'academic_twin_acceptance';
const dbUrl = process.env.DATABASE_URL || env.DATABASE_URL || '';
const base = process.env.ADT_BASE_URL || 'http://localhost:3000';
const mlUrl = (env.ML_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
const token = env.INTERNAL_SERVICE_SECRET || process.env.INTERNAL_SERVICE_SECRET || '';
const studentState = '/tmp/adt-student-state.json';
const facultyState = '/tmp/adt-faculty-state.json';
const result = [];
let browser, prisma, studentCtx, facultyCtx;
function rec(name, status, evidence) {
  const o = {name, status, evidence: String(evidence || '')};
  result.push(o); console.log(`${status.padEnd(12)} ${name}: ${o.evidence}`);
}
function safeError(e){return String(e?.message||e).slice(0,400).replace(/gsk_[A-Za-z0-9_-]+/g,'[REDACTED]');}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
function safeUrl(v){try {const u=new URL(v);return ['127.0.0.1','localhost'].includes(u.hostname);}catch{return false;}}
function isScratchUrl(s){try {const u=new URL(s);return ['127.0.0.1','localhost'].includes(u.hostname)&&u.port==='55432'&&u.pathname==='/academic_twin_acceptance';}catch{return false;}}
async function checkServer(url){try {return await fetch(url,{signal:AbortSignal.timeout(5000)});}catch{return null;}}
async function count(table) { const rows=await prisma.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM \"public\".\"${table}\"`); return Number(rows[0].n); }
async function tables() {
 const rows=await prisma.$queryRaw`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`;
 return rows.map(r=>r.table_name);
}
async function snapshot(match) {
 const names=(await tables()).filter(t=>match.test(t));
 const obj={};for(const t of names){try{obj[t]=await count(t);}catch{}}
 return obj;
}
function delta(before,after){return Object.entries(after).filter(([k,v])=>v>(before[k]||0)).map(([k,v])=>`${k} +${v-(before[k]||0)}`);}
async function pageAt(ctx,url) {const p=await ctx.newPage();await p.goto(url,{waitUntil:'domcontentloaded', timeout:20000});await p.waitForTimeout(800);return p;}
async function screenshot(p,name){await p.screenshot({path:path.join(OUT,`${name}.png`),fullPage:true}).catch(()=>{});}
function escaped(s){return String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
async function clickNamed(page, regex, limit=5) {
 for (const role of ['button','link']) {
   const el=page.getByRole(role,{name:regex}).first();
   if(await el.count() && await el.isVisible().catch(()=>false) && await el.isEnabled().catch(()=>false)) {
     await el.click({timeout:5000});return true;
   }
 }
 return false;
}
async function diagnostic() {
 const name='Diagnostic submission';
 if(!studentCtx){rec(name,'NOT VERIFIED','Missing saved student session');return;}
 let page;
 try {
  page=await pageAt(studentCtx,base+'/student/diagnostic');
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Student session expired');return;}
  const responses=[];
  page.on('response',async r=>{if(/\/api\/student\/diagnostic\/(start|submit)$/.test(new URL(r.url()).pathname)){const data=await r.json().catch(()=>({}));responses.push({endpoint:new URL(r.url()).pathname,status:r.status(),data});}});
  const btn=page.getByRole('button',{name:'Run Diagnostic Check'});
  try {
    await btn.waitFor({state:'visible',timeout:15000});
  } catch {
    await screenshot(page,'diagnostic-control-missing');
    rec(name,'NOT VERIFIED',`Diagnostic control not visible; URL=${page.url()}`);
    return;
  }
  await btn.click();
  await page.waitForTimeout(2500);
  const start=responses.find(x=>x.endpoint.endsWith('/start'));
  if(!start){rec(name,'NOT VERIFIED','Clicked diagnostic button but did not capture start response');return;}
  if(start.status!==200){rec(name,'FAIL',`Diagnostic start HTTP ${start.status}: ${JSON.stringify(start.data).slice(0,250)}`);return;}
  const questions=start.data.questions||[];
  if(!start.data.assessment||!questions.length){rec(name,'NOT VERIFIED',`Diagnostic started, but no answerable questions (${questions.length}). ${start.data.message||''}`);return;}
  for(const q of questions){
    const radios=page.locator('input[type="radio"]').filter({hasNot:page.locator(':disabled')});
    const one=page.locator('input[type="radio"][name='+JSON.stringify('diagnostic-'+q.questionId)+']').first();
    if(q.choices?.length && await one.count())await one.check();
  }
  const inputs=page.locator('input[placeholder="Your answer"]');
  for(let i=0;i<await inputs.count();i++)await inputs.nth(i).fill('Test answer');
  const submit=page.getByRole('button',{name:'Submit diagnostic answers'});
  if(!await submit.count()||!await submit.isEnabled()){rec(name,'NOT VERIFIED',`Questions found (${questions.length}) but submit is disabled`);return;}
  await submit.click();
  await page.waitForTimeout(2500);
  const answer=responses.find(x=>x.endpoint.endsWith('/submit'));
  await screenshot(page,'diagnostic');
  if(answer?.status===200 && typeof answer.data.evaluated==='number' && answer.data.evaluated>0){
    rec(name,'PASS',`HTTP 200, evaluated=${answer.data.evaluated}, projected=${answer.data.projected}, pending=${answer.data.pendingProjection}`);
  } else rec(name,answer?'FAIL':'NOT VERIFIED',`Diagnostic submit response: ${answer?JSON.stringify(answer).slice(0,350):'not captured'}`);
 }catch(e){rec(name,'NOT VERIFIED',safeError(e));}finally{await page?.close().catch(()=>{});}
}
async function quizFlow(courseId) {
 const name='Quiz mastery persistence';
 if(!studentCtx){rec(name,'NOT VERIFIED','Missing saved student session');return;}
 let page;
 try {
  const quiz=await prisma.quiz.findFirst({where:{courseId},select:{id:true}});
  if(!quiz){rec(name,'NOT VERIFIED','No quiz found for scratch course');return;}
  const before=await snapshot(/quizattempt|studentconceptstate|learningevent|mastery/i);
  page=await pageAt(studentCtx,base+`/student/quizzes/${quiz.id}`);
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Saved session expired');return;}
  const responses=[];
  page.on('response',async r=>{if(new URL(r.url()).pathname.endsWith(`/quizzes/${quiz.id}/attempts`)){responses.push({status:r.status(),data:await r.json().catch(()=>({}))});}});
  await page.waitForTimeout(600);
  const radios=page.locator('input[type="radio"]');
  const groups=await radios.evaluateAll(xs=>[...new Set(xs.map(x=>x.name).filter(Boolean))]);
  for(const group of groups){const sel=page.locator('input[type="radio"][name='+JSON.stringify(group)+']').first();await sel.check().catch(()=>{});}
  const inputs=page.locator('input[placeholder="Your answer"]');
  for(let i=0;i<await inputs.count();i++)await inputs.nth(i).fill('test answer');
  page.on('dialog',async dialog=>await dialog.accept());
  const submit=page.getByRole('button',{name:'Submit answers'});
  if(!await submit.count()){rec(name,'NOT VERIFIED','No available quiz submission control');return;}
  await submit.click();
  await page.waitForTimeout(1700);
  await screenshot(page,'quiz');
  const api=responses[0];
  const changed=delta(before,await snapshot(/quizattempt|studentconceptstate|learningevent|mastery/i));
  if(![200,201].includes(api?.status)){rec(name,api?'FAIL':'NOT VERIFIED',`Quiz attempt ${api?`HTTP ${api.status}: ${JSON.stringify(api.data).slice(0,200)}`:'no API response'}`);return;}
  if(!api.data.attemptId){rec(name,'FAIL','Quiz API response lacked persisted attemptId');return;}
  const match=await prisma.quizAttempt.findUnique({where:{id:api.data.attemptId},select:{id:true}}).catch(()=>null);
  if(!match){rec(name,'FAIL','Quiz attempt returned but was not found in scratch database');return;}
  const evidence=changed.filter(x=>/studentconceptstate|learningevent|mastery/i.test(x));
  if(evidence.length)rec(name,'PASS',`Persisted attempt ${match.id}; evidence rows: ${evidence.join(', ')}`);
  else rec(name,'NOT VERIFIED',`Persisted attempt ${match.id}, but mastery value changes not proven; inspect StudentConceptState updates`);
 }catch(e){rec(name,'NOT VERIFIED',safeError(e));}finally{await page?.close().catch(()=>{});}
}
async function tutor(nodeId) {
 const name='Live Groq tutor response';
 if(!studentCtx||!nodeId){rec(name,'NOT VERIFIED','Missing student session or concept node');return;}
 let page;
 try {
  page=await pageAt(studentCtx,base+`/student/tutor/${nodeId}`);
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Student session expired');return;}
  const replies=[];
  page.on('response',async r=>{if(new URL(r.url()).pathname==='/api/student/tutor/messages'){replies.push({status:r.status(),data:await r.json().catch(()=>({}))});}});
  const question='Explain the difference between a primary key and a foreign key in two sentences.';
  const field=page.locator('textarea:visible, input[placeholder*="Ask"]:visible').first();
  if(!await field.count()){rec(name,'NOT VERIFIED','No visible tutor message input');return;}
  await field.fill(question);
  if(!await clickNamed(page,/^send$/i))await field.press('Enter');
  await page.waitForTimeout(17000);
  await screenshot(page,'tutor');
  const r=replies.at(-1);
  if(r?.status===200&&r.data.source==='groq'&&typeof r.data.reply==='string'&&r.data.reply.trim().length>20)rec(name,'PASS',`Tutor API returned HTTP 200, source=groq, reply length=${r.data.reply.length}`);
  else rec(name,r&&r.status>=400?'FAIL':'NOT VERIFIED',`Tutor API: ${r?`HTTP ${r.status}, ${JSON.stringify(r.data).slice(0,260)}`:'no API response captured'}`);
 }catch(e){rec(name,'NOT VERIFIED',safeError(e));}finally{await page?.close().catch(()=>{});}
}
async function faculty() {
 const name='Faculty resources';
 if(!facultyCtx){rec(name,'NOT VERIFIED',`No saved faculty authentication (${facultyState}). Save it using Playwright codegen first.`);return;}
 let page;
 try {
  const before=await snapshot(/learningresource/i);
  page=await pageAt(facultyCtx,base+'/faculty');
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Faculty session has expired');return;}
  const found=await clickNamed(page,/resources|learning materials|add resource/i);
  if(!found){rec(name,'NOT VERIFIED','No faculty resource UI link found from /faculty');return;}
  await page.waitForTimeout(400);
  await screenshot(page,'faculty-resource');
  // Do not click arbitrary forms; resource creation requires choosing a course, concept and authorized role.
  rec(name,'NOT VERIFIED',`Faculty resource area opened. No verified resource creation; existing rows unchanged (${JSON.stringify(before)}).`);
 }catch(e){rec(name,'NOT VERIFIED',safeError(e));}finally{await page?.close().catch(()=>{});}
}
async function mlPrediction() {
 const name='Live ML prediction';
 try {
  if(!token||token.length<32){rec(name,'NOT VERIFIED','Missing valid INTERNAL_SERVICE_SECRET in .env.local');return;}
  const routes=['/predict/learning','/predict/attendance'];
  const results=[];
  for(const route of routes){
   const response=await fetch(mlUrl+route,{method:'POST',headers:{'content-type':'application/json','x-internal-service-token':token},body:JSON.stringify({studentId:'SCRATCH_AUTOMATED_VERIFICATION',features:{}}),signal:AbortSignal.timeout(15000)});
   const body=await response.text();
   let parsed;try{parsed=JSON.parse(body);}catch{parsed={}};
   results.push({route,status:response.status,keys:Object.keys(parsed).slice(0,12),degraded:parsed.degraded,fallback:parsed.fallback,modelVersion:parsed.model_version||parsed.modelVersion});
  }
  const ok=results.every(x=>x.status===200&&x.fallback!==true&&x.degraded!==true);
  rec(name,ok?'PASS':'NOT VERIFIED',JSON.stringify(results));
 }catch(e){rec(name,'NOT VERIFIED',safeError(e));}
}
async function ensurePDF(){
 const from=path.join(os.homedir(),'Downloads','DBMS_Test_Syllabus.pdf');
 if(fs.existsSync(from)&&fs.statSync(from).size>100)return from;
 const to=path.join(OUT,'DBMS_Test_Syllabus.pdf');
 const py=`from reportlab.pdfgen import canvas\nfrom reportlab.lib.pagesizes import A4\nc=canvas.Canvas(${JSON.stringify(to)},pagesize=A4)\ny=775\nc.setFont('Helvetica-Bold',16);c.drawString(45,y,'DATABASE MANAGEMENT SYSTEMS TEST SYLLABUS');y-=45\nfor i,topics in enumerate([['DBMS Architecture','ER Diagrams','Relational Model'],['Relational Algebra','SQL Joins','SQL Queries'],['Functional Dependencies','Normalization','BCNF'],['B Trees','Indexes','Extendible Hashing'],['ACID Properties','Serializability','Two Phase Locking'],['Query Optimization','Join Algorithms','Cost Estimates']],1):\n c.setFont('Helvetica-Bold',13);c.drawString(45,y,'Module '+str(i));y-=20\n c.setFont('Helvetica',11)\n for t in topics:c.drawString(65,y,t);y-=19\n y-=25\nc.save()`;
 execFileSync(path.join(ROOT,'ml/.venv/bin/python'),['-c',py],{stdio:'pipe'});
 return to;
}
async function pdfFlow(courseId) {
 const name='PDF upload and parsing';
 if(!studentCtx){rec(name,'NOT VERIFIED','Missing student session');return;}
 let page;
 try {
  const file=await ensurePDF();
  const before=await snapshot(/syllabusversion|syllabusnode|coursesyllabus|syllabusmodule|syllabustopic/i);
  page=await pageAt(studentCtx,base+'/student/quizzes/new');
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Student session expired');return;}
  const control=page.locator('#syllabus-pdf');
  if(!await control.count()){rec(name,'NOT VERIFIED','Uploader not visible on Create Quiz page; likely a preceding mode/course selection is required');await screenshot(page,'pdf-upload');return;}
  const selects=page.locator('select');
  for(let i=0;i<await selects.count();i++){
    const options=await selects.nth(i).locator('option').evaluateAll(xs=>xs.map(x=>x.value));
    if(options.includes(courseId))await selects.nth(i).selectOption(courseId);
  }
  const responses=[];
  page.on('response',async r=>{if(new URL(r.url()).pathname==='/api/student/syllabus/upload')responses.push({status:r.status(),data:await r.json().catch(()=>({}))});});
  await control.setInputFiles(file);
  const upload=page.getByRole('button',{name:'Upload syllabus'});
  if(!await upload.count()){rec(name,'NOT VERIFIED','Upload syllabus button not found');return;}
  await upload.click();
  await page.waitForTimeout(42000);
  const r=responses.at(-1);
  await screenshot(page,'pdf-upload');
  const changed=delta(before,await snapshot(/syllabusversion|syllabusnode|coursesyllabus|syllabusmodule|syllabustopic/i));
  if(r?.status===201 && typeof r.data.syllabusId==='string'&&changed.length)rec(name,'PASS',`HTTP 201, syllabusId ${r.data.syllabusId}, DB rows: ${changed.join(', ')}`);
  else rec(name,r&&r.status>=400?'FAIL':'NOT VERIFIED',`Upload ${r?`HTTP ${r.status}: ${JSON.stringify(r.data).slice(0,350)}`:'no response captured'}, row changes: ${changed.join(', ')||'none'}`);
 }catch(e){rec(name,'NOT VERIFIED',safeError(e));}finally{await page?.close().catch(()=>{});}
}
async function main(){
 if(!isScratchUrl(dbUrl))throw Error('REFUSING to perform writable tests outside scratch PostgreSQL 127.0.0.1:55432/academic_twin_acceptance. Export DATABASE_URL first.');
 if(!safeUrl(base)||!safeUrl(mlUrl))throw Error('REFUSING nonlocal server URLs');
 prisma=new PrismaClient({datasources:{db:{url:dbUrl}}});
 const [id]=await prisma.$queryRaw`SELECT current_database() AS name`;
 if(id.name!==expectedDb)throw Error('Connected to unexpected database');
 const [next,ml]=await Promise.all([checkServer(base+'/login/student'),checkServer(mlUrl+'/health')]);
 if(!next||!ml||!next.ok||!ml.ok)throw Error(`Servers not ready: Next.js ${next?.status||'offline'}, FastAPI ${ml?.status||'offline'}`);
 rec('Prerequisites','PASS','Scratch DB + Next.js + FastAPI all reachable');
 if(fs.existsSync(studentState))studentCtx=await (browser??=await chromium.launch({headless:true})).newContext({storageState:studentState});
 if(fs.existsSync(facultyState))facultyCtx=await (browser??=await chromium.launch({headless:true})).newContext({storageState:facultyState});
 const student=await prisma.student.findUnique({where:{rollNumber:'24BCE1234'},select:{enrollments:{select:{courseId:true},take:1}}});
 const courseId=student?.enrollments?.[0]?.courseId;
 await diagnostic();
 if(courseId)await quizFlow(courseId);else rec('Quiz mastery persistence','NOT VERIFIED','Scratch student course not found');
 const node=courseId?await prisma.syllabusNode.findFirst({where:{version:{courseId}},select:{id:true}}):null;
 await tutor(node?.id);
 await faculty();
 if(courseId)await pdfFlow(courseId);else rec('PDF upload and parsing','NOT VERIFIED','Scratch student course not found');
 await mlPrediction();
}
async function finish(){
 await studentCtx?.close().catch(()=>{});await facultyCtx?.close().catch(()=>{});await browser?.close().catch(()=>{});await prisma?.$disconnect().catch(()=>{});
 const filename=path.join(OUT,'report.json');fs.writeFileSync(filename,JSON.stringify({date:new Date().toISOString(),results:result},null,2));
 console.log('\n=== LIVE FUNCTIONAL VERIFICATION SUMMARY ===');
 for(const s of ['PASS','FAIL','NOT VERIFIED'])console.log(`${s}: ${result.filter(r=>r.status===s).length}`);
 console.log(`Report: ${filename}\nScreenshots: ${OUT}`);
 if(result.some(r=>r.status==='FAIL'))process.exitCode=1;
}
main().catch(e=>{rec('Runner','FAIL',safeError(e));process.exitCode=1;}).finally(finish);
