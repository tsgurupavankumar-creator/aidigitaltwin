export type SyllabusNodeKind = 'UNIT' | 'CHAPTER' | 'TOPIC' | 'SUBTOPIC';
export type SyllabusNodeLifecycle = 'ACTIVE' | 'SUPERSEDED' | 'ORPHANED';

export type ConceptStatus =
  | 'NOT_ASSESSED'
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'NEEDS_IMPROVEMENT'
  | 'DEVELOPING'
  | 'MASTERED'
  | 'INSUFFICIENT_EVIDENCE';

export type LearningResourceKind = 'NOTE' | 'VIDEO' | 'EXAMPLE' | 'PRACTICE' | 'AI_EXPLANATION';

export interface EnrolledCourse {
  id: string;
  code: string;
  name: string;
}

export interface LearningResourceItem {
  id: string;
  kind: LearningResourceKind | string;
  title: string;
  url: string | null;
  contentRef: string | null;
  version?: number;
  orderIndex?: number;
}

export interface ConceptStateSummary {
  mastery: number | null;
  confidence: number | null;
  evidenceCount: number;
  status: ConceptStatus | string;
  lastActivityAt: string | null;
}

export interface TwinSyllabusNode {
  id: string;
  parentId: string | null;
  kind: SyllabusNodeKind;
  title: string;
  lifecycle: SyllabusNodeLifecycle;
  state: ConceptStateSummary | null;
  resources: LearningResourceItem[];
}

export interface TwinSyllabusTreeNode extends TwinSyllabusNode {
  children: TwinSyllabusTreeNode[];
}

export interface TwinSyllabusResponse {
  courseId: string;
  version: number;
  nodes: TwinSyllabusNode[];
}

export interface ConceptDetailResponse {
  node: {
    id: string;
    title: string;
    kind: SyllabusNodeKind;
    courseId: string;
    description?: string | null;
  };
  state: ConceptStateSummary;
  resources: LearningResourceItem[];
  resourceState: 'available' | 'empty';
}

export interface TwinRecommendation {
  id?: string;
  targetNodeId: string;
  reasonCode: string;
  prerequisiteChain: string[];
  /** Concept titles for prerequisiteChain, same order. */
  prerequisiteChainTitles?: string[];
  explanation: string;
  insufficientEvidence?: boolean;
  /** Who wrote the explanation: the deterministic rules or the optional LangGraph AI workflow. */
  source?: 'RULES' | 'LANGGRAPH';
}

export interface DashboardRecommendationItem {
  id: string;
  title: string;
  reason: string | null;
  explanation?: string | null;
  reasonCode?: string | null;
  actionType: string;
  confidence: number;
  appliedAt: string | null;
  createdAt: string;
  concept: { id: string; name: string } | null;
}

export interface TwinGraphNode {
  id: string;
  title: string;
  kind: SyllabusNodeKind | string;
  mastery: number | null;
  status: ConceptStatus | string;
  confidence: number | null;
  evidenceCount: number;
  lastUpdated: string | null;
  lifecycle: SyllabusNodeLifecycle;
  changedSinceLastEvent?: boolean;
  recentlyUpdated?: boolean;
  masteryDelta?: number | null;
}

export interface TwinGraphEdge {
  from: string;
  to: string;
  type: string;
  strength: number;
}

export interface TwinGraphResponse {
  nodes: TwinGraphNode[];
  edges: TwinGraphEdge[];
  changedNodeIds?: string[];
  lastEventAt?: string | null;
}

export interface ConceptDeltaRecord {
  nodeId?: string;
  conceptId?: string;
  conceptName: string;
  before?: ConceptStateSummary | null;
  after?: ConceptStateSummary | null;
  masteryDelta?: number | null;
  confidenceDelta?: number | null;
  /** Change in the number of pieces of evidence (always known). */
  evidenceDelta?: number;
  statusChanged?: boolean;
  /** This attempt's evidence was not projected yet, so "after" is not final. */
  pendingProjection?: boolean;
}

export interface QuizResultQuestion {
  questionId: string;
  prompt?: string;
  concept?: string;
  conceptId?: string | null;
  nodeId?: string | null;
  isCorrect: boolean;
  studentAnswer?: string;
  correctAnswer?: string;
  masteryDelta?: number | null;
  confidenceDelta?: number | null;
  beforeState?: ConceptStateSummary | null;
  afterState?: ConceptStateSummary | null;
}

export interface QuizResultResponse {
  attemptId?: string;
  quizId: string;
  quizTitle?: string;
  courseId?: string;
  courseCode?: string;
  score: number;
  total: number;
  percentage: number;
  results: QuizResultQuestion[];
  conceptStates?: ConceptDeltaRecord[];
  recommendation?: TwinRecommendation | null;
  twinUpdatesQueued?: number;
  source: 'backend' | 'session';
}

export interface TutorMessage {
  role: 'user' | 'assistant';
  content: string;
}
