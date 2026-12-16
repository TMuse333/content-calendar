/**
 * POST /api/c/[token]/react { month, postId, value: "up"|"change", comment? } — the client's
 * answer on one planned post. A change request lands as a comment on that Notion post.
 * When every post is 👍 the plan is approved (emits plan.client_approved).
 */
import { NextResponse } from "next/server";
import { accountByToken } from "@/lib/plan/home";
import { react } from "@/lib/plan/plan";
import { getPlan, mirrorProgress, savePlan } from "@/lib/plan/store";
import { commentOnPost } from "@/lib/notion/answers";
import { lineageFor } from "@/lib/handoff/activation";
import { sendNotification } from "@/lib/notify";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await accountByToken(token);
  if (!found) return NextResponse.json({ error: "Link expired or invalid" }, { status: 404 });
  const id = String(found.account.id);
  const body = (await req.json().catch(() => ({}))) as { month?: string; postId?: string; value?: string; comment?: string };
  if (!body.month || !body.postId || (body.value !== "up" && body.value !== "change")) return NextResponse.json({ error: "month, postId, value required" }, { status: 400 });
  const plan = await getPlan(found.db, id, body.month);
  if (!plan) return NextResponse.json({ error: "No plan for that month" }, { status: 404 });
  try {
    const r = react(plan, body.postId, body.value, body.comment);
    // same version: reactions are not a new draft, so nothing goes to history
    await savePlan(found.db, r.plan, null);
    await mirrorProgress(found.db, r.plan);
    if (body.value === "change") await commentOnPost(body.postId, `Client asked for a change (${body.month} plan): ${body.comment}`);
    if (r.justApproved) {
      await sendNotification({ accountId: id, event: "plan.client_approved", visibility: "internal", data: { month: body.month, posts: r.plan.posts.length }, lineage: lineageFor(id), idempotencyKey: `plan.client_approved:${plan.id}` });
    }
    return NextResponse.json({ ok: true, approved: r.plan.posts.filter((p) => p.reaction?.value === "up").length, total: r.plan.posts.length, status: r.plan.status });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
