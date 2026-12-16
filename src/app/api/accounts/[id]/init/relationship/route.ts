/** POST /api/accounts/[id]/init/relationship { speaker, audience } — who speaks to whom (rev 4 B1, operator only). */
import { NextResponse } from "next/server";
import { validateRelationship } from "@/lib/init/tree";
import { loadAccount, operatorRefusal } from "@/lib/init/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = operatorRefusal(req);
  if (no) return no;
  const { id } = await params;
  const { db, account } = await loadAccount(id);
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { speaker?: string; audience?: string };
  const why = validateRelationship(body);
  if (why) return NextResponse.json({ ok: false, error: why }, { status: 400 });
  await db.collection("accounts").updateOne({ id }, { $set: { relationship: { speaker: body.speaker!.trim(), audience: body.audience!.trim(), setAt: new Date() }, updatedAt: new Date() } });
  return NextResponse.json({ ok: true });
}
