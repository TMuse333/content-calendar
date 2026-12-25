/**
 * POST /api/handoff/activation/[id]/drive/create — A4, automatic: the client's Drive folder tree
 * in Syntellic/01-clients; saves driveFolderId only if empty. Caller: purser (run 1).
 * Env: ACTIVATION_DRIVE_SA_KEY (required; the leaked drive-bot key is refused), DRIVE_CLIENTS_FOLDER_ID (optional).
 */
import { activationDrive, createClientDrive } from "@/lib/handoff/drive-create";
import { accountsCol, failed, fromResult, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  try {
    return fromResult(
      await createClientDrive(await accountsCol(), activationDrive(), id, {
        parentId: process.env.DRIVE_CLIENTS_FOLDER_ID,
        month: new Date().toISOString().slice(0, 7),
      })
    );
  } catch (err) {
    return failed(err);
  }
}
