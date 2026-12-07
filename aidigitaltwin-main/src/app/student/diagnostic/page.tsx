'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, ArrowRight, Compass, Play } from 'lucide-react';
import { HairlineRule } from '@/components/ui/HairlineRule';
import {
  CourseTwinNav,
  StateEmpty,
  StateError,
  StateInsufficientEvidence,
  StateLoading,
} from '@/components/student/TwinStates';
import type { EnrolledCourse } from '@/lib/ui/twin-types';

interface DiagnosticResult {
  assessment: {
    id: string;
    kind: 'COLD_START' | 'STALE_REFRESH';
    generatedAt: string;
  } | null;
  optionalRefresh: boolean;
  nodeIds: string[];
  /** Target concepts with their names (same order as nodeIds). */
  targets?: Array<{ id: string; title: string }>;
  message: string;
  questions?: Array<{ nodeId: string; questionId: string; prompt: string; choices: string[] }>;
  insufficientEvidence?: boolean;
}

function StudentDiagnosticInner() {
  const searchParams = useSearchParams();
  const initialCourseId = searchParams.get('courseId') ?? '';

  const [courses, setCourses] = useState<EnrolledCourse[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState(initialCourseId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [running, setRunning] = useState(false);
  const [diagError, setDiagError] = useState('');
  const [result, setResult] = useState<DiagnosticResult | null>(null);
  const [answers, setAnswers] = useState<Record<string,string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<{ evaluated: number; projected: number; pendingProjection: number } | null>(null);

  const loadCourses = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/student/enrolled-courses', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || `Unable to load enrolled courses (HTTP ${res.status})`);
      }
      const list: EnrolledCourse[] = Array.isArray(json.courses) ? json.courses : [];
      setCourses(list);
      setSelectedCourseId((prev) => prev || initialCourseId || list[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load courses.');
    } finally {
      setLoading(false);
    }
  }, [initialCourseId]);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  const startDiagnostic = async () => {
    if (!selectedCourseId || running) return;
    setRunning(true);
    setDiagError('');
    try {
      const res = await fetch('/api/student/diagnostic/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ courseId: selectedCourseId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || json.error || `Diagnostic failed (HTTP ${res.status})`);
      }
      setResult(json as DiagnosticResult);
      setAnswers({});
      setSubmitted(null);
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : 'Could not run diagnostic.');
    } finally {
      setRunning(false);
    }
  };

  const submitAnswers = async () => {
    if (!result?.assessment || !result.questions?.length || submitting) return;
    setSubmitting(true);
    setDiagError('');
    try {
      const res = await fetch('/api/student/diagnostic/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assessmentId: result.assessment.id, answers: result.questions.filter((q) => answers[q.questionId] !== undefined).map((q) => ({ questionId: q.questionId, answer: answers[q.questionId] })) }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.message || payload.code || `Submission failed (HTTP ${res.status})`);
      setSubmitted(payload);
    } catch (err) { setDiagError(err instanceof Error ? err.message : 'Unable to submit diagnostic'); }
    finally { setSubmitting(false); }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <Link
        href="/student/dashboard"
        className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-widest text-ink-3 hover:text-ink-0 transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Back to Dashboard</span>
      </Link>

      {selectedCourseId && <CourseTwinNav courseId={selectedCourseId} active="diagnostic" />}

      <header className="space-y-1">
        <span className="font-mono text-xs text-terracotta uppercase tracking-widest font-medium">
          ADAPTIVE DIAGNOSTIC
        </span>
        <h1 className="font-fraunces italic text-3xl text-ink-0">
          Establish Your Concept Evidence Baseline
        </h1>
        <p className="text-sm text-ink-2">
          Runs a cold-start or stale-evidence diagnostic check on your active course syllabus without fabricating mastery.
        </p>
      </header>

      <HairlineRule variant="terracotta" />

      {loading ? (
        <StateLoading label="Loading enrolled courses..." />
      ) : error ? (
        <StateError title="Unable to load diagnostic setup" message={error} onRetry={() => void loadCourses()} />
      ) : courses.length === 0 ? (
        <StateEmpty
          title="No enrolled courses available"
          description="You need at least one enrolled course before starting a diagnostic."
          actionLabel="Go to Dashboard"
          actionHref="/student/dashboard"
        />
      ) : (
        <section className="p-6 rounded-md bg-paper-0 border border-paper-3 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end gap-4">
            <div className="flex-1 space-y-1.5">
              <label
                htmlFor="diagnostic-course-select"
                className="block font-mono text-[10px] uppercase tracking-widest text-ink-3"
              >
                Select Course
              </label>
              <select
                id="diagnostic-course-select"
                value={selectedCourseId}
                onChange={(e) => {
                  setSelectedCourseId(e.target.value);
                  setResult(null);
                  setDiagError('');
                  setSubmitted(null);
                  setAnswers({});
                }}
                className="w-full px-3 py-2 rounded-sm bg-paper-1 border border-paper-3 text-sm text-ink-0 focus:outline-none focus:border-terracotta"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => void startDiagnostic()}
              disabled={running || !selectedCourseId}
              className="px-4 py-2.5 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] disabled:opacity-50 transition-colors inline-flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{running ? 'Running Diagnostic...' : 'Run Diagnostic Check'}</span>
            </button>
          </div>

          {diagError && <StateError title="Diagnostic request failed" message={diagError} />}

          {!result && !diagError && (
            <StateInsufficientEvidence
              courseId={selectedCourseId}
              title="Ready to inspect evidence coverage"
              description="Click 'Run Diagnostic Check' to identify unassessed or stale syllabus concepts that need initial quiz evidence."
              actionHref={`/student/courses/${encodeURIComponent(selectedCourseId)}/syllabus`}
              actionLabel="Browse Syllabus"
            />
          )}

          {result && (
            <div className="p-5 rounded-md bg-paper-1 border border-paper-3 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-terracotta font-semibold">
                  <Compass className="w-4 h-4" />
                  <span>{result.assessment ? (result.assessment.kind === 'COLD_START' ? 'Starting check' : 'Refresh check') : 'Up to date'}</span>
                </span>
              </div>

              <p className="text-sm text-ink-0">{result.message}</p>
              {result.insufficientEvidence && (
                <p role="status" className="text-sm text-ink-2">No verified question-bank items are mapped to these concepts yet. The diagnostic cannot estimate mastery without actual assessment answers.</p>
              )}
              {result.questions?.length ? (
                <div className="space-y-4">
                  {result.questions.map((question, index) => (
                    <fieldset key={question.questionId} className="rounded-md border border-paper-3 p-4 space-y-2" disabled={Boolean(submitted) || submitting}>
                      <legend className="text-sm font-semibold text-ink-0">{index + 1}. {question.prompt}</legend>
                      {question.choices.length ? question.choices.map((choice) => (
                        <label key={choice} className="flex gap-2 items-center text-sm text-ink-1">
                          <input type="radio" name={`diagnostic-${question.questionId}`} value={choice} checked={answers[question.questionId] === choice} onChange={() => setAnswers((prev) => ({ ...prev, [question.questionId]: choice }))} />
                          <span>{choice}</span>
                        </label>
                      )) : (
                        <input className="w-full border rounded-sm p-2 bg-paper-0 text-ink-0" placeholder="Your answer" value={answers[question.questionId] ?? ''} onChange={(e) => setAnswers((prev) => ({ ...prev, [question.questionId]: e.target.value }))} />
                      )}
                    </fieldset>
                  ))}
                  {submitted ? (
                    <p role="status" className="text-sm text-ink-0">{submitted.evaluated} answer(s) evaluated; {submitted.projected} concept projection(s) completed. {submitted.pendingProjection ? `${submitted.pendingProjection} pending retry.` : ''} Refresh the learning graph to see the updated evidence.</p>
                  ) : (
                    <button type="button" disabled={submitting || result.questions.some((q) => !answers[q.questionId]?.trim())} onClick={() => void submitAnswers()} className="px-4 py-2 rounded-sm bg-terracotta text-paper-0 text-sm disabled:opacity-50">{submitting ? 'Submitting...' : 'Submit diagnostic answers'}</button>
                  )}
                </div>
              ) : null}

              {result.nodeIds.length > 0 ? (
                <div className="space-y-2">
                  <p className="font-mono text-[10px] uppercase tracking-widest text-ink-3">
                    Target Concepts ({result.nodeIds.length})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(result.targets ?? result.nodeIds.map((id) => ({ id, title: 'Open concept' }))).map(({ id, title }) => (
                      <Link
                        key={id}
                        href={`/student/courses/${encodeURIComponent(selectedCourseId)}/concepts/${encodeURIComponent(id)}`}
                        className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs text-ink-0 inline-flex items-center gap-1"
                      >
                        <span>{title}</span>
                        <ArrowRight className="w-3 h-3 text-terracotta" />
                      </Link>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-3 pt-1">
                  <Link
                    href={`/student/courses/${encodeURIComponent(selectedCourseId)}/syllabus`}
                    className="px-3 py-1.5 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] transition-colors"
                  >
                    Open Syllabus Tree
                  </Link>
                  <Link
                    href="/student/quizzes"
                    className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 text-xs font-semibold text-ink-0 hover:border-terracotta transition-colors"
                  >
                    Browse Quizzes
                  </Link>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export default function StudentDiagnosticPage() {
  return (
    <Suspense fallback={<StateLoading label="Loading diagnostic..." />}>
      <StudentDiagnosticInner />
    </Suspense>
  );
}
