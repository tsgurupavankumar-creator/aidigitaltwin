export function eventRetryDelayMs(replayCount: number) {
  return Math.min(3_600_000, 30_000 * Math.pow(2, Math.max(0, replayCount - 1)));
}

export function shouldDeadLetter(replayCount: number, maximum: number) {
  return replayCount >= maximum;
}
