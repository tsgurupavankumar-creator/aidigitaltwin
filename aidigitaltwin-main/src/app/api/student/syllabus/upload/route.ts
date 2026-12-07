import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/api-auth';
import { prisma } from '@/lib/prisma';
import { SyllabusParseResultSchema, SyllabusUploadRequestSchema } from '@/lib/validation/syllabus';
import { closestCourseConcept } from '../concept-matching';
import { checkRateLimit } from '@/lib/auth/rate-limit';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { persistSyllabusVersion, type SyllabusTreeNode } from '@/lib/learning/syllabus-version';

export const runtime = 'nodejs';
const LIMIT = 10 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const auth = await requireRole('student');
  if ('error' in auth) return auth.error;
  const studentId = auth.user.student!.id;
  const tierEnabled = process.env.PRACTICE_TIER_ENABLED === 'true';
  const fail = async (code: string, message: string, status: number) => {
    try {
      await prisma.agentLog.create({ data: {
        studentId, agentType: 'QUIZ', status: 'FAILED',
        input: { action: 'syllabus_upload', code }, output: { message }, triggeredBy: 'student',
      } });
    } catch (error) { console.error('[SYLLABUS_AUDIT_FAILED]', error); }
    return NextResponse.json({ error: code, message }, { status });
  };
  const declaredSize = Number(request.headers.get('content-length'));
  if (declaredSize > LIMIT + 1024 * 1024) return fail('TOO_LARGE', 'PDF must be 10 MB or smaller.', 413);
  let form: FormData;
  try { form = await request.formData(); }
  catch { return fail('INVALID_FORM', 'Unable to read the uploaded PDF.', 400); }
  const file = form.get('file');
  const courseId = form.get('courseId');
  if (!(file instanceof File) || typeof courseId !== 'string') return fail('INVALID_FILE', 'Choose a PDF and a course.', 400);
  const metadata = SyllabusUploadRequestSchema.safeParse({ originalFileName: file.name, mimeType: file.type, fileSizeBytes: file.size });
  if (!metadata.success) return fail('INVALID_FILE', metadata.error.issues[0]?.message ?? 'Invalid PDF.', 400);
  if (file.size > LIMIT) return fail('TOO_LARGE', 'PDF must be 10 MB or smaller.', 413);
  const enrolled = await prisma.enrollment.findUnique({ where: { studentId_courseId: { studentId, courseId } } });
  if (!enrolled) return fail('FORBIDDEN_COURSE', 'You are not enrolled in this course.', 403);
  const quota = checkRateLimit(`ai:syllabus:${studentId}`, { max: 20, windowMs: 60 * 60 * 1000 });
  if (!quota.allowed) return NextResponse.json({ error: 'AI_QUOTA_EXCEEDED', message: 'Hourly syllabus-upload limit reached.' }, { status: 429, headers: { 'Retry-After': String(Math.ceil(quota.retryAfterMs / 1000)) } });
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 5).toString() !== '%PDF-') return fail('INVALID_PDF', 'The uploaded file is not a valid PDF.', 400);
  if (bytes.includes(Buffer.from('/Encrypt'))) return fail('ENCRYPTED_PDF', 'Password-protected PDFs are not supported.', 422);
  if (bytes.length < 100) return fail('EMPTY_PDF', 'This PDF is empty or incomplete.', 422);
  const sourceDocHash = createHash('sha256').update(bytes).digest('hex');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35000);
  let parsed: ReturnType<typeof SyllabusParseResultSchema.parse>;
  let sourceText: string | null = null;
  try {
    const url = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
    const response = await fetch(`${url}/syllabus/parse`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-internal-service-token': process.env.INTERNAL_SERVICE_SECRET || '' }, body: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), signal: controller.signal, cache: 'no-store' });
    if (!response.ok) return fail(response.status === 422 ? 'PARSE_FAILED' : 'PARSER_UNAVAILABLE', response.status === 422 ? 'The PDF could not be parsed. Check that it contains readable text.' : 'Syllabus parser is unavailable. Please try again.', response.status === 422 ? 422 : 503);
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== 'object') return fail('INVALID_PARSER_OUTPUT', 'The parser returned an invalid response.', 502);
    const envelope = payload as { degraded?: unknown; error?: unknown; parsed?: unknown };
    if (envelope.degraded === true) {
      return fail('PARSE_FAILED', typeof envelope.error === 'string' ? envelope.error : 'The PDF could not be parsed.', 422);
    }
    const result = SyllabusParseResultSchema.safeParse(envelope.parsed);
    if (!result.success) return fail('INVALID_PARSER_OUTPUT', 'The parser returned an invalid syllabus structure.', 502);
    parsed = result.data;
    sourceText = typeof (envelope as { sourceText?: unknown }).sourceText === 'string'
      ? (envelope as { sourceText: string }).sourceText.slice(0, 60000) : null;
  } catch (error) {
    return fail(error instanceof Error && error.name === 'AbortError' ? 'PARSER_TIMEOUT' : 'PARSER_UNAVAILABLE', error instanceof Error && error.name === 'AbortError' ? 'Parsing timed out. Please retry.' : 'Syllabus parser is unavailable. Please retry later.', 503);
  } finally { clearTimeout(timeout); }

  
  for (let versionAttempt = 0; versionAttempt < 3; versionAttempt++) {
  try {
    const result = await prisma.$transaction(async (tx) => {
      // Match against concepts already in this course before creating any new ones.
      // A fuzzy match above 0.85 reuses mastery and prerequisite records.
      const names = [...new Set(parsed.modules.flatMap(module =>
        module.topics.map(topic => topic.name.trim()).filter(Boolean)))];
      const existingConcepts = await tx.concept.findMany({
        where: { courseId }, select: { id: true, name: true },
      });
      const conceptByName = new Map<string, string>();
      const unmatched: string[] = [];
      const candidates = [...existingConcepts];
      for (const name of names) {
        const match = closestCourseConcept(name, candidates);
        if (match) {
          conceptByName.set(name, match.id);
        } else {
          unmatched.push(name);
          // In v28, unmatched topics remain independent of the static concept graph.
          if (tierEnabled) continue;
          // Preserve quiz-to-mastery links even for wholly new syllabus concepts;
          // the audit records that no pre-existing concept could be matched.
          const created = await tx.concept.create({
            data: { courseId, name, difficulty: 3,
              orderIndex: await tx.concept.count({ where: { courseId } }) },
            select: { id: true, name: true },
          });
          conceptByName.set(name, created.id);
          candidates.push(created);
        }
      }
      if (unmatched.length) {
        await tx.agentLog.create({ data: {
          studentId, agentType: 'QUIZ', status: 'COMPLETED',
          triggeredBy: 'student:syllabus_concept_matching',
          input: { courseId, threshold: 0.85, topicCount: names.length },
          output: { unmatched, createdConceptCount: tierEnabled ? 0 : unmatched.length,
            note: tierEnabled
              ? 'Unmatched syllabus topics remain independent of faculty concepts; no prior mastery is inferred.'
              : 'Unmatched syllabus topics were created as new concepts; no prior mastery is inferred.' },
        } });
      }

      const last = await tx.courseSyllabus.findFirst({
        where: { studentId, courseId },
        orderBy: { version: 'desc' },
        select: { version: true }
      });

      if (tierEnabled) await tx.courseSyllabus.updateMany({ where: { studentId, courseId }, data: { active: false } });
      const syllabus = await tx.courseSyllabus.create({
        data: {
          studentId,
          courseId,
          version: (last?.version ?? 0) + 1,
          active: true,
          originalFileName: file.name,
          mimeType: file.type,
          fileSizeBytes: file.size,
          extractedText: sourceText,
          parseStatus: 'COMPLETED'
        }
      });

      const topicIds: Record<string, string> = {};

      for (const module of parsed.modules) {
        const createdModule = await tx.syllabusModule.create({
          data: {
            syllabusId: syllabus.id,
            name: module.name,
            description: module.description,
            orderIndex: module.orderIndex,
            estimatedMinutes: tierEnabled ? module.estimatedMinutes ?? null : null,
            parseConfidence: tierEnabled ? module.parseConfidence ?? null : null,
          }
        });

        for (const topic of module.topics) {
          const created = await tx.syllabusTopic.create({
            data: {
              moduleId: createdModule.id,
              name: topic.name,
              description: topic.description,
              orderIndex: topic.orderIndex,
              depth: tierEnabled ? (topic.depth ?? 0) : 0,
              parseConfidence: tierEnabled ? topic.parseConfidence ?? null : null,
              levelTarget: tierEnabled ? (topic.levelTarget ?? 'INTERMEDIATE') : 'INTERMEDIATE',
              estimatedMinutes: tierEnabled ? topic.estimatedMinutes ?? null : null,
              conceptId: conceptByName.get(topic.name.trim()) ?? null
            }
          });

          topicIds[`${module.orderIndex}:${topic.orderIndex}`] = created.id;
        }
        // A second pass resolves topic references after every topic ID exists.
        if (tierEnabled) {
          for (const [index, topic] of module.topics.entries()) {
            const id = topicIds[`${module.orderIndex}:${topic.orderIndex}`];
            const parentIndex = topic.parentTopicIndex;
            const parent = parentIndex === null || parentIndex === undefined ? undefined : module.topics[parentIndex];
            const parentTopicId = parent && parentIndex! < index
              ? topicIds[`${module.orderIndex}:${parent.orderIndex}`] : null;
            const prerequisiteIds = (topic.prerequisiteIndexes ?? [])
              .filter(i => i >= 0 && i < index && i !== parentIndex)
              .map(i => topicIds[`${module.orderIndex}:${module.topics[i].orderIndex}`])
              .filter((value): value is string => !!value);
            await tx.syllabusTopic.update({ where: { id }, data: { parentTopicId, prerequisiteIds, depth: parentTopicId ? Math.min(3, topic.depth ?? 1) : 0 } });
          }
        }
      }

      const dynamicTree: SyllabusTreeNode[] = parsed.modules.map((module) => {
        const children = new Map<number, typeof module.topics>();
        module.topics.forEach((topic, index) => {
          const parentIndex = topic.parentTopicIndex;
          if (parentIndex !== null && parentIndex !== undefined && parentIndex < index) {
            const siblings = children.get(parentIndex) ?? [];
            siblings.push(topic);
            children.set(parentIndex, siblings);
          }
        });
        const createTopic = (topic: typeof module.topics[number], index: number, depth: number): SyllabusTreeNode => ({
          kind: depth === 0 ? 'CHAPTER' : depth === 1 ? 'TOPIC' : 'SUBTOPIC',
          title: topic.name,
          orderIndex: topic.orderIndex,
          legacyTopicId: topicIds[`${module.orderIndex}:${topic.orderIndex}`],
          metadata: { description: topic.description ?? '', depth, parseConfidence: topic.parseConfidence ?? null },
          children: (children.get(index) ?? []).map((child) =>
            createTopic(child, module.topics.indexOf(child), depth + 1)),
        });
        return {
          kind: 'UNIT',
          title: module.name,
          orderIndex: module.orderIndex,
          metadata: { description: module.description ?? '' },
          children: module.topics.flatMap((topic, index) =>
            topic.parentTopicIndex === null || topic.parentTopicIndex === undefined
              ? [createTopic(topic, index, 0)]
              : []),
        };
      });
      await persistSyllabusVersion(tx, { courseId, sourceDocHash, nodes: dynamicTree });

      return { syllabusId: syllabus.id, parsed, topicIds, sourceDocHash };
    }, {
      maxWait: 10000,
      timeout: 60000,
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || error.code === 'P2002') && versionAttempt < 2) {
      continue;
    }
    console.error('[SYLLABUS_PERSIST_FAILED]', error);
    return fail(
      'SAVE_FAILED',
      'The parsed syllabus could not be saved. Please retry.',
      500
    );
  }
  }
  return fail('SAVE_FAILED', 'Unable to allocate a syllabus version.', 409);
}
