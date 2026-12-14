/** POST /api/c/[token]/references { urls[] } — "videos you like", for the intake meeting (max 10). */
import { NextResponse } from "next/server";
import { accountByToken } from "@/lib/plan/home";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await accountByToken(token);
  if (!found) return NextResponse.json({ error: "Link expired or invalid" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { urls?: unknown };
  const urls = (Array.isArray(body.urls) ? body.urls : [])
    .map((u) => String(u).trim())
    .filter((u) => /^https:\/\/[^\s]{6,300}$/.test(u));
  if (!urls.length) return NextResponse.json({ error: "Paste at least one https:// link" }, { status: 400 });
  const have = ((found.account.clientHome as { references?: { url: string }[] })?.references ?? []).map((r) => r.url);
  const add = urls.filter((u) => !have.includes(u)).slice(0, Math.max(0, 10 - have.length));
  if (add.length) {
    const at = new Date().toISOString();
    await found.db.collection("accounts").updateOne({ id: found.account.id }, { $push: { "clientHome.references": { $each: add.map((url) => ({ url, at })) } } } as never);
  }
  return NextResponse.json({ ok: true, added: add.length, total: have.length + add.length });
}
