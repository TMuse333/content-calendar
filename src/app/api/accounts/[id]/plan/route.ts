/**
 * The plan (operator only, x-publish-secret, fails closed).
 *   GET  ?month=YYYY-MM                     → { plan, month }
 *   POST { action: "draft", month }         → facts from Notion + Claude's words (you edit next)
 *   POST { action: "edit", month, edit }    → your edits (draft only)
 *   POST { action: "share", month }         → onto the client's home; emits plan.shared
 */
import { NextResponse } from "next/server";
import { getNotionClient } from "@/lib/notion/client";
import { getTree } from "@/lib/notion/tree";
import { fetchBaseline, loadAccount, notionConfigOf, operatorRefusal } from "@/lib/init/server";
import { applyEdit, draftWords, mergeWords, planSkeleton, readMonthPosts, shareCheck, type PlanEdit, type ReferencesByPost } from "@/lib/plan/plan";
import type { ScheduleDoc } from "@/lib/schedule/store";
import { getPlan, mirrorProgress, savePlan } from "@/lib/plan/store";
import { lineageFor } from "@/lib/handoff/activation";
import { sendNotification } from "@/lib/notify";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const monthOf = (v: unknown) => (typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : null);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = operatorRefusal(req);
  if (no) return no;
  const { id } = await params;
  const month = monthOf(new URL(req.url).searchParams.get("month"));
  if (!month) return NextResponse.json({ error: "month=YYYY-MM required" }, { status: 400 });
  const { db, account } = await loadAccount(id);
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  return NextResponse.json({ month, plan: await getPlan(db, id, month), homePath: (account.clientHome as { token?: string } | undefined)?.token ? `/c/${(account.clientHome as { token: string }).token}` : null });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = operatorRefusal(req);
  if (no) return no;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { action?: string; month?: string; edit?: PlanEdit };
  const month = monthOf(body.month);
  if (!month) return NextResponse.json({ error: "month=YYYY-MM required" }, { status: 400 });
  const { db, account } = await loadAccount(id);
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  const prev = await getPlan(db, id, month);
  try {
    if (body.action === "draft") {
      if (prev && prev.status !== "draft") return NextResponse.json({ error: "This month is already shared with the client" }, { status: 409 });
      const config = notionConfigOf(account);
      if (!config) return NextResponse.json({ error: "No Notion workspace on this account" }, { status: 409 });
      const notion = getNotionClient();
      const [posts, tree, baseline, review] = await Promise.all([
        readMonthPosts(notion, config.postsDataSourceId, month),
        getTree(config, notion),
        fetchBaseline(id),
        db.collection("intake_reviews").findOne({ id: `intake_${id}` }),
      ]);
      if (posts.length === 0) return NextResponse.json({ error: `No posts dated in ${month} yet: add them in the client's Notion Posts` }, { status: 409 });
      const inputs = {
        accountId: id,
        accountName: String(account.name ?? id),
        month,
        posts,
        tree,
        baseline: baseline.baseline as never,
        intake: (review?.review as { summary?: string } | undefined) ?? null,
        relationship: (account.relationship as { speaker: string; audience: string } | undefined) ?? null,
      };
      // who has done this: references travel from the approved schedule items onto their Notion posts
      const refs: ReferencesByPost = new Map();
      for (const sch of await db.collection<ScheduleDoc>("schedules").find({ accountId: id, status: "approved" }).toArray()) {
        for (const it of sch.items) if (it.notionPageId && it.references?.length) refs.set(it.notionPageId, it.references);
      }
      const skeleton = planSkeleton(inputs, prev, refs);
      const plan = mergeWords(skeleton, await draftWords(skeleton, inputs));
      await savePlan(db, plan, prev);
      return NextResponse.json({ ok: true, plan });
    }
    if (!prev) return NextResponse.json({ error: "Draft the plan first" }, { status: 409 });
    if (body.action === "edit") {
      const plan = applyEdit(prev, body.edit ?? {});
      await savePlan(db, plan, prev);
      return NextResponse.json({ ok: true, plan });
    }
    if (body.action === "share") {
      const why = shareCheck(prev);
      if (why) return NextResponse.json({ error: why }, { status: 409 });
      if (!(account.clientHome as { token?: string } | undefined)?.token) return NextResponse.json({ error: "This client has no Waterline home yet (activation run 1 mints it)" }, { status: 409 });
      const plan = { ...prev, status: "shared" as const, sharedAt: new Date().toISOString() };
      await savePlan(db, plan, prev);
      await mirrorProgress(db, plan);
      await sendNotification({ accountId: id, event: "plan.shared", visibility: "internal", data: { month, posts: plan.posts.length }, lineage: lineageFor(id) });
      return NextResponse.json({ ok: true, plan });
    }
    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
