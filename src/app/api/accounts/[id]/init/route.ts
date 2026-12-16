/**
 * GET /api/accounts/[id]/init — everything the init page shows (operator only):
 * inputs (baseline from publish, analyze's intake review, the account's calls),
 * templates (Seed Tree + examples, read-only) and the client's tree so far.
 */
import { NextResponse } from "next/server";
import { getNotionClient } from "@/lib/notion/client";
import { getTree } from "@/lib/notion/tree";
import { getCalls } from "@/lib/notion/calls";
import { outline, readTemplate, templateSources } from "@/lib/init/tree";
import { fetchBaseline, loadAccount, notionConfigOf, operatorRefusal } from "@/lib/init/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = operatorRefusal(req);
  if (no) return no;
  const { id } = await params;
  const { db, account } = await loadAccount(id);
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  const config = notionConfigOf(account);
  const notion = getNotionClient();
  const [baseline, review, tree, calls, templates] = await Promise.all([
    fetchBaseline(id),
    db.collection("intake_reviews").findOne({ id: `intake_${id}` }, { projection: { _id: 0, history: 0 } }),
    config ? getTree(config, notion).catch(() => []) : Promise.resolve([]),
    config ? getCalls(config, notion).catch(() => []) : Promise.resolve([]),
    Promise.all(
      templateSources().map(async (src) => {
        try {
          return { source: src, nodes: outline(await readTemplate(notion, src)), error: null as string | null };
        } catch (err) {
          const code = (err as { code?: string })?.code;
          return {
            source: src,
            nodes: [],
            error: code === "object_not_found" || code === "unauthorized" ? "Strategy's Notion integration can't see this template: share it (••• → Connections → syntellic strategy app)" : `Notion: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      })
    ),
  ]);
  const act = (account.activation ?? {}) as Record<string, unknown>;
  return NextResponse.json({
    relationship: (account.relationship as { speaker: string; audience: string } | undefined) ?? null,
    account: { id, name: account.name, isDemo: Boolean(account.isDemo), hasNotion: Boolean(config), instagram: (() => {
      const ig = (account.platforms as { instagram?: { connected?: boolean; username?: string } })?.instagram;
      return ig ? { connected: Boolean(ig.connected), username: ig.username } : null;
    })() },
    activation: { initializedAt: act.initializedAt ?? null, intakeCallId: act.intakeCallId ?? null, baselineId: act.baselineId ?? null, reviewId: act.reviewId ?? null },
    baseline: baseline.baseline,
    baselineError: baseline.error ?? null,
    review: review ?? null,
    calls: calls.map((c) => ({ id: c.id, name: c.name, date: c.date, type: c.type })),
    tree: outline(tree),
    templates,
  });
}
