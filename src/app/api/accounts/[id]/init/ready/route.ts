/**
 * POST /api/accounts/[id]/init/ready — "Tree ready" (Activation A7, operator only).
 * Saves the init brief (strategy.init_briefs) and emits strategy.initialized. Body: { intakeCallId? }.
 */
import { NextResponse } from "next/server";
import { getNotionClient } from "@/lib/notion/client";
import { getTree } from "@/lib/notion/tree";
import { markTreeReady, type AccountsLike, type BriefsCol } from "@/lib/init/tree";
import { loadAccount, notionConfigOf, operatorRefusal } from "@/lib/init/server";
import { lineageFor } from "@/lib/handoff/activation";
import { sendNotification } from "@/lib/notify";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = operatorRefusal(req);
  if (no) return no;
  const { id } = await params;
  const { db, account } = await loadAccount(id);
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  const config = notionConfigOf(account);
  if (!config) return NextResponse.json({ error: "No Notion workspace yet" }, { status: 409 });
  const body = (await req.json().catch(() => ({}))) as { intakeCallId?: string };
  const tree = await getTree(config, getNotionClient());
  const r = await markTreeReady(
    db.collection("accounts") as unknown as AccountsLike,
    db.collection("init_briefs") as unknown as BriefsCol,
    id,
    tree,
    body.intakeCallId || undefined
  );
  if (!r.ok) return NextResponse.json(r, { status: 400 });
  if (r.action === "ready") {
    await sendNotification({
      accountId: id,
      event: "strategy.initialized",
      visibility: "internal",
      data: { situations: r.situations, intakeCallId: body.intakeCallId ?? null },
      // projectId only: notify groups by callId first, which would pull this out of the activation chain
      lineage: lineageFor(id),
      idempotencyKey: `strategy.initialized:${id}`,
    });
  }
  return NextResponse.json(r);
}
