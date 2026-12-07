'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  BookOpen,
  ExternalLink,
  HelpCircle,
  MessageSquare,
  Play,
  Sparkles,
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
import { safeExternalUrl } from '@/lib/security/safe-url';
import {
  effectiveStatus,
  formatMasteryValue,
  isInsufficientEvidence,
  nodeKindLabel,
} from '@/lib/ui/twin-helpers';
import type { ConceptDetailResponse } from '@/lib/ui/twin-types';

export default function ConceptDetailPage() {
  const { courseId, nodeId } = useParams<{ courseId: string; nodeId: string }>();

  const [detail, setDetail] = useState<ConceptDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState('');

  const [requestBusy, setRequestBusy] = useState(false);
  const [requestNotice, setRequestNotice] = useState('');

  const loadConcept = useCallback(async () => {
    setLoading(true);
    setError('');
    setNotFound(false);
    try {
      const res = await fetch(`/api/student/twin/concepts/${encodeURIComponent(nodeId)}`, {
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 404) {
        setDetail(null);
        setNotFound(true);
        return;
      }
      if (!res.ok) {
        throw new Error(json.message || json.error || `Failed to load concept (HTTP ${res.status})`);
      }
      setDetail(json as ConceptDetailResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load concept details.');
    } finally {
      setLoading(false);
    }
  }, [nodeId]);

  useEffect(() => {
    void loadConcept();
  }, [loadConcept]);

  const handleRequestResources = async () => {
    if (requestBusy) return;
    setRequestBusy(true);
    setRequestNotice('');
    try {
      const res = await fetch(`/api/student/twin/concepts/${encodeURIComponent(nodeId)}/resources`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseId, reason: 'student_requested_resources' }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setRequestNotice(json.message || 'Request sent to your faculty.');
      } else {
        setRequestNotice(json.message || (res.status === 404 ? 'This concept is not available to you.' : 'Could not request resources right now.'));
      }
    } catch {
      setRequestNotice('Network error while requesting resources. Try asking the AI Tutor below.');
    } finally {
      setRequestBusy(false);
    }
  };

  const resolvedCourseId = detail?.node.courseId || courseId;
  const startLearningHref = `/student/tutor/${encodeURIComponent(nodeId)}?courseId=${encodeURIComponent(resolvedCourseId)}&intent=learn`;
  const takeQuizHref = `/student/quizzes?concept=${encodeURIComponent(nodeId)}&courseId=${encodeURIComponent(resolvedCourseId)}`;
  const tutorHref = `/student/tutor/${encodeURIComponent(nodeId)}?courseId=${encodeURIComponent(resolvedCourseId)}`;

  const explanationResources = (detail?.resources ?? []).filter(
    (r) => r.kind === 'NOTE' || r.kind === 'AI_EXPLANATION' || r.kind === 'VIDEO',
  );
  const practiceResources = (detail?.resources ?? []).filter(
    (r) => r.kind === 'EXAMPLE' || r.kind === 'PRACTICE',
  );
  const hasResources = (detail?.resources?.length ?? 0) > 0 && detail?.resourceState !== 'empty';

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <CourseTwinNav courseId={resolvedCourseId} active="concept" nodeId={nodeId} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={`/student/courses/${encodeURIComponent(resolvedCourseId)}/syllabus`}
          className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-widest text-ink-3 hover:text-ink-0 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Syllabus Tree</span>
        </Link>
        <Link
          href={`/student/courses/${encodeURIComponent(resolvedCourseId)}/twin`}
          className="font-mono text-xs uppercase tracking-widest text-terracotta hover:underline"
        >
          View in Twin Graph →
        </Link>
      </div>

      {loading ? (
        <StateLoading label="Loading concept details and evidence..." />
      ) : error ? (
        <StateError title="Could not load concept detail" message={error} onRetry={() => void loadConcept()} />
      ) : notFound || !detail ? (
        <StateEmpty
          title="Concept not found"
          description="This syllabus node is missing, orphaned, or you do not have access to this course."
          actionLabel="Return to Syllabus Tree"
          actionHref={`/student/courses/${encodeURIComponent(resolvedCourseId)}/syllabus`}
        />
      ) : (
        <>
          {/* Concept Header & Actions */}
          <section className="p-6 rounded-md bg-paper-0 border border-paper-3 space-y-5">
            <div className="space-y-2">
              <span className="font-mono text-xs text-terracotta uppercase tracking-widest font-semibold">
                {nodeKindLabel(detail.node.kind)} · CONCEPT DETAIL
              </span>
              <h1 className="font-fraunces italic text-3xl sm:text-4xl text-ink-0">
                {detail.node.title}
              </h1>
              <p className="text-sm text-ink-2 leading-relaxed">
                {detail.node.description?.trim()
                  ? detail.node.description
                  : `Active ${nodeKindLabel(detail.node.kind).toLowerCase()} concept in your course digital twin. Review explanations, practice examples, or ask the AI tutor.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <StatusChip status={effectiveStatus(detail.state)} />
              <ConfidenceBadge
                confidence={detail.state.confidence}
                evidenceCount={detail.state.evidenceCount}
              />
            </div>

            {/* Primary Navigation Buttons */}
            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-paper-3">
              <Link
                href={startLearningHref}
                className="px-4 py-2 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] transition-colors inline-flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Start learning</span>
              </Link>
              <Link
                href={takeQuizHref}
                className="px-4 py-2 rounded-sm bg-paper-1 border border-paper-3 hover:border-terracotta text-ink-0 text-xs font-semibold transition-colors inline-flex items-center gap-1.5"
              >
                <HelpCircle className="w-3.5 h-3.5 text-terracotta" />
                <span>Take quiz</span>
              </Link>
              <Link
                href={tutorHref}
                className="px-4 py-2 rounded-sm bg-paper-1 border border-paper-3 hover:border-terracotta text-ink-0 text-xs font-semibold transition-colors inline-flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5 text-terracotta" />
                <span>Ask AI tutor</span>
              </Link>
            </div>
          </section>

          {/* Insufficient Evidence Alert when applicable */}
          {isInsufficientEvidence(detail.state) && (
            <StateInsufficientEvidence
              courseId={resolvedCourseId}
              title="Insufficient evidence for reliable mastery"
              description="Mastery percentage is withheld until enough quiz or assignment attempts are recorded for this concept."
            />
          )}

          {/* Mastery, Confidence & Evidence Summary */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-md bg-paper-0 border border-paper-3 space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-widest text-ink-3 block">
                MASTERY
              </span>
              <p className="font-space text-2xl font-bold text-ink-0">
                {formatMasteryValue(detail.state)}
              </p>
              <p className="text-[11px] text-ink-2">
                {isInsufficientEvidence(detail.state)
                  ? 'Requires at least 0.25 confidence'
                  : 'Weighted by recency & difficulty'}
              </p>
            </div>

            <div className="p-4 rounded-md bg-paper-0 border border-paper-3 space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-widest text-ink-3 block">
                CONFIDENCE
              </span>
              <p className="font-space text-2xl font-bold text-ink-0">
                {detail.state.confidence !== null && detail.state.evidenceCount > 0
                  ? `${Math.round(detail.state.confidence * 100)}%`
                  : 'No evidence'}
              </p>
              <p className="text-[11px] text-ink-2">
                Based on {detail.state.evidenceCount} recorded evidence item{detail.state.evidenceCount === 1 ? '' : 's'}
              </p>
            </div>

            <div className="p-4 rounded-md bg-paper-0 border border-paper-3 space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-widest text-ink-3 block">
                EVIDENCE SUMMARY
              </span>
              <p className="font-space text-lg font-semibold text-ink-0">
                {detail.state.evidenceCount > 0
                  ? `${detail.state.evidenceCount} assessment event${detail.state.evidenceCount === 1 ? '' : 's'}`
                  : 'No assessments recorded'}
              </p>
              <p className="text-[11px] text-ink-2">
                {detail.state.lastActivityAt
                  ? `Last updated ${new Date(detail.state.lastActivityAt).toLocaleDateString()}`
                  : 'Complete a quiz or diagnostic to record evidence'}
              </p>
            </div>
          </section>

          <HairlineRule />

          {/* Learning Resources */}
          <section className="space-y-4">
            <div className="flex items-center justify-between font-mono text-xs text-ink-3 uppercase tracking-widest">
              <span>LEARNING RESOURCES</span>
              <span>{hasResources ? `${detail.resources.length} AVAILABLE` : 'NONE ATTACHED'}</span>
            </div>

            {!hasResources ? (
              <div className="p-8 rounded-md bg-paper-0 border border-paper-3 text-center space-y-3">
                <BookOpen className="w-8 h-8 text-ink-3 mx-auto" />
                <div className="space-y-1 max-w-md mx-auto">
                  <h2 className="text-sm font-semibold text-ink-0">No learning resources attached yet</h2>
                  <p className="text-xs text-ink-2">
                    There are currently no explanation notes or practice examples for this concept.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleRequestResources()}
                    disabled={requestBusy}
                    className="px-4 py-2 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] disabled:opacity-50 transition-colors inline-flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{requestBusy ? 'Requesting...' : 'Request resources'}</span>
                  </button>
                  <Link
                    href={tutorHref}
                    className="px-4 py-2 rounded-sm bg-paper-1 border border-paper-3 hover:border-terracotta text-xs font-semibold text-ink-0 transition-colors"
                  >
                    Ask AI tutor instead
                  </Link>
                </div>
                {requestNotice && (
                  <p role="status" className="text-xs text-ink-1 bg-paper-1 border border-paper-3 rounded p-3 max-w-lg mx-auto">
                    {requestNotice}
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-5 rounded-md bg-paper-0 border border-paper-3 space-y-3">
                  <h2 className="font-mono text-xs uppercase tracking-widest text-terracotta font-semibold">
                    Explanations & Notes
                  </h2>
                  {explanationResources.length === 0 ? (
                    <p className="text-xs text-ink-2">No explanation note listed; use the AI Tutor for an explanation.</p>
                  ) : (
                    <ul className="space-y-3">
                      {explanationResources.map((res) => {
                        const safeHref = safeExternalUrl(res.url);
                        return (
                          <li key={res.id} className="p-3 rounded bg-paper-1 border border-paper-3 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-ink-0">{res.title}</span>
                              <span className="font-mono text-[10px] uppercase text-ink-3">{res.kind}</span>
                            </div>
                            {res.contentRef && (
                              <p className="text-xs text-ink-2 leading-relaxed">{res.contentRef}</p>
                            )}
                            {safeHref && (
                              <a
                                href={safeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-mono text-terracotta hover:underline"
                              >
                                <span>Open resource</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="p-5 rounded-md bg-paper-0 border border-paper-3 space-y-3">
                  <h2 className="font-mono text-xs uppercase tracking-widest text-terracotta font-semibold">
                    Examples & Practice
                  </h2>
                  {practiceResources.length === 0 ? (
                    <p className="text-xs text-ink-2">No worked example listed yet; try a concept quiz or ask the AI Tutor.</p>
                  ) : (
                    <ul className="space-y-3">
                      {practiceResources.map((res) => {
                        const safeHref = safeExternalUrl(res.url);
                        return (
                          <li key={res.id} className="p-3 rounded bg-paper-1 border border-paper-3 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-ink-0">{res.title}</span>
                              <span className="font-mono text-[10px] uppercase text-ink-3">{res.kind}</span>
                            </div>
                            {res.contentRef && (
                              <p className="text-xs text-ink-2 leading-relaxed">{res.contentRef}</p>
                            )}
                            {safeHref && (
                              <a
                                href={safeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-mono text-terracotta hover:underline"
                              >
                                <span>Open practice</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
