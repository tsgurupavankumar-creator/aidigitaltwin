import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/twin/access';
import { startDiagnostic } from '@/lib/learning/diagnostics';

export async function POST(request: NextRequest) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const studentId = auth.user.student?.id;
  const courseId = request.nextUrl.searchParams.get('courseId');
  if (!studentId || !courseId) return NextResponse.json({ code: 'INVALID_REQUEST', message: 'courseId and student profile are required', retryable: false }, { status: 400 });
  const enrollment = await prisma.enrollment.findUnique({ where: { studentId_courseId: { studentId, courseId } }, select: { id: true } });
  if (!enrollment) return NextResponse.json({ code: 'FORBIDDEN', message: 'Not enrolled in this course', retryable: false }, { status: 403 });
  const result = await startDiagnostic(studentId, courseId);
  return NextResponse.json(result);
}
