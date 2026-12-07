import { NextRequest, NextResponse } from 'next/server';
import { requireEnrolledStudent } from '@/lib/twin/access';
import { startDiagnostic } from '@/lib/learning/diagnostics';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';
import { displayQuestion } from '@/lib/twin/quiz';

const schema = z.object({ courseId: z.string().min(1) }).strict();
export async function POST(request: NextRequest) {
  const payload = schema.safeParse(await request.json().catch(() => null));
  if (!payload.success) return NextResponse.json({ code: 'INVALID_REQUEST' }, { status: 400 });
  const access = await requireEnrolledStudent(payload.data.courseId);
  if (!access.ok) return access.error;
  const result = await startDiagnostic(access.studentId, payload.data.courseId);
  if (!result.assessment) return NextResponse.json({ ...result, targets: [], questions: [] });
  // Only genuine stored questions with an explicit syllabus-topic mapping are assessable.
  const nodes = await prisma.syllabusNode.findMany({
    where: { id: { in: result.nodeIds }, version: { courseId: payload.data.courseId } },
    select: { id: true, legacyTopicId: true, title: true },
  });
  // Students see concept names, never database ids.
  const titleById = new Map(nodes.map((node) => [node.id, node.title]));
  const targets = result.nodeIds.filter((id) => titleById.has(id)).map((id) => ({ id, title: titleById.get(id)! }));
  const questions: Array<{ nodeId: string; questionId: string; prompt: string; choices: string[] }> = [];
  for (const node of nodes) {
    if (!node.legacyTopicId) continue;
    const question = await prisma.question.findFirst({
      where: { syllabusTopicId: node.legacyTopicId, quiz: { courseId: payload.data.courseId } },
      select: { id: true, options: true, type: true },
      orderBy: { createdAt: 'asc' },
    });
    if (question) {
      const view = displayQuestion(question.options, question.type, node.id, questions.length);
      questions.push({ nodeId: node.id, questionId: question.id, prompt: view.prompt, choices: view.choices });
    }
  }
  await prisma.diagnosticAssessment.update({ where: { id: result.assessment.id }, data: { coverageJson: { nodeIds: result.nodeIds, questionIds: questions.map((q) => q.questionId) } } });
  return NextResponse.json({ ...result, targets, questions, insufficientEvidence: questions.length === 0 });
}
