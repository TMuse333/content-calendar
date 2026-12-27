/** POST /api/handoff/activation/[id]/notion/links — adds Drive / signed contract / onboard order links to the client's Notion page, once. Caller: purser. Body: { orderUrl?, contractUrl? }. */
import { addClientLinks } from "@/lib/handoff/notion-create";
import { getNotionClient } from "@/lib/notion/client";
import { accountsCol, body, failed, fromResult, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  const b = (await body<{ orderUrl?: string; contractUrl?: string }>(req)) ?? {};
  const url = (u?: string) => (u && /^https?:\/\//.test(u) ? u : undefined);
  try {
    return fromResult(await addClientLinks(await accountsCol(), getNotionClient(), id, { orderUrl: url(b.orderUrl), contractUrl: url(b.contractUrl) }));
  } catch (err) {
    return failed(err);
  }
}
