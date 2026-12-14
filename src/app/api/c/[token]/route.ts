/** GET /api/c/[token] — the client's Waterline home (client-safe payload only). */
import { NextResponse } from "next/server";
import { accountByToken, homePayload } from "@/lib/plan/home";
import { appUrl } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await accountByToken(token);
  if (!found) return NextResponse.json({ error: "Link expired or invalid" }, { status: 404 });
  return NextResponse.json(await homePayload(found.db, found.account, appUrl()));
}
