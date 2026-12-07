import test from 'node:test';
import assert from 'node:assert/strict';
import { scratchConfig, scratchDb } from './helpers/scratch-db';

// A4 over real HTTP against a running server (`npm run build && npm start`) backed by the
// scratch database. The test signs in through the real login routes, collects the session and
// CSRF cookies, and sends the CSRF header on every mutation — nothing is stubbed.
//
// Required environment (all values come from the local demo seed, never production):
//   TRACK_A_BASE_URL            e.g. http://127.0.0.1:3000
//   TRACK_A_FACULTY_ID          e.g. FAC001        TRACK_A_FACULTY_PASSWORD
//   TRACK_A_STUDENT_ROLL        e.g. 24BCE2032     TRACK_A_STUDENT_DOB (YYYY-MM-DD)   TRACK_A_STUDENT_PASSWORD
const config = scratchConfig();
const base = process.env.TRACK_A_BASE_URL;
const faculty = { facultyId: process.env.TRACK_A_FACULTY_ID, password: process.env.TRACK_A_FACULTY_PASSWORD };
const student = { rollNumber: process.env.TRACK_A_STUDENT_ROLL, dob: process.env.TRACK_A_STUDENT_DOB, password: process.env.TRACK_A_STUDENT_PASSWORD };
const missing = !base || !faculty.facultyId || !faculty.password || !student.rollNumber || !student.dob || !student.password;
const skipReason = !config.enabled
  ? config.reason
  : missing
    ? 'Requires a running scratch-backed server: set TRACK_A_BASE_URL, TRACK_A_FACULTY_ID/PASSWORD and TRACK_A_STUDENT_ROLL/DOB/PASSWORD'
    : false;

class Jar {
  private readonly values = new Map<string, string>();
  absorb(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const index = pair.indexOf('=');
      this.values.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
  }
  get(name: string) { return this.values.get(name); }
  header() { return [...this.values].map(([k, v]) => `${k}=${v}`).join('; '); }
}

async function signIn(path: string, body: object) {
  const jar = new Jar();
  const csrf = await fetch(`${base}/api/auth/csrf`);
  jar.absorb(csrf);
  const login = await fetch(`${base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: jar.header() }, body: JSON.stringify(body), redirect: 'manual',
  });
  assert.equal(login.status, 200, `login ${path} failed: ${await login.text()}`);
  jar.absorb(login);
  const token = jar.get('csrf_token');
  assert.ok(token, 'server must issue a csrf_token cookie');
  return {
    cookie: () => jar.header(),
    get: (url: string) => fetch(`${base}${url}`, { headers: { Cookie: jar.header() } }),
    post: (url: string, payload: object) => fetch(`${base}${url}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: jar.header(), 'x-csrf-token': token }, body: JSON.stringify(payload),
    }),
    delete: (url: string) => fetch(`${base}${url}`, { method: 'DELETE', headers: { Cookie: jar.header(), 'x-csrf-token': token } }),
  };
}

test('19 HTTP: faculty POST persists a learning resource, student concept detail shows it, unsafe URL rejected, CSRF enforced', { skip: skipReason }, async () => {
  const db = await scratchDb();
  let resourceId: string | null = null;
  try {
    const owner = await db.faculty.findFirst({ where: { facultyId: faculty.facultyId! }, select: { id: true } });
    const learner = await db.student.findFirst({ where: { rollNumber: student.rollNumber! }, select: { id: true } });
    assert.ok(owner && learner, 'seeded faculty and student must exist');
    const enrollment = await db.enrollment.findFirst({ where: { studentId: learner.id, course: { facultyId: owner.id } }, select: { courseId: true } });
    assert.ok(enrollment, 'the student must be enrolled in a course the faculty owns');
    const courseId = enrollment.courseId;
    const node = await db.syllabusNode.findFirst({ where: { version: { courseId }, lifecycle: 'ACTIVE', kind: 'TOPIC' }, orderBy: { version: { version: 'desc' } } });
    assert.ok(node, 'scratch seed must have an active syllabus topic');

    const fac = await signIn('/api/auth/login/faculty', faculty);
    const stu = await signIn('/api/auth/login/student', student);
    const endpoint = `/api/faculty/courses/${courseId}/twin/nodes/${node.id}/resources`;

    // CSRF: the same authenticated POST without the header is refused by the middleware.
    const noCsrf = await fetch(`${base}${endpoint}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: fac.cookie() }, body: '{}',
    });
    assert.equal(noCsrf.status, 403);

    const post = await fac.post(endpoint, { kind: 'EXAMPLE', title: 'Track A HTTP example', url: 'https://example.org/learning' });
    assert.equal(post.status, 201, await post.clone().text());
    resourceId = ((await post.json()) as { resource: { id: string } }).resource.id;
    assert.equal(await db.learningResource.count({ where: { id: resourceId } }), 1, 'resource row must be persisted');

    const detail = await stu.get(`/api/student/twin/concepts/${node.id}`);
    assert.equal(detail.status, 200);
    const payload = (await detail.json()) as { resources: Array<{ id: string; url: string | null }> };
    assert.ok(payload.resources.some((r) => r.id === resourceId && r.url === 'https://example.org/learning'), 'student must see the new resource');

    const unsafe = await fac.post(endpoint, { kind: 'VIDEO', title: 'Bad', url: 'javascript:alert(1)' });
    assert.equal(unsafe.status, 400);
    assert.equal(await db.learningResource.count({ where: { nodeId: node.id, title: 'Bad' } }), 0, 'rejected resource must not be stored');

    const forbidden = await stu.post(endpoint, { kind: 'EXAMPLE', title: 'Student cannot write', url: 'https://example.org' });
    assert.ok(forbidden.status === 401 || forbidden.status === 403, `student write must be refused, got ${forbidden.status}`);
  } finally {
    if (resourceId) await db.learningResource.deleteMany({ where: { id: resourceId } });
    await db.$disconnect();
  }
});
