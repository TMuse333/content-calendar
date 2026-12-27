/**
 * POST /api/handoff/activation/[id]/drive/create — A4, automatic: the client's Drive folder tree
 * in Syntellic/01-clients; saves driveFolderId only if empty. Caller: purser (run 1). Body: { month: "YYYY-MM" (term start), contract?: { name, html } }.
 * Env: ACTIVATION_DRIVE_SA_KEY (required; the leaked drive-bot key is refused), DRIVE_CLIENTS_FOLDER_ID (optional).
 */
import { activationDrive, createClientDrive } from "@/lib/handoff/drive-create";
import { accountsCol, body, failed, fromResult, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  // month = the order's start month (YYYY-MM); contract = the signed copy to file in _contracts/
  const b = (await body<{ month?: string; contract?: { name?: string; html?: string } }>(req)) ?? {};
  const contract =
    b.contract?.name && b.contract?.html && /^[\w.() -]{1,120}\.html$/.test(b.contract.name) && b.contract.html.length < 2_000_000
      ? { name: b.contract.name, html: b.contract.html }
      : undefined;
  try {
    return fromResult(
      await createClientDrive(await accountsCol(), activationDrive(), id, {
        parentId: process.env.DRIVE_CLIENTS_FOLDER_ID,
        month: b.month ?? new Date().toISOString().slice(0, 7),
        contract,
      })
    );
  } catch (err) {
    return failed(err);
  }
}
