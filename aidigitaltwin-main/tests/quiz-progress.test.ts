/**
 * B5 — quiz result shows REAL before/after StudentConceptState readings (scratch database, real routes,
 * real sessions). The test takes its own database snapshot before submitting and checks the API's
 * "before" against it, and the API's "after" against the database afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@prisma/client';
import { scratchConfig, scratchDb } from './helpers/scratch-db';
import { installRealSession, jsonRequest } from './helpers/real-session';
import { answer, buildCourse } from './helpers/learning-fixtures';

const scratch = scratchConfig();
const skip = scratch.enabled ? false : scratch.reason;
const session = installRealSession();
/* eslint-disable @typescript-eslint/no-require-imports */
const quizRoute = require('../src/app/api/student/quizzes/[quizId]/route') as typeof import('../src/app/api/student/quizzes/[quizId]/route');
const attemptsRoute = require('../src/app/api/student/quizzes/[quizId]/attempts/route') as typeof import('../src/app/api/student/quizzes/[quizId]/attempts/route');
const resultRoute = require('../src/app/api/student/quizzes/[quizId]/result/route') as typeof import('../src/app/api/student/quizzes/[quizId]/result/route');
const { projectLearningEvent } = require('../src/lib/learning/events') as typeof import('../src/lib/learning/events');
/* eslint-enable @typescript-eslint/no-require-imports */

type Snap = { mastery: number | null; confidence: number | null; evidenceCount: number; status: string } | null;
type Progress = { nodeId: string; conceptName: string; before: Snap; after: Snap; masteryDelta: number | null; confidenceDelta: number | null; evidenceDelta: number; statusChanged: boolean; pendingProjection: boolean };
const r2 = (n: number) => Math.round(n * 100) / 100;
const dbSnap = async (db: PrismaClient, studentId: string, nodeId: string): Promise<Snap> => {
  const s = await db.studentConceptState.findUnique({ where: { studentId_nodeId: { studentId, nodeId } } });
  return s && { mastery: s.evidenceCount ? r2(s.mastery) : null, confidence: s.evidenceCount ? r2(s.confidence) : null, evidenceCount: s.evidenceCount, status: s.status };
};
const strip = (s: Snap) => s && { mastery: s.mastery, confidence: s.confidence, evidenceCount: s.evidenceCount, status: s.status };

async function submitQuiz(quizId: string, answers: Record<string, string>) {
  const params = { params: Promise.resolve({ quizId }) };
  const opened = await quizRoute.GET(jsonRequest(`/api/student/quizzes/${quizId}`, 'GET'), params);
  assert.equal(opened.status, 200);
  const { quiz } = await opened.json();
  const res = await attemptsRoute.POST(jsonRequest(`/api/student/quizzes/${quizId}/attempts`, 'POST', { answers, startToken: quiz.startToken }), params);
  assert.equal(res.status, 201);
  return res.json() as Promise<{ attemptId: string; score: number; conceptStates: Progress[] }>;
}
const result = async (quizId: string, attemptId: string) => {
  const res = await resultRoute.GET(jsonRequest(`/api/student/quizzes/${quizId}/result?attemptId=${attemptId}`, 'GET'), { params: Promise.resolve({ quizId }) });
  assert.equal(res.status, 200);
  return res.json() as Promise<{ conceptStates: Progress[]; conceptStatesAvailable: boolean; results: Array<{ isCorrect: boolean; concept: string }> }>;
};

test('B5 REAL DB: quiz result returns the actual before/after concept states, mastery/confidence deltas and evidence change', { skip }, async () => {
  const db = await scratchDb();
  const fx = await buildCourse(db, [{ key: 'keys' }, { key: 'joins' }, { key: 'views', withQuestion: false }], 'quiz-progress');
  try {
    const quiz = await db.quiz.findFirstOrThrow({ where: { courseId: fx.courseId }, select: { id: true } });
    // Earlier evidence on 'keys' only (two answers on two days); 'joins' has never been assessed.
    await answer(db, projectLearningEvent, { studentId: fx.studentId, courseId: fx.courseId, nodeId: fx.nodes.keys, correct: true, daysAgo: 2 });
    await answer(db, projectLearningEvent, { studentId: fx.studentId, courseId: fx.courseId, nodeId: fx.nodes.keys, correct: false, daysAgo: 1 });
    const beforeKeys = await dbSnap(db, fx.studentId, fx.nodes.keys);
    assert.equal(beforeKeys!.evidenceCount, 2);
    assert.equal(await dbSnap(db, fx.studentId, fx.nodes.joins), null);

    await session.signIn(db, fx.studentUserId);
    const submitted = await submitQuiz(quiz.id, { [fx.questions.keys.id]: fx.questions.keys.correctAnswer, [fx.questions.joins.id]: 'wrong answer' });
    assert.equal(submitted.score, 1);
    const byName = Object.fromEntries(submitted.conceptStates.map((c) => [c.conceptName, c]));
    assert.deepEqual(Object.keys(byName).sort(), ['joins', 'keys'], 'only concepts this quiz gave evidence for');

    // 'keys': "before" is exactly the database state before submitting; "after" is exactly the state now.
    const keys = byName.keys;
    assert.deepEqual(strip(keys.before), beforeKeys);
    const afterKeys = await dbSnap(db, fx.studentId, fx.nodes.keys);
    assert.deepEqual(strip(keys.after), afterKeys);
    assert.equal(keys.after!.evidenceCount, 3);
    assert.equal(keys.evidenceDelta, 1);
    assert.equal(keys.masteryDelta, r2(afterKeys!.mastery! - beforeKeys!.mastery!));
    assert.equal(keys.confidenceDelta, r2(afterKeys!.confidence! - beforeKeys!.confidence!));
    assert.equal(keys.pendingProjection, false);

    // 'joins': no earlier evidence → before is null and NO delta is invented (not "from 0").
    const joins = byName.joins;
    assert.equal(joins.before, null);
    assert.deepEqual(strip(joins.after), await dbSnap(db, fx.studentId, fx.nodes.joins));
    assert.equal(joins.after!.evidenceCount, 1);
    assert.equal(joins.masteryDelta, null);
    assert.equal(joins.confidenceDelta, null);
    assert.equal(joins.evidenceDelta, 1);
    assert.equal(joins.statusChanged, true);

    // The result page gets the same recorded readings later.
    const later = await result(quiz.id, submitted.attemptId);
    assert.equal(later.conceptStatesAvailable, true);
    assert.deepEqual(later.conceptStates, submitted.conceptStates);
    assert.deepEqual(later.results.map((r) => [r.concept, r.isCorrect]).sort(), [['joins', false], ['keys', true]]);

    // A second attempt chains: its "before" is the first attempt's "after".
    const second = await submitQuiz(quiz.id, { [fx.questions.keys.id]: fx.questions.keys.correctAnswer, [fx.questions.joins.id]: fx.questions.joins.correctAnswer });
    const keys2 = second.conceptStates.find((c) => c.conceptName === 'keys')!;
    const joins2 = second.conceptStates.find((c) => c.conceptName === 'joins')!;
    assert.deepEqual(strip(keys2.before), afterKeys);
    assert.equal(keys2.after!.evidenceCount, 4);
    assert.ok(joins2.masteryDelta! > 0, 'a correct answer after a wrong one raises mastery');

    // An attempt with no recorded readings (e.g. taken before this feature) says so; nothing is invented.
    await db.agentLog.deleteMany({ where: { studentId: fx.studentId, triggeredBy: 'quiz_attempt_progress', input: { path: ['attemptId'], equals: submitted.attemptId } } });
    const old = await result(quiz.id, submitted.attemptId);
    assert.equal(old.conceptStatesAvailable, false);
    assert.deepEqual(old.conceptStates, []);
  } finally {
    await db.agentLog.deleteMany({ where: { studentId: fx.studentId, triggeredBy: 'quiz_attempt_progress' } });
    await session.cleanup(db);
    await fx.cleanup();
    await db.$disconnect();
  }
});
