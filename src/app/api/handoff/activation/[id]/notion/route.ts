/**
 * POST /api/handoff/activation/[id]/notion — A4 step 3. Body: { pageUrl, save }.
 * Finds the duplicated Client Template's databases by title. save:false previews;
 * save:true writes notion.* only if the account has none. Never writes INTO Notion.
 * Caller: purser.
 */
import { linkNotion } from "@/lib/handoff/activation";
import { getNotionClient } from "@/lib/notion/client";
import { accountsCol, body, failed, fromResult, json, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  const b = await body<{ pageUrl?: string; save?: boolean }>(req);
  if (!b?.pageUrl) return json({ ok: false, error: "pageUrl required" }, 400);
  try {
    return fromResult(await linkNotion(await accountsCol(), getNotionClient(), id, b.pageUrl, Boolean(b.save)));
  } catch (err) {
    return failed(err);
  }
}
