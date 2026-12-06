import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { buildStudentGraph, chooseRecommendation, type LearningRecommendation } from './recommendations';
import { learningConfig } from './config';

type LangGraphResult = LearningRecommendation & { source: 'LANGGRAPH' | 'AI_FALLBACK' };

function isLangGraphResult(value: unknown): value is LangGraphResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>;
  return typeof result.targetNodeId === 'string'
    && ['PREREQUISITE_GAP', 'LOW_MASTERY', 'NEXT_UNSTARTED', 'REVISION', 'AI_FALLBACK'].includes(String(result.reasonCode))
    && Array.isArray(result.prerequisiteChain)
    && result.prerequisiteChain.every((id) => typeof id === 'string')
    && typeof result.explanation === 'string'
    && result.explanation.trim().length > 0
    && result.explanation.length <= 500
    && (result.source === 'LANGGRAPH' || result.source === 'AI_FALLBACK');
}

async function getLangGraphRecommendation(
  nodes: Parameters<typeof chooseRecommendation>[0],
  edges: Parameters<typeof chooseRecommendation>[1],
  expected: LearningRecommendation,
): Promise<LearningRecommendation> {
  const endpoint = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
  const response = await fetch(`${endpoint}/recommendation/choose`, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    headers: {
      'Content-Type': 'application/json',
      'x-internal-service-token': process.env.INTERNAL_SERVICE_SECRET || '',
    },
    body: JSON.stringify({ nodes, edges, llm_enabled: process.env.LLM_ENABLED === 'true' }),
  });
  if (!response.ok) throw new Error(`Recommendation workflow returned ${response.status}`);
  const value: unknown = await response.json();
  if (!isLangGraphResult(value)) throw new Error('Invalid LangGraph recommendation response');
  if (value.targetNodeId !== expected.targetNodeId) {
    throw new Error('LangGraph recommendation changed the evidence-ranked target');
  }
  if (value.prerequisiteChain.some((id) => !nodes.some((node) => node.id === id && node.lifecycle === 'ACTIVE'))) {
    throw new Error('LangGraph recommendation returned an inactive prerequisite');
  }
  return {
    targetNodeId: value.targetNodeId,
    reasonCode: value.reasonCode,
    prerequisiteChain: value.prerequisiteChain,
    explanation: value.explanation.trim(),
  };
}

export async function recommendForStudent(studentId: string, courseId: string) {
  const version = await prisma.syllabusVersion.findFirst({
    where: { courseId },
    orderBy: { version: 'desc' },
    include: { nodes: { where: { lifecycle: 'ACTIVE' }, include: { states: { where: { studentId } } } } },
  });
  if (!version) return null;

  const edges = await prisma.conceptPrerequisite.findMany({
    where: { sourceNode: { versionId: version.id }, targetNode: { versionId: version.id } },
    select: { sourceNodeId: true, targetNodeId: true, type: true },
  });
  const nodes = version.nodes.map((node) => ({
    id: node.id,
    title: node.title,
    orderIndex: node.orderIndex,
    lifecycle: node.lifecycle,
    mastery: node.states[0]?.mastery ?? null,
    confidence: node.states[0]?.confidence ?? null,
    status: node.states[0]?.status ?? 'NOT_ASSESSED',
  }));
  const deterministic = chooseRecommendation(nodes, edges);
  if (!deterministic) return null;

  let recommendation: LearningRecommendation = {
    ...deterministic,
    reasonCode: 'AI_FALLBACK',
  };
  if (process.env.LLM_ENABLED === 'true') {
    try {
      recommendation = await getLangGraphRecommendation(nodes, edges, deterministic);
    } catch (error) {
      console.warn('[LANGGRAPH_RECOMMENDATION_FALLBACK]', error);
    }
  }

  const stateDigest = JSON.stringify(nodes.map(({ id, mastery, confidence, status }) => [id, mastery, confidence, status]));
  const log = await prisma.recommendationLog.create({
    data: {
      studentId,
      courseId,
      reasonCode: recommendation.reasonCode,
      targetNodeId: recommendation.targetNodeId,
      prerequisiteChain: recommendation.prerequisiteChain as Prisma.InputJsonValue,
      payload: { ...recommendation, stateDigest },
      explanation: recommendation.explanation,
    },
  });

  return {
    id: log.id,
    targetNodeId: recommendation.targetNodeId,
    reasonCode: log.reasonCode,
    prerequisiteChain: recommendation.prerequisiteChain,
    explanation: log.explanation,
    insufficientEvidence: nodes.find((node) => node.id === recommendation.targetNodeId)?.confidence !== null
      && (nodes.find((node) => node.id === recommendation.targetNodeId)?.confidence ?? 0) < learningConfig.confidenceInsufficientThreshold,
  };
}
