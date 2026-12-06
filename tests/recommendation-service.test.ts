import test from 'node:test';
import assert from 'node:assert/strict';

const created: Array<{ reasonCode: string; explanation: string }> = [];
const prisma = {
  syllabusVersion: {
    findFirst: async () => ({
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
  conceptPrerequisite: { findMany: async () => [] },
  recommendationLog: {
    create: async ({ data }: { data: { reasonCode: string; explanation: string } }) => {
      created.push({ reasonCode: data.reasonCode, explanation: data.explanation });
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
    assert.equal(result.reasonCode, 'AI_FALLBACK');
    assert.equal(created.length, 1);
    assert.ok(created[0].explanation.trim().length > 0);
    assert.equal(result.explanation, created[0].explanation);
  } finally {
    if (previous === undefined) delete process.env.LLM_ENABLED;
    else process.env.LLM_ENABLED = previous;
  }
});
