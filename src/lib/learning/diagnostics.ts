import { DiagnosticKind, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { learningConfig } from './config';

export type DiagnosticNode = {
  id: string;
  kind: string;
  confidence: number | null;
  lastActivityAt: Date | null;
  evidenceCount: number;
};

export function chooseDiagnostic(
  hasCourseEvents: boolean,
  nodes: DiagnosticNode[],
  now = new Date(),
  stalenessDays = learningConfig.diagnosticStalenessDays,
  confidenceThreshold = learningConfig.confidenceInsufficientThreshold,
) {
  if (!hasCourseEvents) {
    const topics = nodes.filter((node) => node.kind === 'TOPIC');
    return { kind: 'COLD_START' as const, nodeIds: (topics.length ? topics : nodes.filter((node) => node.kind === 'CHAPTER')).map((node) => node.id) };
  }

  const maxActivity = nodes.reduce<Date | null>((latest, node) => {
    if (!node.lastActivityAt) return latest;
    return !latest || node.lastActivityAt > latest ? node.lastActivityAt : latest;
  }, null);
  const courseIsStale = !maxActivity || (now.getTime() - maxActivity.getTime()) / 86_400_000 >= stalenessDays;
  const staleNodes = nodes.filter((node) => {
    if (node.evidenceCount === 0) return false;
    const nodeStale = !node.lastActivityAt || (now.getTime() - node.lastActivityAt.getTime()) / 86_400_000 >= stalenessDays;
    const confidenceDecayed = (node.confidence ?? 0) < confidenceThreshold;
    return nodeStale || confidenceDecayed || (courseIsStale && node.lastActivityAt === maxActivity);
  });
  return staleNodes.length
    ? { kind: 'STALE_REFRESH' as const, nodeIds: staleNodes.map((node) => node.id) }
    : { kind: null, nodeIds: [] as string[] };
}

export async function startDiagnostic(studentId: string, courseId: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const version = await tx.syllabusVersion.findFirst({
      where: { courseId },
      orderBy: { version: 'desc' },
      include: { nodes: { where: { lifecycle: 'ACTIVE' }, include: { states: { where: { studentId } } } } },
    });
    if (!version) return { assessment: null, optionalRefresh: false, nodeIds: [], message: 'No active syllabus is available.' };
    const hasEvents = (await tx.learningEvent.count({ where: { studentId, courseId } })) > 0;
    const diagnosticNodes = version.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      confidence: node.states[0]?.confidence ?? null,
      lastActivityAt: node.states[0]?.lastActivityAt ?? null,
      evidenceCount: node.states[0]?.evidenceCount ?? 0,
    }));
    const decision = chooseDiagnostic(hasEvents, diagnosticNodes, now);
    if (!decision.kind) return { assessment: null, optionalRefresh: true, nodeIds: [], message: 'Your learning evidence is current. You can optionally refresh it.' };

    const assessment = await tx.diagnosticAssessment.create({
      data: {
        studentId,
        courseId,
        kind: decision.kind as DiagnosticKind,
        generatedAt: now,
        coverageJson: { nodeIds: decision.nodeIds } as Prisma.InputJsonValue,
      },
    });
    if (decision.kind === 'COLD_START') {
      await tx.studentConceptState.createMany({
        data: decision.nodeIds
          .filter((nodeId) => !diagnosticNodes.find((node) => node.id === nodeId)?.evidenceCount)
          .map((nodeId) => ({ studentId, nodeId, mastery: 0, confidence: 0, evidenceCount: 0, status: 'NOT_ASSESSED' as const })),
        skipDuplicates: true,
      });
    }
    await tx.learningEvent.create({
      data: {
        studentId,
        courseId,
        nodeId: decision.nodeIds[0] ?? null,
        type: 'DIAGNOSTIC_STARTED',
        idempotencyKey: `diagnostic:${assessment.id}`,
        payload: { assessmentId: assessment.id, kind: decision.kind, nodeIds: decision.nodeIds },
        occurredAt: now,
      },
    });
    return { assessment, optionalRefresh: false, nodeIds: decision.nodeIds, message: decision.kind === 'COLD_START' ? 'Complete a short adaptive diagnostic to establish an evidence baseline.' : 'Refresh only the concepts whose evidence is stale or low-confidence.' };
  });
}
