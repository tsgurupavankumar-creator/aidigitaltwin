import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/twin/access';
import { presentLearningResources } from '@/lib/learning/resources';
import { INLINE_DRAIN_LIMIT, drainLearningEvents } from '@/lib/learning/event-drain';

export async function GET(request: NextRequest) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const courseId = request.nextUrl.searchParams.get('courseId');
  const studentId = auth.user.student?.id;
  if (!courseId || !studentId) return NextResponse.json({ code: 'INVALID_REQUEST', message: 'courseId and student profile are required', retryable: false }, { status: 400 });

  const enrolled = await prisma.enrollment.findUnique({ where: { studentId_courseId: { studentId, courseId } } });
  if (!enrolled) return NextResponse.json({ code: 'FORBIDDEN', message: 'Not enrolled in this course', retryable: false }, { status: 403 });

  // At most ONE bounded projection attempt per request, preferring this student's own pending events
  // (so their latest answers show up), else the oldest pending event overall. A failing projector
  // must not break syllabus reads.
  try { await drainLearningEvents({ limit: INLINE_DRAIN_LIMIT, preferStudentId: studentId }); }
  catch (error) { console.error('[LEARNING_DRAIN_FAILED]', error instanceof Error ? error.message : 'unknown'); }

  const version = await prisma.syllabusVersion.findFirst({
    where: { courseId },
    orderBy: { version: 'desc' },
    include: { nodes: { where: { lifecycle: 'ACTIVE' }, include: { states: { where: { studentId } }, resources: true }, orderBy: { orderIndex: 'asc' } } },
  });
  if (!version) return NextResponse.json({ code: 'NOT_FOUND', message: 'No active syllabus', retryable: true }, { status: 404 });

  return NextResponse.json({
    courseId,
    version: version.version,
    nodes: version.nodes.map((node) => ({
      id: node.id,
      parentId: node.parentId,
      kind: node.kind,
      title: node.title,
      lifecycle: node.lifecycle,
      state: node.states[0] ?? null,
      resources: presentLearningResources(node.resources).resources,
    })),
  });
}
