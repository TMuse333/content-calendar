/** PUT /api/handoff/activation/[id]/deal — A4 step 2: what was sold (package.plan + billing.term). Caller: purser. */
import { setDeal, type DealInput } from "@/lib/handoff/activation";
import { accountsCol, body, failed, fromResult, json, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  const deal = await body<DealInput>(req);
  if (!deal) return json({ ok: false, error: "JSON body required" }, 400);
  try {
    return fromResult(await setDeal(await accountsCol(), id, deal));
  } catch (err) {
    return failed(err);
  }
}
