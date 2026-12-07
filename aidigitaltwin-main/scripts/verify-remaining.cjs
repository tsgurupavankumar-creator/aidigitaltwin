const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { PrismaClient, Prisma } = require('@prisma/client');

const db = new PrismaClient();
const courseId = 'cmxc5jvke000771v8lyg2z5q8';
const studentState = '/tmp/adt-student-state.json';
const facultyState = '/tmp/adt-faculty-state.json';
const pdf = path.join(process.env.HOME, 'Downloads', 'DBMS_Test_Syllabus.pdf');

async function main() {
  const [{ name }] = await db.$queryRaw`
    SELECT current_database() AS name
  `;

  if (name !== 'academic_twin_acceptance') {
    throw new Error('STOP: Not connected to scratch database');
  }

  console.log('\n===== 1. MASTERY PERSISTENCE =====');

  const student = await db.student.findUnique({
    where: { rollNumber: '24BCE1234' }
  });

  if (!student) {
    console.log('NOT VERIFIED: Scratch student missing');
  } else {
    const model = Prisma.dmmf.datamodel.models.find(
      m => m.name === 'StudentConceptState'
    );

    if (model) {
      const records = await db.studentConceptState.findMany({
        where: { studentId: student.id },
        take: 10
      });

      console.log('StudentConceptState rows:', records.length);
      console.log('Sample:', JSON.stringify(records.slice(0, 2), null, 2));
      console.log(
        'STATUS: Persisted states inspected; a before/after comparison is still needed to prove the latest quiz changed mastery.'
      );
    } else {
      console.log('NOT VERIFIED: StudentConceptState model not found');
    }
  }

  const browser = await chromium.launch({ headless: true });

  try {
    console.log('\n===== 2. FACULTY RESOURCES =====');

    if (!fs.existsSync(facultyState)) {
      console.log('NOT VERIFIED: Faculty session missing');
    } else {
      const faculty = await browser.newContext({
        storageState: facultyState,
        baseURL: 'http://localhost:3000'
      });

      const node = await db.syllabusNode.findFirst({
        where: { version: { courseId }, lifecycle: 'ACTIVE' },
        select: { id: true }
      });

      if (!node) {
        console.log('NOT VERIFIED: No active syllabus node');
      } else {
        const route =
          `/api/faculty/courses/${courseId}/twin/nodes/${node.id}/resources`;

        const existing = await faculty.request.get(route);

        console.log('Faculty resource GET:', existing.status());

        if (!existing.ok()) {
          console.log(
            'NOT VERIFIED: Faculty account may not own the scratch course.'
          );
          console.log((await existing.text()).slice(0, 500));
        } else {
          const kinds = Prisma.dmmf.datamodel.enums.find(
            e => e.name === 'LearningResourceKind'
          );

          const kind = kinds?.values?.[0]?.name;

          if (!kind) {
            console.log('NOT VERIFIED: No valid resource kind found');
          } else {
            const title = `Scratch E2E Resource ${Date.now()}`;

            // Refresh the CSRF cookie using the authenticated session.
            const csrfResponse = await faculty.request.get('/api/auth/csrf');

            if (!csrfResponse.ok()) {
              throw new Error(
                `CSRF initialization failed: HTTP ${csrfResponse.status()}`
              );
            }

            const csrfData = await csrfResponse.json();

            const cookies = await faculty.cookies();
            const csrfCookie = cookies.find(
              cookie => cookie.name === 'csrf_token'
            );

            const csrfToken =
              csrfCookie?.value || csrfData.csrfToken;

            if (!csrfToken) {
              throw new Error('CSRF token unavailable');
            }

            const response = await faculty.request.post(route, {
              headers: {
                'x-csrf-token': csrfToken
              },
              data: {
                kind,
                title,
                contentRef: 'Automated scratch verification resource',
                orderIndex: 0
              }
            });

            const body = await response.json().catch(() => ({}));

            console.log('Resource POST:', response.status());

            if (response.status() === 201 && body.resource?.id) {
              const verify = await faculty.request.get(route);
              const listing = await verify.json();

              const found = listing.resources?.some(
                r => r.id === body.resource.id
              );

              console.log(
                found
                  ? 'PASS: Resource created and retrieved'
                  : 'NOT VERIFIED: Resource not found in GET response'
              );
            } else {
              console.log('NOT VERIFIED:', JSON.stringify(body));
            }
          }
        }
      }

      await faculty.close();
    }

    console.log('\n===== 3. PDF UPLOAD WIZARD =====');

    if (!fs.existsSync(studentState)) {
      console.log('NOT VERIFIED: Student session missing');
    } else if (!fs.existsSync(pdf)) {
      console.log('NOT VERIFIED: PDF not found:', pdf);
    } else {
      const context = await browser.newContext({
        storageState: studentState,
        baseURL: 'http://localhost:3000'
      });

      const page = await context.newPage();

      await page.goto('/student/quizzes/new');

      const selector = page.getByLabel('Enrolled course');

      await selector.waitFor({ state: 'visible', timeout: 15000 });

      await selector.selectOption(courseId);

      await page.getByRole('button', {
        name: 'Next',
        exact: true
      }).click();

      const input = page.locator('#syllabus-pdf');

      await input.waitFor({ state: 'visible', timeout: 10000 });

      await input.setInputFiles(pdf);

      const responsePromise = page.waitForResponse(
        r => r.url().includes('/api/student/syllabus/upload') &&
          r.request().method() === 'POST',
        { timeout: 90000 }
      );

      await page.getByRole('button', {
        name: 'Upload syllabus'
      }).click();

      const response = await responsePromise;
      const body = await response.json().catch(() => ({}));

      console.log('PDF upload HTTP:', response.status());
      console.log('Syllabus ID:', body.syllabusId || 'none');
      console.log('Parsed content:', Boolean(body.parsed));
      console.log('Topic IDs:', Object.keys(body.topicIds || {}).length);

      console.log(
        response.ok() &&
        body.syllabusId &&
        body.parsed &&
        Object.keys(body.topicIds || {}).length > 0
          ? 'PASS: PDF uploaded and parsed with persisted syllabus ID'
          : 'NOT VERIFIED: PDF upload did not satisfy all checks'
      );

      await context.close();
    }
  } finally {
    await browser.close();
  }
}

main()
  .catch(err => {
    console.error('ERROR:', err.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
