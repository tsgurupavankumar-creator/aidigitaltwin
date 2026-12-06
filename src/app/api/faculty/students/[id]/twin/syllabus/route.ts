import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { learningConfig } from '@/lib/learning/config';
import { safeExternalUrl } from '@/lib/security/safe-url';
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
    include: {
      nodes: {
        where: { lifecycle: 'ACTIVE' },
        include: {
          states: { where: { studentId } },
          resources: { where: { supersededAt: null } },
          children: true,
        },
        orderBy: { orderIndex: 'asc' },
      },
    },
  });
  if (!version) return NextResponse.json({ code: 'NOT_FOUND', message: 'No active syllabus', retryable: true }, { status: 404 });
  return NextResponse.json({
    courseId,
    version: version.version,
    nodes: version.nodes.map((node) => {
      const state = node.states[0] ?? null;
      const insufficientEvidence = !state || state.evidenceCount === 0 || state.confidence < learningConfig.confidenceInsufficientThreshold;
      return {
        id: node.id,
        parentId: node.parentId,
        kind: node.kind,
        title: node.title,
        lifecycle: node.lifecycle,
        state: state ? { ...state, mastery: insufficientEvidence ? null : state.mastery, status: insufficientEvidence ? 'INSUFFICIENT_EVIDENCE' : state.status } : { mastery: null, confidence: 0, evidenceCount: 0, status: 'INSUFFICIENT_EVIDENCE' },
        resources: node.resources.map((resource) => ({ ...resource, url: resource.url ? safeExternalUrl(resource.url) : null })),
      };
    }),
  });
}
