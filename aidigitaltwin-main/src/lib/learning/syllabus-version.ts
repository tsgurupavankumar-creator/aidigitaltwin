import { createHash } from 'node:crypto';
import { Prisma, SyllabusNodeKind, type PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export type SyllabusTreeNode = {
  kind: SyllabusNodeKind;
  title: string;
  orderIndex: number;
  legacyTopicId?: string;
  metadata?: Prisma.InputJsonValue;
  children?: SyllabusTreeNode[];
};

/** One canonical form for a title: trimmed, inner whitespace collapsed (PDF text extraction often
 *  adds stray spaces). Matching on it keeps "  Primary  keys " and "Primary keys" the same concept. */
export function canonicalTitle(title: string) {
  return title.trim().replace(/\s+/g, ' ');
}

function stableKey(path: string[]) {
  return createHash('sha256').update(path.map((part) => part.trim().toLocaleLowerCase()).join('\u001f')).digest('hex');
}

export function planSyllabusVersionMigration(
  previousNodes: Array<{ id: string; stableKey: string }>,
  nextNodes: Array<{ id: string; stableKey: string }>,
) {
  const nextByKey = new Map(nextNodes.map((node) => [node.stableKey, node]));
  const previousByKey = new Map(previousNodes.map((node) => [node.stableKey, node]));
  return {
    matched: nextNodes.flatMap((next) => {
      const previous = previousByKey.get(next.stableKey);
      return previous ? [{ previousId: previous.id, nextId: next.id, stableKey: next.stableKey }] : [];
    }),
    previousLifecycle: previousNodes.map((node) => ({
      id: node.id,
      lifecycle: nextByKey.has(node.stableKey) ? 'SUPERSEDED' as const : 'ORPHANED' as const,
    })),
  };
}

export async function persistSyllabusVersion(
  tx: Db,
  input: { courseId: string; sourceDocHash: string; nodes: SyllabusTreeNode[] },
) {
  const previous = await tx.syllabusVersion.findFirst({
    where: { courseId: input.courseId },
    orderBy: { version: 'desc' },
    include: { nodes: { include: { states: true } } },
  });
  const versionNumber = (previous?.version ?? 0) + 1;
  const version = await tx.syllabusVersion.create({
    data: { courseId: input.courseId, version: versionNumber, sourceDocHash: input.sourceDocHash },
  });
  const nextStableKeys = new Set<string>();
  const newNodeByKey = new Map<string, string>();

  async function createChildren(nodes: SyllabusTreeNode[], parentId: string | null, path: string[]) {
    for (const node of nodes) {
      const title = canonicalTitle(node.title);
      const currentPath = [...path, `${node.kind}:${title}`];
      const key = stableKey(currentPath);
      if (nextStableKeys.has(key)) throw new Error(`Duplicate syllabus node path: ${currentPath.join(' / ')}`);
      nextStableKeys.add(key);
      const created = await tx.syllabusNode.create({
        data: {
          versionId: version.id,
          parentId,
          legacyTopicId: node.legacyTopicId,
          kind: node.kind,
          title,
          orderIndex: node.orderIndex,
          stableKey: key,
          metadata: node.metadata,
        },
        select: { id: true },
      });
      newNodeByKey.set(key, created.id);
      await createChildren(node.children ?? [], created.id, currentPath);
    }
  }

  await createChildren(input.nodes, null, []);

  const migration = planSyllabusVersionMigration(
    (previous?.nodes ?? []).map((node) => ({ id: node.id, stableKey: node.stableKey })),
    [...newNodeByKey].map(([key, id]) => ({ id, stableKey: key })),
  );
  for (const oldNode of migration.previousLifecycle) {
    await tx.syllabusNode.update({
      where: { id: oldNode.id },
      data: { lifecycle: oldNode.lifecycle },
    });
  }

  const previousById = new Map((previous?.nodes ?? []).map((node) => [node.id, node]));
  for (const mapping of migration.matched) {
    const newNodeId = mapping.nextId;
    const oldNode = previousById.get(mapping.previousId);
    if (!oldNode) continue;
    for (const state of oldNode.states) {
      await tx.studentConceptState.upsert({
        where: { studentId_nodeId: { studentId: state.studentId, nodeId: newNodeId } },
        create: {
          studentId: state.studentId,
          nodeId: newNodeId,
          mastery: state.mastery,
          confidence: state.confidence,
          status: state.status,
          evidenceCount: state.evidenceCount,
          lastActivityAt: state.lastActivityAt,
        },
        update: {
          mastery: state.mastery,
          confidence: state.confidence,
          status: state.status,
          evidenceCount: state.evidenceCount,
          lastActivityAt: state.lastActivityAt,
        },
      });
    }
  }

  // Faculty-curated learning resources follow their concept to the new version (moved, not copied,
  // so revision history stays with the same resource). Removed (ORPHANED) concepts keep theirs.
  for (const mapping of migration.matched) {
    await tx.learningResource.updateMany({
      where: { nodeId: mapping.previousId, supersededAt: null },
      data: { nodeId: mapping.nextId },
    });
  }

  if (previous) {
    await tx.syllabusVersion.update({ where: { id: previous.id }, data: { supersededAt: new Date() } });
  }
  return { version, nodeIdsByStableKey: newNodeByKey };
}
