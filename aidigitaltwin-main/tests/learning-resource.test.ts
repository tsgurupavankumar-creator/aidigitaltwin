/**
 * Scenario 19 — faculty learning-resource CRUD → database → student Concept Detail, against the REAL
 * scratch database through the REAL route handlers with REAL faculty and student sessions
 * (helpers/real-session.ts only replaces Next's cookie jar).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@prisma/client';
import { scratchConfig, scratchDb } from './helpers/scratch-db';
import { installRealSession, jsonRequest } from './helpers/real-session';
import { emptyCourse } from './helpers/learning-fixtures';

const scratch = scratchConfig();
const skip = scratch.enabled ? false : scratch.reason;
const session = installRealSession();
/* eslint-disable @typescript-eslint/no-require-imports */
const resourcesRoute = require('../src/app/api/faculty/courses/[courseId]/twin/nodes/[nodeId]/resources/route') as typeof import('../src/app/api/faculty/courses/[courseId]/twin/nodes/[nodeId]/resources/route');
const resourceRoute = require('../src/app/api/faculty/courses/[courseId]/twin/nodes/[nodeId]/resources/[resourceId]/route') as typeof import('../src/app/api/faculty/courses/[courseId]/twin/nodes/[nodeId]/resources/[resourceId]/route');
const conceptRoute = require('../src/app/api/student/twin/concepts/[nodeId]/route') as typeof import('../src/app/api/student/twin/concepts/[nodeId]/route');
const { persistSyllabusVersion } = require('../src/lib/learning/syllabus-version') as typeof import('../src/lib/learning/syllabus-version');
/* eslint-enable @typescript-eslint/no-require-imports */

type ConceptBody = { node: { id: string; courseId: string; title: string }; state: { mastery: number | null; confidence: number | null; status: string; evidenceCount: number }; resources: Array<{ id: string; title: string; url: string | null }>; resourceState: 'available' | 'empty' };
const p = <T extends object>(v: T) => ({ params: Promise.resolve(v) });
const create = (courseId: string, nodeId: string, body: unknown) => resourcesRoute.POST(jsonRequest('/r', 'POST', body), p({ courseId, nodeId }));
const list = (courseId: string, nodeId: string) => resourcesRoute.GET(jsonRequest('/r', 'GET'), p({ courseId, nodeId }));
const patch = (courseId: string, nodeId: string, resourceId: string, body: unknown) => resourceRoute.PATCH(jsonRequest('/r', 'PATCH', body), p({ courseId, nodeId, resourceId }));
const remove = (courseId: string, nodeId: string, resourceId: string) => resourceRoute.DELETE(jsonRequest('/r', 'DELETE'), p({ courseId, nodeId, resourceId }));
const concept = (nodeId: string) => conceptRoute.GET(new Request('http://localhost/c'), p({ nodeId }));
const conceptBody = async (nodeId: string) => { const r = await concept(nodeId); assert.equal(r.status, 200); return (await r.json()) as ConceptBody; };
const node = (db: PrismaClient, versionId: string, title: string) => db.syllabusNode.findFirstOrThrow({ where: { versionId, title } });

test('19 REAL DB: faculty resource persistence, student concept association, safe URL, empty state', { skip }, async () => {
  const db = await scratchDb();
  const course = await emptyCourse(db, 'resources');
  try {
    const owner = await db.course.findUniqueOrThrow({ where: { id: course.courseId }, select: { faculty: { select: { userId: true } } } });
    const v1 = await persistSyllabusVersion(db, { courseId: course.courseId, sourceDocHash: 'res-v1', nodes: [
      { kind: 'CHAPTER', title: 'Keys', orderIndex: 0, metadata: { description: 'Candidate, primary and foreign keys.' } },
      { kind: 'CHAPTER', title: 'Joins', orderIndex: 1 },
    ] });
    const keys = await node(db, v1.version.id, 'Keys');
    const joins = await node(db, v1.version.id, 'Joins');

    // 1. Student, before any resource: explicit empty state and insufficient evidence (no invented mastery).
    await session.signIn(db, course.studentUserId);
    const empty = await conceptBody(keys.id);
    assert.equal(empty.resourceState, 'empty');
    assert.deepEqual(empty.resources, []);
    assert.equal(empty.node.courseId, course.courseId);
    assert.equal(empty.state.status, 'NOT_ASSESSED');
    assert.equal(empty.state.mastery, null);
    assert.equal(empty.state.confidence, null);

    // 2. Faculty creates a resource on 'Keys'.
    await session.signIn(db, owner.faculty!.userId);
    const created = await create(course.courseId, keys.id, { kind: 'EXAMPLE', title: '  Keys worked example ', url: 'https://example.org/keys?step=1#a' });
    assert.equal(created.status, 201);
    const { resource } = await created.json();
    assert.equal(resource.title, 'Keys worked example');
    assert.equal(resource.nodeId, keys.id);
    assert.equal(resource.safeUrl, true);
    assert.equal(await db.learningResourceRevision.count({ where: { resourceId: resource.id } }), 1);

    // 3. Unsafe or invalid input is refused at the API and nothing is stored.
    const before = await db.learningResource.count({ where: { nodeId: keys.id } });
    for (const url of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'https://user:pass@evil.example/', 'ftp://files.example/x', `https://example.org/${'a'.repeat(2100)}`, 'not a url']) {
      const r = await create(course.courseId, keys.id, { kind: 'VIDEO', title: 'Bad', url });
      assert.equal(r.status, 400, url.slice(0, 40));
      assert.equal((await r.json()).code, 'INVALID_URL');
    }
    assert.equal((await create(course.courseId, keys.id, { kind: 'SCRIPT', title: 'x' })).status, 400, 'unknown kind');
    assert.equal((await create(course.courseId, keys.id, { kind: 'NOTE', title: '   ' })).status, 400, 'empty title');
    assert.equal(await db.learningResource.count({ where: { nodeId: keys.id } }), before);
    // A node from another course cannot be targeted through this course.
    assert.equal((await create(course.courseId, 'nonexistent-node-id-000000', { kind: 'NOTE', title: 'x' })).status, 404);
    const listed = await (await list(course.courseId, keys.id)).json();
    assert.deepEqual(listed.resources.map((r: { id: string }) => r.id), [resource.id]);

    // 4. Student sees it on the RIGHT concept only.
    await session.signIn(db, course.studentUserId);
    const withRes = await conceptBody(keys.id);
    assert.equal(withRes.resourceState, 'available');
    assert.deepEqual(withRes.resources.map((r) => [r.id, r.url]), [[resource.id, 'https://example.org/keys?step=1#a']]);
    assert.equal((await conceptBody(joins.id)).resourceState, 'empty', 'not shown on another concept');

    // 5. Access control: another faculty member cannot add resources; a non-enrolled student cannot read.
    const otherFaculty = await db.faculty.findFirst({ where: { id: { not: (await db.course.findUniqueOrThrow({ where: { id: course.courseId } })).facultyId! } }, select: { userId: true } });
    if (otherFaculty) {
      await session.signIn(db, otherFaculty.userId);
      // requireOwnCourse answers 404 for someone else's course, so its existence is not revealed.
      assert.equal((await create(course.courseId, keys.id, { kind: 'NOTE', title: 'Intruder' })).status, 404);
      assert.equal((await list(course.courseId, keys.id)).status, 404);
      assert.equal(await db.learningResource.count({ where: { nodeId: keys.id, title: 'Intruder' } }), 0, 'nothing stored');
    }
    const outsider = await db.student.findFirstOrThrow({ where: { id: { not: course.studentId } }, select: { userId: true } });
    await session.signIn(db, outsider.userId);
    assert.equal((await concept(keys.id)).status, 404, 'not enrolled → not found');

    // 6. Edit (new revision) and unsafe edit refused.
    await session.signIn(db, owner.faculty!.userId);
    const edited = await patch(course.courseId, keys.id, resource.id, { title: 'Keys: worked example (v2)', url: 'https://example.org/keys-v2' });
    assert.equal(edited.status, 200);
    assert.equal((await patch(course.courseId, keys.id, resource.id, { url: 'javascript:alert(1)' })).status, 400);
    assert.equal(await db.learningResourceRevision.count({ where: { resourceId: resource.id } }), 2);
    await session.signIn(db, course.studentUserId);
    assert.deepEqual((await conceptBody(keys.id)).resources.map((r) => [r.title, r.url]), [['Keys: worked example (v2)', 'https://example.org/keys-v2']]);

    // 7. A syllabus v2 upload keeps the resource on the retained concept.
    const v2 = await persistSyllabusVersion(db, { courseId: course.courseId, sourceDocHash: 'res-v2', nodes: [
      { kind: 'CHAPTER', title: 'Joins', orderIndex: 0 }, { kind: 'CHAPTER', title: 'Keys', orderIndex: 1 },
    ] });
    const keys2 = await node(db, v2.version.id, 'Keys');
    assert.equal((await concept(keys.id)).status, 404, 'the superseded v1 node is no longer served');
    assert.deepEqual((await conceptBody(keys2.id)).resources.map((r) => r.id), [resource.id], 'resource carried to the v2 concept');

    // 8. Delete: the student no longer sees it; the row and its revision history are kept.
    await session.signIn(db, owner.faculty!.userId);
    assert.equal((await remove(course.courseId, keys2.id, resource.id)).status, 200);
    assert.equal((await remove(course.courseId, keys2.id, resource.id)).status, 404, 'already deleted');
    await session.signIn(db, course.studentUserId);
    const after = await conceptBody(keys2.id);
    assert.equal(after.resourceState, 'empty');
    const row = await db.learningResource.findUniqueOrThrow({ where: { id: resource.id } });
    assert.ok(row.supersededAt);
    assert.equal(await db.learningResourceRevision.count({ where: { resourceId: resource.id } }), 2);
  } finally {
    await session.cleanup(db);
    await course.cleanup();
    await db.$disconnect();
  }
});
