import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/twin/access';
import { learningConfig } from '@/lib/learning/config';
import { presentLearningResources } from '@/lib/learning/resources';

type Context = { params: Promise<{ nodeId: string }> };

export async function GET(request: NextRequest, context: Context) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const studentId = auth.user.student?.id;
  if (!studentId) return NextResponse.json({ code: 'FORBIDDEN', message: 'Student profile is required', retryable: false }, { status: 403 });
  const { nodeId } = await context.params;
  const node = await prisma.syllabusNode.findFirst({
    where: { id: nodeId, lifecycle: 'ACTIVE', version: { course: { enrollments: { some: { studentId } } } } },
    include: { version: { select: { courseId: true } }, states: { where: { studentId } }, resources: { where: { supersededAt: null }, orderBy: { orderIndex: 'asc' } } },
  });
  if (!node) return NextResponse.json({ code: 'NOT_FOUND', message: 'Concept not found', retryable: false }, { status: 404 });

  const state = node.states[0] ?? null;
  const insufficientEvidence = !state || state.evidenceCount === 0 || state.confidence < learningConfig.confidenceInsufficientThreshold;
  const resourceView = presentLearningResources(node.resources);
  return NextResponse.json({
    node: { id: node.id, title: node.title, kind: node.kind, courseId: node.version.courseId },
    state: state ? {
      mastery: insufficientEvidence ? null : state.mastery,
      confidence: state.confidence,
      evidenceCount: state.evidenceCount,
      status: insufficientEvidence ? 'INSUFFICIENT_EVIDENCE' : state.status,
      lastActivityAt: state.lastActivityAt,
    } : { mastery: null, confidence: 0, evidenceCount: 0, status: 'INSUFFICIENT_EVIDENCE', lastActivityAt: null },
    ...resourceView,
  });
}
