/**
 * PUT /api/handoff/activation/[id]/intake-review — A6: analyze's review of the
 * client's baseline posts + the reference videos from the intake meeting.
 * Stored in strategy.intake_reviews (one per account, versioned). Emits intake.analyzed.
 * Caller: analyze.
 */
import { getDb } from "@/lib/db";
import { lineageFor, storeIntakeReview, type IntakeReviewInput, type ReviewsCol } from "@/lib/handoff/activation";
import { sendNotification } from "@/lib/notify";
import { accountsCol, body, failed, fromResult, json, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["analyze"]);
  if (no) return no;
  const { id } = await params;
  const review = await body<IntakeReviewInput>(req);
  if (!review) return json({ ok: false, error: "JSON body required" }, 400);
  try {
    const reviews = (await getDb()).collection("intake_reviews") as unknown as ReviewsCol;
    const r = await storeIntakeReview(await accountsCol(), reviews, id, review);
    if (r.ok && r.action === "stored") {
      await sendNotification({
        accountId: id,
        event: "intake.analyzed",
        visibility: "internal",
        data: { reviewId: r.reviewId, ownPosts: review.ownPosts.length, references: review.references.length, baselineId: review.baselineId ?? null },
        lineage: lineageFor(id),
        idempotencyKey: `intake.analyzed:${id}:${r.reviewId}`,
      });
    }
    return fromResult(r);
  } catch (err) {
    return failed(err);
  }
}
