import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/** A StudentConceptState reading as stored in the database (null = no state yet = not assessed). */
export interface StateSnapshot {
  mastery: number | null;
  confidence: number | null;
  evidenceCount: number;
  status: string;
  lastActivityAt: string | null;
}

export interface ConceptProgress {
  nodeId: string;
  conceptName: string;
  before: StateSnapshot | null;
  after: StateSnapshot | null;
  /** after − before; null when there was no earlier evidence to compare with (never assumed to be 0). */
  masteryDelta: number | null;
  confidenceDelta: number | null;
  evidenceDelta: number;
  statusChanged: boolean;
  /** true when this attempt's evidence could not be projected yet (the "after" reading is not final). */
  pendingProjection: boolean;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Reads the CURRENT stored states for these concepts. Mastery/confidence are null without evidence. */
export async function snapshotConceptStates(db: Db, studentId: string, nodeIds: string[]) {
  const rows = nodeIds.length
    ? await db.studentConceptState.findMany({ where: { studentId, nodeId: { in: nodeIds } } })
    : [];
  const byNode = new Map<string, StateSnapshot>();
  for (const r of rows) {
    byNode.set(r.nodeId, {
      mastery: r.evidenceCount > 0 ? round(r.mastery) : null,
      confidence: r.evidenceCount > 0 ? round(r.confidence) : null,
      evidenceCount: r.evidenceCount,
      status: r.status,
      lastActivityAt: r.lastActivityAt?.toISOString() ?? null,
    });
  }
  return byNode;
}

/** Pairs before/after readings. Deltas only where both readings carry evidence. */
export function buildConceptProgress(
  nodes: Array<{ id: string; title: string }>,
  before: Map<string, StateSnapshot>,
  after: Map<string, StateSnapshot>,
  pendingNodeIds: Set<string> = new Set(),
): ConceptProgress[] {
  return nodes.map((node) => {
    const b = before.get(node.id) ?? null;
    const a = after.get(node.id) ?? null;
    const both = b?.mastery != null && a?.mastery != null;
    return {
      nodeId: node.id,
      conceptName: node.title,
      before: b,
      after: a,
      masteryDelta: both ? round(a!.mastery! - b!.mastery!) : null,
      confidenceDelta: b?.confidence != null && a?.confidence != null ? round(a.confidence - b.confidence) : null,
      evidenceDelta: (a?.evidenceCount ?? 0) - (b?.evidenceCount ?? 0),
      statusChanged: (b?.status ?? 'NOT_ASSESSED') !== (a?.status ?? 'NOT_ASSESSED'),
      pendingProjection: pendingNodeIds.has(node.id),
    };
  });
}

export const QUIZ_PROGRESS_TRIGGER = 'quiz_attempt_progress';

/** Stores the before/after readings for an attempt in the audit log, so the result page can show them later. */
export async function saveQuizProgress(db: Db, studentId: string, attemptId: string, quizId: string, progress: ConceptProgress[]) {
  await db.agentLog.create({
    data: {
      studentId,
      agentType: 'QUIZ',
      status: 'COMPLETED',
      triggeredBy: QUIZ_PROGRESS_TRIGGER,
      input: { attemptId, quizId },
      output: { conceptStates: progress } as unknown as Prisma.InputJsonValue,
    },
  });
}

export async function loadQuizProgress(db: Db, studentId: string, attemptId: string): Promise<ConceptProgress[] | null> {
  const log = await db.agentLog.findFirst({
    where: { studentId, agentType: 'QUIZ', triggeredBy: QUIZ_PROGRESS_TRIGGER, input: { path: ['attemptId'], equals: attemptId } },
    orderBy: { createdAt: 'desc' },
    select: { output: true },
  });
  const states = (log?.output as { conceptStates?: unknown } | null)?.conceptStates;
  return Array.isArray(states) ? (states as ConceptProgress[]) : null;
}
