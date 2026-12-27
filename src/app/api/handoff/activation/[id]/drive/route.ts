/** PUT /api/handoff/activation/[id]/drive — A4 step 4: driveFolderId, only if empty. Caller: purser. Body: { folder }. */
import { setDrive } from "@/lib/handoff/activation";
import { accountsCol, body, failed, fromResult, json, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  const b = await body<{ folder?: string }>(req);
  if (!b?.folder) return json({ ok: false, error: "folder (link or id) required" }, 400);
  try {
    return fromResult(await setDrive(await accountsCol(), id, b.folder));
  } catch (err) {
    return failed(err);
  }
}
