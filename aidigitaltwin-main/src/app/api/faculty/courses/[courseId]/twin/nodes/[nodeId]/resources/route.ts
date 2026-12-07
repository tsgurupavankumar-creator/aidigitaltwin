import { NextRequest, NextResponse } from 'next/server';
import { LearningResourceKind } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireOwnCourse } from '@/lib/twin/access';
import { safeExternalUrl } from '@/lib/security/safe-url';

type Context = { params: Promise<{ courseId: string; nodeId: string }> };
const kinds = new Set<string>(Object.values(LearningResourceKind));

export async function GET(_request: NextRequest, context: Context) {
  const { courseId, nodeId } = await context.params;
  const owned = await requireOwnCourse(courseId);
  if (!owned.ok) return owned.error;
  const node = await prisma.syllabusNode.findFirst({ where: { id: nodeId, version: { courseId } }, select: { id: true } });
  if (!node) return NextResponse.json({ code: 'NOT_FOUND', message: 'Syllabus node not found', retryable: false }, { status: 404 });
  const resources = await prisma.learningResource.findMany({ where: { nodeId, supersededAt: null }, orderBy: [{ orderIndex: 'asc' }, { createdAt: 'asc' }] });
  return NextResponse.json({ resources });
}

export async function POST(request: NextRequest, context: Context) {
  const { courseId, nodeId } = await context.params;
  const owned = await requireOwnCourse(courseId);
  if (!owned.ok) return owned.error;
  const node = await prisma.syllabusNode.findFirst({ where: { id: nodeId, version: { courseId } }, select: { id: true } });
  if (!node) return NextResponse.json({ code: 'NOT_FOUND', message: 'Syllabus node not found', retryable: false }, { status: 404 });

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ code: 'INVALID_REQUEST', message: 'Resource body must be an object', retryable: false }, { status: 400 });
  const value = body as { kind?: unknown; title?: unknown; url?: unknown; contentRef?: unknown; orderIndex?: unknown };
  if (typeof value.kind !== 'string' || !kinds.has(value.kind) || typeof value.title !== 'string' || !value.title.trim()) {
    return NextResponse.json({ code: 'INVALID_REQUEST', message: 'Resource kind and title are required', retryable: false }, { status: 400 });
  }
  const kind = value.kind as LearningResourceKind;
  const title = value.title.trim().slice(0, 200);
  const url = value.url === undefined || value.url === null || value.url === '' ? null : safeExternalUrl(value.url);
  if (value.url && !url) return NextResponse.json({ code: 'INVALID_URL', message: 'Resource URL must be a valid credential-free HTTP(S) URL', retryable: false }, { status: 400 });
  const contentRef = typeof value.contentRef === 'string' ? value.contentRef.slice(0, 100_000) : null;
  const orderIndex = Number.isInteger(value.orderIndex) && Number(value.orderIndex) >= 0 ? Number(value.orderIndex) : 0;
  const resource = await prisma.$transaction(async (tx) => {
    const created = await tx.learningResource.create({ data: {
      nodeId, kind, title,
      url, contentRef, safeUrl: url !== null, orderIndex,
    } });
    await tx.learningResourceRevision.create({ data: {
      resourceId: created.id, revision: 1, title: created.title, url, contentRef,
    } });
    return created;
  });
  return NextResponse.json({ resource }, { status: 201 });
}
