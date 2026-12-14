/**
 * POST /api/accounts/[id]/init/node — add ONE node to the client's Notion Tree (operator only).
 * Body: { name, level, parentId?, why?, notes? }  or  { copy: { sourceKey, nodeId } } (from a template).
 * The operator writes the tree; nothing here is generated.
 */
import { NextResponse } from "next/server";
import { getNotionClient } from "@/lib/notion/client";
import { findTreeDataSource, getTree } from "@/lib/notion/tree";
import { addNode, copyPlan, readTemplate, templateSources, type NewNode } from "@/lib/init/tree";
import { loadAccount, notionConfigOf, operatorRefusal } from "@/lib/init/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = operatorRefusal(req);
  if (no) return no;
  const { id } = await params;
  const { account } = await loadAccount(id);
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  const config = notionConfigOf(account);
  if (!config) return NextResponse.json({ error: "This account has no Notion workspace yet (Activation step 4)" }, { status: 409 });
  const notion = getNotionClient();
  const ds = await findTreeDataSource(config, notion);
  if (!ds) return NextResponse.json({ error: "No Tree database found on the client's Notion page" }, { status: 409 });
  const body = (await req.json().catch(() => ({}))) as Partial<NewNode> & { copy?: { sourceKey: string; nodeId: string } };
  const tree = await getTree(config, notion);
  let node: NewNode;
  if (body.copy) {
    const src = templateSources().find((s) => s.key === body.copy!.sourceKey);
    if (!src) return NextResponse.json({ error: "Unknown template" }, { status: 400 });
    const template = await readTemplate(notion, src);
    const t = template.find((x) => x.id === body.copy!.nodeId);
    if (!t) return NextResponse.json({ error: "That template node doesn't exist" }, { status: 400 });
    node = copyPlan(t, src, template, tree);
  } else {
    node = { name: String(body.name ?? ""), level: String(body.level ?? ""), parentId: body.parentId || undefined, why: body.why, notes: body.notes };
  }
  try {
    const r = await addNode(notion, ds, node, tree);
    return r.ok ? NextResponse.json({ ok: true, id: r.id, node }) : NextResponse.json(r, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: `Notion: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 });
  }
}
