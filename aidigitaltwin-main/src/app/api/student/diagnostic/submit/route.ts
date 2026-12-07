import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/twin/access';
import { projectLearningEvent } from '@/lib/learning/events';

const schema = z.object({ assessmentId: z.string().min(1), answers: z.array(z.object({ questionId: z.string().min(1), answer: z.string().max(2000) }).strict()).min(1).max(100) }).strict();
export async function POST(req: NextRequest) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const studentId = auth.user.student?.id;
  if (!studentId) return NextResponse.json({ code: 'FORBIDDEN' }, { status: 403 });
  const input = schema.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ code: 'INVALID_REQUEST' }, { status: 400 });
  const assessment = await prisma.diagnosticAssessment.findFirst({ where: { id: input.data.assessmentId, studentId } });
  if (!assessment) return NextResponse.json({ code: 'NOT_FOUND' }, { status: 404 });
  if (assessment.completedAt) return NextResponse.json({ code: 'ALREADY_SUBMITTED' }, { status: 409 });
  const coverage = assessment.coverageJson as { nodeIds?: unknown; questionIds?: unknown };
  const nodeIds = Array.isArray(coverage.nodeIds) ? coverage.nodeIds.filter((v): v is string => typeof v === 'string') : [];
  const nodes = await prisma.syllabusNode.findMany({ where: { id: { in: nodeIds }, version: { courseId: assessment.courseId }, lifecycle: 'ACTIVE' }, select: { id: true, legacyTopicId: true } });
  const byTopic = new Map(nodes.filter((node) => node.legacyTopicId).map((node) => [node.legacyTopicId!, node.id]));
  const questions = await prisma.question.findMany({ where: { id: { in: input.data.answers.map((answer) => answer.questionId) }, quiz: { courseId: assessment.courseId } }, select: { id: true, correctAnswer: true, syllabusTopicId: true, difficulty: true } });
  const byQuestion = new Map(questions.map((q) => [q.id, q]));
  const allowedQuestionIds = new Set(Array.isArray(coverage.questionIds) ? coverage.questionIds.filter((id): id is string => typeof id === 'string') : []);
  const distinct = new Set<string>();
  const evaluations: Array<{ nodeId: string; correct: boolean; difficulty: number }> = [];
  for (const answer of input.data.answers) {
    const question = byQuestion.get(answer.questionId);
    const nodeId = question?.syllabusTopicId ? byTopic.get(question.syllabusTopicId) : null;
    if (!question || !nodeId || !allowedQuestionIds.has(answer.questionId) || distinct.has(nodeId)) return NextResponse.json({ code: 'INVALID_QUESTION', message: 'Question is not eligible for this assessment' }, { status: 400 });
    distinct.add(nodeId);
    evaluations.push({ nodeId, correct: answer.answer.trim().toLowerCase() === question.correctAnswer.trim().toLowerCase(), difficulty: question.difficulty });
  }
  const ids = await prisma.$transaction(async (tx) => {
    const claimed = await tx.diagnosticAssessment.updateMany({ where: { id: assessment.id, studentId, completedAt: null }, data: { completedAt: new Date() } });
    if (!claimed.count) return null;
    const created = [];
    for (const ev of evaluations) {
      created.push(await tx.learningEvent.create({ data: { studentId, courseId: assessment.courseId, nodeId: ev.nodeId, type: 'ANSWER_EVAL', idempotencyKey: `diagnostic-answer:${assessment.id}:${ev.nodeId}`, occurredAt: new Date(), payload: { attempts: [{ correct: ev.correct, difficulty: ev.difficulty }] } }, select: { id: true } }));
    }
    return created.map((ev) => ev.id);
  });
  if (!ids) return NextResponse.json({ code: 'ALREADY_SUBMITTED' }, { status: 409 });
  let projected = 0;
  for (const id of ids) {
    try { await projectLearningEvent(id); projected++; }
    catch (err) { console.error('[DIAGNOSTIC_PROJECTION_FAILED]', id, err instanceof Error ? err.message : 'unknown'); }
  }
  return NextResponse.json({ assessmentId: assessment.id, evaluated: evaluations.length, projected, pendingProjection: ids.length - projected, untouchedConceptsRemainUnassessed: true });
}
