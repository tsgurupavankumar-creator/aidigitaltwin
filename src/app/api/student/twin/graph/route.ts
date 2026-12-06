import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/twin/access';
import { buildStudentGraph } from '@/lib/learning/recommendations';

export async function GET(request: NextRequest) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const courseId = request.nextUrl.searchParams.get('courseId');
  if (!courseId) return NextResponse.json({ code: 'INVALID_REQUEST', message: 'courseId is required', retryable: false }, { status: 400 });

  const studentId = auth.user.student?.id;
  if (!studentId) return NextResponse.json({ code: 'FORBIDDEN', message: 'Student profile is required', retryable: false }, { status: 403 });

  const enrolled = await prisma.enrollment.findUnique({ where: { studentId_courseId: { studentId, courseId } }, select: { id: true } });
  if (!enrolled) return NextResponse.json({ code: 'FORBIDDEN', message: 'You are not enrolled in this course', retryable: false }, { status: 403 });

  const includeOrphaned = request.nextUrl.searchParams.get('includeOrphaned') === 'true';
  const version = await prisma.syllabusVersion.findFirst({ where: { courseId }, orderBy: { version: 'desc' }, include: {
    nodes: { where: includeOrphaned ? undefined : { lifecycle: 'ACTIVE' }, include: { states: { where: { studentId } }, resources: true } },
  } });
  if (!version) return NextResponse.json({ code: 'NOT_FOUND', message: 'No dynamic syllabus exists for this course', retryable: true }, { status: 404 });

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
