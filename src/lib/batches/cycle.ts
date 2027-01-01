/**
 * Cycle hook — tells notify where a batch is. Notify will own cycles (a
 * separate session is designing that); Strategy only emits three events:
 *
 *   batch_started   "New batch" pressed (a cycle starts)
 *   batch_approved  Approve pressed on the page
 *   batch_sent      Send to Studio pressed on the page
 *
 * Fire-and-forget: never awaited by the caller, never throws, 2s timeout.
 * Notify has no cycle endpoint yet, so with NOTIFY_CYCLE_URL unset this is a
 * no-op that logs. (It deliberately doesn't use notify's /api/send: unknown
 * event names answer 422 there until the catalog has them.)
 */

export type CycleEvent = "batch_started" | "batch_approved" | "batch_sent";

export interface CycleEventBody {
  event: CycleEvent;
  app: "strategy";
  accountId: string;
  batchId: string;
  /** groups every event of one batch into one cycle */
  lineage: { projectId: string };
  at: string;
  data?: Record<string, unknown>;
}

export function cycleEventBody(
  event: CycleEvent,
  accountId: string,
  batchId: string,
  data?: Record<string, unknown>
): CycleEventBody {
  return {
    event,
    app: "strategy",
    accountId,
    batchId,
    lineage: { projectId: `batch:${batchId}` },
    at: new Date().toISOString(),
    ...(data ? { data } : {}),
  };
}

/** Emit and forget. Returns nothing; callers must not await it for their response. */
export function emitCycleEvent(
  event: CycleEvent,
  accountId: string,
  batchId: string,
  data?: Record<string, unknown>
): void {
  try {
    const body = cycleEventBody(event, accountId, batchId, data);
    const url = process.env.NOTIFY_CYCLE_URL;
    if (!url) {
      console.log(`[cycle] ${event} ${accountId}/${batchId} (no NOTIFY_CYCLE_URL: not sent)`);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.NOTIFY_APP_KEY ? { authorization: `Bearer ${process.env.NOTIFY_APP_KEY}` } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) console.warn(`[cycle] ${event} → HTTP ${r.status} (ignored)`);
      })
      .catch((e) => console.warn(`[cycle] ${event} failed (ignored):`, e instanceof Error ? e.message : e))
      .finally(() => clearTimeout(timer));
  } catch (e) {
    console.warn("[cycle] emit failed (ignored):", e instanceof Error ? e.message : e);
  }
}
