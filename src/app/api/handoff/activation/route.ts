/**
 * POST /api/handoff/activation — A4 step 1: create or link the strategy account.
 * Caller: purser (onboard). Body: { id, name, email?, handle?, isDemo? }.
 * Never touches PROTECTED accounts; an existing account is linked, not changed.
 */
import { createOrLink, type CreateInput } from "@/lib/handoff/activation";
import { accountsCol, body, failed, fromResult, json, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const input = await body<CreateInput>(req);
  if (!input?.id) return json({ ok: false, error: "id and name are required" }, 400);
  try {
    const r = await createOrLink(await accountsCol(), input);
    return fromResult(r, r.ok && r.action === "created" ? 201 : 200);
  } catch (err) {
    return failed(err);
  }
}
