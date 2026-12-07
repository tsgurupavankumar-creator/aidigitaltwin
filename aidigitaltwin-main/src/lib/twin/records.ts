import { Prisma, type AttendanceStatus, type PrismaClient } from '@prisma/client';
import { applyMastery, observedByConcept } from './mastery';
import type { SyncTask } from './sync';
import { safeExternalUrl } from '@/lib/security/safe-url';
import { learningEventIdempotencyKey } from '@/lib/learning/events';
import { snapshotConceptStates } from '@/lib/learning/quiz-progress';

type Db = PrismaClient | Prisma.TransactionClient;

/** A problem with the input. Routes turn it into HTTP 400 (or the given status) with the message. */
export class RecordError extends Error {
  constructor(message: string, public status = 400, public details?: unknown) { super(message); }
}

export const ATTENDANCE_STATUSES: AttendanceStatus[] = ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'];

async function enrolledSet(db: Db, courseId: string, studentIds: string[]) {
  const rows = await db.enrollment.findMany({ where: { courseId, studentId: { in: studentIds } }, select: { studentId: true } });
  return new Set(rows.map((r) => r.studentId));
}

function assertEnrolled(enrolled: Set<string>, studentIds: string[]) {
  const outsiders = [...new Set(studentIds.filter((id) => !enrolled.has(id)))];
  if (outsiders.length) throw new RecordError('Some students are not enrolled in this course.', 400, { studentIds: outsiders });
}

function assertUnique(ids: string[], what: string) {
  if (new Set(ids).size !== ids.length) throw new RecordError(`Each student may appear only once per ${what}.`);
}

// ---------------------------------------------------------------- attendance

export interface AttendanceInput { studentId: string; status: AttendanceStatus }

export async function saveAttendance(db: Db, courseId: string, lectureId: string, records: AttendanceInput[]) {
  const lecture = await db.lecture.findFirst({ where: { id: lectureId, courseId }, select: { id: true } });
  if (!lecture) throw new RecordError('Lecture not found', 404);
  assertUnique(records.map((r) => r.studentId), 'lecture');
  for (const r of records) if (!ATTENDANCE_STATUSES.includes(r.status)) throw new RecordError(`Invalid status "${r.status}".`);
  const ids = records.map((r) => r.studentId);
  assertEnrolled(await enrolledSet(db, courseId, ids), ids);

  const existing = await db.attendance.findMany({ where: { lectureId, studentId: { in: ids } }, select: { studentId: true, status: true } });
  const before = new Map(existing.map((e) => [e.studentId, e.status]));
  const tasks: SyncTask[] = [];
  let unchanged = 0;
  for (const r of records) {
    if (before.get(r.studentId) === r.status) { unchanged += 1; continue; }
    const saved = await db.attendance.upsert({
      where: { studentId_lectureId: { studentId: r.studentId, lectureId } },
      create: { studentId: r.studentId, lectureId, status: r.status },
      update: { status: r.status },
      select: { id: true, updatedAt: true },
    });
    tasks.push({ studentId: r.studentId, event: 'attendance_marked', sourceKey: `attendance:${saved.id}:${saved.updatedAt.toISOString()}` });
  }
  return { saved: tasks.length, unchanged, tasks };
}

// ---------------------------------------------------------------- grades

export interface GradeInput { studentId: string; marksObtained: number }

export async function saveGrades(db: Db, courseId: string, assignmentId: string, grades: GradeInput[]) {
  const assignment = await db.assignment.findFirst({
    where: { id: assignmentId, courseId },
    select: { id: true, maxMarks: true, questions: { select: { conceptId: true } } },
  });
  if (!assignment) throw new RecordError('Assignment not found', 404);
  assertUnique(grades.map((g) => g.studentId), 'assignment');
  for (const g of grades) {
    if (!Number.isFinite(g.marksObtained) || g.marksObtained < 0 || g.marksObtained > assignment.maxMarks) {
      throw new RecordError(`Marks must be between 0 and ${assignment.maxMarks}.`, 400, { studentId: g.studentId, marksObtained: g.marksObtained });
    }
  }
  const ids = grades.map((g) => g.studentId);
  assertEnrolled(await enrolledSet(db, courseId, ids), ids);

  const existing = await db.submission.findMany({ where: { assignmentId, studentId: { in: ids } }, select: { studentId: true, marksObtained: true, status: true } });
  const before = new Map(existing.map((e) => [e.studentId, e]));
  const conceptIds = [...new Set(assignment.questions.map((q) => q.conceptId).filter((id): id is string => id !== null))];
  const tasks: SyncTask[] = [];
  let unchanged = 0;
  for (const g of grades) {
    const prev = before.get(g.studentId);
    if (prev && prev.status === 'GRADED' && prev.marksObtained === g.marksObtained) { unchanged += 1; continue; }
    const saved = await db.submission.upsert({
      where: { studentId_assignmentId: { studentId: g.studentId, assignmentId } },
      create: { studentId: g.studentId, assignmentId, status: 'GRADED', marksObtained: g.marksObtained },
      update: { status: 'GRADED', marksObtained: g.marksObtained },
      select: { id: true, updatedAt: true },
    });
    // The assignment's questions say which concepts it assesses; without
    // per-question marks, the overall percentage is the evidence for each.
    if (conceptIds.length) {
      const pct = (100 * g.marksObtained) / assignment.maxMarks;
      await applyMastery(db, g.studentId, Object.fromEntries(conceptIds.map((id) => [id, pct])));
    }
    tasks.push({ studentId: g.studentId, event: 'assignment_submitted', sourceKey: `grade:${saved.id}:${saved.updatedAt.toISOString()}` });
  }
  return { saved: tasks.length, unchanged, tasks };
}

// ---------------------------------------------------------------- quiz attempts

export function normalizeAnswer(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export interface GradedQuestion { questionId: string; conceptId: string | null; studentAnswer: string; isCorrect: boolean; correctAnswer: string }

/** Pure grading. Unanswered questions count as wrong; unknown question ids are rejected. */
export function gradeQuiz(
  questions: Array<{ id: string; conceptId: string | null; correctAnswer: string }>,
  answers: Record<string, string>
): GradedQuestion[] {
  const known = new Set(questions.map((q) => q.id));
  const unknown = Object.keys(answers).filter((id) => !known.has(id));
  if (unknown.length) throw new RecordError('Answers include questions that are not in this quiz.', 400, { questionIds: unknown });
  return questions.map((q) => {
    const studentAnswer = typeof answers[q.id] === 'string' ? answers[q.id].slice(0, 2000) : '';
    return {
      questionId: q.id,
      conceptId: q.conceptId,
      studentAnswer,
      isCorrect: studentAnswer !== '' && normalizeAnswer(studentAnswer) === normalizeAnswer(q.correctAnswer),
      correctAnswer: q.correctAnswer,
    };
  });
}

export async function recordQuizAttempt(db: Db, studentId: string, quizId: string, answers: Record<string, string>, elapsedSec = 0) {
  const quiz = await db.quiz.findUnique({ where: { id: quizId }, select: { id: true, courseId: true, ownerStudentId: true, sessionKind: true, targetDifficulty: true, questions: { select: { id: true, conceptId: true, syllabusTopicId: true, difficulty: true, correctAnswer: true } } } });
  if (!quiz || (quiz.ownerStudentId && quiz.ownerStudentId !== studentId)) throw new RecordError('Quiz not found', 404);
  if (!quiz.questions.length) throw new RecordError('This quiz has no questions yet.', 409);
  if (!(await enrolledSet(db, quiz.courseId, [studentId])).has(studentId)) throw new RecordError('Quiz not found', 404);

  const graded = gradeQuiz(quiz.questions, answers);
  const correct = graded.filter((g) => g.isCorrect).length;
  const percentage = Math.round((1000 * correct) / graded.length) / 10;
  let attempt: { id: string };
  try {
    attempt = await db.quizAttempt.create({ data: { studentId, quizId, score: correct, percentage, submissionKey: quiz.sessionKind === 'practice' ? `practice:${quizId}:${studentId}` : undefined }, select: { id: true } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new RecordError('Practice already submitted.', 409);
    throw error;
  }
  await db.quizResponse.createMany({
    data: graded.map((g) => ({ attemptId: attempt.id, questionId: g.questionId, studentAnswer: g.studentAnswer, isCorrect: g.isCorrect })),
  });
  // Practice mastery and time tracking commit with the attempt, never independently.
  if (quiz.sessionKind === 'practice' && quiz.targetDifficulty) {
    const secondsPerQuestion = Math.max(0, Math.floor(elapsedSec / quiz.questions.length));
    const moduleIds = new Set<string>();
    for (const question of quiz.questions) {
      if (!question.syllabusTopicId) continue;
      const hit = graded.find(g => g.questionId === question.id);
      const record = await db.topicMastery.upsert({
        where: { studentId_syllabusTopicId_difficulty: { studentId, syllabusTopicId: question.syllabusTopicId, difficulty: quiz.targetDifficulty } },
        create: { studentId, syllabusTopicId: question.syllabusTopicId, difficulty: quiz.targetDifficulty,
          attemptCount: 1, correctCount: hit?.isCorrect ? 1 : 0, masteryScore: hit?.isCorrect ? 1 : 0,
          totalTimeSec: secondsPerQuestion, lastAttemptAt: new Date() },
        update: { attemptCount: { increment: 1 }, correctCount: { increment: hit?.isCorrect ? 1 : 0 },
          totalTimeSec: { increment: secondsPerQuestion }, lastAttemptAt: new Date() },
      });
      await db.topicMastery.update({ where: { id: record.id }, data: { masteryScore: record.correctCount / record.attemptCount } });
      const topic = await db.syllabusTopic.findUnique({ where: { id: question.syllabusTopicId }, select: { moduleId: true } });
      if (topic) {
        moduleIds.add(topic.moduleId);
        await db.syllabusTopic.update({ where: { id: question.syllabusTopicId }, data: { actualMinutes: { increment: Math.floor(secondsPerQuestion / 60) } } });
      }
    }
    // Track minutes per module once per session, not once per topic.
    for (const moduleId of moduleIds) await db.syllabusModule.update({ where: { id: moduleId }, data: { actualMinutes: { increment: Math.floor(elapsedSec / 60) } } });
  }
  const masteryAnswers = graded.filter((answer): answer is GradedQuestion & { conceptId: string } => answer.conceptId !== null);
  // If conceptId is null (syllabus-topic-only question), skip mastery
  // observation. Grading still records the attempt. See prisma/migrations/*_add_syllabus_langgraph_support.
  const masteryUpdated = masteryAnswers.length
    ? await applyMastery(db, studentId, observedByConcept(masteryAnswers))
    : 0;
  const learningEventIds: string[] = [];
  // Concepts this attempt gives evidence for, with their stored states BEFORE the attempt (B5).
  let progressNodes: Array<{ id: string; title: string }> = [];
  let statesBefore: Awaited<ReturnType<typeof snapshotConceptStates>> = new Map();
  if (db.syllabusNode && db.learningEvent) {
    const topicIds = [...new Set(quiz.questions.map((question) => question.syllabusTopicId).filter((id): id is string => Boolean(id)))];
    if (topicIds.length) {
      const dynamicNodes = await db.syllabusNode.findMany({
        where: { legacyTopicId: { in: topicIds }, lifecycle: 'ACTIVE', version: { courseId: quiz.courseId } },
        select: { id: true, legacyTopicId: true, title: true },
      });
      const nodeByLegacyTopic = new Map(dynamicNodes.map((node) => [node.legacyTopicId, node.id]));
      const attemptsByNode = new Map<string, Array<{ correct: boolean; difficulty: number; occurredAt: string }>>();
      const occurredAt = new Date();
      for (const question of quiz.questions) {
        const nodeId = question.syllabusTopicId ? nodeByLegacyTopic.get(question.syllabusTopicId) : undefined;
        if (!nodeId) continue;
        const answer = graded.find((item) => item.questionId === question.id);
        if (!answer) continue;
        const attempts = attemptsByNode.get(nodeId) ?? [];
        attempts.push({ correct: answer.isCorrect, difficulty: question.difficulty, occurredAt: occurredAt.toISOString() });
        attemptsByNode.set(nodeId, attempts);
      }
      progressNodes = dynamicNodes.filter((node) => attemptsByNode.has(node.id)).map((node) => ({ id: node.id, title: node.title }));
      if (db.studentConceptState) statesBefore = await snapshotConceptStates(db, studentId, progressNodes.map((node) => node.id));
      for (const [nodeId, attempts] of attemptsByNode) {
        const event = await db.learningEvent.create({
          data: {
            idempotencyKey: learningEventIdempotencyKey('quiz-attempt', attempt.id, nodeId),
            studentId,
            courseId: quiz.courseId,
            nodeId,
            type: 'QUIZ_ATTEMPT',
            payload: { attempts },
            occurredAt,
          },
          select: { id: true },
        });
        learningEventIds.push(event.id);
      }
    }
  }
  const task: SyncTask = { studentId, event: 'quiz_attempted', sourceKey: `quiz-attempt:${attempt.id}` };
  return { attemptId: attempt.id, score: correct, total: graded.length, percentage, masteryUpdated, graded, learningEventIds, progressNodes, statesBefore, tasks: [task] };
}

// ---------------------------------------------------------------- assignment submission

export interface SubmittedWork { content?: string | null; link?: string | null }

/** A link must be an http(s) URL; the typed answer is limited to 10,000 characters. */
export function checkWork(work: SubmittedWork) {
  const content = work.content?.trim() || null;
  const link = work.link?.trim() || null;
  if (!content && !link) throw new RecordError('Add your answer or a link to your work before submitting.', 400);
  if (content && content.length > 10_000) throw new RecordError('The answer is too long (max 10,000 characters).', 400);
  if (link) {
    if (!safeExternalUrl(link)) throw new RecordError('The link is not a valid web address; it must start with https:// or http:// and contain no credentials.', 400);
  }
  return { content, link };
}

export async function submitAssignment(db: Db, studentId: string, assignmentId: string, work: SubmittedWork, now = new Date()) {
  const { content, link } = checkWork(work);
  const assignment = await db.assignment.findUnique({ where: { id: assignmentId }, select: { id: true, courseId: true, dueDate: true } });
  if (!assignment || !(await enrolledSet(db, assignment.courseId, [studentId])).has(studentId)) throw new RecordError('Assignment not found', 404);
  const existing = await db.submission.findUnique({ where: { studentId_assignmentId: { studentId, assignmentId } }, select: { status: true } });
  if (existing?.status === 'GRADED') throw new RecordError('This assignment has already been graded.', 409);
  const status = now > assignment.dueDate ? 'LATE' : 'SUBMITTED';
  const saved = await db.submission.upsert({
    where: { studentId_assignmentId: { studentId, assignmentId } },
    create: { studentId, assignmentId, status, submittedAt: now, content, link },
    update: { status, submittedAt: now, content, link },
    select: { id: true, status: true, submittedAt: true, updatedAt: true },
  });
  return {
    submission: { id: saved.id, status: saved.status, submittedAt: saved.submittedAt },
    tasks: [{ studentId, event: 'assignment_submitted', sourceKey: `submission:${saved.id}:${saved.updatedAt.toISOString()}` } as SyncTask],
  };
}
