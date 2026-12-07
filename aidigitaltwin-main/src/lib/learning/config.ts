function integerConfig(name: string, fallback: number, minimum = 1, maximum = 3650): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(minimum, Math.min(maximum, value));
}

export const learningConfig = {
  diagnosticStalenessDays: integerConfig('DIAGNOSTIC_STALENESS_DAYS', 30),
  masteryRecencyHalfLifeDays: integerConfig('MASTERY_RECENCY_HALF_LIFE_DAYS', 30),
  eventMaxReplay: integerConfig('EVENT_MAX_REPLAY', 5),
  attemptSaturationLambda: 0.25,
  easyDifficultyMax: 2,
  hardDifficultyMin: 4,
  masteryDevelopingThreshold: 60,
  masteryNeedsImprovementThreshold: 40,
  masteredThreshold: 80,
  confidenceInsufficientThreshold: 0.25,
  confidenceEvidenceTarget: 8,
} as const;
