import { learningConfig } from './config';

export type MasteryAttempt = {
  correct: boolean;
  occurredAt: string | Date;
  difficulty: number;
  attemptIndex?: number;
};

export type MasteryResult = {
  mastery: number;
  confidence: number;
  evidenceCount: number;
  effectiveEvidence: number;
  status: 'NOT_ASSESSED' | 'NOT_STARTED' | 'IN_PROGRESS' | 'NEEDS_IMPROVEMENT' | 'DEVELOPING' | 'MASTERED';
};

export function difficultyInformation(difficulty: number): number {
  const normalized = Math.max(1, Math.min(5, Number.isFinite(difficulty) ? difficulty : 3));
  return 0.65 + normalized * 0.17;
}

export function calculateMastery(attempts: MasteryAttempt[], halfLifeDays: number, lambda = 0.25, now = new Date()): MasteryResult {
  if (attempts.length === 0) {
    return { mastery: 0, confidence: 0, evidenceCount: 0, effectiveEvidence: 0, status: 'NOT_ASSESSED' };
  }

  const nowMs = now.getTime();
  const groupedByDay = new Map<string, Array<{ attempt: MasteryAttempt; ageDays: number; index: number }>>();
  attempts.forEach((attempt, index) => {
    const date = new Date(attempt.occurredAt);
    const ageDays = Math.max(0, (nowMs - date.getTime()) / 86_400_000);
    const day = date.toISOString().slice(0, 10);
    const group = groupedByDay.get(day) ?? [];
    group.push({ attempt, ageDays, index });
    groupedByDay.set(day, group);
  });

  let weightedNumerator = 0;
  let weightedDenominator = 0;
  let effectiveEvidence = 0;
  const weightedScores: Array<{ value: number; weight: number }> = [];
  let difficultyConfidenceTotal = 0;
  for (const group of groupedByDay.values()) {
    const provisional = group.map((item, index) => ({
      ...item,
      weight: Math.pow(0.5, item.ageDays / Math.max(1, halfLifeDays)) / (1 + lambda * index),
    }));
    const total = provisional.reduce((sum, item) => sum + item.weight, 0);
    const dayWeight = Math.min(1, total);
    for (const item of provisional) {
      const weight = total > 0 ? item.weight * dayWeight / total : 0;
      weightedNumerator += weight * (item.attempt.correct ? 1 : 0);
      weightedDenominator += weight;
      weightedScores.push({ value: item.attempt.correct ? 1 : 0, weight });
      difficultyConfidenceTotal += difficultyInformation(item.attempt.difficulty) * weight;
    }
    effectiveEvidence += dayWeight;
  }

  const mastery = weightedDenominator > 0 ? 100 * weightedNumerator / weightedDenominator : 0;
  const mean = weightedDenominator > 0 ? weightedScores.reduce((sum, item) => sum + item.value * item.weight, 0) / weightedDenominator : 0;
  const variance = weightedDenominator > 0
    ? weightedScores.reduce((sum, item) => sum + Math.pow(item.value - mean, 2) * item.weight, 0) / weightedDenominator
    : 1;
  const evidenceConfidence = Math.min(1, effectiveEvidence / learningConfig.confidenceEvidenceTarget);
  const varianceConfidence = 1 - Math.min(1, variance);
  const difficultyConfidence = difficultyConfidenceTotal / Math.max(1, weightedDenominator) / difficultyInformation(5);
  const confidence = evidenceConfidence * (0.55 + 0.45 * varianceConfidence) * (0.85 + 0.15 * difficultyConfidence);

  let status: MasteryResult['status'] = 'IN_PROGRESS';
  if (mastery >= learningConfig.masteredThreshold && confidence >= learningConfig.confidenceInsufficientThreshold && effectiveEvidence >= 3) status = 'MASTERED';
  else if (mastery >= learningConfig.masteryDevelopingThreshold) status = 'DEVELOPING';
  else if (mastery >= learningConfig.masteryNeedsImprovementThreshold) status = 'IN_PROGRESS';
  else status = 'NEEDS_IMPROVEMENT';

  return {
    mastery: Math.round(mastery * 100) / 100,
    confidence: Math.round(confidence * 100) / 100,
    evidenceCount: attempts.length,
    effectiveEvidence: Math.round(effectiveEvidence * 100) / 100,
    status,
  };
}
