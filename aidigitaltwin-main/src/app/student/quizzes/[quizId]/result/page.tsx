'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { HairlineRule } from '@/components/ui/HairlineRule';
import {
  RecommendationCard,
  StateEmpty,
  StateError,
  StateInsufficientEvidence,
  StateLoading,
  StatusChip,
} from '@/components/student/TwinStates';
import { formatMasteryValue } from '@/lib/ui/twin-helpers';
import type {
  ConceptDeltaRecord,
  EnrolledCourse,
  QuizResultResponse,
  TwinRecommendation,
} from '@/lib/ui/twin-types';

function formatDelta(value: number | null | undefined, isConfidence = false): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Unavailable';
  const scaled = isConfidence ? Math.round(value * 100) : Math.round(value * 10) / 10;
  const prefix = scaled > 0 ? '+' : '';
  return `${prefix}${scaled}${isConfidence ? '%' : ' pts'}`;
}

function QuizResultInner() {
  const { quizId } = useParams<{ quizId: string }>();
  const searchParams = useSearchParams();
  const attemptId = searchParams.get('attemptId');

  const [result, setResult] = useState<QuizResultResponse | null>(null);
  const [recommendation, setRecommendation] = useState<TwinRecommendation | null>(null);
  const [resolvedCourseId, setResolvedCourseId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadResult = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const endpoint = attemptId
        ? `/api/student/quizzes/${encodeURIComponent(quizId)}/result?attemptId=${encodeURIComponent(attemptId)}`
        : `/api/student/quizzes/${encodeURIComponent(quizId)}/result`;

      let resolved: QuizResultResponse | null = null;
      const res = await fetch(endpoint, { cache: 'no-store' });

      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        resolved = {
          ...(json.result ?? json),
          quizId,
          source: 'backend',
        } as QuizResultResponse;
      } else if (res.status === 404 || res.status === 501) {
        // Fallback to the real attempt response stored by TakeQuizPage on submission.
        try {
          const raw = window.sessionStorage.getItem(`twin-quiz-result:${quizId}`);
          if (raw) {
            const parsed = JSON.parse(raw) as QuizResultResponse;
            resolved = { ...parsed, quizId, source: 'session' };
          }
        } catch {
          resolved = null;
        }
      } else {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || json.error || `Failed to load quiz result (HTTP ${res.status})`);
      }

      setResult(resolved);

      // Resolve courseId and "What next?" recommendation when available.
      let courseId = resolved?.courseId ?? '';
      if (!courseId && resolved?.courseCode) {
        const coursesRes = await fetch('/api/student/enrolled-courses', { cache: 'no-store' });
        if (coursesRes.ok) {
          const coursesJson = await coursesRes.json().catch(() => ({}));
          const courses: EnrolledCourse[] = Array.isArray(coursesJson.courses) ? coursesJson.courses : [];
          courseId = courses.find((c) => c.code === resolved?.courseCode)?.id ?? courses[0]?.id ?? '';
        }
      }
      setResolvedCourseId(courseId);

      if (resolved?.recommendation) {
        setRecommendation(resolved.recommendation);
      } else if (courseId) {
        const recRes = await fetch(`/api/student/twin/recommendation?courseId=${encodeURIComponent(courseId)}`, {
          cache: 'no-store',
        });
        if (recRes.ok) {
          const recJson = await recRes.json().catch(() => ({}));
          if (recJson?.recommendation) setRecommendation(recJson.recommendation as TwinRecommendation);
        }
      } else {
        const genRes = await fetch('/api/student/recommendations', { cache: 'no-store' });
        if (genRes.ok) {
          const genJson = await genRes.json().catch(() => ({}));
          const first = Array.isArray(genJson.data) ? genJson.data[0] : null;
          if (first) {
            setRecommendation({
              id: first.id,
              targetNodeId: first.concept?.id ?? first.id,
              reasonCode: first.reasonCode || first.actionType || 'RECOMMENDATION',
              prerequisiteChain: [],
              explanation: first.explanation || first.reason || first.title,
            });
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load quiz result.');
    } finally {
      setLoading(false);
    }
  }, [attemptId, quizId]);

  useEffect(() => {
    void loadResult();
  }, [loadResult]);

  const conceptStates: ConceptDeltaRecord[] = result?.conceptStates ?? [];
  const hasStateSnapshots =
    conceptStates.length > 0 ||
    Boolean(
      result?.results.some(
        (r) =>
          typeof r.masteryDelta === 'number' ||
          typeof r.confidenceDelta === 'number' ||
          r.beforeState ||
          r.afterState,
      ),
    );

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/student/quizzes/${encodeURIComponent(quizId)}`}
          className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-widest text-ink-3 hover:text-ink-0 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Quiz</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/student/dashboard"
            className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono text-ink-1"
          >
            Dashboard
          </Link>
          {resolvedCourseId && (
            <Link
              href={`/student/courses/${encodeURIComponent(resolvedCourseId)}/twin`}
              className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono text-ink-1"
            >
              Updated Twin Graph
            </Link>
          )}
        </div>
      </div>

      <header className="space-y-1">
        <span className="font-mono text-xs text-terracotta uppercase tracking-widest font-medium">
          QUIZ EVIDENCE &amp; TWIN IMPACT
        </span>
        <h1 className="font-fraunces italic text-3xl text-ink-0">
          {result?.quizTitle || 'Quiz Result Breakdown'}
        </h1>
      </header>

      <HairlineRule variant="terracotta" />

      {loading ? (
        <StateLoading label="Loading graded attempt and twin deltas..." />
      ) : error ? (
        <StateError title="Could not load quiz result" message={error} onRetry={() => void loadResult()} />
      ) : !result ? (
        <StateEmpty
          title="No graded attempt found for this quiz"
          description="Submit an attempt on the quiz page first, or wait until the backend quiz-result endpoint provides historical attempt records."
          actionLabel="Open Quiz"
          actionHref={`/student/quizzes/${encodeURIComponent(quizId)}`}
        />
      ) : (
        <div className="space-y-6">
          {result.source === 'session' && (
            <div className="p-3 rounded-md bg-paper-1 border border-paper-3 text-xs text-ink-2">
              Showing the graded payload from your just-submitted attempt. Dedicated{' '}
              <code>GET /api/student/quizzes/{quizId}/result</code> history is not exposed by the backend yet.
            </div>
          )}

          {/* Score Hero */}
          <section className="p-6 rounded-md bg-paper-0 border border-paper-3 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-widest text-ink-3 block">
                ATTEMPT SCORE
              </span>
              <p className="font-space text-3xl font-bold text-ink-0">
                {result.score} / {result.total} · {Math.round(result.percentage)}%
              </p>
            </div>
          </section>

          {/* Before / After StudentConceptState Section */}
          {!hasStateSnapshots ? (
            <StateInsufficientEvidence
              courseId={resolvedCourseId || undefined}
              title="No before/after readings for this attempt"
              description="Concept readings are recorded when a quiz whose questions are linked to your syllabus concepts is submitted. This attempt has none (it was taken before readings were recorded, or its questions are not linked to syllabus concepts). No values have been invented."
              actionLabel={resolvedCourseId ? 'Inspect Twin Graph' : 'Run Diagnostic'}
              actionHref={
                resolvedCourseId
                  ? `/student/courses/${encodeURIComponent(resolvedCourseId)}/twin`
                  : '/student/diagnostic'
              }
            />
          ) : (
            conceptStates.length > 0 && (
              <section className="space-y-3">
                <h2 className="font-mono text-xs uppercase tracking-widest text-ink-3">
                  CONCEPT STATE BEFORE / AFTER
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {conceptStates.map((item, idx) => (
                    <div
                      key={item.nodeId ?? item.conceptId ?? `${item.conceptName}-${idx}`}
                      className="p-4 rounded-md bg-paper-0 border border-paper-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-ink-0">{item.conceptName}</span>
                        {item.after?.status && <StatusChip status={item.after.status} />}
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                        {([['BEFORE', item.before], ['AFTER', item.after]] as const).map(([label, s]) => (
                          <div key={label} className="p-2 rounded bg-paper-1 border border-paper-3 space-y-0.5" data-testid={`state-${label.toLowerCase()}`}>
                            <span className="text-ink-3 block text-[10px]">{label}</span>
                            {!s || s.evidenceCount <= 0 || s.mastery === null ? (
                              <span className="block text-ink-2">No evidence yet{s?.status ? ` · ${s.status.replace(/_/g, ' ').toLowerCase()}` : ' · not assessed'}</span>
                            ) : (
                              <>
                                <span className="block">Mastery: {Math.round(s.mastery)}%</span>
                                <span className="block">Confidence: {s.confidence === null ? '—' : s.confidence.toFixed(2)}{s.confidence !== null && s.confidence < 0.25 ? ' (low)' : ''}</span>
                                <span className="block">Evidence: {s.evidenceCount}</span>
                                <span className="block">Status: {s.status.replace(/_/g, ' ').toLowerCase()}</span>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-3 text-xs font-mono text-ink-1">
                        <span>Mastery Δ: <strong>{item.masteryDelta === null || item.masteryDelta === undefined ? (item.after?.mastery !== null && item.after?.mastery !== undefined && item.after.evidenceCount > 0 ? 'first evidence' : '—') : formatDelta(item.masteryDelta)}</strong></span>
                        <span>Confidence Δ: <strong>{item.confidenceDelta === null || item.confidenceDelta === undefined ? '—' : formatDelta(item.confidenceDelta, true)}</strong></span>
                        {typeof item.evidenceDelta === 'number' && <span>Evidence: <strong>{item.evidenceDelta >= 0 ? '+' : ''}{item.evidenceDelta}</strong></span>}
                        {item.statusChanged && item.before?.status && item.after?.status && <span>Status: <strong>{item.before.status.replace(/_/g, ' ').toLowerCase()} → {item.after.status.replace(/_/g, ' ').toLowerCase()}</strong></span>}
                      </div>
                      {item.pendingProjection && (
                        <p className="text-[11px] text-burgundy">This answer has not been applied to your twin yet; the “after” values will update shortly.</p>
                      )}
                      {item.after && item.after.confidence !== null && item.after.confidence < 0.25 && (
                        <p className="text-[11px] text-ink-3">Confidence is still low: practise this concept on a few different days to firm it up.</p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )
          )}

          {/* Per-Question Concept Mapping Table */}
          <section className="space-y-3">
            <h2 className="font-mono text-xs uppercase tracking-widest text-ink-3">
              PER-QUESTION CONCEPT MAPPING
            </h2>
            <div className="overflow-x-auto rounded-md border border-paper-3 bg-paper-0">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-paper-3 bg-paper-1 font-mono text-[10px] uppercase tracking-wider text-ink-2">
                    <th className="py-3 px-4">Question</th>
                    <th className="py-3 px-4">Concept</th>
                    <th className="py-3 px-4">Result</th>
                    <th className="py-3 px-4">Mastery Δ</th>
                    <th className="py-3 px-4">Confidence Δ</th>
                    <th className="py-3 px-4">Before → After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-paper-3">
                  {result.results.map((row, idx) => (
                    <tr key={row.questionId} className="hover:bg-paper-1/60">
                      <td className="py-3 px-4 text-ink-0 max-w-xs">
                        <span className="font-mono text-ink-3 mr-1.5">Q{idx + 1}.</span>
                        <span>{row.prompt || row.questionId}</span>
                        {!row.isCorrect && row.correctAnswer && (
                          <span className="block text-[11px] text-ink-2 mt-1">
                            Correct: <strong className="text-ink-0">{row.correctAnswer}</strong>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-ink-1">
                        {row.nodeId && resolvedCourseId ? (
                          <Link
                            href={`/student/courses/${encodeURIComponent(resolvedCourseId)}/concepts/${encodeURIComponent(row.nodeId)}`}
                            className="text-terracotta hover:underline"
                          >
                            {row.concept || row.nodeId}
                          </Link>
                        ) : (
                          row.concept || 'General'
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {row.isCorrect ? (
                          <span className="inline-flex items-center gap-1 text-olive font-semibold">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Correct</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-burgundy font-semibold">
                            <XCircle className="w-4 h-4" />
                            <span>Incorrect</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-ink-1">
                        {formatDelta(row.masteryDelta)}
                      </td>
                      <td className="py-3 px-4 font-mono text-ink-1">
                        {formatDelta(row.confidenceDelta, true)}
                      </td>
                      <td className="py-3 px-4 font-mono text-ink-2">
                        {row.beforeState || row.afterState
                          ? `${formatMasteryValue(row.beforeState)} → ${formatMasteryValue(row.afterState)}`
                          : 'Unavailable'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* "What next?" Recommendation Card */}
          <section className="space-y-3">
            <h2 className="font-mono text-xs uppercase tracking-widest text-ink-3">
              WHAT NEXT?
            </h2>
            {recommendation ? (
              <RecommendationCard
                recommendation={recommendation}
                courseId={resolvedCourseId || undefined}
                heading="What next?"
              />
            ) : (
              <StateEmpty
                title="No course recommendation returned yet"
                description="Visit your Dashboard or Course Syllabus Tree to pick the next concept to review."
                actionLabel="Go to Dashboard"
                actionHref="/student/dashboard"
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export default function QuizResultPage() {
  return (
    <Suspense fallback={<StateLoading label="Loading quiz result..." />}>
      <QuizResultInner />
    </Suspense>
  );
}
