/**
 * A4 · DRIVE, AUTOMATIC — the client's folder in Syntellic/01-clients, same layout as the
 * syntellic-new-client skill:
 *
 *   <slug>/ _contracts/ (signed copy) _from-client/ _reports/ _archive-originals/ <YYYY-MM>/{carousels,graphics,videos,previews-watermarked}/
 *
 * Credentials: ACTIVATION_DRIVE_SA_KEY only (base64 service-account JSON). It never falls back
 * to GOOGLE_SA_KEY, and it refuses the drive-bot key flagged as leaked on Nov 7 by its key id.
 * Rules: search before create (never a second folder for the same slug); driveFolderId is
 * written only if the account has none ("kept" otherwise).
 */
import { google, type drive_v3 } from "googleapis";
import { Readable } from "node:stream";
import type { AccountsCol, DoorError } from "./activation";
import { isErr, linkedAccount } from "./activation";

/** Keys that must never be used (private_key_id). */
export const REVOKED_KEY_IDS = new Set(["74ac00db160bd43bfbba2a660b7f34141e6043c0"]); // drive-bot, flagged leaked 2026-11-07
export const DEFAULT_CLIENTS_FOLDER = "1rqfsokrfIEWgMh_HQkl8s9MOj0l2A3Ha"; // Syntellic/01-clients
const FOLDER = "application/vnd.google-apps.folder";
const MONTH_SUBFOLDERS = ["carousels", "graphics", "videos", "previews-watermarked"];
const TOP_SUBFOLDERS = ["_contracts", "_from-client", "_reports", "_archive-originals"];

/** Minimal Drive slice (tests can pass a fake). */
export interface DriveLike {
  files: {
    list(p: drive_v3.Params$Resource$Files$List): Promise<{ data: { files?: { id?: string | null; name?: string | null }[] } }>;
    create(p: drive_v3.Params$Resource$Files$Create): Promise<{ data: { id?: string | null; webViewLink?: string | null } }>;
  };
}

export type DriveSetup = { ok: true; drive: DriveLike } | { ok: false; error: string };

export function activationDrive(env: Record<string, string | undefined> = process.env): DriveSetup {
  const b64 = env.ACTIVATION_DRIVE_SA_KEY;
  if (!b64) return { ok: false, error: "Drive isn't set up for automatic folders: ACTIVATION_DRIVE_SA_KEY is not set on strategy" };
  let creds: { client_email?: string; private_key?: string; private_key_id?: string };
  try {
    creds = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  } catch {
    return { ok: false, error: "ACTIVATION_DRIVE_SA_KEY is not base64 service-account JSON" };
  }
  if (!creds.private_key_id || REVOKED_KEY_IDS.has(creds.private_key_id)) {
    return { ok: false, error: "ACTIVATION_DRIVE_SA_KEY is the drive-bot key flagged as leaked on Nov 7: refusing to use it" };
  }
  if (!creds.client_email || !creds.private_key) return { ok: false, error: "ACTIVATION_DRIVE_SA_KEY is missing client_email or private_key" };
  const auth = new google.auth.JWT({ email: creds.client_email, key: creds.private_key, scopes: ["https://www.googleapis.com/auth/drive"] });
  return { ok: true, drive: google.drive({ version: "v3", auth }) as unknown as DriveLike };
}

const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function ensureFolder(drive: DriveLike, parent: string, name: string): Promise<{ id: string; created: boolean }> {
  const found = await drive.files.list({
    q: `'${q(parent)}' in parents and name = '${q(name)}' and mimeType = '${FOLDER}' and trashed = false`,
    fields: "files(id,name)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
    pageSize: 10,
  });
  const hit = found.data.files?.find((f) => f.id);
  if (hit?.id) return { id: hit.id, created: false };
  const made = await drive.files.create({ requestBody: { name, mimeType: FOLDER, parents: [parent] }, fields: "id", supportsAllDrives: true });
  if (!made.data.id) throw new Error(`Drive made no id for "${name}"`);
  return { id: made.data.id, created: true };
}

export interface SignedContract {
  /** e.g. "signed-order-9001-test-fake-client.html" */
  name: string;
  /** The self-contained signed copy onboard builds from the snapshot taken at signing. */
  html: string;
}

export type DriveCreateResult =
  | { ok: true; action: "created" | "found" | "kept"; folderId: string; url: string; made: string[]; contract?: { url: string; action: "filed" | "exists" }; warnings: string[] }
  | DoorError;

/** Files the signed copy in <client>/_contracts/, once (a file with the same name is left as is). */
async function fileContract(drive: DriveLike, rootId: string, c: SignedContract): Promise<{ url: string; action: "filed" | "exists" }> {
  const folder = await ensureFolder(drive, rootId, "_contracts");
  const found = await drive.files.list({
    q: `'${q(folder.id)}' in parents and name = '${q(c.name)}' and trashed = false`,
    fields: "files(id,name)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
    pageSize: 1,
  });
  const hit = found.data.files?.find((f) => f.id);
  if (hit?.id) return { url: `https://drive.google.com/file/d/${hit.id}/view`, action: "exists" };
  const made = await drive.files.create({
    requestBody: { name: c.name, parents: [folder.id], mimeType: "text/html" },
    media: { mimeType: "text/html", body: Readable.from([c.html]) },
    fields: "id",
    supportsAllDrives: true,
  });
  return { url: `https://drive.google.com/file/d/${made.data.id}/view`, action: "filed" };
}

export async function createClientDrive(
  col: AccountsCol,
  setup: DriveSetup,
  id: string,
  cfg: { parentId?: string; month: string; contract?: SignedContract },
  now = new Date()
): Promise<DriveCreateResult> {
  const a = await linkedAccount(col, id);
  if (isErr(a)) return a;
  const warnings: string[] = [];
  // the contract copy is a bonus: if filing it fails, the folder still counts and setup goes on
  const withContract = async (rootId: string) => {
    if (!cfg.contract || !setup.ok) return undefined;
    try {
      const c = await fileContract(setup.drive, rootId, cfg.contract);
      await col.updateOne({ id }, { $set: { "activation.contractUrl": c.url } });
      return c;
    } catch (err) {
      warnings.push(`signed contract not filed in Drive: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  };
  if (a.driveFolderId) {
    const f = String(a.driveFolderId);
    const contract = await withContract(f);
    return { ok: true, action: "kept", folderId: f, url: `https://drive.google.com/drive/folders/${f}`, made: [], contract, warnings };
  }
  if (!setup.ok) return { ok: false, status: 422, error: setup.error };
  if (!/^\d{4}-\d{2}$/.test(cfg.month)) return { ok: false, status: 400, error: `month must be YYYY-MM (got "${cfg.month}")` };
  const drive = setup.drive;
  const parent = cfg.parentId || DEFAULT_CLIENTS_FOLDER;
  try {
    const root = await ensureFolder(drive, parent, id);
    const made: string[] = root.created ? [`${id}/`] : [];
    for (const sub of TOP_SUBFOLDERS) if ((await ensureFolder(drive, root.id, sub)).created) made.push(`${id}/${sub}/`);
    const month = await ensureFolder(drive, root.id, cfg.month);
    if (month.created) made.push(`${id}/${cfg.month}/`);
    for (const sub of MONTH_SUBFOLDERS) if ((await ensureFolder(drive, month.id, sub)).created) made.push(`${id}/${cfg.month}/${sub}/`);
    await col.updateOne({ id, driveFolderId: { $exists: false } }, { $set: { driveFolderId: root.id, "activation.driveAt": now, updatedAt: now } });
    const fresh = await col.findOne({ id });
    if (fresh?.driveFolderId && fresh.driveFolderId !== root.id) {
      return { ok: false, status: 409, error: "a different Drive folder was set while this ran", detail: { strategy: fresh.driveFolderId, made: root.id } };
    }
    const contract = await withContract(root.id);
    return { ok: true, action: root.created ? "created" : "found", folderId: root.id, url: `https://drive.google.com/drive/folders/${root.id}`, made, contract, warnings };
  } catch (err) {
    const status = (err as { code?: number })?.code;
    const msg =
      status === 404 || status === 403
        ? `Drive: the service account can't reach the clients folder (${parent}): share it with the service account's email`
        : `Drive: ${err instanceof Error ? err.message : String(err)}`;
    return { ok: false, status: 502, error: msg };
  }
}
