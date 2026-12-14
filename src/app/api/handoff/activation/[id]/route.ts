/**
 * GET /api/handoff/activation/[id] — read-only status of one client's activation
 * (account, deal, Notion, Drive, Instagram, baseline, review, tree, initialized, intake link).
 * Callers: purser, analyze. Never returns credentials.
 */
import { activationStatus } from "@/lib/handoff/activation";
import { accountsCol, appUrl, failed, json, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser", "analyze"]);
  if (no) return no;
  const { id } = await params;
  try {
    const a = await (await accountsCol()).findOne({ id });
    return json({ ok: true, status: activationStatus(a, id, appUrl()) });
  } catch (err) {
    return failed(err);
  }
}
