/**
 * Builds an isolated, realistic course in the scratch database for real-DB tests:
 * a course owned by the seeded faculty member, the seeded student enrolled, an uploaded syllabus
 * (CourseSyllabus → SyllabusModule → SyllabusTopic), a quiz whose questions are mapped to those
 * topics, and an active SyllabusVersion whose TOPIC nodes point at the topics (legacyTopicId).
 * Deleting the course cascades to everything created here.
 */
import type { PrismaClient } from '@prisma/client';

export interface TopicSpec { key: string; withQuestion?: boolean; correctAnswer?: string }
export interface Fixture {
  courseId: string;
  studentId: string;
  studentUserId: string;
  facultyUserId: string;
  versionId: string;
  nodes: Record<string, string>;
  questions: Record<string, { id: string; correctAnswer: string }>;
  cleanup: () => Promise<void>;
}

export async function buildCourse(db: PrismaClient, topics: TopicSpec[], label = 'fixture'): Promise<Fixture> {
  const enrolled = await db.enrollment.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { student: { select: { id: true, userId: true } }, course: { select: { facultyId: true, credits: true, semester: true, department: true } } },
  });
  if (!enrolled?.course.facultyId) throw Error('Scratch database needs the demo seed (an enrolled student and a course with faculty)');
  const faculty = await db.faculty.findUniqueOrThrow({ where: { id: enrolled.course.facultyId }, select: { userId: true } });
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const course = await db.course.create({
    data: { code: `T${suffix}`, name: `Scratch ${label}`, credits: enrolled.course.credits, semester: enrolled.course.semester, department: enrolled.course.department, facultyId: enrolled.course.facultyId },
  });
  const cleanup = async () => { await db.course.deleteMany({ where: { id: course.id } }); };
  try {
    const studentId = enrolled.student.id;
    await db.enrollment.create({ data: { studentId, courseId: course.id } });
    const syllabus = await db.courseSyllabus.create({
      data: { studentId, courseId: course.id, version: 1, originalFileName: `${label}.pdf`, mimeType: 'application/pdf', fileSizeBytes: 1000, parseStatus: 'PARSED' },
    });
    const mod = await db.syllabusModule.create({ data: { syllabusId: syllabus.id, name: 'Module 1', orderIndex: 0 } });
    const quiz = await db.quiz.create({ data: { courseId: course.id, title: `${label} bank`, durationMins: 30 } });
    const version = await db.syllabusVersion.create({ data: { courseId: course.id, version: 1, sourceDocHash: `${label}-${suffix}` } });
    const nodes: Record<string, string> = {};
    const questions: Fixture['questions'] = {};
    for (const [i, t] of topics.entries()) {
      const topic = await db.syllabusTopic.create({ data: { moduleId: mod.id, name: t.key, orderIndex: i } });
      const node = await db.syllabusNode.create({ data: { versionId: version.id, kind: 'TOPIC', title: t.key, stableKey: t.key, orderIndex: i, legacyTopicId: topic.id } });
      nodes[t.key] = node.id;
      if (t.withQuestion !== false) {
        const correctAnswer = t.correctAnswer ?? `answer-${t.key}`;
        const q = await db.question.create({
          data: { quizId: quiz.id, syllabusTopicId: topic.id, type: 'SHORT_ANSWER', difficulty: 3, correctAnswer, options: { prompt: `What is ${t.key}?`, choices: [] } },
        });
        questions[t.key] = { id: q.id, correctAnswer };
      }
    }
    return { courseId: course.id, studentId, studentUserId: enrolled.student.userId, facultyUserId: faculty.userId, versionId: version.id, nodes, questions, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/** An empty isolated course (no syllabus yet) with the seeded student enrolled. */
export async function emptyCourse(db: PrismaClient, label = 'empty') {
  const enrolled = await db.enrollment.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { student: { select: { id: true, userId: true } }, course: { select: { facultyId: true, credits: true, semester: true, department: true } } },
  });
  if (!enrolled?.course.facultyId) throw Error('Scratch database needs the demo seed');
  const course = await db.course.create({
    data: { code: `E${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`, name: `Scratch ${label}`, credits: enrolled.course.credits, semester: enrolled.course.semester, department: enrolled.course.department, facultyId: enrolled.course.facultyId },
  });
  await db.enrollment.create({ data: { studentId: enrolled.student.id, courseId: course.id } });
  return { courseId: course.id, studentId: enrolled.student.id, studentUserId: enrolled.student.userId, cleanup: async () => { await db.course.deleteMany({ where: { id: course.id } }); } };
}

/** Records real learning evidence the normal way: an ANSWER_EVAL event, then the real projection. */
export async function answer(db: PrismaClient, project: (id: string) => Promise<unknown>, a: { studentId: string; courseId: string; nodeId: string; correct: boolean; daysAgo?: number }) {
  const ev = await db.learningEvent.create({ data: {
    studentId: a.studentId, courseId: a.courseId, nodeId: a.nodeId, type: 'ANSWER_EVAL',
    occurredAt: new Date(Date.now() - (a.daysAgo ?? 0) * 86_400_000 - 60_000),
    idempotencyKey: `answer:${crypto.randomUUID()}`, payload: { attempts: [{ correct: a.correct, difficulty: 3 }] },
  } });
  await project(ev.id);
  return ev.id;
}
