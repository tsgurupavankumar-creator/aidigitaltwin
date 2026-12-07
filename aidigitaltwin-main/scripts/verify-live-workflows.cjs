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
 if(!studentCtx){rec(name,'NOT VERIFIED','Missing saved student Playwright session');return;}
 let page;
 try {
  const before=await snapshot(/diagnostic|quizattempt|conceptstate|learningevent/i);
  page=await pageAt(studentCtx,base+'/student/diagnostic');
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Saved student session has expired');return;}
  await clickNamed(page,/start|begin|take diagnostic/i);
  await page.waitForTimeout(500);
  const radios=page.locator('input[type=radio]:visible');
  const radioN=await radios.count();
  const selects=page.locator('select:visible');
  const selectN=await selects.count();
  if(radioN){
    const groups=await radios.evaluateAll(xs=>[...new Set(xs.map(x=>x.name).filter(Boolean))]);
    if(groups.length){for(const g of groups){let r=page.locator('input[type=radio]').filter({hasNot:page.locator('[disabled]')});const first=page.locator(`input[type=radio][name=${JSON.stringify(g)}]`).first();await first.check({force:true}).catch(()=>{});}}
    else for(let i=0;i<radioN;i+=4) await radios.nth(i).check({force:true}).catch(()=>{});
  }
  for(let i=0;i<selectN;i++){
    const opts=await selects.nth(i).locator('option').evaluateAll(els=>els.map(x=>x.value).filter(Boolean));
    if(opts.length)await selects.nth(i).selectOption(opts[0]).catch(()=>{});
  }
  const attempted=await clickNamed(page,/submit|finish|complete|evaluate|check answers/i);
  await page.waitForTimeout(1800);
  await screenshot(page,'diagnostic');
  const changed=delta(before,await snapshot(/diagnostic|quizattempt|conceptstate|learningevent/i));
  if(attempted && changed.length)rec(name,'PASS',`Submission clicked; database rows created: ${changed.join(', ')}`);
  else rec(name,'NOT VERIFIED',`No proven diagnostic submission (inputs: ${radioN} radios, ${selectN} selects, submit control: ${attempted}, DB changes: ${changed.join(', ')||'none'})`);
 }catch(e){rec(name,'NOT VERIFIED',safeError(e));}finally{await page?.close().catch(()=>{});}
}
async function quizFlow(courseId) {
 const name='Quiz mastery persistence';
 if(!studentCtx){rec(name,'NOT VERIFIED','No saved student session');return;}
 let page;
 try {
  const quiz=await prisma.quiz.findFirst({where:{courseId},select:{id:true}});
  if(!quiz){rec(name,'NOT VERIFIED','No quiz found for scratch course');return;}
  const before=await snapshot(/quizattempt|studentconceptstate|learningevent|mastery/i);
  page=await pageAt(studentCtx,base+`/student/quizzes/${quiz.id}`);
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Saved student session has expired');return;}
  await clickNamed(page,/start|begin|take quiz|attempt quiz/i);
  await page.waitForTimeout(600);
  const radios=page.locator('input[type=radio]:visible');
  const radioN=await radios.count();
  if(radioN){
    const groups=await radios.evaluateAll(xs=>[...new Set(xs.map(x=>x.name).filter(Boolean))]);
    if(groups.length)for(const g of groups){const sel=page.locator(`input[type=radio][name=${JSON.stringify(g)}]`).first();await sel.check({force:true}).catch(()=>{});}
    else for(let i=0;i<radioN;i+=4)await radios.nth(i).check({force:true}).catch(()=>{});
  }
  const attempted=await clickNamed(page,/submit|finish|complete|grade quiz/i);
  await page.waitForTimeout(1800);
  await screenshot(page,'quiz');
  const changed=delta(before,await snapshot(/quizattempt|studentconceptstate|learningevent|mastery/i));
  // A new attempt alone does not prove mastery persistence; require a state/evidence change.
  const masteryEvidence=changed.filter(v=>/conceptstate|learningevent|mastery/i.test(v));
  if(attempted && masteryEvidence.length)rec(name,'PASS',`Submission clicked; new mastery/evidence rows: ${masteryEvidence.join(', ')}`);
  else rec(name,'NOT VERIFIED',`Cannot prove mastery persistence (radios: ${radioN}, submit: ${attempted}, new rows: ${changed.join(', ')||'none'}). Existing state UPDATEs also require value comparison.`);
 }catch(e){rec(name,'NOT VERIFIED',safeError(e));}finally{await page?.close().catch(()=>{});}
}
async function tutor(nodeId) {
 const name='Live Groq tutor response';
 if(!studentCtx||!nodeId){rec(name,'NOT VERIFIED','Missing student session or concept node');return;}
 let page;
 try {
  const before=await snapshot(/tutormessage|aitutor|chatmessage/i);
  page=await pageAt(studentCtx,base+`/student/tutor/${nodeId}`);
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Saved session expired');return;}
  const text='Explain the difference between a primary key and a foreign key in two sentences.';
  const area=page.locator('textarea:visible').first();
  const textbox=page.getByRole('textbox').first();
  if(await area.count())await area.fill(text);
  else if(await textbox.count())await textbox.fill(text);
  else {rec(name,'NOT VERIFIED','No visible question input');return;}
  const beforeText=await page.locator('body').innerText();
  const sent=await clickNamed(page,/send|ask|submit/i);
  if(!sent){await (await area.count()?area:textbox).press('Enter').catch(()=>{});}
  await page.waitForTimeout(12000);
  await screenshot(page,'tutor');
  const afterText=await page.locator('body').innerText();
  const changed=delta(before,await snapshot(/tutormessage|aitutor|chatmessage/i));
  const grew=afterText.length>beforeText.length+80;
  const errors=/missing.api.key|not.configured|failed.to.respond|something.went.wrong|quota.exceeded/i.test(afterText.slice(-1200));
  if(grew && !errors && changed.length)rec(name,'PASS',`A visibly longer reply and new tutor DB rows: ${changed.join(', ')}`);
  else rec(name,'NOT VERIFIED',`Cannot establish genuine Groq reply (text growth: ${grew}, error: ${errors}, database changes: ${changed.join(', ')||'none'}). See tutor screenshot.`);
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
  page=await pageAt(studentCtx,base+`/student/courses/${courseId}/syllabus`);
  if(/\/login/.test(new URL(page.url()).pathname)){rec(name,'NOT VERIFIED','Student session expired');return;}
  const control=page.locator('input[type=file]').first();
  if(!await control.count()){rec(name,'NOT VERIFIED',`No file input on syllabus page. No upload attempted.`);return;}
  await control.setInputFiles(file);
  const responseEvents=[];
  page.on('response',r=>{if(r.url().includes('syllabus/upload'))responseEvents.push({status:r.status(),url:r.url()});});
  const sent=await clickNamed(page,/upload|import|parse|process syllabus/i);
  if(!sent){rec(name,'NOT VERIFIED','Selected PDF but found no recognizable upload button');return;}
  await page.waitForTimeout(10000);
  await screenshot(page,'pdf-upload');
  const changed=delta(before,await snapshot(/syllabusversion|syllabusnode|coursesyllabus|syllabusmodule|syllabustopic/i));
  const httpSuccess=responseEvents.some(r=>r.status===201||r.status===200);
  if(httpSuccess&&changed.length)rec(name,'PASS',`Upload HTTP success with persisted new syllabus rows: ${changed.join(', ')}`);
  else rec(name,'NOT VERIFIED',`Upload clicked, HTTP responses: ${JSON.stringify(responseEvents)}, new rows: ${changed.join(', ')||'none'}. Check screenshot and server logs.`);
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
