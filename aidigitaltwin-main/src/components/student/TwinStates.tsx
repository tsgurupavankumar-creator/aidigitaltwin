'use client';

import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Compass,
  HelpCircle,
  Loader2,
  Network,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { getReasonCodeMeta, getStatusMeta } from '@/lib/ui/twin-helpers';
import type { TwinRecommendation } from '@/lib/ui/twin-types';

export function StateLoading({ label = 'Loading learning state...' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="p-12 rounded-md bg-paper-0 border border-paper-3 flex flex-col items-center justify-center gap-3 text-ink-2"
    >
      <Loader2 className="w-6 h-6 animate-spin text-terracotta" />
      <span className="font-mono text-xs uppercase tracking-wider">{label}</span>
    </div>
  );
}

export function StateError({
  title = 'Unable to load this view',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="p-6 rounded-md bg-burgundy/10 border border-burgundy/30 space-y-3">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-burgundy shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-burgundy">{title}</h2>
          <p className="text-xs text-ink-1 leading-relaxed">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-mono rounded bg-terracotta text-paper-0 hover:bg-[#B4512D] transition-colors inline-flex items-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}

export function StateEmpty({
  title,
  description,
  actionLabel,
  actionHref,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
}) {
  return (
    <div className="p-10 rounded-md bg-paper-0 border border-paper-3 text-center space-y-3">
      <BookOpen className="w-8 h-8 text-ink-3 mx-auto" />
      <div className="space-y-1 max-w-md mx-auto">
        <h2 className="font-semibold text-ink-0 text-sm">{title}</h2>
        <p className="text-xs text-ink-2 leading-relaxed">{description}</p>
      </div>
      {actionLabel && actionHref && (
        <Link
          href={actionHref}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] transition-colors"
        >
          <span>{actionLabel}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      )}
      {actionLabel && !actionHref && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] transition-colors"
        >
          <span>{actionLabel}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export function StateInsufficientEvidence({
  title = 'Insufficient assessment evidence',
  description = 'Your Digital Twin does not yet have enough reliable quiz or assignment evidence for this concept, so no mastery percentage is shown.',
  courseId,
  actionHref,
  actionLabel = 'Run diagnostic check',
}: {
  title?: string;
  description?: string;
  courseId?: string;
  actionHref?: string;
  actionLabel?: string;
}) {
  const targetHref =
    actionHref ?? (courseId ? `/student/diagnostic?courseId=${encodeURIComponent(courseId)}` : '/student/diagnostic');

  return (
    <div className="p-5 rounded-md bg-paper-1 border border-mustard/40 space-y-2.5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5">
          <HelpCircle className="w-4 h-4 text-[#8A6116] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-mono text-[10px] uppercase tracking-widest text-[#8A6116] font-semibold">
              INSUFFICIENT EVIDENCE
            </p>
            <h3 className="text-sm font-semibold text-ink-0">{title}</h3>
            <p className="text-xs text-ink-2 leading-relaxed">{description}</p>
          </div>
        </div>
        <Link
          href={targetHref}
          className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono text-ink-0 inline-flex items-center gap-1.5 transition-colors"
        >
          <Compass className="w-3.5 h-3.5 text-terracotta" />
          <span>{actionLabel}</span>
        </Link>
      </div>
    </div>
  );
}

export function StatusChip({ status }: { status: string }) {
  const meta = getStatusMeta(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono text-[10px] uppercase tracking-wider font-medium ${meta.chipClass}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
      <span>{meta.label}</span>
    </span>
  );
}

export function ConfidenceBadge({
  confidence,
  evidenceCount,
}: {
  confidence: number | null;
  evidenceCount: number;
}) {
  if (evidenceCount <= 0 || confidence === null) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded border border-paper-3 bg-paper-1 font-mono text-[10px] text-ink-3">
        No evidence
      </span>
    );
  }
  const pct = Math.round(confidence * 100);
  const low = confidence < 0.25;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded border font-mono text-[10px] ${
        low ? 'border-mustard/40 bg-mustard/10 text-[#8A6116]' : 'border-paper-3 bg-paper-0 text-ink-2'
      }`}
    >
      Confidence {pct}% · {evidenceCount} ev.
    </span>
  );
}

export function CourseTwinNav({
  courseId,
  active,
  nodeId,
}: {
  courseId: string;
  active: 'syllabus' | 'twin' | 'concept' | 'diagnostic';
  nodeId?: string;
}) {
  const items = [
    { key: 'dashboard', label: 'Dashboard', href: '/student/dashboard', icon: Sparkles },
    { key: 'syllabus', label: 'Syllabus Tree', href: `/student/courses/${encodeURIComponent(courseId)}/syllabus`, icon: BookOpen },
    { key: 'twin', label: 'Twin Graph', href: `/student/courses/${encodeURIComponent(courseId)}/twin`, icon: Network },
    { key: 'diagnostic', label: 'Diagnostic', href: `/student/diagnostic?courseId=${encodeURIComponent(courseId)}`, icon: Compass },
  ] as const;

  return (
    <nav aria-label="Course digital twin navigation" className="flex flex-wrap items-center gap-2 pb-2 border-b border-paper-3">
      {items.map((item) => {
        const isCurrent = active === item.key;
        const Icon = item.icon;
        return (
          <Link
            key={item.key}
            href={item.href}
            className={`px-3 py-1.5 rounded-sm text-xs font-mono uppercase tracking-wider inline-flex items-center gap-1.5 border transition-colors ${
              isCurrent
                ? 'bg-terracotta text-paper-0 border-terracotta'
                : 'bg-paper-0 text-ink-1 border-paper-3 hover:border-terracotta/50'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{item.label}</span>
          </Link>
        );
      })}
      {active === 'concept' && nodeId && (
        <span className="px-3 py-1.5 rounded-sm text-xs font-mono uppercase tracking-wider bg-paper-2 text-ink-0 border border-paper-3">
          Concept Detail
        </span>
      )}
    </nav>
  );
}

export function RecommendationCard({
  recommendation,
  courseId,
  heading = 'What should I do next?',
  targetTitle,
}: {
  recommendation: TwinRecommendation;
  courseId?: string;
  heading?: string;
  targetTitle?: string;
}) {
  const codeMeta = getReasonCodeMeta(recommendation.reasonCode);
  const conceptHref = courseId
    ? `/student/courses/${encodeURIComponent(courseId)}/concepts/${encodeURIComponent(recommendation.targetNodeId)}`
    : null;
  const tutorHref = courseId
    ? `/student/tutor/${encodeURIComponent(recommendation.targetNodeId)}?courseId=${encodeURIComponent(courseId)}`
    : `/student/tutor/${encodeURIComponent(recommendation.targetNodeId)}`;

  return (
    <section className="p-6 rounded-md bg-paper-0 border-2 border-terracotta/40 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-terracotta" />
          <span className="font-mono text-[11px] uppercase tracking-widest text-terracotta font-semibold">
            {heading}
          </span>
        </div>
        <span className="flex items-center gap-2">
          {recommendation.source && (
            <span className="font-mono text-[10px] text-ink-3">
              {recommendation.source === 'LANGGRAPH' ? 'Explained by the AI workflow' : 'Explained by the evidence rules'}
            </span>
          )}
          <span className={`px-2 py-0.5 rounded border font-mono text-[10px] uppercase tracking-wider font-semibold ${codeMeta.className}`} title={`Reason code: ${recommendation.reasonCode}`}>
            {codeMeta.label}
          </span>
        </span>
      </div>

      <div className="space-y-1.5">
        {targetTitle && <h2 className="font-fraunces text-xl text-ink-0">{targetTitle}</h2>}
        <p className="text-sm text-ink-1 leading-relaxed">{recommendation.explanation}</p>
      </div>

      {recommendation.insufficientEvidence && (
        <p className="text-xs text-[#8A6116] bg-mustard/10 border border-mustard/30 rounded px-3 py-2">
          Evidence confidence for this concept is currently below threshold — complete a diagnostic or concept quiz to calibrate mastery.
        </p>
      )}

      {recommendation.prerequisiteChain && recommendation.prerequisiteChain.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-ink-2">
          <span className="text-ink-3 uppercase">Learning path:</span>
          {recommendation.prerequisiteChain.map((nodeId, idx) => (
            <span key={nodeId} className="inline-flex items-center gap-1">
              {idx > 0 && <ArrowRight className="w-3 h-3 text-ink-3" />}
              {courseId ? (
                <Link
                  href={`/student/courses/${encodeURIComponent(courseId)}/concepts/${encodeURIComponent(nodeId)}`}
                  className="px-2 py-0.5 rounded bg-paper-1 border border-paper-3 hover:border-terracotta text-ink-0"
                >
                  {recommendation.prerequisiteChainTitles?.[idx] ?? 'Open concept'}
                </Link>
              ) : (
                <span className="px-2 py-0.5 rounded bg-paper-1 border border-paper-3">{recommendation.prerequisiteChainTitles?.[idx] ?? 'Concept'}</span>
              )}
            </span>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        {conceptHref && (
          <Link
            href={conceptHref}
            className="px-4 py-2 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] transition-colors inline-flex items-center gap-1.5"
          >
            <span>Open Concept</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )}
        <Link
          href={tutorHref}
          className="px-4 py-2 rounded-sm bg-paper-1 border border-paper-3 hover:border-terracotta text-ink-0 text-xs font-semibold transition-colors inline-flex items-center gap-1.5"
        >
          <span>Ask AI Tutor</span>
        </Link>
      </div>
    </section>
  );
}
