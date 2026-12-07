/**
 * Demo data for the dynamic learning twin (called at the end of prisma/seed.ts).
 *
 * Nothing here writes mastery numbers directly. It builds each course's syllabus with the real
 * versioning service (persistSyllabusVersion), records each student's learning history as real
 * ANSWER_EVAL learning events, and lets the real projection (projectLearningEvent) compute every
 * StudentConceptState — exactly as if the students had answered those questions in the app.
 * Histories differ per student, so the twins diverge (Scenario 7).
 */
import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { persistSyllabusVersion, type SyllabusTreeNode } from '../src/lib/learning/syllabus-version';
import { projectLearningEvent } from '../src/lib/learning/events';

type Concept = { id: string; name: string };
type Student = { id: string; fullName: string };
const DAY = 86_400_000;

/** Course layout: modules → concept names (must match prisma/seed.ts) + a few sub-topics without quizzes. */
const LAYOUT: Record<string, { modules: Array<{ name: string; description: string; concepts: string[] }>; subtopics: Record<string, string[]>; descriptions: Record<string, string> }> = {
  CS301: {
    modules: [
      { name: 'Database Design', description: 'Modelling data and querying it correctly.', concepts: ['ER Model', 'Relational Algebra', 'Normalization', 'SQL', 'Indexing'] },
      { name: 'Transaction Management', description: 'Keeping data correct under concurrency and failure.', concepts: ['Transactions', 'Concurrency Control', 'Recovery'] },
    ],
    subtopics: { SQL: ['Joins', 'Subqueries and views'], Transactions: ['ACID properties'] },
    descriptions: {
      'ER Model': 'Entities, attributes, relationships and cardinality; mapping an ER diagram to tables.',
      'Relational Algebra': 'Selection, projection, join and set operations as the basis of SQL.',
      Normalization: 'Functional dependencies and normal forms (1NF–BCNF) to remove redundancy.',
      SQL: 'Defining, querying and changing relational data with SQL.',
      Indexing: 'B+-tree and hash indexes and when they speed up queries.',
      Transactions: 'ACID properties and how a DBMS groups operations into transactions.',
      'Concurrency Control': 'Schedules, serialisability, locking and two-phase locking.',
      Recovery: 'Logging, checkpoints and undo/redo recovery after failure.',
    },
  },
  CS302: {
    modules: [
      { name: 'Process Management', description: 'How the OS runs and coordinates processes.', concepts: ['Scheduling', 'Process Sync', 'Deadlocks'] },
      { name: 'Storage Management', description: 'Memory and file systems.', concepts: ['Memory Management', 'File Systems'] },
    ],
    subtopics: { Deadlocks: ['Banker’s algorithm'] },
    descriptions: {
      Scheduling: 'CPU scheduling algorithms: FCFS, SJF, round robin and priority.',
      'Process Sync': 'Critical sections, semaphores and monitors.',
      Deadlocks: 'Conditions for deadlock, prevention, avoidance and detection.',
      'Memory Management': 'Paging, segmentation and virtual memory.',
      'File Systems': 'File allocation, directories and free-space management.',
    },
  },
};

/** Per-student histories: [concept, days ago, correct] — deliberately different students. */
const HISTORY: Record<string, Array<[string, number, boolean]>> = {
  // Strong at design, weak at transactions; Indexing practised long ago (stale).
  0: [['ER Model', 9, true], ['ER Model', 7, true], ['ER Model', 4, true], ['ER Model', 2, true],
    ['Relational Algebra', 8, true], ['Relational Algebra', 5, true], ['Relational Algebra', 3, false], ['Relational Algebra', 1, true],
    ['SQL', 6, true], ['SQL', 4, true], ['SQL', 2, true], ['Normalization', 5, true], ['Normalization', 3, false], ['Normalization', 1, true],
    ['Transactions', 6, false], ['Transactions', 3, false], ['Transactions', 1, true], ['Concurrency Control', 4, false], ['Concurrency Control', 2, false],
    ['Indexing', 48, true], ['Indexing', 46, true],
    ['Scheduling', 5, true], ['Scheduling', 2, true], ['Memory Management', 3, false]],
  // The opposite profile; a weak prerequisite (ER Model) under a practised dependant (Relational Algebra).
  1: [['Transactions', 8, true], ['Transactions', 5, true], ['Transactions', 2, true], ['Concurrency Control', 7, true], ['Concurrency Control', 4, true], ['Concurrency Control', 1, false],
    ['Recovery', 6, true], ['Recovery', 3, true], ['ER Model', 6, false], ['ER Model', 3, false], ['ER Model', 1, true],
    ['Relational Algebra', 5, true], ['Relational Algebra', 2, true],
    ['Memory Management', 6, true], ['Memory Management', 3, true], ['Deadlocks', 4, false], ['Deadlocks', 1, false]],
  // Mixed, lighter history; Normalization practised long ago (stale).
  2: [['SQL', 7, true], ['SQL', 5, false], ['SQL', 3, true], ['SQL', 1, false], ['Indexing', 4, false], ['Indexing', 2, true],
    ['ER Model', 6, true], ['ER Model', 3, true], ['Normalization', 41, true], ['Normalization', 39, true],
    ['Process Sync', 5, false], ['Process Sync', 2, true]],
};

/** Faculty-curated resources on some concepts (others are left empty to show "Request resources"). */
const RESOURCES: Record<string, Array<{ kind: 'NOTE' | 'EXAMPLE' | 'PRACTICE' | 'VIDEO'; title: string; url?: string; contentRef?: string }>> = {
  'ER Model': [
    { kind: 'NOTE', title: 'ER modelling in five steps', contentRef: 'List the entities, give each a key, add attributes, connect entities with relationships and mark each relationship’s cardinality (1:1, 1:N, M:N). An M:N relationship becomes its own table.' },
    { kind: 'EXAMPLE', title: 'Entity–relationship model (reference)', url: 'https://en.wikipedia.org/wiki/Entity%E2%80%93relationship_model' },
  ],
  SQL: [
    { kind: 'EXAMPLE', title: 'PostgreSQL tutorial: joins between tables', url: 'https://www.postgresql.org/docs/current/tutorial-join.html' },
    { kind: 'PRACTICE', title: 'Practice: write the join', contentRef: 'Tables students(id, name) and enrollments(student_id, course_code). Write one query listing every student’s name with each course code they take, including students with no enrolment.' },
  ],
  Normalization: [
    { kind: 'NOTE', title: 'Spotting partial and transitive dependencies', contentRef: '2NF removes attributes that depend on only part of a composite key; 3NF removes attributes that depend on another non-key attribute.' },
  ],
  Scheduling: [
    { kind: 'EXAMPLE', title: 'Round robin worked example', contentRef: 'Quantum 4 ms; P1 = 10 ms, P2 = 4 ms, P3 = 6 ms arrive at 0. Order: P1(0–4), P2(4–8), P3(8–12), P1(12–16), P3(16–18), P1(18–20).' },
  ],
};

export async function seedLearningTwin(prisma: PrismaClient, courses: Array<{ id: string; code: string }>, allConcepts: Concept[][], students: Student[]) {
  for (const [courseIndex, course] of courses.entries()) {
    const layout = LAYOUT[course.code];
    if (!layout) continue;
    const conceptByName = new Map(allConcepts[courseIndex].map((c) => [c.name, c]));

    // 1. The uploaded syllabus (legacy CourseSyllabus/Module/Topic), with seeded quiz questions linked to it.
    const syllabus = await prisma.courseSyllabus.create({ data: {
      studentId: students[0].id, courseId: course.id, version: 1, originalFileName: `${course.code}-syllabus.pdf`,
      mimeType: 'application/pdf', fileSizeBytes: 48_000, parseStatus: 'PARSED',
    } });
    const topicIdByConcept = new Map<string, string>();
    for (const [mi, mod] of layout.modules.entries()) {
      const m = await prisma.syllabusModule.create({ data: { syllabusId: syllabus.id, name: mod.name, description: mod.description, orderIndex: mi } });
      for (const [ti, name] of mod.concepts.entries()) {
        const concept = conceptByName.get(name);
        if (!concept) throw Error(`Seed layout mismatch: ${course.code} has no concept ${name}`);
        const topic = await prisma.syllabusTopic.create({ data: { moduleId: m.id, name, description: layout.descriptions[name], orderIndex: ti, conceptId: concept.id } });
        topicIdByConcept.set(name, topic.id);
        await prisma.question.updateMany({ where: { conceptId: concept.id, quizId: { not: null } }, data: { syllabusTopicId: topic.id } });
      }
    }

    // 2. The dynamic syllabus version, through the real versioning service.
    const tree: SyllabusTreeNode[] = layout.modules.map((mod, mi) => ({
      kind: 'UNIT', title: mod.name, orderIndex: mi, metadata: { description: mod.description },
      children: mod.concepts.map((name, ci) => ({
        kind: 'CHAPTER' as const, title: name, orderIndex: ci, legacyTopicId: topicIdByConcept.get(name), metadata: { description: layout.descriptions[name] },
        children: (layout.subtopics[name] ?? []).map((sub, si) => ({ kind: 'TOPIC' as const, title: sub, orderIndex: si })),
      })),
    }));
    const { version, nodeIdsByStableKey } = await persistSyllabusVersion(prisma, {
      courseId: course.id, sourceDocHash: createHash('sha256').update(`seed:${course.code}:v1`).digest('hex'), nodes: tree,
    });
    const nodes = await prisma.syllabusNode.findMany({ where: { versionId: version.id }, select: { id: true, title: true, legacyTopicId: true } });
    const nodeByConcept = new Map(nodes.filter((n) => n.legacyTopicId).map((n) => [n.title, n.id]));
    void nodeIdsByStableKey;

    // 3. Prerequisite edges from the course's concept graph (prerequisite → dependant).
    const edges = await prisma.conceptEdge.findMany({ where: { prerequisite: { courseId: course.id } }, select: { prerequisite: { select: { name: true } }, dependent: { select: { name: true } } } });
    for (const e of edges) {
      const source = nodeByConcept.get(e.prerequisite.name);
      const target = nodeByConcept.get(e.dependent.name);
      if (source && target) await prisma.conceptPrerequisite.create({ data: { sourceNodeId: source, targetNodeId: target, type: 'REQUIRED', strength: 1 } });
    }

    // 4. Faculty resources on some concepts.
    for (const [name, list] of Object.entries(RESOURCES)) {
      const nodeId = nodeByConcept.get(name);
      if (!nodeId) continue;
      for (const [i, r] of list.entries()) {
        const res = await prisma.learningResource.create({ data: { nodeId, kind: r.kind, title: r.title, url: r.url ?? null, contentRef: r.contentRef ?? null, safeUrl: Boolean(r.url), orderIndex: i } });
        await prisma.learningResourceRevision.create({ data: { resourceId: res.id, revision: 1, title: r.title, url: r.url ?? null, contentRef: r.contentRef ?? null } });
      }
    }

    // 5. Learning histories as real events, projected by the real engine (oldest first).
    for (const [si, student] of students.entries()) {
      const history = (HISTORY[si] ?? []).filter(([name]) => nodeByConcept.has(name)).sort((a, b) => b[1] - a[1]);
      for (const [hi, [name, daysAgo, correct]] of history.entries()) {
        const event = await prisma.learningEvent.create({ data: {
          studentId: student.id, courseId: course.id, nodeId: nodeByConcept.get(name)!, type: 'ANSWER_EVAL',
          occurredAt: new Date(Date.now() - daysAgo * DAY - (hi + 1) * 60_000),
          idempotencyKey: `seed:${course.code}:${si}:${hi}`, payload: { attempts: [{ correct, difficulty: 3 }] },
        } });
        await projectLearningEvent(event.id);
      }
    }
    const states = await prisma.studentConceptState.count({ where: { node: { versionId: version.id } } });
    console.log(`Created dynamic syllabus v${version.version} for ${course.code}: ${nodes.length} nodes, ${edges.length} prerequisites, ${states} concept states from real learning events`);
  }
}
