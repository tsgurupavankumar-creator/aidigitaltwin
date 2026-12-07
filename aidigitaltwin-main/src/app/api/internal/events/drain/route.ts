import { NextRequest, NextResponse } from 'next/server';
import { BATCH_DRAIN_LIMIT, drainLearningEvents } from '@/lib/learning/event-drain';
import { assertInternalServiceToken } from '@/lib/validation/internal-service-token';

export const runtime = 'nodejs';

/**
 * Internal batch drain (service-token protected). Uses the same shared drain as the inline
 * per-request drain, so retries, backoff and dead-lettering follow one set of rules and concurrent
 * drainers can never double-count a failure or raise a second Alert for the same event.
 */
export async function POST(request: NextRequest) {
  try {
    assertInternalServiceToken(request.headers);
  } catch {
    return NextResponse.json({ code: 'UNAUTHORIZED', message: 'Unauthorized internal request', retryable: false }, { status: 401 });
  }
  const started = Date.now();
  const result = await drainLearningEvents({ limit: BATCH_DRAIN_LIMIT });
  const body = { drained: result.processed, failed: result.failed, deadLettered: result.deadLettered, batchMs: Date.now() - started };
  console.log(JSON.stringify(body));
  return NextResponse.json(body);
}
