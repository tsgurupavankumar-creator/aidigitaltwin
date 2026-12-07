import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { buildStudentGraph } from '@/lib/learning/recommendations';
import { canFacultyViewTwin } from '@/lib/learning/faculty-access';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context) {
  const auth = await requireRole('faculty');
  if ('error' in auth) return auth.error;
  const facultyId = auth.user.faculty?.id;
  const { id: studentId } = await context.params;
  const courseId = request.nextUrl.searchParams.get('courseId');
  if (!facultyId || !courseId) return NextResponse.json({ code: 'INVALID_REQUEST', message: 'courseId and faculty profile are required', retryable: false }, { status: 400 });
  const enrollment = await prisma.enrollment.findFirst({
    where: { studentId, courseId, course: { facultyId } },
    select: { id: true },
  });
  if (!canFacultyViewTwin(Boolean(enrollment))) return NextResponse.json({ code: 'FORBIDDEN', message: 'Student is not enrolled in a course you teach', retryable: false }, { status: 403 });

  const version = await prisma.syllabusVersion.findFirst({
    where: { courseId },
    orderBy: { version: 'desc' },
    include: { nodes: { where: { lifecycle: 'ACTIVE' }, include: { states: { where: { studentId } } } } },
  });
  if (!version) return NextResponse.json({ code: 'NOT_FOUND', message: 'No active syllabus', retryable: true }, { status: 404 });
  const edges = await prisma.conceptPrerequisite.findMany({
    where: { sourceNode: { versionId: version.id }, targetNode: { versionId: version.id } },
    select: { sourceNodeId: true, targetNodeId: true, type: true, strength: true },
  });
  return NextResponse.json(buildStudentGraph(
    version.nodes.map((node) => ({ id: node.id, title: node.title, kind: node.kind, lifecycle: node.lifecycle, orderIndex: node.orderIndex })),
    version.nodes.flatMap((node) => node.states.map((state) => ({
      nodeId: node.id, mastery: state.mastery, confidence: state.confidence, status: state.status,
      evidenceCount: state.evidenceCount, lastActivityAt: state.lastActivityAt,
    }))),
    edges,
  ));
}
