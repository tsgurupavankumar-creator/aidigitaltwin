import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/twin/access';
import { loadQuizProgress } from '@/lib/learning/quiz-progress';

type Context = { params: Promise<{ quizId: string }> };
export async function GET(request: NextRequest, context: Context) {
  const auth = await requireUser('student');
  if (!auth.ok) return auth.error;
  const studentId = auth.user.student?.id;
  if (!studentId) return NextResponse.json({ code: 'FORBIDDEN' }, { status: 403 });
  const { quizId } = await context.params;
  const requestedAttemptId = request.nextUrl.searchParams.get('attemptId');
  const attempt = await prisma.quizAttempt.findFirst({
    where: { quizId, studentId, ...(requestedAttemptId ? { id: requestedAttemptId } : {}) },
    orderBy: { createdAt: 'desc' },
    include: { quiz: { select: { title: true, courseId: true, course: { select: { code: true } } } }, responses: { include: { question: { select: { options: true, correctAnswer: true, concept: { select: { name: true } }, syllabusTopic: { select: { name: true } } } } } } },
  });
  if (!attempt) return NextResponse.json({ code: 'NOT_FOUND', message: 'Quiz result not found' }, { status: 404 });
  const conceptStates = await loadQuizProgress(prisma, studentId, attempt.id);
  return NextResponse.json({
    attemptId: attempt.id, quizId, quizTitle: attempt.quiz.title,
    courseId: attempt.quiz.courseId, courseCode: attempt.quiz.course.code,
    score: attempt.score, total: attempt.responses.length, percentage: attempt.percentage,
    results: attempt.responses.map((r) => ({
      questionId: r.questionId, studentAnswer: r.studentAnswer, correctAnswer: r.question.correctAnswer,
      isCorrect: r.isCorrect, concept: r.question.syllabusTopic?.name ?? r.question.concept?.name ?? 'Unmapped',
      prompt: r.question.options && typeof r.question.options === 'object' && !Array.isArray(r.question.options) && 'prompt' in r.question.options && typeof r.question.options.prompt === 'string' ? r.question.options.prompt : undefined,
    })),
    // Real before/after StudentConceptState readings recorded when this attempt was submitted.
    // Older attempts (before this was recorded) and quizzes not mapped to the syllabus have none.
    conceptStates: conceptStates ?? [],
    conceptStatesAvailable: conceptStates !== null,
    source: 'backend',
  });
}
