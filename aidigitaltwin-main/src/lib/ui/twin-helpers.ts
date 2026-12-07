import type {
  ConceptStateSummary,
  LearningResourceItem,
  SyllabusNodeKind,
  TwinSyllabusNode,
  TwinSyllabusTreeNode,
} from './twin-types';

export const CONFIDENCE_INSUFFICIENT_THRESHOLD = 0.25;

export function isInsufficientEvidence(state: ConceptStateSummary | null | undefined): boolean {
  if (!state) return true;
  if (state.status === 'INSUFFICIENT_EVIDENCE' || state.status === 'NOT_ASSESSED' || state.status === 'NOT_STARTED') {
    return true;
  }
  if (state.evidenceCount <= 0) return true;
  if (state.confidence === null || state.confidence < CONFIDENCE_INSUFFICIENT_THRESHOLD) return true;
  return state.mastery === null;
}

export function effectiveStatus(state: ConceptStateSummary | null | undefined): string {
  if (!state) return 'NOT_ASSESSED';
  if (state.evidenceCount <= 0 && (state.status === 'NOT_ASSESSED' || state.status === 'NOT_STARTED')) {
    return state.status;
  }
  if (state.evidenceCount <= 0 || state.confidence === null || state.confidence < CONFIDENCE_INSUFFICIENT_THRESHOLD) {
    return 'INSUFFICIENT_EVIDENCE';
  }
  return state.status;
}

export function formatMasteryValue(state: ConceptStateSummary | null | undefined): string {
  if (!state || isInsufficientEvidence(state) || state.mastery === null) {
    return 'Insufficient evidence';
  }
  return `${Math.round(state.mastery)}%`;
}

export function formatConfidenceValue(state: ConceptStateSummary | null | undefined): string {
  if (!state || state.evidenceCount <= 0 || state.confidence === null) {
    return 'No evidence yet';
  }
  return `${Math.round(state.confidence * 100)}% (${state.evidenceCount} evidence)`;
}

export interface StatusBadgeStyle {
  label: string;
  chipClass: string;
  dotClass: string;
}

export function getStatusMeta(status: string): StatusBadgeStyle {
  switch (status) {
    case 'MASTERED':
      return {
        label: 'Mastered',
        chipClass: 'bg-olive/10 text-olive border-olive/30',
        dotClass: 'bg-olive',
      };
    case 'DEVELOPING':
      return {
        label: 'Developing',
        chipClass: 'bg-mustard/15 text-[#8A6116] border-mustard/40',
        dotClass: 'bg-mustard',
      };
    case 'NEEDS_IMPROVEMENT':
      return {
        label: 'Needs Improvement',
        chipClass: 'bg-burgundy/10 text-burgundy border-burgundy/30',
        dotClass: 'bg-burgundy',
      };
    case 'IN_PROGRESS':
      return {
        label: 'In Progress',
        chipClass: 'bg-navy/10 text-navy border-navy/30',
        dotClass: 'bg-navy',
      };
    case 'INSUFFICIENT_EVIDENCE':
      return {
        label: 'Insufficient Evidence',
        chipClass: 'bg-paper-2 text-ink-1 border-paper-3',
        dotClass: 'bg-ink-3',
      };
    case 'NOT_STARTED':
    case 'NOT_ASSESSED':
    default:
      return {
        label: status === 'NOT_STARTED' ? 'Not Started' : 'Not Assessed',
        chipClass: 'bg-paper-1 text-ink-2 border-paper-3',
        dotClass: 'bg-ink-3',
      };
  }
}

export function getReasonCodeMeta(reasonCode: string): { label: string; className: string } {
  switch (reasonCode) {
    case 'PREREQUISITE_GAP':
      return {
        label: 'PREREQUISITE_GAP',
        className: 'bg-burgundy/10 text-burgundy border-burgundy/30',
      };
    case 'LOW_MASTERY':
      return {
        label: 'LOW_MASTERY',
        className: 'bg-terracotta/10 text-terracotta border-terracotta/30',
      };
    case 'NEXT_UNSTARTED':
      return {
        label: 'NEXT_UNSTARTED',
        className: 'bg-navy/10 text-navy border-navy/30',
      };
    case 'REVISION':
      return {
        label: 'REVISION',
        className: 'bg-mustard/15 text-[#8A6116] border-mustard/40',
      };
    case 'AI_FALLBACK':
      return {
        label: 'AI_FALLBACK',
        className: 'bg-plum/10 text-plum border-plum/30',
      };
    default:
      return {
        label: reasonCode || 'RECOMMENDATION',
        className: 'bg-paper-2 text-ink-1 border-paper-3',
      };
  }
}

export function isGapNode(node: Pick<TwinSyllabusNode, 'state'>): boolean {
  const status = effectiveStatus(node.state);
  if (status === 'NEEDS_IMPROVEMENT' || status === 'DEVELOPING' || status === 'INSUFFICIENT_EVIDENCE') {
    return true;
  }
  if (node.state?.mastery !== null && node.state?.mastery !== undefined && node.state.mastery < 80) {
    return true;
  }
  return false;
}

const KIND_DEPTH: Record<SyllabusNodeKind, number> = {
  UNIT: 0,
  CHAPTER: 1,
  TOPIC: 2,
  SUBTOPIC: 3,
};

export function nodeKindLabel(kind: SyllabusNodeKind | string): string {
  switch (kind) {
    case 'UNIT':
      return 'Unit';
    case 'CHAPTER':
      return 'Chapter';
    case 'TOPIC':
      return 'Topic';
    case 'SUBTOPIC':
      return 'Subtopic';
    default:
      return kind;
  }
}

export function nodeKindIndentHint(kind: SyllabusNodeKind): number {
  return KIND_DEPTH[kind] ?? 0;
}

/**
 * Builds a dynamic Unit -> Chapter -> Topic -> Subtopic hierarchy from flat nodes.
 * Explicitly excludes nodes with lifecycle === 'ORPHANED'.
 */
export function buildSyllabusTree(nodes: TwinSyllabusNode[]): TwinSyllabusTreeNode[] {
  const visible = nodes.filter((node) => node.lifecycle !== 'ORPHANED');
  const map = new Map<string, TwinSyllabusTreeNode>();

  for (const node of visible) {
    map.set(node.id, { ...node, children: [] });
  }

  const roots: TwinSyllabusTreeNode[] = [];
  for (const node of visible) {
    const current = map.get(node.id)!;
    if (node.parentId && map.has(node.parentId) && node.parentId !== node.id) {
      map.get(node.parentId)!.children.push(current);
    } else {
      roots.push(current);
    }
  }

  return roots;
}

/**
 * Filters a syllabus tree recursively, retaining matching nodes and their ancestors
 * so hierarchical Unit -> Chapter -> Topic -> Subtopic context stays intact.
 */
export function filterSyllabusTree(
  roots: TwinSyllabusTreeNode[],
  predicate: (node: TwinSyllabusTreeNode) => boolean,
): TwinSyllabusTreeNode[] {
  const visit = (node: TwinSyllabusTreeNode): TwinSyllabusTreeNode | null => {
    const filteredChildren = node.children
      .map(visit)
      .filter((child): child is TwinSyllabusTreeNode => child !== null);
    if (predicate(node) || filteredChildren.length > 0) {
      return { ...node, children: filteredChildren };
    }
    return null;
  };

  return roots
    .map(visit)
    .filter((root): root is TwinSyllabusTreeNode => root !== null);
}

