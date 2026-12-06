import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireOwnCourse } from '@/lib/twin/access';
import { safeExternalUrl } from '@/lib/security/safe-url';

type Context = { params: Promise<{ courseId: string; nodeId: string; resourceId: string }> };

export async function PATCH(request: NextRequest, context: Context) {
  const { courseId, nodeId, resourceId } = await context.params;
  const owned = await requireOwnCourse(courseId);
  if (!owned.ok) return owned.error;
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ code: 'INVALID_REQUEST', message: 'Resource body must be an object', retryable: false }, { status: 400 });
  const input = body as { title?: unknown; url?: unknown; contentRef?: unknown; orderIndex?: unknown };
  const current = await prisma.learningResource.findFirst({ where: { id: resourceId, nodeId, node: { version: { courseId } }, supersededAt: null } });
  if (!current) return NextResponse.json({ code: 'NOT_FOUND', message: 'Resource not found', retryable: false }, { status: 404 });
  const title = input.title === undefined ? current.title : typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 200) : null;
  if (!title) return NextResponse.json({ code: 'INVALID_REQUEST', message: 'Resource title cannot be empty', retryable: false }, { status: 400 });
  const url = input.url === undefined ? current.url : input.url === null || input.url === '' ? null : safeExternalUrl(input.url);
  if (input.url && !url) return NextResponse.json({ code: 'INVALID_URL', message: 'Resource URL must be a valid credential-free HTTP(S) URL', retryable: false }, { status: 400 });
  const contentRef = input.contentRef === undefined ? current.contentRef : typeof input.contentRef === 'string' ? input.contentRef.slice(0, 100_000) : null;
  const orderIndex = input.orderIndex === undefined ? current.orderIndex : Number.isInteger(input.orderIndex) && Number(input.orderIndex) >= 0 ? Number(input.orderIndex) : null;
  if (orderIndex === null) return NextResponse.json({ code: 'INVALID_REQUEST', message: 'orderIndex must be a non-negative integer', retryable: false }, { status: 400 });

  const resource = await prisma.$transaction(async (tx) => {
    const revision = current.version + 1;
    const updated = await tx.learningResource.update({
      where: { id: current.id },
      data: { title, url, contentRef, orderIndex, safeUrl: url !== null, version: revision },
    });
    await tx.learningResourceRevision.create({ data: {
      resourceId: current.id, revision, title, url, contentRef,
    } });
    return updated;
  });
  return NextResponse.json({ resource });
}

export async function DELETE(_request: NextRequest, context: Context) {
  const { courseId, nodeId, resourceId } = await context.params;
  const owned = await requireOwnCourse(courseId);
  if (!owned.ok) return owned.error;
  const result = await prisma.learningResource.updateMany({
    where: { id: resourceId, nodeId, node: { version: { courseId } }, supersededAt: null },
    data: { supersededAt: new Date() },
  });
  if (!result.count) return NextResponse.json({ code: 'NOT_FOUND', message: 'Resource not found', retryable: false }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
