'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowRight, Network, Sparkles } from 'lucide-react';
import { HairlineRule } from '@/components/ui/HairlineRule';
import {
  ConfidenceBadge,
  CourseTwinNav,
  RecommendationCard,
  StateEmpty,
  StateError,
  StateInsufficientEvidence,
  StateLoading,
  StatusChip,
} from '@/components/student/TwinStates';
import {
  effectiveStatus,
  formatMasteryValue,
  isInsufficientEvidence,
  nodeKindLabel,
} from '@/lib/ui/twin-helpers';
import type {
  TwinGraphEdge,
  TwinGraphNode,
  TwinGraphResponse,
  TwinRecommendation,
} from '@/lib/ui/twin-types';

function computeGraphLayers(nodes: TwinGraphNode[], edges: TwinGraphEdge[]): TwinGraphNode[][] {
  const depth = new Map<string, number>();
  for (const node of nodes) depth.set(node.id, 0);

  // Relax longest path up to nodes.length times, guarded against cycles.
  for (let i = 0; i < Math.min(nodes.length, 16); i++) {
    let changed = false;
    for (const edge of edges) {
      if (!depth.has(edge.from) || !depth.has(edge.to)) continue;
      const next = Math.min(6, (depth.get(edge.from) ?? 0) + 1);
      if (next > (depth.get(edge.to) ?? 0)) {
        depth.set(edge.to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const maxDepth = Math.max(0, ...depth.values());
  const layers: TwinGraphNode[][] = Array.from({ length: maxDepth + 1 }, () => []);
  for (const node of nodes) {
    layers[depth.get(node.id) ?? 0].push(node);
  }
  return layers.filter((layer) => layer.length > 0);
}

export default function CourseTwinGraphPage() {
  const { courseId } = useParams<{ courseId: string }>();

  const [graph, setGraph] = useState<TwinGraphResponse | null>(null);
  const [recommendation, setRecommendation] = useState<TwinRecommendation | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState('');

  const loadGraph = useCallback(async () => {
    setLoading(true);
    setError('');
    setNotFound(false);
    try {
      const [graphRes, recRes] = await Promise.all([
        fetch(`/api/student/twin/graph?courseId=${encodeURIComponent(courseId)}`, { cache: 'no-store' }),
        fetch(`/api/student/twin/recommendation?courseId=${encodeURIComponent(courseId)}`, { cache: 'no-store' }),
      ]);

      const graphJson = await graphRes.json().catch(() => ({}));
      if (graphRes.status === 404) {
        setGraph(null);
        setNotFound(true);
        return;
      }
      if (!graphRes.ok) {
        throw new Error(graphJson.message || graphJson.error || `Failed to load twin graph (HTTP ${graphRes.status})`);
      }

      const data = graphJson as TwinGraphResponse;
      setGraph(data);
      setSelectedNodeId((prev) =>
        prev && data.nodes.some((n) => n.id === prev) ? prev : data.nodes[0]?.id ?? null,
      );

      if (recRes.ok) {
        const recJson = await recRes.json().catch(() => ({}));
        setRecommendation(recJson?.recommendation ?? null);
      } else {
        setRecommendation(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load twin graph.');
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  const activeNodes = useMemo(
    () => (graph?.nodes ?? []).filter((n) => n.lifecycle !== 'ORPHANED'),
    [graph],
  );

  const layers = useMemo(
    () => computeGraphLayers(activeNodes, graph?.edges ?? []),
    [activeNodes, graph?.edges],
  );

  const changedNodeSet = useMemo(() => {
    const set = new Set<string>(graph?.changedNodeIds ?? []);
    for (const node of activeNodes) {
      if (
        node.changedSinceLastEvent ||
        node.recentlyUpdated ||
        (typeof node.masteryDelta === 'number' && node.masteryDelta !== 0)
      ) {
        set.add(node.id);
      }
    }
    return set;
  }, [activeNodes, graph?.changedNodeIds]);

  const hasExplicitChangeSignals = changedNodeSet.size > 0 || Boolean(graph?.lastEventAt);

  const allInsufficientEvidence = useMemo(() => {
    if (activeNodes.length === 0) return false;
    return activeNodes.every((node) =>
      isInsufficientEvidence({
        mastery: node.mastery,
        confidence: node.confidence,
        evidenceCount: node.evidenceCount,
        status: node.status,
        lastActivityAt: node.lastUpdated,
      }),
    );
  }, [activeNodes]);

  const selectedNode = useMemo(
    () => activeNodes.find((n) => n.id === selectedNodeId) ?? null,
    [activeNodes, selectedNodeId],
  );

  const nodeTitleById = useMemo(
    () => new Map(activeNodes.map((n) => [n.id, n.title])),
    [activeNodes],
  );

  const incomingEdges = useMemo(
    () => (graph?.edges ?? []).filter((e) => e.to === selectedNodeId),
    [graph?.edges, selectedNodeId],
  );
  const outgoingEdges = useMemo(
    () => (graph?.edges ?? []).filter((e) => e.from === selectedNodeId),
    [graph?.edges, selectedNodeId],
  );

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <CourseTwinNav courseId={courseId} active="twin" />

      <header className="space-y-1">
        <span className="font-mono text-xs text-terracotta uppercase tracking-widest font-medium">
          COURSE CONCEPT GRAPH
        </span>
        <h1 className="font-fraunces italic text-3xl text-ink-0 flex items-center gap-2.5">
          <Network className="w-6 h-6 text-terracotta" />
          <span>Dynamic Knowledge &amp; Prerequisite Twin</span>
        </h1>
        <p className="text-sm text-ink-2">
          Live mastery states and prerequisite dependencies computed from your syllabus and assessment evidence.
        </p>
      </header>

      <HairlineRule variant="terracotta" />

      {loading ? (
        <StateLoading label="Loading concept graph..." />
      ) : error ? (
        <StateError title="Could not load twin graph" message={error} onRetry={() => void loadGraph()} />
      ) : notFound || activeNodes.length === 0 ? (
        <StateEmpty
          title="No concept graph available yet"
          description="This course does not have active dynamic syllabus concepts yet."
          actionLabel="Back to Dashboard"
          actionHref="/student/dashboard"
        />
      ) : (
        <div className="space-y-6">
          {recommendation && (
            <RecommendationCard
              recommendation={recommendation}
              courseId={courseId}
              targetTitle={nodeTitleById.get(recommendation.targetNodeId)}
              heading="What should I do next?"
            />
          )}

          {allInsufficientEvidence && (
            <StateInsufficientEvidence
              courseId={courseId}
              title="All concepts in this graph await initial evidence"
              description="Nodes are displayed from your active syllabus without fabricated mastery percentages. Start a diagnostic or concept quiz to populate mastery."
            />
          )}

          {!hasExplicitChangeSignals ? (
            <p className="text-xs text-ink-2 bg-paper-1 border border-paper-3 rounded px-3.5 py-2">
              No learning activity recorded for this course yet, so nothing is highlighted. After a quiz or diagnostic, the concepts it changed are highlighted here.
            </p>
          ) : (
            <div className="p-3 rounded-md bg-terracotta/10 border border-terracotta/30 text-xs text-ink-0 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-terracotta shrink-0" />
              <span>
                Highlighted concepts ({changedNodeSet.size}) changed since the last learning event
                {graph?.lastEventAt ? ` (${new Date(graph.lastEventAt).toLocaleString()})` : ''}.
              </span>
            </div>
          )}

          {/* Layered Dynamic Graph Canvas */}
          <section className="p-5 rounded-md bg-paper-1 border border-paper-3 space-y-5 overflow-x-auto">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-widest text-ink-3">
              <span>PREREQUISITE PROGRESSION (LEFT → RIGHT)</span>
              <span>
                {activeNodes.length} NODES · {(graph?.edges ?? []).length} EDGES
              </span>
            </div>

            <div className="flex items-start gap-6 min-w-max pb-2">
              {layers.map((layerNodes, layerIdx) => (
                <div key={`layer-${layerIdx}`} className="w-64 space-y-3 shrink-0">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-ink-3 pb-1 border-b border-paper-3">
                    Stage {layerIdx + 1}
                  </div>
                  {layerNodes.map((node) => {
                    const isSelected = node.id === selectedNodeId;
                    const isChanged = changedNodeSet.has(node.id);
                    const stateObj = {
                      mastery: node.mastery,
                      confidence: node.confidence,
                      evidenceCount: node.evidenceCount,
                      status: node.status,
                      lastActivityAt: node.lastUpdated,
                    };
                    const status = effectiveStatus(stateObj);
                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => setSelectedNodeId(node.id)}
                        className={`w-full text-left p-3.5 rounded-md bg-paper-0 border transition-all space-y-2 ${
                          isSelected
                            ? 'border-terracotta ring-2 ring-terracotta/25'
                            : isChanged
                              ? 'border-terracotta/70 ring-1 ring-terracotta/20'
                              : 'border-paper-3 hover:border-terracotta/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] uppercase tracking-wider text-ink-3">
                            {nodeKindLabel(node.kind)}
                          </span>
                          {isChanged && (
                            <span className="px-1.5 py-0.5 rounded bg-terracotta text-paper-0 font-mono text-[9px] uppercase tracking-wider">
                              Updated
                            </span>
                          )}
                        </div>
                        <p className="font-semibold text-sm text-ink-0 leading-snug">{node.title}</p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusChip status={status} />
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono text-ink-2 pt-1 border-t border-paper-3">
                          <span>Mastery</span>
                          <strong className="text-ink-0">{formatMasteryValue(stateObj)}</strong>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>

          {/* Selected Node Inspector & Edges */}
          {selectedNode && (
            <section className="p-5 rounded-md bg-paper-0 border border-paper-3 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-terracotta">
                    SELECTED CONCEPT · {nodeKindLabel(selectedNode.kind)}
                  </span>
                  <h2 className="font-fraunces text-2xl text-ink-0">{selectedNode.title}</h2>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <StatusChip
                      status={effectiveStatus({
                        mastery: selectedNode.mastery,
                        confidence: selectedNode.confidence,
                        evidenceCount: selectedNode.evidenceCount,
                        status: selectedNode.status,
                        lastActivityAt: selectedNode.lastUpdated,
                      })}
                    />
                    <ConfidenceBadge
                      confidence={selectedNode.confidence}
                      evidenceCount={selectedNode.evidenceCount}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/student/courses/${encodeURIComponent(courseId)}/concepts/${encodeURIComponent(selectedNode.id)}`}
                    className="px-4 py-2 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] transition-colors inline-flex items-center gap-1.5"
                  >
                    <span>Open Concept Detail</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                  <Link
                    href={`/student/tutor/${encodeURIComponent(selectedNode.id)}?courseId=${encodeURIComponent(courseId)}`}
                    className="px-4 py-2 rounded-sm bg-paper-1 border border-paper-3 hover:border-terracotta text-xs font-semibold text-ink-0 transition-colors"
                  >
                    Ask AI Tutor
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-paper-3 text-xs">
                <div className="space-y-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-ink-3 block">
                    Prerequisites ({incomingEdges.length})
                  </span>
                  {incomingEdges.length === 0 ? (
                    <p className="text-ink-2">No prerequisite concepts required.</p>
                  ) : (
                    <ul className="space-y-1">
                      {incomingEdges.map((edge) => (
                        <li key={`${edge.from}->${edge.to}`} className="flex items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-paper-1 border border-paper-3 font-mono text-[10px]">
                            {edge.type}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(edge.from)}
                            className="text-terracotta hover:underline text-left"
                          >
                            {nodeTitleById.get(edge.from) || edge.from}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-ink-3 block">
                    Unlocks / Leads To ({outgoingEdges.length})
                  </span>
                  {outgoingEdges.length === 0 ? (
                    <p className="text-ink-2">No downstream dependent concepts.</p>
                  ) : (
                    <ul className="space-y-1">
                      {outgoingEdges.map((edge) => (
                        <li key={`${edge.from}->${edge.to}`} className="flex items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-paper-1 border border-paper-3 font-mono text-[10px]">
                            {edge.type}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(edge.to)}
                            className="text-terracotta hover:underline text-left"
                          >
                            {nodeTitleById.get(edge.to) || edge.to}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
