import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireOwnCourse } from '@/lib/twin/access';

type Context = { params: Promise<{ courseId: string }> };

/**
 * The course's current syllabus concepts for the faculty Learning resources page: each with its number
 * of active resources and how many students asked for resources since the newest one was added.
 */
export async function GET(_request: NextRequest, context: Context) {
  const { courseId } = await context.params;
  const owned = await requireOwnCourse(courseId);
  if (!owned.ok) return owned.error;
  const version = await prisma.syllabusVersion.findFirst({
    where: { courseId },
    orderBy: { version: 'desc' },
    select: {
      version: true,
      nodes: {
        where: { lifecycle: 'ACTIVE' },
        orderBy: [{ orderIndex: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, parentId: true, kind: true, title: true, stableKey: true, resources: { where: { supersededAt: null }, select: { createdAt: true } } },
      },
    },
  });
  if (!version) return NextResponse.json({ version: null, nodes: [] });
  // Requests are counted across the concept's lineage (earlier syllabus versions included).
  const requests = await prisma.learningEvent.findMany({
    where: { courseId, type: 'RESOURCE_REQUEST', node: { stableKey: { in: version.nodes.map((n) => n.stableKey) } } },
    select: { studentId: true, occurredAt: true, node: { select: { stableKey: true } } },
  });
  return NextResponse.json({
    version: version.version,
    nodes: version.nodes.map((n) => {
      const newest = n.resources.reduce<Date | null>((d, r) => (!d || r.createdAt > d ? r.createdAt : d), null);
      const open = new Set(requests.filter((r) => r.node?.stableKey === n.stableKey && (!newest || r.occurredAt > newest)).map((r) => r.studentId));
      return { id: n.id, parentId: n.parentId, kind: n.kind, title: n.title, resourceCount: n.resources.length, openRequests: open.size };
    }),
  });
}
