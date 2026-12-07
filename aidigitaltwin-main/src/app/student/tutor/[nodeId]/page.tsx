'use client';

import { FormEvent, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  BookOpen,
  HelpCircle,
  Loader2,
  Send,
  Sparkles,
} from 'lucide-react';
import { MessageBubble } from '@/components/tutor/MessageBubble';
import {
  ConfidenceBadge,
  StateError,
  StateInsufficientEvidence,
  StateLoading,
  StatusChip,
} from '@/components/student/TwinStates';
import {
  effectiveStatus,
  formatMasteryValue,
  isInsufficientEvidence,
} from '@/lib/ui/twin-helpers';
import type { ConceptDetailResponse, TutorMessage } from '@/lib/ui/twin-types';

type TutorAction = 'ask' | 'simplify' | 'start_learning';

function extractAssistantReply(payload: unknown): { reply: string; practiceQuestion?: string } | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const direct =
    (typeof obj.reply === 'string' && obj.reply) ||
    (typeof obj.content === 'string' && obj.content) ||
    (typeof obj.response === 'string' && obj.response) ||
    (obj.message && typeof obj.message === 'object' && typeof (obj.message as Record<string, unknown>).content === 'string'
      ? ((obj.message as Record<string, unknown>).content as string)
      : '') ||
    (obj.assistantMessage &&
    typeof obj.assistantMessage === 'object' &&
    typeof (obj.assistantMessage as Record<string, unknown>).content === 'string'
      ? ((obj.assistantMessage as Record<string, unknown>).content as string)
      : '');

  const practiceQuestion =
    typeof obj.practiceQuestion === 'string' ? obj.practiceQuestion : undefined;

  if (!direct) return null;
  return {
    reply: practiceQuestion ? `${direct}\n\nPractice check: ${practiceQuestion}` : direct,
    practiceQuestion,
  };
}

function StudentTutorInner() {
  const { nodeId } = useParams<{ nodeId: string }>();
  const searchParams = useSearchParams();
  const queryCourseId = searchParams.get('courseId') ?? '';
  const initialIntent = searchParams.get('intent');

  const [concept, setConcept] = useState<ConceptDetailResponse | null>(null);
  const [conceptLoading, setConceptLoading] = useState(true);
  const [conceptError, setConceptError] = useState('');

  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');

  const autoStartedRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadConcept = useCallback(async () => {
    setConceptLoading(true);
    setConceptError('');
    try {
      const res = await fetch(`/api/student/twin/concepts/${encodeURIComponent(nodeId)}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || json.error || `Unable to load concept (HTTP ${res.status})`);
      }
      setConcept(json as ConceptDetailResponse);
    } catch (err) {
      setConceptError(err instanceof Error ? err.message : 'Unable to load concept context.');
    } finally {
      setConceptLoading(false);
    }
  }, [nodeId]);

  useEffect(() => {
    loadConcept();
  }, [loadConcept]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendTutorRequest = useCallback(
    async (userText: string, action: TutorAction) => {
      const trimmed = userText.trim();
      if (!trimmed || sending) return;

      const nextHistory: TutorMessage[] = [...messages, { role: 'user', content: trimmed }];
      setMessages(nextHistory);
      setSending(true);
      setSendError('');

      try {
        const res = await fetch('/api/student/tutor/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nodeId,
            courseId: concept?.node.courseId || queryCourseId || undefined,
            message: trimmed,
            content: trimmed,
            action,
            requestSimplerExplanation: action === 'simplify',
            includePracticeQuestion: action === 'simplify',
            history: nextHistory,
          }),
        });

        // Only real tutor replies are ever shown as AI messages; any failure is reported as an error.
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const fallbackText = res.status === 503
            ? 'The AI tutor is not available right now, so no answer was generated.'
            : res.status === 429
              ? 'You have reached the hourly tutor limit. Please try again later.'
              : res.status === 404
                ? 'This concept is not available to you.'
                : `Tutor request failed (HTTP ${res.status}).`;
          throw new Error(typeof json.message === 'string' && json.message ? json.message : fallbackText);
        }

        const extracted = extractAssistantReply(json);
        if (!extracted) {
          throw new Error('Tutor returned an unexpected response format.');
        }

        setMessages((prev) => [...prev, { role: 'assistant', content: extracted.reply }]);
      } catch (err) {
        setSendError(err instanceof Error ? err.message : 'Failed to send message to AI Tutor.');
      } finally {
        setSending(false);
      }
    },
    [concept, messages, nodeId, queryCourseId, sending],
  );

  useEffect(() => {
    if (!concept || autoStartedRef.current) return;
    if (initialIntent === 'learn' || initialIntent === 'start') {
      autoStartedRef.current = true;
      void sendTutorRequest(
        `Help me start learning "${concept.node.title}". Give a clear overview and where to begin.`,
        'start_learning',
      );
    }
  }, [concept, initialIntent, sendTutorRequest]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || sending) return;
    const text = input;
    setInput('');
    void sendTutorRequest(text, 'ask');
  };

  const handleStillDontUnderstand = () => {
    if (sending) return;
    const title = concept?.node.title || 'this concept';
    void sendTutorRequest(
      `I still don't understand ${title}. Please give me a simpler explanation and a quick practice question.`,
      'simplify',
    );
  };

  const courseId = concept?.node.courseId || queryCourseId;
  const conceptHref = courseId
    ? `/student/courses/${encodeURIComponent(courseId)}/concepts/${encodeURIComponent(nodeId)}`
    : '/student/dashboard';
  const quizHref = `/student/quizzes?concept=${encodeURIComponent(nodeId)}`;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={conceptHref}
          className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-widest text-ink-3 hover:text-ink-0 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{courseId ? 'Back to Concept Detail' : 'Back to Dashboard'}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {courseId && (
            <Link
              href={`/student/courses/${encodeURIComponent(courseId)}/syllabus`}
              className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono text-ink-1 transition-colors"
            >
              Syllabus Tree
            </Link>
          )}
          <Link
            href={quizHref}
            className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono text-ink-1 transition-colors"
          >
            Take Concept Quiz
          </Link>
        </div>
      </div>

      {conceptLoading ? (
        <StateLoading label="Loading concept tutor context..." />
      ) : conceptError ? (
        <StateError
          title="Could not load concept context"
          message={conceptError}
          onRetry={loadConcept}
        />
      ) : concept ? (
        <div className="p-5 rounded-md bg-paper-0 border border-paper-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-widest text-terracotta font-semibold">
                AI TUTOR · {concept.node.kind}
              </span>
              <h1 className="font-fraunces text-2xl sm:text-3xl text-ink-0">{concept.node.title}</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip status={effectiveStatus(concept.state)} />
              <ConfidenceBadge
                confidence={concept.state.confidence}
                evidenceCount={concept.state.evidenceCount}
              />
              <span className="px-2 py-0.5 rounded border border-paper-3 bg-paper-1 font-mono text-[10px] text-ink-1">
                Mastery: {formatMasteryValue(concept.state)}
              </span>
            </div>
          </div>

          {isInsufficientEvidence(concept.state) && (
            <StateInsufficientEvidence
              courseId={courseId}
              title="No assessment baseline yet for this concept"
              description="Asking the AI Tutor helps you study, and does not fabricate or alter mastery scores. Complete a quiz or diagnostic to establish evidence."
            />
          )}
        </div>
      ) : null}

      {/* Conversation Surface */}
      <section className="rounded-md bg-paper-1 border border-paper-3 flex flex-col min-h-[420px]">
        <div className="px-5 py-3 border-b border-paper-3 bg-paper-0 rounded-t-md flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-terracotta" />
            <span className="font-mono text-xs uppercase tracking-widest text-ink-1 font-semibold">
              Guided Concept Dialogue
            </span>
          </div>
          <button
            type="button"
            onClick={handleStillDontUnderstand}
            disabled={sending}
            className="px-3 py-1.5 rounded-sm bg-paper-1 border border-terracotta/50 hover:bg-terracotta hover:text-paper-0 text-terracotta text-xs font-semibold transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>I still don&apos;t understand</span>
          </button>
        </div>

        <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[520px]">
          {messages.length === 0 ? (
            <div className="py-12 text-center space-y-3 max-w-md mx-auto">
              <BookOpen className="w-8 h-8 text-ink-3 mx-auto" />
              <h2 className="text-sm font-semibold text-ink-0">Ask a question about this concept</h2>
              <p className="text-xs text-ink-2 leading-relaxed">
                Ask for an intuitive explanation, walk through a step you find confusing, or click{' '}
                <strong>&ldquo;I still don&apos;t understand&rdquo;</strong> for a simpler explanation and a practice check question.
              </p>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <MessageBubble key={`${msg.role}-${idx}`} role={msg.role} content={msg.content} />
            ))
          )}

          {sending && (
            <div className="flex items-center gap-2 text-xs font-mono text-ink-2">
              <Loader2 className="w-4 h-4 animate-spin text-terracotta" />
              <span>AI Tutor is preparing an explanation...</span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {sendError && (
          <div className="px-5 pb-3">
            <StateError title="Tutor message failed" message={sendError} />
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-4 border-t border-paper-3 bg-paper-0 rounded-b-md flex flex-col sm:flex-row gap-3">
          <label htmlFor="tutor-question-input" className="sr-only">
            Ask the AI Tutor a question
          </label>
          <input
            id="tutor-question-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Ask about ${concept?.node.title || 'this concept'}...`}
            disabled={sending}
            className="flex-1 px-3.5 py-2.5 rounded-sm bg-paper-1 border border-paper-3 text-sm text-ink-0 placeholder:text-ink-3 focus:outline-none focus:border-terracotta"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 py-2.5 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </form>
      </section>
    </div>
  );
}

export default function StudentTutorPage() {
  return (
    <Suspense fallback={<StateLoading label="Loading AI tutor..." />}>
      <StudentTutorInner />
    </Suspense>
  );
}
