'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  Compass,
  Network,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { HairlineRule } from '@/components/ui/HairlineRule';
import {
  RecommendationCard,
  StateEmpty,
  StateError,
  StateInsufficientEvidence,
  StateLoading,
} from '@/components/student/TwinStates';
import { effectiveStatus, getReasonCodeMeta } from '@/lib/ui/twin-helpers';
import type {
  DashboardRecommendationItem,
  EnrolledCourse,
  TwinGraphResponse,
  TwinRecommendation,
} from '@/lib/ui/twin-types';

interface CourseSummary {
  course: EnrolledCourse;
  recommendation: TwinRecommendation | null;
  graph: TwinGraphResponse | null;
  syllabusUnavailable: boolean;
}

export default function StudentTwinDashboardPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [recommendations, setRecommendations] = useState<DashboardRecommendationItem[]>([]);
  const [courseSummaries, setCourseSummaries] = useState<CourseSummary[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [recRes, coursesRes] = await Promise.all([
        fetch('/api/student/recommendations', { cache: 'no-store' }),
        fetch('/api/student/enrolled-courses', { cache: 'no-store' }),
      ]);

      const recJson = await recRes.json().catch(() => ({}));
      const coursesJson = await coursesRes.json().catch(() => ({}));

      if (!recRes.ok) {
        throw new Error(recJson.error || recJson.message || `Recommendations failed (HTTP ${recRes.status})`);
      }
      if (!coursesRes.ok) {
        throw new Error(coursesJson.error || coursesJson.message || `Enrolled courses failed (HTTP ${coursesRes.status})`);
      }

      const recRows: DashboardRecommendationItem[] = Array.isArray(recJson.data) ? recJson.data : [];
      const courses: EnrolledCourse[] = Array.isArray(coursesJson.courses) ? coursesJson.courses : [];
      setRecommendations(recRows);

      const summaries = await Promise.all(
        courses.map(async (course): Promise<CourseSummary> => {
          const [twinRecRes, graphRes] = await Promise.all([
            fetch(`/api/student/twin/recommendation?courseId=${encodeURIComponent(course.id)}`, { cache: 'no-store' }),
            fetch(`/api/student/twin/graph?courseId=${encodeURIComponent(course.id)}`, { cache: 'no-store' }),
          ]);

          const twinRecJson = twinRecRes.ok ? await twinRecRes.json().catch(() => null) : null;
          const graphJson = graphRes.ok ? await graphRes.json().catch(() => null) : null;

          return {
            course,
            recommendation: twinRecJson?.recommendation ?? null,
            graph: graphJson && Array.isArray(graphJson.nodes) ? (graphJson as TwinGraphResponse) : null,
            syllabusUnavailable: twinRecRes.status === 404 || graphRes.status === 404,
          };
        }),
      );

      setCourseSummaries(summaries);
      setSelectedCourseId((prev) => {
        if (prev && summaries.some((s) => s.course.id === prev)) return prev;
        const withRec = summaries.find((s) => s.recommendation);
        return withRec?.course.id ?? summaries[0]?.course.id ?? '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const activeSummary = useMemo(
    () => courseSummaries.find((s) => s.course.id === selectedCourseId) ?? courseSummaries[0] ?? null,
    [courseSummaries, selectedCourseId],
  );

  // Derive pinned recommendation from twin/recommendation first, falling back to /api/student/recommendations.
  const pinnedRecommendation = useMemo<{
    rec: TwinRecommendation;
    courseId?: string;
    targetTitle?: string;
  } | null>(() => {
    if (activeSummary?.recommendation) {
      const nodeTitle = activeSummary.graph?.nodes.find(
        (n) => n.id === activeSummary.recommendation?.targetNodeId,
      )?.title;
      return {
        rec: activeSummary.recommendation,
        courseId: activeSummary.course.id,
        targetTitle: nodeTitle ? `${activeSummary.course.code} · ${nodeTitle}` : activeSummary.course.name,
      };
    }

    const firstGeneral = recommendations[0];
    if (!firstGeneral) return null;
    return {
      rec: {
        id: firstGeneral.id,
        targetNodeId: firstGeneral.concept?.id ?? firstGeneral.id,
        reasonCode: firstGeneral.reasonCode || firstGeneral.actionType || 'RECOMMENDATION',
        prerequisiteChain: [],
        explanation:
          firstGeneral.explanation ||
          firstGeneral.reason ||
          firstGeneral.title,
        insufficientEvidence: firstGeneral.confidence < 0.25,
      },
      targetTitle: firstGeneral.title,
    };
  }, [activeSummary, recommendations]);

  const overallInsufficientEvidence = useMemo(() => {
    if (courseSummaries.length === 0) return false;
    const allNodes = courseSummaries.flatMap((s) => s.graph?.nodes ?? []);
    if (allNodes.length === 0) return true;
    const hasSufficientNode = allNodes.some((node) => {
      const status = effectiveStatus({
        mastery: node.mastery,
        confidence: node.confidence,
        evidenceCount: node.evidenceCount,
        status: node.status,
        lastActivityAt: node.lastUpdated,
      });
      return status !== 'NOT_ASSESSED' && status !== 'NOT_STARTED' && status !== 'INSUFFICIENT_EVIDENCE';
    });
    return !hasSufficientNode || Boolean(pinnedRecommendation?.rec.insufficientEvidence);
  }, [courseSummaries, pinnedRecommendation]);

  const progressTotals = useMemo(() => {
    const nodes = courseSummaries.flatMap((s) => s.graph?.nodes ?? []);
    let mastered = 0;
    let needsAttention = 0;
    let developing = 0;
    let unassessed = 0;

    for (const node of nodes) {
      const status = effectiveStatus({
        mastery: node.mastery,
        confidence: node.confidence,
        evidenceCount: node.evidenceCount,
        status: node.status,
        lastActivityAt: node.lastUpdated,
      });
      if (status === 'MASTERED') mastered += 1;
      else if (status === 'NEEDS_IMPROVEMENT') needsAttention += 1;
      else if (status === 'DEVELOPING' || status === 'IN_PROGRESS') developing += 1;
      else unassessed += 1;
    }

    return { total: nodes.length, mastered, developing, needsAttention, unassessed };
  }, [courseSummaries]);

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <span className="font-mono text-xs text-terracotta uppercase tracking-widest font-medium">
            01 / DIGITAL TWIN DASHBOARD
          </span>
          <h1 className="font-fraunces italic text-3xl sm:text-4xl text-ink-0">
            Next Best Learning Step
          </h1>
          <p className="text-sm text-ink-2">
            Evidence-driven guidance across your enrolled courses, syllabus hierarchy, and concept mastery.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={
              activeSummary
                ? `/student/diagnostic?courseId=${encodeURIComponent(activeSummary.course.id)}`
                : '/student/diagnostic'
            }
            className="px-3.5 py-2 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono uppercase tracking-wider text-ink-0 inline-flex items-center gap-1.5 transition-colors"
          >
            <Compass className="w-3.5 h-3.5 text-terracotta" />
            <span>Diagnostic</span>
          </Link>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            className="px-3.5 py-2 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono uppercase tracking-wider text-ink-1 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      <HairlineRule variant="terracotta" />

      {loading ? (
        <StateLoading label="Loading recommendations and course twins..." />
      ) : error ? (
        <StateError
          title="Could not load student dashboard"
          message={error}
          onRetry={() => void loadDashboard()}
        />
      ) : courseSummaries.length === 0 && recommendations.length === 0 ? (
        <StateEmpty
          title="No enrolled courses or recommendations yet"
          description="Enroll in a course or complete an assessment to initialize your Academic Digital Twin."
          actionLabel="View Courses"
          actionHref="/student/courses"
        />
      ) : (
        <>
          {/* Progress Chips (Real counts only — never fabricated percentages) */}
          <section aria-label="Learning progress summary" className="flex flex-wrap items-center gap-2.5">
            <span className="px-3 py-1 rounded-full bg-paper-0 border border-paper-3 font-mono text-xs text-ink-1">
              Courses: <strong>{courseSummaries.length}</strong>
            </span>
            <span className="px-3 py-1 rounded-full bg-paper-0 border border-paper-3 font-mono text-xs text-ink-1">
              Active Concepts: <strong>{progressTotals.total}</strong>
            </span>
            <span className="px-3 py-1 rounded-full bg-olive/10 border border-olive/30 font-mono text-xs text-olive">
              Mastered: <strong>{progressTotals.mastered}</strong>
            </span>
            <span className="px-3 py-1 rounded-full bg-mustard/15 border border-mustard/40 font-mono text-xs text-[#8A6116]">
              Developing: <strong>{progressTotals.developing}</strong>
            </span>
            <span className="px-3 py-1 rounded-full bg-burgundy/10 border border-burgundy/30 font-mono text-xs text-burgundy">
              Needs Improvement: <strong>{progressTotals.needsAttention}</strong>
            </span>
            <span className="px-3 py-1 rounded-full bg-paper-2 border border-paper-3 font-mono text-xs text-ink-2">
              Unassessed / Low Evidence: <strong>{progressTotals.unassessed}</strong>
            </span>
          </section>

          {/* Course Focus Switcher when multiple courses exist */}
          {courseSummaries.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-widest text-ink-3 mr-1">
                Focus course:
              </span>
              {courseSummaries.map((item) => (
                <button
                  key={item.course.id}
                  type="button"
                  onClick={() => setSelectedCourseId(item.course.id)}
                  className={`px-3 py-1 rounded-sm font-mono text-xs border transition-colors ${
                    item.course.id === activeSummary?.course.id
                      ? 'bg-terracotta text-paper-0 border-terracotta'
                      : 'bg-paper-0 text-ink-1 border-paper-3 hover:border-terracotta/60'
                  }`}
                >
                  {item.course.code}
                </button>
              ))}
            </div>
          )}

          {/* Pinned "What should I do next?" Recommendation Card */}
          {pinnedRecommendation ? (
            <RecommendationCard
              recommendation={pinnedRecommendation.rec}
              courseId={pinnedRecommendation.courseId}
              targetTitle={pinnedRecommendation.targetTitle}
              heading="What should I do next?"
            />
          ) : (
            <StateEmpty
              title="No active next-step recommendation yet"
              description="No active syllabus recommendation was returned for this course yet. Open a course syllabus or run a diagnostic check."
              actionLabel="Start Diagnostic"
              actionHref={
                activeSummary
                  ? `/student/diagnostic?courseId=${encodeURIComponent(activeSummary.course.id)}`
                  : '/student/diagnostic'
              }
            />
          )}

          {/* Explicit Insufficient Evidence Banner when evidence is missing/low */}
          {overallInsufficientEvidence && (
            <StateInsufficientEvidence
              courseId={activeSummary?.course.id}
              title="Evidence baseline incomplete"
              description="One or more concepts have zero attempts or confidence below the evidence threshold. Mastery percentages are intentionally withheld until real diagnostic or quiz evidence is recorded."
              actionLabel="Start Diagnostic"
            />
          )}

          {/* Course Cards */}
          <section className="space-y-4">
            <div className="flex items-center justify-between font-mono text-xs text-ink-3 uppercase tracking-widest">
              <span>02 / ENROLLED COURSE TWINS</span>
              <span>SYLLABUS & GRAPH NAVIGATION</span>
            </div>
            <HairlineRule />

            {courseSummaries.length === 0 ? (
              <StateEmpty
                title="No enrolled courses"
                description="Once you are enrolled in a course, its syllabus tree and digital twin graph will appear here."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {courseSummaries.map(({ course, graph, recommendation, syllabusUnavailable }) => {
                  const nodes = graph?.nodes ?? [];
                  const masteredCount = nodes.filter((n) => n.status === 'MASTERED').length;
                  const gapCount = nodes.filter(
                    (n) => n.status === 'NEEDS_IMPROVEMENT' || n.status === 'DEVELOPING',
                  ).length;
                  const unassessedCount = nodes.filter(
                    (n) =>
                      n.status === 'NOT_ASSESSED' ||
                      n.status === 'NOT_STARTED' ||
                      n.status === 'INSUFFICIENT_EVIDENCE',
                  ).length;

                  return (
                    <article
                      key={course.id}
                      className="p-5 rounded-md bg-paper-0 border border-paper-3 hover:border-terracotta/50 transition-colors flex flex-col justify-between space-y-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs uppercase tracking-widest text-terracotta font-semibold">
                            {course.code}
                          </span>
                          {recommendation && (
                            <span
                              className={`px-2 py-0.5 rounded border font-mono text-[10px] ${
                                getReasonCodeMeta(recommendation.reasonCode).className
                              }`}
                            >
                              {recommendation.reasonCode}
                            </span>
                          )}
                        </div>

                        <h2 className="font-fraunces text-xl text-ink-0">{course.name}</h2>

                        {syllabusUnavailable || nodes.length === 0 ? (
                          <p className="text-xs text-ink-2">
                            No active dynamic syllabus concepts found yet for this course.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-paper-1 border border-paper-3 font-mono text-[10px] text-ink-1">
                              {nodes.length} concepts
                            </span>
                            <span className="px-2 py-0.5 rounded bg-olive/10 border border-olive/30 font-mono text-[10px] text-olive">
                              {masteredCount} mastered
                            </span>
                            <span className="px-2 py-0.5 rounded bg-burgundy/10 border border-burgundy/30 font-mono text-[10px] text-burgundy">
                              {gapCount} gaps
                            </span>
                            <span className="px-2 py-0.5 rounded bg-paper-2 border border-paper-3 font-mono text-[10px] text-ink-2">
                              {unassessedCount} unassessed
                            </span>
                          </div>
                        )}

                        {recommendation && (
                          <p className="text-xs text-ink-2 leading-relaxed border-l-2 border-terracotta/50 pl-3">
                            {recommendation.explanation}
                          </p>
                        )}
                      </div>

                      <div className="pt-3 border-t border-paper-3 flex flex-wrap items-center gap-2">
                        <Link
                          href={`/student/courses/${encodeURIComponent(course.id)}/syllabus`}
                          className="px-3 py-1.5 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] transition-colors inline-flex items-center gap-1.5"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Syllabus Tree</span>
                        </Link>
                        <Link
                          href={`/student/courses/${encodeURIComponent(course.id)}/twin`}
                          className="px-3 py-1.5 rounded-sm bg-paper-1 border border-paper-3 hover:border-terracotta text-xs font-semibold text-ink-0 transition-colors inline-flex items-center gap-1.5"
                        >
                          <Network className="w-3.5 h-3.5 text-terracotta" />
                          <span>Twin Graph</span>
                        </Link>
                        <Link
                          href={`/student/diagnostic?courseId=${encodeURIComponent(course.id)}`}
                          className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono text-ink-1 transition-colors inline-flex items-center gap-1"
                        >
                          <Compass className="w-3.5 h-3.5 text-terracotta" />
                          <span>Diagnostic</span>
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Latest Review Recommendations from GET /api/student/recommendations */}
          {recommendations.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between font-mono text-xs text-ink-3 uppercase tracking-widest">
                <span>03 / AGENT RECOMMENDATIONS</span>
                <Link
                  href="/student/recommendations"
                  className="text-terracotta hover:underline inline-flex items-center gap-1"
                >
                  <span>Manage Study Plan</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <HairlineRule />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {recommendations.map((rec) => {
                  const code = rec.reasonCode || rec.actionType;
                  const badge = getReasonCodeMeta(code);
                  return (
                    <div
                      key={rec.id}
                      className="p-4 rounded-md bg-paper-0 border border-paper-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`px-2 py-0.5 rounded border font-mono text-[10px] ${badge.className}`}>
                          {badge.label}
                        </span>
                        <span className="font-mono text-[10px] text-ink-3">
                          {rec.concept ? rec.concept.name : 'General'}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-ink-0 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-terracotta shrink-0" />
                        <span>{rec.title}</span>
                      </h3>
                      {(rec.explanation || rec.reason) && (
                        <p className="text-xs text-ink-2 leading-relaxed">
                          {rec.explanation || rec.reason}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
