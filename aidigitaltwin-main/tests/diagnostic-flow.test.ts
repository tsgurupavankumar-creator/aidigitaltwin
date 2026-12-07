/**
 * Scenarios 12 & 13 — diagnostic flows against the REAL scratch database.
 *
 * The real route handlers run with real authentication (see helpers/real-session.ts: only Next's
 * cookie jar is replaced). Start → submit → event projection → StudentConceptState are all real.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { scratchConfig, scratchDb } from './helpers/scratch-db';
import { installRealSession, jsonRequest } from './helpers/real-session';
import { buildCourse } from './helpers/learning-fixtures';

const scratch = scratchConfig();
const skip = scratch.enabled ? false : scratch.reason;
const session = installRealSession();
// eslint-disable-next-line @typescript-eslint/no-require-imports
const startRoute = require('../src/app/api/student/diagnostic/start/route') as typeof import('../src/app/api/student/diagnostic/start/route');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const submitRoute = require('../src/app/api/student/diagnostic/submit/route') as typeof import('../src/app/api/student/diagnostic/submit/route');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { projectLearningEvent } = require('../src/lib/learning/events') as typeof import('../src/lib/learning/events');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { learningConfig } = require('../src/lib/learning/config') as typeof import('../src/lib/learning/config');

const DAY = 86_400_000;
const start = (courseId: string) => startRoute.POST(jsonRequest('/api/student/diagnostic/start', 'POST', { courseId }));
const submit = (assessmentId: string, answers: Array<{ questionId: string; answer: string }>) =>
  submitRoute.POST(jsonRequest('/api/student/diagnostic/submit', 'POST', { assessmentId, answers }));

test('12 REAL DB: COLD_START — a new student starts and submits; answered concepts get evidence, untouched stay NOT_ASSESSED', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'keys' }, { key: 'joins' }, { key: 'indexing', withQuestion: false }], 'cold-start');
  try {
    await session.signIn(db, fx.studentUserId);

    // 1. Start: a course with no learning events is a cold start covering every topic.
    const startRes = await start(fx.courseId);
    assert.equal(startRes.status, 200);
    const started = await startRes.json();
    assert.equal(started.assessment.kind, 'COLD_START');
    assert.deepEqual([...started.nodeIds].sort(), Object.values(fx.nodes).sort());
    // Every target is returned with its concept name, so the screen never needs to show an id.
    assert.deepEqual(started.targets.map((t: { id: string }) => t.id), started.nodeIds);
    assert.ok(started.targets.every((t: { id: string; title: string }) => t.title.length > 0 && t.title !== t.id));
    // Only topics with a genuine mapped bank question are asked; nothing is invented for 'indexing'.
    assert.deepEqual(started.questions.map((q: { nodeId: string }) => q.nodeId).sort(), [fx.nodes.keys, fx.nodes.joins].sort());
    assert.equal(started.insufficientEvidence, false);
    const baseline = await db.studentConceptState.findMany({ where: { studentId: fx.studentId, nodeId: { in: Object.values(fx.nodes) } } });
    assert.equal(baseline.length, 3, 'cold start records an explicit NOT_ASSESSED baseline for every covered concept');
    assert.ok(baseline.every((s) => s.status === 'NOT_ASSESSED' && s.evidenceCount === 0 && s.mastery === 0 && s.confidence === 0));

    // 2. Submit: 'keys' correct, 'joins' wrong.
    const submitRes = await submit(started.assessment.id, [
      { questionId: fx.questions.keys.id, answer: `  ${fx.questions.keys.correctAnswer.toUpperCase()} ` },
      { questionId: fx.questions.joins.id, answer: 'definitely wrong' },
    ]);
    assert.equal(submitRes.status, 200);
    assert.deepEqual(await submitRes.json(), { assessmentId: started.assessment.id, evaluated: 2, projected: 2, pendingProjection: 0, untouchedConceptsRemainUnassessed: true });

    // 3. The database: answered concepts carry one piece of evidence each; the right answer scores higher.
    const after = Object.fromEntries((await db.studentConceptState.findMany({ where: { studentId: fx.studentId, nodeId: { in: Object.values(fx.nodes) } } })).map((s) => [s.nodeId, s]));
    assert.equal(after[fx.nodes.keys].evidenceCount, 1);
    assert.equal(after[fx.nodes.joins].evidenceCount, 1);
    assert.notEqual(after[fx.nodes.keys].status, 'NOT_ASSESSED');
    assert.notEqual(after[fx.nodes.joins].status, 'NOT_ASSESSED');
    assert.ok(after[fx.nodes.keys].mastery > after[fx.nodes.joins].mastery, 'a correct answer must yield higher mastery than a wrong one');
    assert.ok(after[fx.nodes.keys].lastActivityAt && after[fx.nodes.joins].lastActivityAt);
    // Untouched concept: no evidence was invented.
    const untouched = after[fx.nodes.indexing];
    assert.equal(untouched.status, 'NOT_ASSESSED');
    assert.equal(untouched.evidenceCount, 0);
    assert.equal(untouched.mastery, 0);
    assert.equal(untouched.lastActivityAt, null);
    const answerEvents = await db.learningEvent.findMany({ where: { studentId: fx.studentId, courseId: fx.courseId, type: 'ANSWER_EVAL' } });
    assert.equal(answerEvents.length, 2);
    assert.ok(answerEvents.every((e) => e.processedAt && !e.deadLetteredAt));

    // 4. Single use: a second submission is refused and changes nothing.
    const again = await submit(started.assessment.id, [{ questionId: fx.questions.keys.id, answer: fx.questions.keys.correctAnswer }]);
    assert.equal(again.status, 409);
    assert.equal(await db.learningEvent.count({ where: { studentId: fx.studentId, courseId: fx.courseId, type: 'ANSWER_EVAL' } }), 2);
  } finally {
    await session.cleanup(db);
    await fx.cleanup();
    await db.$disconnect();
  }
});

test('13 REAL DB: STALE_REFRESH — only stale concepts are re-asked, and answers update only those', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'fresh' }, { key: 'stale' }, { key: 'untouched' }], 'stale-refresh');
  try {
    // History built from REAL learning events, projected the normal way:
    // 'fresh' practised on each of the last 6 days (confidence needs evidence spread over several days:
    // mastery.ts counts at most one effective piece of evidence per day), 'stale' studied 60 days ago,
    // 'untouched' never.
    const now = Date.now();
    const history = [
      ...Array.from({ length: 6 }, (_, i) => ({ node: 'fresh', at: new Date(now - i * DAY - 60_000), correct: true })),
      ...Array.from({ length: 4 }, (_, i) => ({ node: 'stale', at: new Date(now - 60 * DAY - i * 60_000), correct: i % 2 === 0 })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());
    for (const [i, h] of history.entries()) {
      const ev = await db.learningEvent.create({ data: {
        studentId: fx.studentId, courseId: fx.courseId, nodeId: fx.nodes[h.node], type: 'ANSWER_EVAL', occurredAt: h.at,
        idempotencyKey: `stale-history:${fx.courseId}:${i}`, payload: { attempts: [{ correct: h.correct, difficulty: 3 }] },
      } });
      await projectLearningEvent(ev.id);
    }
    const before = Object.fromEntries((await db.studentConceptState.findMany({ where: { studentId: fx.studentId, nodeId: { in: Object.values(fx.nodes) } } })).map((s) => [s.nodeId, s]));
    // Preconditions that make this a genuine fresh-vs-stale case (checked, not assumed).
    assert.ok(before[fx.nodes.fresh].confidence >= learningConfig.confidenceInsufficientThreshold, 'fresh evidence is confident');
    assert.ok(now - before[fx.nodes.fresh].lastActivityAt!.getTime() < DAY);
    assert.ok(now - before[fx.nodes.stale].lastActivityAt!.getTime() >= learningConfig.diagnosticStalenessDays * DAY, 'stale evidence is older than the staleness window');
    assert.equal(before[fx.nodes.untouched], undefined);

    await session.signIn(db, fx.studentUserId);
    const startRes = await start(fx.courseId);
    assert.equal(startRes.status, 200);
    const started = await startRes.json();
    assert.equal(started.assessment.kind, 'STALE_REFRESH');
    assert.deepEqual(started.nodeIds, [fx.nodes.stale], 'only the stale concept is selected');
    assert.deepEqual(started.questions.map((q: { nodeId: string }) => q.nodeId), [fx.nodes.stale], 'the fresh concept is not re-asked');

    // A question about the fresh concept is not part of this assessment and is refused.
    const sneaky = await submit(started.assessment.id, [{ questionId: fx.questions.fresh.id, answer: fx.questions.fresh.correctAnswer }]);
    assert.equal(sneaky.status, 400);

    const res = await submit(started.assessment.id, [{ questionId: fx.questions.stale.id, answer: fx.questions.stale.correctAnswer }]);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.evaluated, 1);
    assert.equal(body.projected, 1);

    const after = Object.fromEntries((await db.studentConceptState.findMany({ where: { studentId: fx.studentId, nodeId: { in: Object.values(fx.nodes) } } })).map((s) => [s.nodeId, s]));
    // Stale concept refreshed: one more piece of evidence, activity is current again.
    assert.equal(after[fx.nodes.stale].evidenceCount, before[fx.nodes.stale].evidenceCount + 1);
    assert.ok(now - after[fx.nodes.stale].lastActivityAt!.getTime() < DAY);
    // Fresh concept untouched, field for field.
    for (const f of ['mastery', 'confidence', 'evidenceCount', 'status'] as const) assert.equal(after[fx.nodes.fresh][f], before[fx.nodes.fresh][f], `fresh.${f} unchanged`);
    assert.equal(after[fx.nodes.fresh].lastActivityAt!.getTime(), before[fx.nodes.fresh].lastActivityAt!.getTime());
    // Never-studied concept: still no state at all.
    assert.equal(after[fx.nodes.untouched], undefined);
  } finally {
    await session.cleanup(db);
    await fx.cleanup();
    await db.$disconnect();
  }
});

test('13b REAL DB: an older event projected late does not move lastActivityAt backwards (no false staleness)', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'topic' }], 'late-projection');
  try {
    const mk = (key: string, occurredAt: Date) => db.learningEvent.create({ data: {
      studentId: fx.studentId, courseId: fx.courseId, nodeId: fx.nodes.topic, type: 'ANSWER_EVAL', occurredAt,
      idempotencyKey: `late:${fx.courseId}:${key}`, payload: { attempts: [{ correct: true, difficulty: 3 }] },
    } });
    const recent = await mk('recent', new Date());
    const old = await mk('old', new Date(Date.now() - 90 * DAY));
    await projectLearningEvent(recent.id);   // newest first …
    await projectLearningEvent(old.id);      // … then a delayed/retried older event
    const state = await db.studentConceptState.findUniqueOrThrow({ where: { studentId_nodeId: { studentId: fx.studentId, nodeId: fx.nodes.topic } } });
    assert.equal(state.lastActivityAt!.getTime(), recent.occurredAt.getTime());
    assert.equal(state.evidenceCount, 2, 'both events still count as evidence');
  } finally {
    await fx.cleanup();
    await db.$disconnect();
  }
});
