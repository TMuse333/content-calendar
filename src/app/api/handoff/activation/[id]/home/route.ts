/** POST /api/handoff/activation/[id]/home — mint (or return) the client's Waterline home token. Caller: purser. */
import { randomBytes } from "node:crypto";
import { ensureClientHome } from "@/lib/handoff/activation";
import { accountsCol, appUrl, body, failed, json, refuse } from "@/lib/handoff/route-kit";
import type { HomeExtras } from "@/lib/handoff/activation";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  try {
    const extras = (await body<HomeExtras>(req)) ?? undefined; // { setupCall?, bookingUrl? } from onboard
    const r = await ensureClientHome(await accountsCol(), id, () => randomBytes(16).toString("hex"), new Date(), extras);
    if (!r.ok) return json(r, r.status);
    // the client domain is decided later; until then the home is served by the public strategy app
    const base = process.env.CLIENT_HOME_URL || appUrl();
    return json({ ...r, url: `${base.replace(/\/$/, "")}${r.path}` });
  } catch (err) {
    return failed(err);
  }
}
