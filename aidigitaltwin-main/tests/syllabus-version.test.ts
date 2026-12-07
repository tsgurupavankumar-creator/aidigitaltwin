/**
 * Scenario 8 — syllabus Version 1 → Version 2 against the REAL scratch database.
 *
 * 08    the versioning service: retained (incl. reordered / re-cased) concepts keep every student's
 *       mastery; removed and renamed concepts become ORPHANED; no StudentConceptState or LearningEvent
 *       is deleted; new concepts start with no invented state; and the carried-over history keeps
 *       counting after the upgrade (the next answer builds on it instead of resetting it).
 * 08-U  the same through the real POST /api/student/syllabus/upload route, uploading two PDFs.
 *       Only the external FastAPI parser is replaced, by a local HTTP stand-in returning a fixed parse.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PrismaClient } from '@prisma/client';
import { scratchConfig, scratchDb } from './helpers/scratch-db';
import { installRealSession } from './helpers/real-session';
import { answer, emptyCourse } from './helpers/learning-fixtures';

process.env.INTERNAL_SERVICE_SECRET ||= 'ci-only-internal-secret-value-with-at-least-32-characters';
const scratch = scratchConfig();
const skip = scratch.enabled ? false : scratch.reason;
const session = installRealSession();
/* eslint-disable @typescript-eslint/no-require-imports */
const { persistSyllabusVersion } = require('../src/lib/learning/syllabus-version') as typeof import('../src/lib/learning/syllabus-version');
const { projectLearningEvent } = require('../src/lib/learning/events') as typeof import('../src/lib/learning/events');
const uploadRoute = require('../src/app/api/student/syllabus/upload/route') as typeof import('../src/app/api/student/syllabus/upload/route');
/* eslint-enable @typescript-eslint/no-require-imports */

const stateOf = (db: PrismaClient, studentId: string, nodeId: string) => db.studentConceptState.findUnique({ where: { studentId_nodeId: { studentId, nodeId } } });
const nodeByTitle = async (db: PrismaClient, versionId: string, title: string) => db.syllabusNode.findFirstOrThrow({ where: { versionId, title } });
const comparable = (s: { mastery: number; confidence: number; status: string; evidenceCount: number; lastActivityAt: Date | null } | null) =>
  s && { mastery: s.mastery, confidence: s.confidence, status: s.status, evidenceCount: s.evidenceCount, lastActivityAt: s.lastActivityAt?.getTime() ?? null };

test('08 REAL DB: v2 preserves matched student mastery and ORPHANs removed nodes without deletion', { skip }, async () => {
  const db = await scratchDb();
  const course = await emptyCourse(db, 'syllabus-v2');
  const other = await db.student.findFirstOrThrow({ where: { id: { not: course.studentId } }, select: { id: true } });
  try {
    const v1Tree = [{ kind: 'UNIT' as const, title: 'Relational design', orderIndex: 0, children: [
      { kind: 'CHAPTER' as const, title: 'Keys', orderIndex: 0, children: [{ kind: 'TOPIC' as const, title: 'Primary keys', orderIndex: 0 }] },
      { kind: 'CHAPTER' as const, title: 'Joins', orderIndex: 1 },
      { kind: 'CHAPTER' as const, title: 'Legacy storage', orderIndex: 2 },
      { kind: 'CHAPTER' as const, title: 'Normal Forms', orderIndex: 3 },
    ] }];
    const v1 = await persistSyllabusVersion(db, { courseId: course.courseId, sourceDocHash: 'v1', nodes: v1Tree });
    const n1 = {
      keys: await nodeByTitle(db, v1.version.id, 'Keys'), pk: await nodeByTitle(db, v1.version.id, 'Primary keys'),
      joins: await nodeByTitle(db, v1.version.id, 'Joins'), legacy: await nodeByTitle(db, v1.version.id, 'Legacy storage'),
      nf: await nodeByTitle(db, v1.version.id, 'Normal Forms'),
    };

    // Learning progress built from REAL events (two students, different histories).
    const me = { studentId: course.studentId, courseId: course.courseId };
    for (const [d, correct] of [[5, true], [3, true], [1, false]] as const) await answer(db, projectLearningEvent, { ...me, nodeId: n1.keys.id, correct, daysAgo: d });
    for (const d of [4, 2]) await answer(db, projectLearningEvent, { ...me, nodeId: n1.pk.id, correct: true, daysAgo: d });
    await answer(db, projectLearningEvent, { ...me, nodeId: n1.joins.id, correct: false, daysAgo: 2 });
    await answer(db, projectLearningEvent, { ...me, nodeId: n1.legacy.id, correct: true, daysAgo: 3 });
    await answer(db, projectLearningEvent, { ...me, nodeId: n1.nf.id, correct: true, daysAgo: 1 });
    await answer(db, projectLearningEvent, { studentId: other.id, courseId: course.courseId, nodeId: n1.keys.id, correct: false, daysAgo: 2 });

    const v1States = await db.studentConceptState.findMany({ where: { nodeId: { in: Object.values(n1).map((n) => n.id) } } });
    const v1Events = await db.learningEvent.count({ where: { courseId: course.courseId } });
    const before = {
      keys: comparable(await stateOf(db, me.studentId, n1.keys.id)), pk: comparable(await stateOf(db, me.studentId, n1.pk.id)),
      joins: comparable(await stateOf(db, me.studentId, n1.joins.id)), otherKeys: comparable(await stateOf(db, other.id, n1.keys.id)),
    };
    assert.equal(before.keys!.evidenceCount, 3);

    // Version 2: 'Keys' retained but re-cased and moved; 'Joins' retained; 'Legacy storage' removed;
    // 'Normal Forms' renamed to 'Normalisation' (a different concept); 'Transactions' is new.
    const v2 = await persistSyllabusVersion(db, { courseId: course.courseId, sourceDocHash: 'v2', nodes: [{ kind: 'UNIT', title: 'Relational design', orderIndex: 0, children: [
      { kind: 'CHAPTER', title: 'Joins', orderIndex: 0 },
      { kind: 'CHAPTER', title: '  KEYS ', orderIndex: 1, children: [{ kind: 'TOPIC', title: 'Primary keys', orderIndex: 0 }] },
      { kind: 'CHAPTER', title: 'Normalisation', orderIndex: 2 },
      { kind: 'CHAPTER', title: 'Transactions', orderIndex: 3 },
    ] }] });
    assert.equal(v2.version.version, 2);
    const n2 = {
      keys: await nodeByTitle(db, v2.version.id, 'KEYS'), pk: await nodeByTitle(db, v2.version.id, 'Primary keys'),
      joins: await nodeByTitle(db, v2.version.id, 'Joins'), norm: await nodeByTitle(db, v2.version.id, 'Normalisation'),
      tx: await nodeByTitle(db, v2.version.id, 'Transactions'),
    };
    assert.equal(n2.keys.stableKey, n1.keys.stableKey, 'case/whitespace changes keep the same concept identity');

    // Lifecycle of the v1 nodes.
    const lifecycle = async (id: string) => (await db.syllabusNode.findUniqueOrThrow({ where: { id } })).lifecycle;
    assert.equal(await lifecycle(n1.keys.id), 'SUPERSEDED');
    assert.equal(await lifecycle(n1.pk.id), 'SUPERSEDED');
    assert.equal(await lifecycle(n1.joins.id), 'SUPERSEDED');
    assert.equal(await lifecycle(n1.legacy.id), 'ORPHANED', 'removed concept');
    assert.equal(await lifecycle(n1.nf.id), 'ORPHANED', 'renamed concept is a different concept');
    assert.ok((await db.syllabusVersion.findUniqueOrThrow({ where: { id: v1.version.id } })).supersededAt);
    for (const n of Object.values(n2)) assert.equal(n.lifecycle, 'ACTIVE');

    // Mastery preserved, field for field, for EVERY student — including the nested topic.
    assert.deepEqual(comparable(await stateOf(db, me.studentId, n2.keys.id)), before.keys);
    assert.deepEqual(comparable(await stateOf(db, me.studentId, n2.pk.id)), before.pk);
    assert.deepEqual(comparable(await stateOf(db, me.studentId, n2.joins.id)), before.joins);
    assert.deepEqual(comparable(await stateOf(db, other.id, n2.keys.id)), before.otherKeys);

    // Nothing deleted: every v1 state and every learning event still exists.
    assert.equal(await db.studentConceptState.count({ where: { id: { in: v1States.map((s) => s.id) } } }), v1States.length);
    assert.ok(await stateOf(db, me.studentId, n1.legacy.id), 'the orphaned concept keeps its historical state');
    assert.equal(await db.learningEvent.count({ where: { courseId: course.courseId } }), v1Events);

    // New and renamed concepts: no state copied or invented (shown as NOT_ASSESSED).
    assert.equal(await stateOf(db, me.studentId, n2.norm.id), null);
    assert.equal(await stateOf(db, me.studentId, n2.tx.id), null);

    // History keeps counting after the upgrade: the next answer builds on the 3 earlier ones.
    await answer(db, projectLearningEvent, { ...me, nodeId: n2.keys.id, correct: true });
    const continued = await stateOf(db, me.studentId, n2.keys.id);
    assert.equal(continued!.evidenceCount, 4, 'the 3 pre-upgrade answers + 1 new answer');
    // A first answer on a new concept starts from scratch.
    await answer(db, projectLearningEvent, { ...me, nodeId: n2.tx.id, correct: true });
    assert.equal((await stateOf(db, me.studentId, n2.tx.id))!.evidenceCount, 1);
  } finally {
    await course.cleanup();
    await db.$disconnect();
  }
});

/** A minimal, valid, unencrypted PDF carrying a marker the stand-in parser reads. */
const pdf = (marker: string) => Buffer.from(`%PDF-1.4\n% ${marker}\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');
const parses: Record<string, unknown> = {
  'SYLLABUS-V1': { modules: [{ name: 'Relational design', orderIndex: 0, topics: [
    { name: 'Keys', orderIndex: 0 }, { name: 'Joins', orderIndex: 1 }, { name: 'Legacy storage', orderIndex: 2 }, { name: 'Normal Forms', orderIndex: 3 },
  ] }] },
  'SYLLABUS-V2': { modules: [{ name: 'Relational design', orderIndex: 0, topics: [
    { name: 'Joins', orderIndex: 0 }, { name: 'Keys', orderIndex: 1 }, { name: 'Normalisation', orderIndex: 2 }, { name: 'Transactions', orderIndex: 3 },
  ] }] },
};

test('08-U REAL DB: uploading v1 then v2 through POST /api/student/syllabus/upload preserves mastery and ORPHANs removed concepts', { skip }, async () => {
  const db = await scratchDb();
  const course = await emptyCourse(db, 'upload-v2');
  const tokens: string[] = [];
  const parser = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      tokens.push(String(req.headers['x-internal-service-token'] ?? ''));
      const body = Buffer.concat(chunks).toString('latin1');
      const marker = Object.keys(parses).find((m) => body.includes(m));
      res.writeHead(marker && req.url === '/syllabus/parse' ? 200 : 422, { 'content-type': 'application/json' });
      res.end(JSON.stringify(marker ? { parsed: parses[marker] } : { degraded: true, error: 'unknown' }));
    });
  });
  await new Promise<void>((r) => parser.listen(0, '127.0.0.1', () => r()));
  const savedUrl = process.env.ML_SERVICE_URL;
  process.env.ML_SERVICE_URL = `http://127.0.0.1:${(parser.address() as AddressInfo).port}`;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextRequest } = require('next/server') as typeof import('next/server');
  const upload = (marker: string) => {
    const form = new FormData();
    form.append('file', new File([new Uint8Array(pdf(marker))], `${marker}.pdf`, { type: 'application/pdf' }));
    form.append('courseId', course.courseId);
    return uploadRoute.POST(new NextRequest('http://localhost/api/student/syllabus/upload', { method: 'POST', body: form }));
  };
  try {
    await session.signIn(db, course.studentUserId);
    const r1 = await upload('SYLLABUS-V1');
    assert.ok(r1, 'the route returned a response');
    assert.equal(r1.status, 201, JSON.stringify(await r1.clone().json()));
    const v1 = await db.syllabusVersion.findFirstOrThrow({ where: { courseId: course.courseId, version: 1 } });
    const keys1 = await nodeByTitle(db, v1.id, 'Keys');
    const legacy1 = await nodeByTitle(db, v1.id, 'Legacy storage');
    assert.equal(keys1.kind, 'CHAPTER');
    assert.ok(keys1.legacyTopicId, 'the v1 node links to the uploaded SyllabusTopic');

    const me = { studentId: course.studentId, courseId: course.courseId };
    for (const d of [4, 2]) await answer(db, projectLearningEvent, { ...me, nodeId: keys1.id, correct: true, daysAgo: d });
    await answer(db, projectLearningEvent, { ...me, nodeId: legacy1.id, correct: false, daysAgo: 1 });
    const keysBefore = comparable(await stateOf(db, me.studentId, keys1.id));
    const statesBefore = await db.studentConceptState.count({ where: { studentId: me.studentId, node: { versionId: v1.id } } });

    const r2 = await upload('SYLLABUS-V2');
    assert.ok(r2, 'the route returned a response');
    assert.equal(r2.status, 201, JSON.stringify(await r2.clone().json()));
    const v2 = await db.syllabusVersion.findFirstOrThrow({ where: { courseId: course.courseId, version: 2 } });
    const keys2 = await nodeByTitle(db, v2.id, 'Keys');
    assert.deepEqual(comparable(await stateOf(db, me.studentId, keys2.id)), keysBefore, 'mastery preserved through a real upload');
    assert.equal((await db.syllabusNode.findUniqueOrThrow({ where: { id: legacy1.id } })).lifecycle, 'ORPHANED');
    assert.equal((await db.syllabusNode.findUniqueOrThrow({ where: { id: keys1.id } })).lifecycle, 'SUPERSEDED');
    assert.equal(await db.studentConceptState.count({ where: { studentId: me.studentId, node: { versionId: v1.id } } }), statesBefore, 'no state deleted');
    assert.equal(await stateOf(db, me.studentId, (await nodeByTitle(db, v2.id, 'Transactions')).id), null, 'new concept: no invented state');
    // The route authenticated itself to the parser on both uploads.
    assert.deepEqual(tokens, [process.env.INTERNAL_SERVICE_SECRET, process.env.INTERNAL_SERVICE_SECRET]);
  } finally {
    process.env.ML_SERVICE_URL = savedUrl;
    parser.close();
    await session.cleanup(db);
    await course.cleanup();
    await db.$disconnect();
  }
});
