import { prisma } from '@/lib/prisma';
import { learningConfig } from './config';
import { projectLearningEvent } from './events';
import { eventRetryDelayMs, shouldDeadLetter } from './event-retry';

/** At most one projection attempt per inbound user request (A7). */
export const INLINE_DRAIN_LIMIT = 1;
/** Largest batch the internal drain endpoint may process in one call. */
export const BATCH_DRAIN_LIMIT = 25;

export interface DrainOptions {
  /** How many events to attempt (default 1, capped at BATCH_DRAIN_LIMIT). */
  limit?: number;
  now?: Date;
  /** Replays before an event is dead-lettered (default EVENT_MAX_REPLAY). */
  maximum?: number;
  /** Only this event. */
  eventId?: string;
  /** Try this student's own pending events first; fall back to the oldest pending events overall. */
  preferStudentId?: string;
}

const pendingWhere = (now: Date) => ({
  processedAt: null,
  deadLetteredAt: null,
  OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
});

/**
 * Bounded, best-effort projection drain shared by the inline (per-request) drain and the internal
 * batch endpoint, so both follow the same rules:
 *  - an event is claimed inside projectLearningEvent's transaction, so it is projected at most once;
 *  - a failure is counted with a conditional update (replayCount must still match), so concurrent
 *    drainers cannot count the same failed replay twice;
 *  - the dead-letter Alert is written in the same transaction as the final failed claim, so exactly
 *    one Alert exists per dead-lettered event;
 *  - events waiting for their retry time (exponential backoff) are not touched.
 */
export async function drainLearningEvents(options: DrainOptions = {}) {
  const limit = Math.max(0, Math.min(options.limit ?? 1, BATCH_DRAIN_LIMIT));
  const now = options.now ?? new Date();
  const maximum = Math.max(1, options.maximum ?? learningConfig.eventMaxReplay);
  if (!limit) return { processed: 0, failed: 0, deadLettered: 0 };

  const select = { id: true, studentId: true, replayCount: true } as const;
  const orderBy = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
  let events = await prisma.learningEvent.findMany({
    where: { ...pendingWhere(now), ...(options.eventId ? { id: options.eventId } : {}), ...(options.preferStudentId ? { studentId: options.preferStudentId } : {}) },
    orderBy, take: limit, select,
  });
  if (options.preferStudentId && !options.eventId && events.length < limit) {
    const others = await prisma.learningEvent.findMany({
      where: { ...pendingWhere(now), studentId: { not: options.preferStudentId } },
      orderBy, take: limit - events.length, select,
    });
    events = [...events, ...others];
  }

  let processed = 0, failed = 0, deadLettered = 0;
  for (const event of events) {
    try {
      const result = await projectLearningEvent(event.id);
      if (!result.replayed) processed += 1;
    } catch (error) {
      const count = event.replayCount + 1;
      const exhausted = shouldDeadLetter(count, maximum);
      const message = error instanceof Error ? error.message.slice(0, 1500) : 'Unknown projection error';
      const updated = await prisma.$transaction(async (tx) => {
        const claim = await tx.learningEvent.updateMany({
          where: { id: event.id, replayCount: event.replayCount, processedAt: null, deadLetteredAt: null },
          data: {
            replayCount: { increment: 1 }, lastError: message,
            nextRetryAt: exhausted ? null : new Date(now.getTime() + eventRetryDelayMs(count)),
            deadLetteredAt: exhausted ? now : null,
          },
        });
        if (claim.count && exhausted) {
          await tx.alert.create({
            data: { studentId: event.studentId, type: 'SYSTEM', severity: 'CRITICAL', message: `Learning event ${event.id} dead-lettered after ${count} failed projections. Operations review required.` },
          });
        }
        return claim.count > 0;
      });
      if (updated) {
        failed += 1;
        if (exhausted) deadLettered += 1;
      }
    }
  }
  return { processed, failed, deadLettered };
}
