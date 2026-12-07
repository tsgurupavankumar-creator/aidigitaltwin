/**
 * Scenario 20 (event drain, retry, dead-letter, Alert) and A7 (bounded inline drain from a twin route)
 * against the REAL scratch database. Nothing is mocked except Next's cookie jar for route calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@prisma/client';
import { scratchConfig, scratchDb } from './helpers/scratch-db';
import { installRealSession, jsonRequest } from './helpers/real-session';
import { buildCourse } from './helpers/learning-fixtures';

process.env.EVENT_MAX_REPLAY = '5';   // read by learningConfig at import time
process.env.INTERNAL_SERVICE_SECRET ||= 'ci-only-internal-secret-value-with-at-least-32-characters';
const scratch = scratchConfig();
const skip = scratch.enabled ? false : scratch.reason;
const session = installRealSession();
/* eslint-disable @typescript-eslint/no-require-imports */
const { drainLearningEvents, INLINE_DRAIN_LIMIT } = require('../src/lib/learning/event-drain') as typeof import('../src/lib/learning/event-drain');
const { eventRetryDelayMs } = require('../src/lib/learning/event-retry') as typeof import('../src/lib/learning/event-retry');
const { learningConfig } = require('../src/lib/learning/config') as typeof import('../src/lib/learning/config');
const syllabusRoute = require('../src/app/api/student/twin/syllabus/route') as typeof import('../src/app/api/student/twin/syllabus/route');
const internalDrain = require('../src/app/api/internal/events/drain/route') as typeof import('../src/app/api/internal/events/drain/route');
/* eslint-enable @typescript-eslint/no-require-imports */

/** A genuinely failing event: ANSWER_EVAL whose attempts are not an array makes projection throw. */
const failingEvent = (db: PrismaClient, studentId: string, courseId: string, nodeId: string) => db.learningEvent.create({ data: {
  studentId, courseId, nodeId, type: 'ANSWER_EVAL', occurredAt: new Date(),
  idempotencyKey: `failing:${crypto.randomUUID()}`, payload: { attempts: { invalid: 'expected array' } },
} });
const alertsFor = (db: PrismaClient, eventId: string) => db.alert.findMany({ where: { type: 'SYSTEM', message: { contains: eventId } } });
async function callInternal(token: string | null) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextRequest } = require('next/server') as typeof import('next/server');
  const headers = new Headers({ 'content-type': 'application/json' });
  if (token) headers.set('x-internal-service-token', token);
  return internalDrain.POST(new NextRequest('http://localhost/api/internal/events/drain', { method: 'POST', headers, body: '{}' }));
}
const pendingCount = (db: PrismaClient) => db.learningEvent.count({ where: { processedAt: null, deadLetteredAt: null, OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: new Date() } }] } });
const getSyllabus = (courseId: string) => syllabusRoute.GET(jsonRequest(`/api/student/twin/syllabus?courseId=${courseId}`, 'GET'));

test('20 REAL DB: five failed drains dead-letter event, create exactly one Alert, sixth is no-op', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'drain' }], 'drain');
  try {
    assert.equal(learningConfig.eventMaxReplay, 5, 'EVENT_MAX_REPLAY=5 is honoured');
    const event = await failingEvent(db, fx.studentId, fx.courseId, fx.nodes.drain);
    let t = new Date();
    for (let i = 1; i <= 5; i++) {
      // No `maximum` argument: the limit comes from EVENT_MAX_REPLAY.
      const result = await drainLearningEvents({ eventId: event.id, now: t });
      assert.deepEqual(result, { processed: 0, failed: 1, deadLettered: i === 5 ? 1 : 0 }, `drain ${i}`);
      const after = await db.learningEvent.findUniqueOrThrow({ where: { id: event.id } });
      assert.equal(after.replayCount, i);
      assert.ok(after.lastError && after.lastError.length > 0, 'the failure reason is recorded');
      assert.equal(after.processedAt, null, 'a failed projection never marks the event processed');
      if (i < 5) {
        assert.equal(after.deadLetteredAt, null);
        assert.equal(after.nextRetryAt!.getTime() - t.getTime(), eventRetryDelayMs(i), `exponential backoff after failure ${i}`);
        // Draining again before the retry time does nothing and does not count as a replay.
        assert.deepEqual(await drainLearningEvents({ eventId: event.id, now: new Date(after.nextRetryAt!.getTime() - 1) }), { processed: 0, failed: 0, deadLettered: 0 });
        assert.equal((await db.learningEvent.findUniqueOrThrow({ where: { id: event.id } })).replayCount, i);
        t = after.nextRetryAt!;
      } else {
        assert.equal(after.deadLetteredAt!.getTime(), t.getTime(), 'dead-lettered on the fifth failed drain');
        assert.equal(after.nextRetryAt, null);
      }
    }
    const alerts = await alertsFor(db, event.id);
    assert.equal(alerts.length, 1, 'exactly one operations Alert');
    assert.equal(alerts[0].severity, 'CRITICAL');
    assert.equal(alerts[0].studentId, fx.studentId);

    // Sixth drain (event-specific, and the general queue, and the internal batch endpoint): all no-ops for this event.
    const far = new Date(Date.now() + 365 * 86_400_000);
    assert.deepEqual(await drainLearningEvents({ eventId: event.id, now: far }), { processed: 0, failed: 0, deadLettered: 0 });
    await drainLearningEvents({ limit: 25, now: far });
    assert.equal((await callInternal(process.env.INTERNAL_SERVICE_SECRET!)).status, 200);
    const final = await db.learningEvent.findUniqueOrThrow({ where: { id: event.id } });
    assert.equal(final.replayCount, 5);
    assert.equal(final.processedAt, null);
    assert.equal((await alertsFor(db, event.id)).length, 1, 'no duplicate Alert');
  } finally {
    await db.alert.deleteMany({ where: { type: 'SYSTEM', studentId: fx.studentId, message: { contains: 'Learning event' } } });
    await fx.cleanup();
    await db.$disconnect();
  }
});

test('20b REAL DB: concurrent drainers (inline + internal endpoint) on the last retry count once and raise ONE Alert', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'race' }], 'drain-race');
  try {
    const event = await failingEvent(db, fx.studentId, fx.courseId, fx.nodes.race);
    // Four failures already recorded; the next one exhausts the replay budget.
    await db.learningEvent.update({ where: { id: event.id }, data: { replayCount: 4, lastError: 'earlier failures', nextRetryAt: null } });
    const results = await Promise.all([
      drainLearningEvents({ eventId: event.id }),
      drainLearningEvents({ eventId: event.id }),
      drainLearningEvents({ eventId: event.id }),
      callInternal(process.env.INTERNAL_SERVICE_SECRET!),
    ]);
    assert.equal((results[3] as Response).status, 200);
    const after = await db.learningEvent.findUniqueOrThrow({ where: { id: event.id } });
    assert.equal(after.replayCount, 5, 'the failure is counted exactly once');
    assert.ok(after.deadLetteredAt);
    assert.equal((await alertsFor(db, event.id)).length, 1, 'exactly one Alert despite four concurrent drainers');
  } finally {
    await db.alert.deleteMany({ where: { type: 'SYSTEM', studentId: fx.studentId, message: { contains: 'Learning event' } } });
    await fx.cleanup();
    await db.$disconnect();
  }
});

test('20c REAL DB: the internal drain endpoint refuses requests without the service token', { skip }, async () => {
  assert.equal((await callInternal(null)).status, 401);
  assert.equal((await callInternal('wrong-token-wrong-token-wrong-token-xx')).status, 401);
});

test('A7 REAL DB: a TOPIC_OPEN event is projected at most once across repeated bounded drains', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'idem' }], 'idempotent');
  try {
    const event = await db.learningEvent.create({ data: { studentId: fx.studentId, courseId: fx.courseId, nodeId: fx.nodes.idem, type: 'TOPIC_OPEN', idempotencyKey: `idempotent:${crypto.randomUUID()}`, payload: {}, occurredAt: new Date() } });
    const first = await drainLearningEvents({ eventId: event.id });
    const second = await drainLearningEvents({ eventId: event.id });
    assert.equal(first.processed, 1);
    assert.deepEqual(second, { processed: 0, failed: 0, deadLettered: 0 });
    const saved = await db.studentConceptState.findMany({ where: { studentId: fx.studentId, nodeId: fx.nodes.idem } });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].evidenceCount, 0, 'opening a topic is not evidence of mastery');
    assert.equal(saved[0].mastery, 0);
    assert.equal(saved[0].status, 'IN_PROGRESS');
  } finally {
    await fx.cleanup();
    await db.$disconnect();
  }
});

test('A7 REAL DB: each GET /api/student/twin/syllabus projects at most ONE pending event, the caller\'s own first', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'n1' }, { key: 'n2' }, { key: 'n3' }], 'inline-drain');
  const other = await db.student.findFirstOrThrow({ where: { id: { not: fx.studentId } }, select: { id: true } });
  try {
    assert.equal(INLINE_DRAIN_LIMIT, 1);
    assert.equal(await pendingCount(db), 0, 'precondition: no leftover pending events in the scratch database');
    const base = Date.now() - 60_000;
    // The other student's event is the OLDEST in the queue.
    const othersEvent = await db.learningEvent.create({ data: { studentId: other.id, courseId: fx.courseId, nodeId: fx.nodes.n1, type: 'TOPIC_OPEN', idempotencyKey: `inline-other:${crypto.randomUUID()}`, payload: {}, occurredAt: new Date(base) } });
    const mine: Array<{ id: string }> = [];
    for (const [i, key] of ['n1', 'n2', 'n3'].entries()) {
      mine.push(await db.learningEvent.create({ data: { studentId: fx.studentId, courseId: fx.courseId, nodeId: fx.nodes[key], type: 'TOPIC_OPEN', idempotencyKey: `inline-mine:${crypto.randomUUID()}`, payload: {}, occurredAt: new Date(base + (i + 1) * 1000) } }));
    }
    await session.signIn(db, fx.studentUserId);
    const processed = async () => (await db.learningEvent.findMany({ where: { id: { in: [othersEvent.id, ...mine.map((e) => e.id)] }, processedAt: { not: null } }, select: { id: true } })).map((e) => e.id).sort();

    for (let request = 1; request <= 3; request++) {
      const res = await getSyllabus(fx.courseId);
      assert.equal(res.status, 200);
      assert.deepEqual(await processed(), mine.slice(0, request).map((e) => e.id).sort(), `request ${request} projects exactly one more of the caller's own events`);
    }
    // The caller has nothing left: the fourth request helps the shared queue (one event).
    assert.equal((await getSyllabus(fx.courseId)).status, 200);
    assert.deepEqual(await processed(), [othersEvent.id, ...mine.map((e) => e.id)].sort());
    // Nothing pending: a fifth request changes nothing.
    assert.equal((await getSyllabus(fx.courseId)).status, 200);
    const states = await db.studentConceptState.findMany({ where: { studentId: fx.studentId, nodeId: { in: Object.values(fx.nodes) } } });
    assert.equal(states.length, 3, 'exactly one state per concept');
    assert.ok(states.every((s) => s.status === 'IN_PROGRESS' && s.evidenceCount === 0));
    // The response reflects the projected state.
    const body = await (await getSyllabus(fx.courseId)).json();
    assert.ok(body.nodes.every((n: { state: { status: string } | null }) => n.state?.status === 'IN_PROGRESS'));
  } finally {
    await session.cleanup(db);
    await fx.cleanup();
    await db.$disconnect();
  }
});

test('A7 REAL DB: concurrent requests never project the same event twice', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'c1' }, { key: 'c2' }, { key: 'c3' }], 'inline-concurrent');
  try {
    assert.equal(await pendingCount(db), 0, 'precondition: no leftover pending events');
    const events: Array<{ id: string }> = [];
    for (const key of ['c1', 'c2', 'c3']) {
      events.push(await db.learningEvent.create({ data: { studentId: fx.studentId, courseId: fx.courseId, nodeId: fx.nodes[key], type: 'ANSWER_EVAL', idempotencyKey: `concurrent:${crypto.randomUUID()}`, payload: { attempts: [{ correct: true, difficulty: 3 }] }, occurredAt: new Date() } }));
    }
    await session.signIn(db, fx.studentUserId);
    const responses = await Promise.all(Array.from({ length: 6 }, () => getSyllabus(fx.courseId)));
    assert.ok(responses.every((r) => r.status === 200));
    // Concurrent requests may all pick the same oldest event: exactly one projects it, the rest see it
    // already claimed. Guarantees: nothing fails, nothing is counted twice, no request projects >1 event.
    const saved = await db.learningEvent.findMany({ where: { id: { in: events.map((e) => e.id) } } });
    assert.ok(saved.every((e) => e.replayCount === 0 && !e.deadLetteredAt), 'no concurrency failure');
    const projectedNow = saved.filter((e) => e.processedAt).length;
    assert.ok(projectedNow >= 1 && projectedNow <= 3);
    const mid = await db.studentConceptState.findMany({ where: { studentId: fx.studentId, nodeId: { in: Object.values(fx.nodes) } } });
    assert.equal(mid.length, projectedNow, 'a state exists only for projected events');
    assert.ok(mid.every((st) => st.evidenceCount === 1), 'no duplicate mastery update');
    // Later requests finish the rest, one per request.
    for (let i = 0; i < 3 - projectedNow; i++) assert.equal((await getSyllabus(fx.courseId)).status, 200);
    const done = await db.learningEvent.findMany({ where: { id: { in: events.map((e) => e.id) } } });
    assert.ok(done.every((e) => e.processedAt && e.replayCount === 0));
    const states = await db.studentConceptState.findMany({ where: { studentId: fx.studentId, nodeId: { in: Object.values(fx.nodes) } } });
    assert.equal(states.length, 3);
    assert.ok(states.every((st) => st.evidenceCount === 1), 'each answer counted exactly once');
  } finally {
    await session.cleanup(db);
    await fx.cleanup();
    await db.$disconnect();
  }
});

test('A7 REAL DB: a failing event never breaks the read and is retried only after its backoff', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'f1' }], 'inline-failure');
  try {
    assert.equal(await pendingCount(db), 0, 'precondition: no leftover pending events');
    const event = await failingEvent(db, fx.studentId, fx.courseId, fx.nodes.f1);
    await session.signIn(db, fx.studentUserId);
    assert.equal((await getSyllabus(fx.courseId)).status, 200, 'the read succeeds even though projection failed');
    assert.equal((await db.learningEvent.findUniqueOrThrow({ where: { id: event.id } })).replayCount, 1);
    assert.equal((await getSyllabus(fx.courseId)).status, 200);
    assert.equal((await db.learningEvent.findUniqueOrThrow({ where: { id: event.id } })).replayCount, 1, 'no retry before nextRetryAt');
    assert.equal(await db.studentConceptState.count({ where: { studentId: fx.studentId, nodeId: fx.nodes.f1 } }), 0, 'a failed event writes no state');
  } finally {
    await session.cleanup(db);
    await fx.cleanup();
    await db.$disconnect();
  }
});
