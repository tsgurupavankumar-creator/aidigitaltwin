import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/twin/access';
import { presentLearningResources } from '@/lib/learning/resources';

type Context = { params: Promise<{ nodeId: string }> };
export async function GET(_req: Request, context: Context) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const studentId = auth.user.student?.id;
  if (!studentId) return NextResponse.json({ code: 'FORBIDDEN' }, { status: 403 });
  const { nodeId } = await context.params;
  const node = await prisma.syllabusNode.findFirst({
    where: { id: nodeId, lifecycle: 'ACTIVE' },
    select: {
      id: true, title: true, kind: true, metadata: true,
      version: { select: { courseId: true, course: { select: { enrollments: { where: { studentId }, select: { id: true } } } } } },
      states: { where: { studentId }, take: 1 },
      resources: { where: { supersededAt: null }, orderBy: [{ orderIndex: 'asc' }, { createdAt: 'asc' }] },
    },
  });
  if (!node || node.version.course.enrollments.length === 0) return NextResponse.json({ code: 'NOT_FOUND', message: 'Concept not found' }, { status: 404 });
  const state = node.states[0];
  const resourceView = presentLearningResources(node.resources);
  const metadata = node.metadata && typeof node.metadata === 'object' && !Array.isArray(node.metadata) ? node.metadata as Record<string, unknown> : {};
  return NextResponse.json({
    node: { id: node.id, title: node.title, kind: node.kind, courseId: node.version.courseId, description: typeof metadata.description === 'string' ? metadata.description : null },
    state: state ? { mastery: state.evidenceCount ? state.mastery : null, confidence: state.evidenceCount ? state.confidence : null, evidenceCount: state.evidenceCount, status: state.status, lastActivityAt: state.lastActivityAt } : { mastery: null, confidence: null, evidenceCount: 0, status: 'NOT_ASSESSED', lastActivityAt: null },
    ...resourceView,
  });
}
