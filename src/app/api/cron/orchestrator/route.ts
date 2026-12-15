/**
 * Nightly orchestrator — one Hobby-plan cron slot doing everything due daily:
 *
 *  00. handover         → /api/cron/enqueue-scheduled (Notion Scheduled
 *                          carousels → publish jobs; publish posts at 20:00)
 *   0. write-back        → /api/cron/sync-published (publish app's posted
 *                          reels → Notion Status=Posted + IG link)
 *   (1. publish backstop — removed 2026-12-12; Strategy no longer posts on a
 *       schedule, the publish app does)
 *   2. IG token refresh  → /api/auth/instagram/refresh (all expiring ≤7 days;
 *                          tokens die ~60 days — this kills the silent cliff)
 *   3. metrics sync      → /api/accounts/[id]/posts/sync per connected account
 *                          (keeps Mongo metrics fresh daily)
 *
 * Wired to the 23:30 UTC slot in vercel.json. On a Pro plan, split these into
 * separate schedules and retire this route. Steps are independent — one
 * failing never blocks the others; everything is reported in the response.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccounts } from "@/lib/mongodb/accounts";
import { alertFailure } from "@/lib/notion/alerts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface StepResult {
  step: string;
  ok: boolean;
  detail?: unknown;
  error?: string;
}

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    if (req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 500 });
  }

  const origin = req.nextUrl.origin;
  const results: StepResult[] = [];

  // Self-fetches go to this deployment's own URL, which sits behind Vercel's
  // SSO wall on *.vercel.app hosts. Without the bypass header the wall answers
  // 200 + an HTML login page — which is how all three steps silently failed on
  // Nov 16. VERCEL_AUTOMATION_BYPASS_SECRET is auto-injected by Vercel.
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const selfHeaders: Record<string, string> = bypass ? { "x-vercel-protection-bypass": bypass } : {};
  // src/proxy.ts requires a login on non-public routes; the orchestrator's
  // self-calls authenticate with the same CRON_SECRET bearer.
  if (cronSecret) selfHeaders.authorization = `Bearer ${cronSecret}`;

  /** Parse a self-fetch as JSON; an HTML answer (auth wall) is a hard error, never "ok". */
  const asJson = async (res: Response) => {
    if (!(res.headers.get("content-type") ?? "").includes("json")) {
      throw new Error(`HTTP ${res.status} non-JSON response (auth wall?)`);
    }
    return res.json();
  };

  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      const detail = await fn();
      results.push({ step: name, ok: true, detail });
    } catch (err) {
      results.push({ step: name, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  // 00. Carousel handover: Notion Scheduled posts → publish jobs (publish's
  //     20:00 cron posts them). Never posts by itself.
  await step("enqueue-scheduled", async () => {
    const res = await fetch(`${origin}/api/cron/enqueue-scheduled`, {
      headers: { authorization: `Bearer ${cronSecret}`, ...selfHeaders },
    });
    const body = await asJson(res);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    if (body.errors) throw new Error(`${body.errors} post(s) failed to hand over — see detail`);
    return body;
  });

  // 0. Publish → Notion write-back: the publish app's posted reels and
  //    carousels get Status=Posted + IG link in Notion.
  await step("sync-published", async () => {
    const res = await fetch(`${origin}/api/cron/sync-published`, {
      headers: { authorization: `Bearer ${cronSecret}`, ...selfHeaders },
    });
    const body = await asJson(res);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    return body;
  });

  // (1. Publish backstop — REMOVED 2026-12-12 per Thomas, along with the
  //  20:00 publish-scheduled cron: Strategy no longer posts on a schedule.
  //  Scheduled posting belongs to the publish app; carousels wait until it
  //  handles them. Manual button + MCP publish_post are unchanged.)

  // 2. Token refresh — all tokens expiring within the route's 7-day window
  await step("token-refresh", async () => {
    const res = await fetch(`${origin}/api/auth/instagram/refresh`, { method: "POST", headers: selfHeaders });
    const body = await asJson(res);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    return body;
  });

  // 3. Metrics sync per connected account
  await step("metrics-sync", async () => {
    const accounts = await getAccounts();
    const synced: Record<string, string> = {};
    for (const account of accounts) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ig = (account as any).platforms?.instagram;
      if (!ig?.connected || !ig.accessToken) continue;
      try {
        const res = await fetch(`${origin}/api/accounts/${account.id}/posts/sync`, { method: "POST", headers: selfHeaders });
        const isJson = (res.headers.get("content-type") ?? "").includes("json");
        synced[account.id] = res.ok && isJson ? "ok" : `HTTP ${res.status}${isJson ? "" : " non-JSON (auth wall?)"}`;
      } catch (err) {
        synced[account.id] = err instanceof Error ? err.message : "failed";
      }
    }
    return synced;
  });

  const ok = results.every((r) => r.ok);
  if (!ok) console.error("[cron:orchestrator] failures:", JSON.stringify(results));

  // Alert Thomas: failed steps + per-account metrics-sync misses (the step
  // itself reports ok even when an individual account's sync fails).
  const lines = results.filter((r) => !r.ok).map((r) => `${r.step}: ${r.error}`);
  const metrics = results.find((r) => r.step === "metrics-sync");
  for (const [accountId, status] of Object.entries((metrics?.detail as Record<string, string>) ?? {})) {
    if (status !== "ok") lines.push(`metrics-sync ${accountId}: ${status}`);
  }
  if (lines.length) await alertFailure("Nightly orchestrator (23:30 UTC cron)", lines);

  return NextResponse.json({ ok, ranAt: new Date().toISOString(), results });
}
