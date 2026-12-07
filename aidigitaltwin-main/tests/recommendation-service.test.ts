import test from 'node:test';
import assert from 'node:assert/strict';

const created: Array<{ reasonCode: string; explanation: string; payload?: unknown }> = [];
let versionOverride: unknown = null;
let edgesOverride: unknown[] = [];
const prisma = {
  syllabusVersion: {
    findFirst: async () => versionOverride ?? ({
      id: 'version-1',
      nodes: [{
        id: 'topic-1',
        title: 'Candidate Keys',
        orderIndex: 0,
        lifecycle: 'ACTIVE',
        states: [],
      }],
    }),
  },
  conceptPrerequisite: { findMany: async () => edgesOverride },
  recommendationLog: {
    findFirst: async () => (created.length ? { id: 'recommendation-1', targetNodeId: 'topic-1', reasonCode: created[created.length - 1].reasonCode, explanation: created[created.length - 1].explanation, payload: created[created.length - 1].payload } : null),
    create: async ({ data }: { data: { reasonCode: string; explanation: string; payload?: unknown } }) => {
      created.push({ reasonCode: data.reasonCode, explanation: data.explanation, payload: data.payload });
      return { id: 'recommendation-1', reasonCode: data.reasonCode, explanation: data.explanation };
    },
  },
};

const prismaId = require.resolve('../src/lib/prisma');
require.cache[prismaId] = {
  id: prismaId,
  filename: prismaId,
  loaded: true,
  exports: { prisma },
  children: [],
  paths: [],
  path: '',
} as unknown as NodeJS.Module;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { recommendForStudent } = require('../src/lib/learning/recommendation-service') as typeof import('../src/lib/learning/recommendation-service');

test('18 recommendation persistence always records a non-empty explanation', async () => {
  const previous = process.env.LLM_ENABLED;
  delete process.env.LLM_ENABLED;
  created.length = 0;
  try {
    const result = await recommendForStudent('student-1', 'course-1');
    assert.ok(result);
    // The real reason is reported (the only concept is unstarted), not a generic AI_FALLBACK label.
    assert.equal(result.reasonCode, 'NEXT_UNSTARTED');
    assert.equal(result.source, 'RULES');
    assert.equal(result.insufficientEvidence, true, 'a concept with no evidence has insufficient evidence');
    // The student sees concept names for the learning path, never database ids.
    assert.equal(created.length, 1);
    assert.ok(created[0].explanation.trim().length > 0);
    assert.equal(result.explanation, created[0].explanation);
    // Unchanged evidence: the same recommendation is reused, not logged again.
    const again = await recommendForStudent('student-1', 'course-1');
    assert.equal(again?.id, 'recommendation-1');
    assert.equal(created.length, 1);
  } finally {
    if (previous === undefined) delete process.env.LLM_ENABLED;
    else process.env.LLM_ENABLED = previous;
  }
});

test('18b a prerequisite-gap learning path carries concept titles, never database ids', async () => {
  const previous = process.env.LLM_ENABLED;
  delete process.env.LLM_ENABLED;
  created.length = 0;
  versionOverride = {
    id: 'version-2',
    nodes: [
      { id: 'node-sched', title: 'Scheduling', orderIndex: 0, lifecycle: 'ACTIVE', states: [{ mastery: 40, confidence: 0.2, status: 'NEEDS_IMPROVEMENT' }] },
      { id: 'node-sync', title: 'Process Sync', orderIndex: 1, lifecycle: 'ACTIVE', states: [{ mastery: 55, confidence: 0.3, status: 'IN_PROGRESS' }] },
    ],
  };
  edgesOverride = [{ sourceNodeId: 'node-sched', targetNodeId: 'node-sync', type: 'REQUIRED' }];
  try {
    const result = await recommendForStudent('student-2', 'course-2');
    assert.ok(result);
    assert.equal(result.reasonCode, 'PREREQUISITE_GAP');
    assert.deepEqual(result.prerequisiteChain, ['node-sched', 'node-sync']);
    assert.deepEqual(result.prerequisiteChainTitles, ['Scheduling', 'Process Sync']);
  } finally {
    versionOverride = null;
    edgesOverride = [];
    if (previous === undefined) delete process.env.LLM_ENABLED;
    else process.env.LLM_ENABLED = previous;
  }
});
