/**
 * Manual "Publish to Instagram" — admin button, not automated.
 *
 * POST /api/accounts/[id]/posts/[postId]/publish
 * Headers: x-publish-secret: <PUBLISH_SECRET>
 * Body: { dryRun?: boolean }
 *   - dryRun: reports what would be sent (slides, caption, target Instagram,
 *     whether a publish job exists) — uploads nothing, creates no job.
 *
 * Since the carousel move (Checkpoint 2), Strategy no longer calls Instagram:
 * this hands the post to the publish app ("send now") — slides hosted on
 * Blob → publish job for now → publish runs it → Notion write-back
 * Status=Posted + IG link. Post must be Approved, have slides, no IG link.
 *
 * Removed: `igAccountId` (post Greg's content to another account's IG as a
 * safe test). Publish posts a job to its own account only.
 */

import { NextRequest, NextResponse } from "next/server";
import { sendNow, SendNowError } from "@/lib/publish/handover";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // slide hosting + publish's carousel run

type Params = { params: Promise<{ id: string; postId: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const secret = process.env.PUBLISH_SECRET;
  if (!secret || req.headers.get("x-publish-secret") !== secret) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }

  const { id, postId } = await params;
  const body = (await req.json().catch(() => ({}))) as { dryRun?: boolean; igAccountId?: string };
  if (body.igAccountId && body.igAccountId !== id) {
    return NextResponse.json(
      { error: "igAccountId is no longer supported — publish posts to the post's own account" },
      { status: 400 }
    );
  }

  try {
    const r = await sendNow(id, postId, { dryRun: body.dryRun === true, allowedStatuses: ["Approved"] });
    return NextResponse.json({ success: true, ...r });
  } catch (error) {
    const status = error instanceof SendNowError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Publish failed";
    if (status >= 500) console.error("[api:posts:publish]", error);
    return NextResponse.json({ error: message }, { status });
  }
}
