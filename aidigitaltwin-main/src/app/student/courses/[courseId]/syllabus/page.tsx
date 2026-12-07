'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Filter,
  FolderTree,
} from 'lucide-react';
import { HairlineRule } from '@/components/ui/HairlineRule';
import {
  ConfidenceBadge,
  CourseTwinNav,
  StateEmpty,
  StateError,
  StateInsufficientEvidence,
  StateLoading,
  StatusChip,
} from '@/components/student/TwinStates';
import {
  buildSyllabusTree,
  effectiveStatus,
  filterSyllabusTree,
  formatMasteryValue,
  isGapNode,
  isInsufficientEvidence,
  nodeKindLabel,
} from '@/lib/ui/twin-helpers';
import type { TwinSyllabusResponse, TwinSyllabusTreeNode } from '@/lib/ui/twin-types';

function collectNodeIds(nodes: TwinSyllabusTreeNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: TwinSyllabusTreeNode[]) => {
    for (const node of list) {
      ids.push(node.id);
      walk(node.children);
    }
  };
  walk(nodes);
  return ids;
}

export default function CourseSyllabusTreePage() {
  const { courseId } = useParams<{ courseId: string }>();

  const [syllabus, setSyllabus] = useState<TwinSyllabusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [emptyReason, setEmptyReason] = useState('');
  const [error, setError] = useState('');

  const [gapsOnly, setGapsOnly] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const loadSyllabus = useCallback(async () => {
    setLoading(true);
    setError('');
    setEmptyReason('');
    try {
      const res = await fetch(`/api/student/twin/syllabus?courseId=${encodeURIComponent(courseId)}`, {
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 404) {
        setSyllabus(null);
        setEmptyReason(json.message || 'No active dynamic syllabus exists for this course yet.');
        return;
      }
      if (!res.ok) {
        throw new Error(json.message || json.error || `Failed to load syllabus (HTTP ${res.status})`);
      }
      const data = json as TwinSyllabusResponse;
      setSyllabus(data);
      const tree = buildSyllabusTree(data.nodes ?? []);
      setExpandedIds(new Set(collectNodeIds(tree)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dynamic syllabus.');
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void loadSyllabus();
  }, [loadSyllabus]);

  const activeTree = useMemo(
    () => buildSyllabusTree(syllabus?.nodes ?? []),
    [syllabus],
  );

  const visibleTree = useMemo(
    () => (gapsOnly ? filterSyllabusTree(activeTree, isGapNode) : activeTree),
    [activeTree, gapsOnly],
  );

  const visibleNodes = useMemo(
    () => (syllabus?.nodes ?? []).filter((n) => n.lifecycle !== 'ORPHANED'),
    [syllabus],
  );

  const allInsufficientEvidence = useMemo(() => {
    if (visibleNodes.length === 0) return false;
    return visibleNodes.every((node) => isInsufficientEvidence(node.state));
  }, [visibleNodes]);

  const toggleExpand = (nodeId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const expandAll = () => setExpandedIds(new Set(collectNodeIds(activeTree)));
  const collapseAll = () => setExpandedIds(new Set());

  const renderTreeNode = (node: TwinSyllabusTreeNode, depth: number) => {
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(node.id);
    const status = effectiveStatus(node.state);
    const masteryLabel = formatMasteryValue(node.state);

    return (
      <div key={node.id} className="space-y-2">
        <div
          style={{ marginLeft: Math.min(depth, 4) * 20 }}
          className="p-4 rounded-md bg-paper-0 border border-paper-3 hover:border-terracotta/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpand(node.id)}
                aria-expanded={isExpanded}
                aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.title}`}
                className="mt-0.5 p-1 rounded border border-paper-3 bg-paper-1 text-ink-1 hover:border-terracotta shrink-0"
              >
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
            ) : (
              <span className="w-6 shrink-0" aria-hidden="true" />
            )}

            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 rounded bg-paper-2 text-ink-2">
                  {nodeKindLabel(node.kind)}
                </span>
                <Link
                  href={`/student/courses/${encodeURIComponent(courseId)}/concepts/${encodeURIComponent(node.id)}`}
                  className="font-semibold text-sm text-ink-0 hover:text-terracotta transition-colors"
                >
                  {node.title}
                </Link>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip status={status} />
                <ConfidenceBadge
                  confidence={node.state?.confidence ?? null}
                  evidenceCount={node.state?.evidenceCount ?? 0}
                />
                <span className="font-mono text-[11px] text-ink-2">
                  Mastery: <strong className="text-ink-0">{masteryLabel}</strong>
                </span>
                {node.resources.length > 0 && (
                  <span className="font-mono text-[10px] text-ink-3">
                    {node.resources.length} resource{node.resources.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 pl-8 sm:pl-0">
            <Link
              href={`/student/courses/${encodeURIComponent(courseId)}/concepts/${encodeURIComponent(node.id)}`}
              className="px-3 py-1.5 rounded-sm bg-paper-1 border border-paper-3 hover:border-terracotta text-xs font-semibold text-ink-0 inline-flex items-center gap-1 transition-colors"
            >
              <span>Inspect</span>
              <ArrowRight className="w-3.5 h-3.5 text-terracotta" />
            </Link>
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="space-y-2">
            {node.children.map((child) => renderTreeNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <CourseTwinNav courseId={courseId} active="syllabus" />

      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <span className="font-mono text-xs text-terracotta uppercase tracking-widest font-medium">
            DYNAMIC SYLLABUS TREE {syllabus ? `· VERSION ${syllabus.version}` : ''}
          </span>
          <h1 className="font-fraunces italic text-3xl text-ink-0 flex items-center gap-2.5">
            <FolderTree className="w-6 h-6 text-terracotta" />
            <span>Concept Hierarchy & Mastery</span>
          </h1>
          <p className="text-sm text-ink-2">
            Navigate Unit → Chapter → Topic → Subtopic nodes dynamically. Orphaned concepts are hidden automatically.
          </p>
        </div>

        {activeTree.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setGapsOnly((v) => !v)}
              aria-pressed={gapsOnly}
              className={`px-3 py-1.5 rounded-sm border text-xs font-mono uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors ${
                gapsOnly
                  ? 'bg-terracotta text-paper-0 border-terracotta'
                  : 'bg-paper-0 text-ink-1 border-paper-3 hover:border-terracotta'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Gaps only</span>
            </button>
            <button
              type="button"
              onClick={expandAll}
              className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-ink-3 text-xs font-mono text-ink-1"
            >
              Expand all
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-ink-3 text-xs font-mono text-ink-1"
            >
              Collapse all
            </button>
          </div>
        )}
      </header>

      <HairlineRule variant="terracotta" />

      {loading ? (
        <StateLoading label="Loading dynamic syllabus hierarchy..." />
      ) : error ? (
        <StateError title="Could not load syllabus tree" message={error} onRetry={() => void loadSyllabus()} />
      ) : !syllabus || activeTree.length === 0 ? (
        <StateEmpty
          title="No active syllabus concepts found"
          description={emptyReason || 'This course does not have an active dynamic syllabus version yet.'}
          actionLabel="Back to Dashboard"
          actionHref="/student/dashboard"
        />
      ) : (
        <div className="space-y-5">
          {allInsufficientEvidence && (
            <StateInsufficientEvidence
              courseId={courseId}
              title="No verified evidence yet across this syllabus"
              description="All active syllabus concepts currently lack sufficient quiz or assignment evidence. Complete a diagnostic to establish an initial mastery baseline."
            />
          )}

          {visibleTree.length === 0 ? (
            <StateEmpty
              title="No gap concepts match the current filter"
              description="All active concepts are either mastered or outside the gap filter criteria."
              actionLabel="Show all concepts"
              onAction={() => setGapsOnly(false)}
            />
          ) : (
            <div className="space-y-3">{visibleTree.map((root) => renderTreeNode(root, 0))}</div>
          )}
        </div>
      )}
    </div>
  );
}
