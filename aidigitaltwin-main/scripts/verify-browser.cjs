const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { PrismaClient } = require('@prisma/client');

const BASE = process.env.ADT_BASE_URL || 'http://localhost:3000';
const OUT = '/tmp/adt-e2e';
const STATE = '/tmp/adt-student-state.json';

const EXPECTED_DB =
  'postgresql://postgres@127.0.0.1:55432/academic_twin_acceptance';

const results = [];
let browser;
let db;

function record(name, status, detail = '') {
  results.push({ name, status, detail });
  console.log(`${status}: ${name}${detail ? ' — ' + detail : ''}`);
}

async function checkPage(context, name, route) {
  const page = await context.newPage();
  const errors = [];

  page.on('pageerror', error => errors.push(error.message));

  try {
    const response = await page.goto(BASE + route, {
      waitUntil: 'domcontentloaded',
      timeout: 30000
    });

    await page.waitForLoadState('networkidle', {
      timeout: 7000
    }).catch(() => {});

    const code = response?.status() || 0;
    const finalURL = page.url();
    const title = await page.title();

    const redirected =
      /\/login(?:\/|[?]|$)/.test(new URL(finalURL).pathname);

    const body = await page.locator('body').innerText().catch(() => '');

    const applicationError =
      /application error|internal server error|this page could not be found/i.test(body);

    const filename =
      name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.png';

    await page.screenshot({
      path: path.join(OUT, filename),
      fullPage: true
    });

    if (redirected) {
      record(name, 'FAIL', 'Redirected to login');
    } else if (code >= 400 || applicationError || errors.length) {
      record(name, 'FAIL',
        `HTTP ${code}, errors: ${errors.join(' | ').slice(0, 250)}`);
    } else {
      record(name, 'PASS', `HTTP ${code}, title: ${title}`);
    }
  } catch (error) {
    record(name, 'FAIL', error.message.slice(0, 250));
  } finally {
    await page.close();
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  const url = new URL(process.env.DATABASE_URL || '');

  if (
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    url.port !== '55432' ||
    url.pathname !== '/academic_twin_acceptance'
  ) {
    throw Error('REFUSING: Expected isolated scratch PostgreSQL');
  }

  db = new PrismaClient();

  const [identity] = await db.$queryRaw`
    SELECT current_database() AS name
  `;

  if (identity.name !== 'academic_twin_acceptance') {
    throw Error('Wrong database identity');
  }

  record('Scratch database identity', 'PASS');

  const server = await fetch(BASE, {
    redirect: 'manual',
    signal: AbortSignal.timeout(10000)
  });

  if (server.status >= 500) {
    throw Error('Next.js server is returning HTTP 500');
  }

  record('Next.js server reachable', 'PASS',
    `HTTP ${server.status}`);

  browser = await chromium.launch({ headless: true });

  if (!fs.existsSync(STATE)) {
    record('Student authentication', 'SKIP',
      'Missing /tmp/adt-student-state.json');
    return;
  }

  const context = await browser.newContext({
    storageState: STATE
  });

  await checkPage(
    context,
    'Student Dashboard',
    '/student/dashboard'
  );

  await checkPage(
    context,
    'Diagnostic Screen',
    '/student/diagnostic'
  );

  const student = await db.student.findUnique({
    where: { rollNumber: '24BCE1234' },
    select: {
      id: true,
      enrollments: {
        select: { courseId: true },
        take: 1
      }
    }
  });

  const courseId = student?.enrollments[0]?.courseId;

  if (courseId) {
    await checkPage(
      context,
      'Dynamic Syllabus',
      `/student/courses/${courseId}/syllabus`
    );

    await checkPage(
      context,
      'Learning Graph',
      `/student/courses/${courseId}/twin`
    );

    const node = await db.syllabusNode.findFirst({
      where: {
        version: { courseId }
      },
      select: { id: true }
    });

    if (node) {
      await checkPage(
        context,
        'Concept Details',
        `/student/courses/${courseId}/concepts/${node.id}`
      );

      await checkPage(
        context,
        'AI Tutor',
        `/student/tutor/${node.id}`
      );
    } else {
      record('Concept Details', 'SKIP', 'No syllabus nodes');
      record('AI Tutor', 'SKIP', 'No syllabus nodes');
    }

    const quiz = await db.quiz.findFirst({
      where: { courseId },
      select: { id: true }
    });

    if (quiz) {
      await checkPage(
        context,
        'Quiz Result',
        `/student/quizzes/${quiz.id}/result`
      );
    } else {
      record('Quiz Result', 'SKIP', 'No scratch quiz');
    }
  } else {
    record('Course-based pages', 'SKIP',
      'No enrolled course found');
  }

  await context.close();

  record('Diagnostic answer submission', 'NOT VERIFIED');
  record('Quiz mastery persistence', 'NOT VERIFIED');
  record('Live Groq tutor response', 'NOT VERIFIED');
  record('Faculty resource creation', 'NOT VERIFIED');
  record('PDF upload and parsing', 'NOT VERIFIED');
  record('Live FastAPI prediction', 'NOT VERIFIED');
}

async function finish() {
  if (browser) await browser.close();
  if (db) await db.$disconnect();

  fs.writeFileSync(
    path.join(OUT, 'report.json'),
    JSON.stringify(results, null, 2)
  );

  console.log('\n===== FINAL BROWSER VERIFICATION =====');

  for (const status of
    ['PASS', 'FAIL', 'SKIP', 'NOT VERIFIED']) {
    console.log(
      `${status}: ${results.filter(x => x.status === status).length}`
    );
  }

  console.log('Report:', path.join(OUT, 'report.json'));

  if (results.some(x => x.status === 'FAIL')) {
    process.exitCode = 1;
  }
}

main()
  .catch(error => {
    record('Verification execution', 'FAIL', error.message);
  })
  .finally(finish);
