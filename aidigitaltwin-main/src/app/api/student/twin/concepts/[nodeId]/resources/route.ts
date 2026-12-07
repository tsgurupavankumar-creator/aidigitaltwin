import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/twin/access';

type Context = { params: Promise<{ nodeId: string }> };

/**
 * A student asks their faculty for learning resources on a concept (Concept Detail → "Request
 * resources"). Recorded as a RESOURCE_REQUEST learning event (it does not affect mastery) and shown to
 * the course's faculty on their Learning resources page. At most one request per student, concept and day.
 */
export async function POST(_req: Request, context: Context) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const studentId = auth.user.student?.id;
  if (!studentId) return NextResponse.json({ code: 'FORBIDDEN' }, { status: 403 });
  const { nodeId } = await context.params;
  const node = await prisma.syllabusNode.findFirst({
    where: { id: nodeId, lifecycle: 'ACTIVE', version: { course: { enrollments: { some: { studentId } } } } },
    select: { id: true, version: { select: { courseId: true } } },
  });
  if (!node) return NextResponse.json({ code: 'NOT_FOUND', message: 'Concept not found' }, { status: 404 });
  const day = new Date().toISOString().slice(0, 10);
  try {
    await prisma.learningEvent.create({ data: {
      studentId, courseId: node.version.courseId, nodeId, type: 'RESOURCE_REQUEST',
      idempotencyKey: `resource-request:${studentId}:${nodeId}:${day}`, payload: {}, occurredAt: new Date(),
    } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ requested: true, alreadyRequested: true, message: 'You already asked for resources on this concept today. Your faculty can see the request.' }, { status: 202 });
    }
    throw error;
  }
  return NextResponse.json({ requested: true, alreadyRequested: false, message: 'Request sent. Your faculty will see it on their Learning resources page.' }, { status: 202 });
}
