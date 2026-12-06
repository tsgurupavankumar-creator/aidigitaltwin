import { learningConfig } from './config';

export type RecommendationNode = {
  id: string;
  title: string;
  orderIndex: number;
  lifecycle: 'ACTIVE' | 'SUPERSEDED' | 'ORPHANED';
  mastery: number | null;
  confidence: number | null;
  status: string;
};

export type RecommendationEdge = {
  sourceNodeId: string;
  targetNodeId: string;
  type: string;
};

export type LearningRecommendation = {
  targetNodeId: string;
  reasonCode: 'PREREQUISITE_GAP' | 'LOW_MASTERY' | 'NEXT_UNSTARTED' | 'REVISION' | 'AI_FALLBACK';
  prerequisiteChain: string[];
  explanation: string;
};

export function chooseRecommendation(nodes: RecommendationNode[], edges: RecommendationEdge[]): LearningRecommendation | null {
  const active = nodes.filter((node) => node.lifecycle === 'ACTIVE').sort((a, b) => a.orderIndex - b.orderIndex);
  if (!active.length) return null;
  const byId = new Map(active.map((node) => [node.id, node]));

  for (const target of active) {
    const prerequisites = edges
      .filter((edge) => edge.targetNodeId === target.id && edge.type === 'REQUIRED')
      .map((edge) => byId.get(edge.sourceNodeId))
      .filter((node): node is RecommendationNode => Boolean(node))
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const weakPrerequisite = prerequisites.find((node) => (node.mastery ?? 0) < 80);
    if (weakPrerequisite && target.status !== 'NOT_ASSESSED') {
      return {
        targetNodeId: weakPrerequisite.id,
        reasonCode: 'PREREQUISITE_GAP',
        prerequisiteChain: [weakPrerequisite.id, target.id],
        explanation: `Review ${weakPrerequisite.title} before ${target.title}; its current evidence shows a prerequisite gap.`,
      };
    }
  }

  const weak = active.find((node) => node.mastery !== null && node.mastery < 60 && node.status !== 'NOT_ASSESSED');
  if (weak) {
    return {
      targetNodeId: weak.id,
      reasonCode: 'LOW_MASTERY',
      prerequisiteChain: [],
      explanation: `Revisit ${weak.title}; recent evidence indicates this concept needs improvement.`,
    };
  }

  const unstarted = active.find((node) => node.status === 'NOT_ASSESSED' || node.status === 'NOT_STARTED');
  if (unstarted) {
    return {
      targetNodeId: unstarted.id,
      reasonCode: 'NEXT_UNSTARTED',
      prerequisiteChain: [],
      explanation: `Start ${unstarted.title}; it is the next active concept without assessment evidence.`,
    };
  }

  const revision = [...active].sort((a, b) => (a.mastery ?? 0) - (b.mastery ?? 0))[0];
  return {
    targetNodeId: revision.id,
    reasonCode: 'REVISION',
    prerequisiteChain: [],
    explanation: `Review ${revision.title}; it is currently the least-proven active concept.`,
  };
}

export function buildStudentGraph(
  nodes: Array<{ id: string; title: string; kind: string; lifecycle: RecommendationNode['lifecycle']; orderIndex: number }>,
  states: Array<{ nodeId: string; mastery: number; confidence: number; status: string; evidenceCount?: number; lastActivityAt: Date | null }>,
  edges: Array<{ sourceNodeId: string; targetNodeId: string; type: string; strength: number }>,
) {
  const stateByNode = new Map(states.map((state) => [state.nodeId, state]));
  return {
    nodes: nodes.filter((node) => node.lifecycle === 'ACTIVE').map((node) => {
      const state = stateByNode.get(node.id);
      return {
        id: node.id,
        title: node.title,
        kind: node.kind,
        mastery: state && state.confidence >= learningConfig.confidenceInsufficientThreshold ? state.mastery : null,
        status: !state ? 'NOT_ASSESSED' : state.evidenceCount === 0 || state.confidence < learningConfig.confidenceInsufficientThreshold ? 'INSUFFICIENT_EVIDENCE' : state.status,
        confidence: state?.confidence ?? null,
        evidenceCount: state?.evidenceCount ?? 0,
        lastUpdated: state?.lastActivityAt?.toISOString() ?? null,
        lifecycle: node.lifecycle,
      };
    }),
    edges: edges.map((edge) => ({ from: edge.sourceNodeId, to: edge.targetNodeId, type: edge.type, strength: edge.strength })),
  };
}
