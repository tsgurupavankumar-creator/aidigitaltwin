import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMastery, difficultyInformation } from '../src/lib/learning/mastery';

test('difficulty raises informational weight but does not replace correctness', () => {
  const easy = calculateMastery([
    { correct: true, occurredAt: new Date(), difficulty: 1 },
  ], 30);
  const hard = calculateMastery([
    { correct: true, occurredAt: new Date(), difficulty: 5 },
  ], 30);
  assert.equal(easy.mastery, 100);
  assert.ok(hard.confidence > easy.confidence);
  assert.equal(hard.mastery, 100);
  assert.notEqual(hard.status, 'MASTERED');
});

test('recency lowers old evidence', () => {
  const now = new Date('2026-12-06T00:00:00Z');
  const result = calculateMastery([
    { correct: true, occurredAt: new Date('2026-01-01T00:00:00Z'), difficulty: 3 },
    { correct: false, occurredAt: now, difficulty: 3 },
  ], 30, 0.25, now);
  assert.ok(result.mastery < 100);
  assert.ok(result.mastery > 0);
});

test('repeated same-day attempts saturate instead of inflating mastery', () => {
  const now = new Date();
  const one = calculateMastery([
    { correct: true, occurredAt: now, difficulty: 3 },
  ], 30, 0.25, now);
  const repeated = calculateMastery([
    ...Array.from({ length: 20 }, () => ({ correct: true, occurredAt: now, difficulty: 3 })),
  ], 30, 0.25, now);
  assert.equal(repeated.mastery, one.mastery);
  assert.equal(repeated.effectiveEvidence, 1);
  assert.notEqual(repeated.status, 'MASTERED');
  assert.ok(difficultyInformation(5) > difficultyInformation(1));
});
