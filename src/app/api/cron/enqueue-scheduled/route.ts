/**
 * Hand Scheduled carousels to the publish app. See lib/publish/handover.ts.
 *
 *   GET /api/cron/enqueue-scheduled?dryRun=1                 decisions only — uploads/writes nothing
 *   GET /api/cron/enqueue-scheduled?dryRun=1&simulate=<id>   …treating Notion post <id> as Scheduled
 *   GET /api/cron/enqueue-scheduled                          create / update / cancel jobs
 *
 * Runs nightly as a step of the 23:30 orchestrator; this route is also the
 * manual "hand over now" trigger. It never posts — publish's 20:00 cron does.
 * Same CRON_SECRET bearer as the other crons.
 */
import { NextRequest, NextResponse } from "next/server";
import { enqueueScheduled } from "@/lib/publish/handover";
import { alertFailure } from "@/lib/notion/alerts";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // slide downloads + Blob uploads

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    if (req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 500 });
  }

  const params = req.nextUrl.searchParams;
  const dryRun = ["1", "true"].includes(params.get("dryRun") ?? "");
  const simulate = params.getAll("simulate").filter(Boolean);
  if (simulate.length && !dryRun) {
    return NextResponse.json({ error: "simulate is dry-run only" }, { status: 400 });
  }

  try {
    const report = await enqueueScheduled({ dryRun, simulateScheduled: simulate });
    if (!dryRun && report.errors) {
      await alertFailure(
        "Carousel handover to publish",
        report.rows.filter((r) => r.error).map((r) => `${r.accountId} "${r.title ?? r.postId}" (${r.action}): ${r.error}`)
      );
    }
    return NextResponse.json(report);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Handover failed";
    console.error("[cron:enqueue-scheduled] fatal", error);
    if (!dryRun) await alertFailure("Carousel handover to publish", [`fatal (nothing handed over): ${message}`]);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
