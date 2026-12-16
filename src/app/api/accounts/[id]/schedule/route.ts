/**
 * The schedule (rev 4 B2–B4, operator only: x-publish-secret, fails closed).
 *   GET                                         → { schedule, relationship, defaults }
 *   POST { action: "draft", start, end, count? } → facts → Claude → rules → (one redraft) → references
 *   POST { action: "edit", key, patch | remove } → your edit, re-checked
 *   POST { action: "references" }               → ask analyze again
 *   POST { action: "approve" }                  → refused while any error stands; writes Notion Posts (Idea), once
 */
import { NextResponse } from "next/server";
import { getNotionClient } from "@/lib/notion/client";
import { getTree } from "@/lib/notion/tree";
import { fetchBaseline, loadAccount, notionConfigOf, operatorRefusal } from "@/lib/init/server";
import { validateRelationship } from "@/lib/init/tree";
import { checkSchedule } from "@/lib/schedule/rules";
import { claudeDrafter, defaultCount, draftSchedule, notionProps, type ScheduleFacts } from "@/lib/schedule/draft";
import { attachReferences, fetchReferences } from "@/lib/schedule/references";
import { editItems, latestSchedule, saveSchedule, scheduleId, type ScheduleDoc } from "@/lib/schedule/store";
import { addStudies, estimate, getStudies, parseStudyInput, startStudy, studyStatus } from "@/lib/schedule/study";
import { lineageFor } from "@/lib/handoff/activation";
import { sendNotification } from "@/lib/notify";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = operatorRefusal(req);
  if (no) return no;
  const { id } = await params;
  const { db, account } = await loadAccount(id);
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  const vpm = (account.package as { plan?: { videosPerMonth?: number } } | undefined)?.plan?.videosPerMonth;
  const config = notionConfigOf(account);
  const tree = config ? (await getTree(config, getNotionClient()).catch(() => [])).filter((n) => n.status !== "Dropped").map((n) => ({ id: n.id, name: n.name, level: n.level })) : [];
  return NextResponse.json({
    studies: await studyStatus(await getStudies(db, id)),
    tree,
    schedule: await latestSchedule(db, id),
    relationship: account.relationship ?? null,
    hasNotion: Boolean(config),
    videosPerMonth: vpm ?? null,
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = operatorRefusal(req);
  if (no) return no;
  const { id } = await params;
  const { db, account } = await loadAccount(id);
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  const config = notionConfigOf(account);
  const body = (await req.json().catch(() => ({}))) as { action?: string; start?: string; end?: string; count?: number; key?: string; patch?: Record<string, unknown>; remove?: boolean };
  const notion = getNotionClient();

  // STUDY FIRST: posts / creators analyze should study before references are searched
  if (body.action === "study") {
    const b = body as { text?: string; topN?: number; confirm?: boolean };
    const inp = parseStudyInput(String(b.text ?? ""));
    const topN = Math.min(Math.max(Number(b.topN) || 3, 1), 5);
    const est = estimate(inp, topN);
    if (est.teardowns === 0) return NextResponse.json({ error: "Paste post links or @creators" }, { status: 400 });
    if (!b.confirm) return NextResponse.json({ ok: true, preview: { ...inp, topN, ...est } });
    const r = await startStudy(inp, topN);
    await addStudies(db, id, r.entries);
    return NextResponse.json({ ok: true, started: r.entries.length, errors: r.errors, studies: await studyStatus(await getStudies(db, id)) });
  }

  try {
    if (body.action === "draft") {
      const rel = account.relationship as { speaker: string; audience: string } | undefined;
      const relWhy = validateRelationship(rel);
      if (relWhy) return NextResponse.json({ error: `${relWhy} first (init page: who → whom)` }, { status: 409 });
      if (!config) return NextResponse.json({ error: "No Notion workspace on this account" }, { status: 409 });
      if (!YMD.test(body.start ?? "") || !YMD.test(body.end ?? "") || body.start! > body.end!) return NextResponse.json({ error: "Pick a window: start and end dates (YYYY-MM-DD)" }, { status: 400 });
      const vpm = (account.package as { plan?: { name?: string; videosPerMonth?: number } } | undefined)?.plan;
      const count = Number.isInteger(body.count) && body.count! > 0 && body.count! <= 60 ? body.count! : defaultCount(vpm?.videosPerMonth, body.start!, body.end!);
      const sid = scheduleId(id, body.start!, body.end!);
      const existing = await db.collection<ScheduleDoc>("schedules").findOne({ id: sid });
      if (existing?.status === "approved") return NextResponse.json({ error: "This window is already approved: pick another window" }, { status: 409 });
      const [tree, baseline, review] = await Promise.all([getTree(config, notion), fetchBaseline(id), db.collection("intake_reviews").findOne({ id: `intake_${id}` })]);
      const b = baseline.baseline as { days?: number; account?: { followers?: number }; summary?: { posts?: number; medianReach?: number } } | null;
      const facts: ScheduleFacts = {
        accountName: String(account.name ?? id),
        relationship: rel!,
        window: { start: body.start!, end: body.end! },
        count,
        tree: tree.map((n) => ({ id: n.id, name: n.name, level: n.level, status: n.status, parentId: n.parentId, why: n.why })),
        intake: (review?.review as { review?: ScheduleFacts["intake"]; summary?: string } | undefined)?.review ?? (review?.review as ScheduleFacts["intake"]) ?? null,
        baselineLine: b ? `${b.account?.followers ?? "?"} followers · ${b.summary?.posts ?? "?"} posts in ${b.days ?? "?"} days · median reach ${b.summary?.medianReach ?? "?"}` : null,
        deal: vpm?.name ? { plan: vpm.name, videosPerMonth: vpm.videosPerMonth ?? 0 } : null,
      };
      const out = await draftSchedule(facts, claudeDrafter());
      const refs = await fetchReferences(out.items);
      const doc: ScheduleDoc = {
        id: sid, accountId: id, window: facts.window, count, status: "draft",
        items: attachReferences(out.items, refs.byKey), check: out.check, attempts: out.attempts, firstProblems: out.firstProblems,
        referencesError: refs.error, draftedAt: new Date().toISOString(),
      };
      await saveSchedule(db, doc);
      return NextResponse.json({ ok: true, schedule: doc });
    }

    const doc = await latestSchedule(db, id);
    if (!doc) return NextResponse.json({ error: "Draft a schedule first" }, { status: 409 });
    const tree = config ? (await getTree(config, notion)).map((n) => ({ id: n.id, name: n.name, level: n.level, status: n.status })) : [];
    const recheck = (items: ScheduleDoc["items"]) => checkSchedule(items, { count: doc.count, window: doc.window, tree });

    if (body.action === "edit") {
      if (doc.status !== "draft") return NextResponse.json({ error: "Already approved" }, { status: 409 });
      const items = editItems(doc.items, String(body.key ?? ""), body.remove ? null : ((body.patch ?? {}) as never));
      const next = { ...doc, items, check: recheck(items), editedAt: new Date().toISOString() };
      await saveSchedule(db, next);
      return NextResponse.json({ ok: true, schedule: next });
    }
    if (body.action === "references") {
      const refs = await fetchReferences(doc.items);
      const next = { ...doc, items: attachReferences(doc.items, refs.byKey), referencesError: refs.error };
      await saveSchedule(db, next);
      return NextResponse.json({ ok: true, schedule: next });
    }
    if (body.action === "approve") {
      if (doc.status === "approved") return NextResponse.json({ ok: true, schedule: doc, note: "already approved" });
      if (!config) return NextResponse.json({ error: "No Notion workspace on this account" }, { status: 409 });
      const check = recheck(doc.items);
      if (!check.ok) return NextResponse.json({ error: `Fix the rule errors first (${check.violations.filter((v) => v.severity === "error").length})`, check }, { status: 409 });
      const items = [...doc.items];
      for (let i = 0; i < items.length; i++) {
        if (items[i].notionPageId) continue; // never write twice
        const page = await notion.pages.create({ parent: { type: "data_source_id", data_source_id: config.postsDataSourceId.replace("collection://", "") }, properties: notionProps(items[i]) as never });
        items[i] = { ...items[i], notionPageId: page.id };
        await saveSchedule(db, { ...doc, items, check }); // progress survives a failure midway
      }
      const next: ScheduleDoc = { ...doc, items, check, status: "approved", approvedAt: new Date().toISOString() };
      await saveSchedule(db, next);
      await db.collection("accounts").updateOne({ id }, { $set: { "activation.scheduleApprovedAt": new Date(next.approvedAt!) } });
      await sendNotification({ accountId: id, event: "schedule.approved", visibility: "internal", data: { window: doc.window, videos: items.length }, lineage: lineageFor(id), idempotencyKey: `schedule.approved:${doc.id}` });
      return NextResponse.json({ ok: true, schedule: next });
    }
    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
