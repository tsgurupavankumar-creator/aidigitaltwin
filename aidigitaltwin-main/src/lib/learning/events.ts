import { prisma } from '@/lib/prisma';
import { Prisma, LearningEventType, ConceptMasteryStatus } from '@prisma/client';
import { calculateMastery } from './mastery';
import { learningConfig } from './config';

export type RecordLearningEventInput = {
  idempotencyKey: string;
  studentId: string;
  courseId: string;
  nodeId?: string | null;
  type: LearningEventType;
  payload: Record<string, unknown>;
  occurredAt?: Date;
};

export function learningEventAffectsMastery(type: LearningEventType): boolean {
  return type === 'QUIZ_ATTEMPT' || type === 'ANSWER_EVAL';
}

export function learningEventIdempotencyKey(kind: string, sourceId: string, subjectId: string): string {
  return `${kind}:${sourceId}:${subjectId}`;
}

export function topicOpenedState(existing: { evidenceCount: number; status: ConceptMasteryStatus } | null): ConceptMasteryStatus {
  return existing && existing.evidenceCount > 0
    ? existing.status
    : 'IN_PROGRESS';
}

export async function recordLearningEvent(input: RecordLearningEventInput) {
  return prisma.learningEvent.create({
    data: {
      idempotencyKey: input.idempotencyKey,
      studentId: input.studentId,
      courseId: input.courseId,
      nodeId: input.nodeId ?? null,
      type: input.type,
      payload: input.payload as Prisma.InputJsonValue,
      occurredAt: input.occurredAt ?? new Date(),
    },
  });
}

export async function projectLearningEvent(eventId: string) {
  return prisma.$transaction(async (tx) => {
    const claim = await tx.learningEvent.updateMany({
      where: { id: eventId, processedAt: null, deadLetteredAt: null },
      data: { processedAt: new Date() },
    });
    if (!claim.count) return { replayed: true };
    const event = await tx.learningEvent.findUnique({ where: { id: eventId } });
    if (!event) return { replayed: true };
    if (!event.nodeId) {
      return { replayed: false };
    }

    const payload = event.payload as { attempts?: Array<{ correct?: unknown; occurredAt?: unknown; difficulty?: unknown }> };
    if (!learningEventAffectsMastery(event.type) && event.type !== 'TOPIC_OPEN' && event.type !== 'TOPIC_REVISIT') {
      return { replayed: false };
    }

    const existing = await tx.studentConceptState.findUnique({
      where: { studentId_nodeId: { studentId: event.studentId, nodeId: event.nodeId } },
    });
    // Last activity only moves forward: a retried or replayed OLDER event must not make a concept
    // look stale (which would wrongly pull it into a STALE_REFRESH diagnostic).
    const lastActivityAt = existing?.lastActivityAt && existing.lastActivityAt > event.occurredAt ? existing.lastActivityAt : event.occurredAt;
    if (event.type === 'TOPIC_OPEN' || event.type === 'TOPIC_REVISIT') {
      await tx.studentConceptState.upsert({
        where: { studentId_nodeId: { studentId: event.studentId, nodeId: event.nodeId } },
        create: { studentId: event.studentId, nodeId: event.nodeId, status: 'IN_PROGRESS', evidenceCount: 0, mastery: 0, confidence: 0, lastActivityAt: event.occurredAt },
        update: { status: topicOpenedState(existing ?? null), lastActivityAt },
      });
    } else {
      // Evidence follows the concept's LINEAGE, not just this node row: when a new syllabus version is
      // uploaded, a retained concept gets a new node with the same stableKey (in the same course), and
      // its earlier events stay on the old node. Counting them keeps the student's history, so the next
      // answer does not reset the mastery that was carried over to the new version.
      const lineageNode = await tx.syllabusNode.findUnique({
        where: { id: event.nodeId },
        select: { stableKey: true, version: { select: { courseId: true } } },
      });
      const evidenceEvents = await tx.learningEvent.findMany({
        where: {
          studentId: event.studentId,
          ...(lineageNode
            ? { node: { stableKey: lineageNode.stableKey, version: { courseId: lineageNode.version.courseId } } }
            : { nodeId: event.nodeId }),
          type: { in: ['QUIZ_ATTEMPT', 'ANSWER_EVAL'] },
          processedAt: { not: null },
          deadLetteredAt: null,
        },
        orderBy: { occurredAt: 'asc' },
        select: { payload: true, occurredAt: true },
      });
      const attempts = evidenceEvents.flatMap((evidenceEvent) => {
        const evidence = evidenceEvent.payload as { attempts?: Array<{ correct?: unknown; occurredAt?: unknown; difficulty?: unknown }> };
        return (evidence.attempts ?? []).filter((attempt) => typeof attempt.correct === 'boolean').map((attempt) => ({
          correct: attempt.correct as boolean,
          occurredAt: typeof attempt.occurredAt === 'string' ? attempt.occurredAt : evidenceEvent.occurredAt,
          difficulty: typeof attempt.difficulty === 'number' && Number.isFinite(attempt.difficulty) ? attempt.difficulty : 3,
        }));
      });
      if (!attempts.length && Array.isArray(payload.attempts)) {
        attempts.push(...payload.attempts.flatMap((attempt) => typeof attempt.correct === 'boolean' ? [{
          correct: attempt.correct,
          occurredAt: typeof attempt.occurredAt === 'string' ? attempt.occurredAt : event.occurredAt,
          difficulty: typeof attempt.difficulty === 'number' && Number.isFinite(attempt.difficulty) ? attempt.difficulty : 3,
        }] : []));
      }
      const result = calculateMastery(attempts.map((attempt) => ({
        correct: Boolean(attempt.correct),
        occurredAt: attempt.occurredAt ?? event.occurredAt,
        difficulty: Number(attempt.difficulty ?? 3),
      })), learningConfig.masteryRecencyHalfLifeDays, learningConfig.attemptSaturationLambda, new Date());
      await tx.studentConceptState.upsert({
        where: { studentId_nodeId: { studentId: event.studentId, nodeId: event.nodeId } },
        create: { studentId: event.studentId, nodeId: event.nodeId, mastery: result.mastery, confidence: result.confidence, status: result.status, evidenceCount: result.evidenceCount, lastActivityAt: event.occurredAt },
        update: { mastery: result.mastery, confidence: result.confidence, status: result.status, evidenceCount: result.evidenceCount, lastActivityAt },
      });
    }

    await tx.learningEvent.update({ where: { id: event.id }, data: { lastError: null, nextRetryAt: null } });
    return { replayed: false };
  });
}
