import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { projectLearningEvent } from '@/lib/learning/events';
import { learningConfig } from '@/lib/learning/config';
import { eventRetryDelayMs, shouldDeadLetter } from '@/lib/learning/event-retry';
import { assertInternalServiceToken } from '@/lib/validation/internal-service-token';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    assertInternalServiceToken(request.headers);
  } catch {
    return NextResponse.json({ code: 'UNAUTHORIZED', message: 'Unauthorized internal request', retryable: false }, { status: 401 });
  }

  const started = Date.now();
  const now = new Date();
  let drained = 0;
  let failed = 0;
  let deadLettered = 0;

  const events = await prisma.learningEvent.findMany({
    where: {
      processedAt: null,
      deadLetteredAt: null,
      replayCount: { lt: learningConfig.eventMaxReplay },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    },
    orderBy: { occurredAt: 'asc' },
    take: 25,
  });

  for (const event of events) {
    try {
      await projectLearningEvent(event.id);
      drained += 1;
    } catch (error) {
      const replayCount = event.replayCount + 1;
      const reason = error instanceof Error ? error.message : 'unknown projection failure';
      if (shouldDeadLetter(replayCount, learningConfig.eventMaxReplay)) {
        await prisma.learningEvent.update({
          where: { id: event.id },
          data: { replayCount, lastError: reason, deadLetteredAt: now, nextRetryAt: null },
        });
        await prisma.alert.create({
          data: {
            studentId: event.studentId,
            type: 'SYSTEM',
            severity: 'CRITICAL',
            message: `Learning event ${event.id} exhausted replay attempts: ${reason}`,
          },
        });
        deadLettered += 1;
        console.error(JSON.stringify({ eventId: event.id, studentId: event.studentId, nodeId: event.nodeId, type: event.type, reason }));
      } else {
        await prisma.learningEvent.update({
          where: { id: event.id },
          data: { replayCount, lastError: reason, nextRetryAt: new Date(Date.now() + eventRetryDelayMs(replayCount)) },
        });
        failed += 1;
      }
    }
  }

  const batchMs = Date.now() - started;
  console.log(JSON.stringify({ drained, failed, deadLettered, batchMs }));
  return NextResponse.json({ drained, failed, deadLettered, batchMs });
}
