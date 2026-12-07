import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/twin/access';
import { prisma } from '@/lib/prisma';
import { recommendForStudent } from '@/lib/learning/recommendation-service';

export async function GET(request: NextRequest) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const studentId = auth.user.student?.id;
  const courseId = request.nextUrl.searchParams.get('courseId');
  if (!studentId || !courseId) return NextResponse.json({ code: 'INVALID_REQUEST', message: 'courseId and student profile are required', retryable: false }, { status: 400 });
  const enrollment = await prisma.enrollment.findUnique({ where: { studentId_courseId: { studentId, courseId } }, select: { id: true } });
  if (!enrollment) return NextResponse.json({ code: 'FORBIDDEN', message: 'Not enrolled in this course', retryable: false }, { status: 403 });
  const recommendation = await recommendForStudent(studentId, courseId);
  return recommendation
    ? NextResponse.json({ recommendation })
    : NextResponse.json({ code: 'NOT_FOUND', message: 'No active syllabus concepts are available', retryable: true }, { status: 404 });
}
