/**
 * Publish → Notion write-back. See lib/publish/writeback.ts.
 *
 *   GET  /api/cron/sync-published?dryRun=1   list what WOULD change, write nothing
 *   GET  /api/cron/sync-published            write Status=Posted + IG link
 *   POST /api/cron/sync-published  { "revert": <changes from a previous run> }
 *                                            put those rows back exactly
 *
 * Runs nightly as the first step of the orchestrator (before its
 * publish-scheduled backstop). Same CRON_SECRET bearer as the other crons.
 */
import { NextRequest, NextResponse } from "next/server";
import { syncPublishedToNotion, revertWriteback, type WritebackChange } from "@/lib/publish/writeback";
import { alertFailure } from "@/lib/notion/alerts";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function unauthorized(req: NextRequest): NextResponse | null {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    if (req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 500 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  const denied = unauthorized(req);
  if (denied) return denied;

  const dryRun = ["1", "true"].includes(req.nextUrl.searchParams.get("dryRun") ?? "");
  try {
    const result = await syncPublishedToNotion({ dryRun });
    if (!dryRun && (result.errors.length || result.conflicts.length)) {
      await alertFailure("Publish → Notion write-back", [
        ...result.errors.map((e) => `job ${e.jobId}: ${e.error}`),
        ...result.conflicts.map(
          (c) => `post ${c.notionPostId}: Notion link ${c.notionLink} ≠ publish link ${c.publishLink} (left alone)`
        ),
      ]);
    }
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Write-back failed";
    console.error("[cron:sync-published] fatal", error);
    if (!dryRun) await alertFailure("Publish → Notion write-back", [`fatal: ${message}`]);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = unauthorized(req);
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as { revert?: WritebackChange[] } | null;
  if (!Array.isArray(body?.revert) || body.revert.length === 0) {
    return NextResponse.json({ error: 'body must be { "revert": [changes from a previous run] }' }, { status: 400 });
  }
  return NextResponse.json(await revertWriteback(body.revert));
}
