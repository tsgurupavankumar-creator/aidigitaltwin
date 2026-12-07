import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';

type Session = { role: 'faculty' | 'student'; facultyId?: string; studentId?: string } | null;
const session: { current: Session } = { current: null };
const enrollment = { current: null as { id: string } | null };

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [], path: '' } as unknown as NodeJS.Module;
}

stub('../src/lib/api-auth', {
  requireRole: async (role: string) => {
    if (!session.current || session.current.role !== role) return { error: new Response('Forbidden', { status: 403 }) };
    return { user: { faculty: session.current.facultyId ? { id: session.current.facultyId } : null } };
  },
});
stub('../src/lib/prisma', {
  prisma: {
    enrollment: { findFirst: async () => enrollment.current },
  },
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const graphRoute = require('../src/app/api/faculty/students/[id]/twin/graph/route');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const syllabusRoute = require('../src/app/api/faculty/students/[id]/twin/syllabus/route');

test('09 faculty twin endpoint returns 403 when student is outside faculty-owned enrollment', async () => {
  session.current = { role: 'faculty', facultyId: 'faculty-a' };
  enrollment.current = null;
  const response = await graphRoute.GET(
    new NextRequest('http://localhost/api/faculty/students/student-b/twin/graph?courseId=course-a'),
    { params: Promise.resolve({ id: 'student-b' }) },
  );
  assert.equal(response.status, 403);
});

test('09 faculty twin endpoint rejects non-faculty roles with 403', async () => {
  session.current = { role: 'student', studentId: 'student-a' };
  const response = await graphRoute.GET(
    new NextRequest('http://localhost/api/faculty/students/student-b/twin/graph?courseId=course-a'),
    { params: Promise.resolve({ id: 'student-b' }) },
  );
  assert.equal(response.status, 403);
});

test('09 faculty syllabus endpoint returns 403 when student is outside faculty-owned enrollment', async () => {
  session.current = { role: 'faculty', facultyId: 'faculty-a' };
  enrollment.current = null;
  const response = await syllabusRoute.GET(
    new NextRequest('http://localhost/api/faculty/students/student-b/twin/syllabus?courseId=course-a'),
    { params: Promise.resolve({ id: 'student-b' }) },
  );
  assert.equal(response.status, 403);
});

test('09 faculty syllabus endpoint rejects non-faculty roles with 403', async () => {
  session.current = { role: 'student', studentId: 'student-a' };
  const response = await syllabusRoute.GET(
    new NextRequest('http://localhost/api/faculty/students/student-b/twin/syllabus?courseId=course-a'),
    { params: Promise.resolve({ id: 'student-b' }) },
  );
  assert.equal(response.status, 403);
});
