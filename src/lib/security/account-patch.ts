/**
 * Allowlist for PATCH /api/accounts/[id].
 *
 * Only the fields the operator UI actually edits get through, each checked for
 * type and size. Instagram tokens can never be written through this route: the
 * only Instagram change allowed is a disconnect (which clears every token), plus
 * the dev-only "skip connect" mock outside production. Real connections go
 * through the OAuth callback.
 */
import type { UpdateAccountRequest, AccountStatus, AgentConfig, BrandConfig } from "@/lib/types/account";

type Result = { ok: true; updates: UpdateAccountRequest } | { ok: false; error: string };

const ALLOWED_TOP = new Set(["name", "handle", "email", "status", "brand", "platforms", "driveFolderId", "agent", "isDemo"]);
const STATUSES: AccountStatus[] = ["active", "inactive", "suspended"];
const BRAND_KEYS = ["primaryColor", "secondaryColor", "headshotUrl", "logoUrl"] as const;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max;

function httpsUrl(v: string): boolean {
  if (v === "") return true;
  try {
    const u = new URL(v);
    return u.protocol === "https:";
  } catch {
    // relative paths to our own /public files are fine
    return v.startsWith("/") && !v.startsWith("//");
  }
}

function checkAgent(a: unknown): AgentConfig | string {
  if (!isObj(a)) return "agent must be an object";
  const s = (k: string, max = 200, required = true) => {
    const v = a[k];
    if (v === undefined || v === null) return required ? `agent.${k} is required` : null;
    return str(v, max) ? null : `agent.${k} must be text up to ${max} characters`;
  };
  for (const [k, max, req] of [
    ["displayName", 80, true], ["fullName", 120, true], ["title", 80, true], ["brokerage", 120, false],
    ["region", 120, true], ["timezone", 64, true], ["notifyEmail", 254, true], ["voiceNotes", 4000, false],
  ] as const) {
    const e = s(k, max, req);
    if (e) return e;
  }
  if (a.notifyEmail !== "" && !EMAIL_RE.test(a.notifyEmail as string)) return "agent.notifyEmail must be an email address";
  if (!Array.isArray(a.serviceAreas) || a.serviceAreas.length > 100 || !a.serviceAreas.every((x) => str(x, 80)))
    return "agent.serviceAreas must be a list of up to 100 place names";
  const m = a.meeting;
  const minutes = isObj(m) ? Number(m.minutes) : NaN;
  if (!isObj(m) || !Number.isFinite(minutes) || minutes < 5 || minutes > 240 || !["phone", "video", "in person"].includes(m.mode as string))
    return "agent.meeting must have minutes (5-240) and a mode of phone, video or in person";
  return {
    displayName: a.displayName as string,
    fullName: a.fullName as string,
    title: a.title as string,
    ...(a.brokerage != null ? { brokerage: a.brokerage as string } : {}),
    region: a.region as string,
    serviceAreas: a.serviceAreas as string[],
    timezone: a.timezone as string,
    notifyEmail: a.notifyEmail as string,
    meeting: { minutes, mode: m.mode as AgentConfig["meeting"]["mode"] },
    ...(a.voiceNotes != null ? { voiceNotes: a.voiceNotes as string } : {}),
  };
}

export function sanitizeAccountPatch(body: unknown, opts: { production: boolean }): Result {
  if (!isObj(body)) return { ok: false, error: "Body must be a JSON object" };
  for (const k of Object.keys(body)) {
    if (!ALLOWED_TOP.has(k)) return { ok: false, error: `Field "${k}" can't be changed here` };
  }
  const out: UpdateAccountRequest = {};

  if (body.name !== undefined) {
    if (!str(body.name, 120) || !(body.name as string).trim()) return { ok: false, error: "name must be text up to 120 characters" };
    out.name = (body.name as string).trim();
  }
  if (body.handle !== undefined) {
    if (!str(body.handle, 60)) return { ok: false, error: "handle must be text up to 60 characters" };
    out.handle = body.handle as string;
  }
  if (body.email !== undefined) {
    if (!str(body.email, 254) || ((body.email as string) !== "" && !EMAIL_RE.test(body.email as string)))
      return { ok: false, error: "email must be an email address" };
    out.email = body.email as string;
  }
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status as AccountStatus)) return { ok: false, error: "status must be active, inactive or suspended" };
    out.status = body.status as AccountStatus;
  }
  if (body.driveFolderId !== undefined) {
    if (!str(body.driveFolderId, 128) || !/^[A-Za-z0-9_-]*$/.test(body.driveFolderId as string))
      return { ok: false, error: "driveFolderId must be a Google Drive folder id" };
    out.driveFolderId = body.driveFolderId as string;
  }
  if (body.isDemo !== undefined) {
    if (typeof body.isDemo !== "boolean") return { ok: false, error: "isDemo must be true or false" };
    out.isDemo = body.isDemo;
  }
  if (body.agent !== undefined) {
    const a = checkAgent(body.agent);
    if (typeof a === "string") return { ok: false, error: a };
    out.agent = a;
  }
  if (body.brand !== undefined) {
    if (!isObj(body.brand)) return { ok: false, error: "brand must be an object" };
    const brand: Partial<BrandConfig> = {};
    for (const k of Object.keys(body.brand)) {
      if (!(BRAND_KEYS as readonly string[]).includes(k)) return { ok: false, error: `brand.${k} can't be changed here` };
      const v = body.brand[k];
      if (!str(v, 2048)) return { ok: false, error: `brand.${k} must be text` };
      if (k.endsWith("Color") && v !== "" && !HEX_RE.test(v as string)) return { ok: false, error: `brand.${k} must be a hex color` };
      if (k.endsWith("Url") && !httpsUrl(v as string)) return { ok: false, error: `brand.${k} must be an https link` };
      brand[k as (typeof BRAND_KEYS)[number]] = v as string;
    }
    out.brand = brand;
  }
  if (body.platforms !== undefined) {
    if (!isObj(body.platforms)) return { ok: false, error: "platforms must be an object" };
    for (const k of Object.keys(body.platforms)) {
      if (k !== "instagram") return { ok: false, error: `platforms.${k} can't be changed here` };
    }
    const ig = body.platforms.instagram;
    if (!isObj(ig)) return { ok: false, error: "platforms.instagram must be an object" };
    if (ig.connected === false) {
      // Disconnect: always clear every token and id, whatever was sent.
      out.platforms = {
        instagram: {
          connected: false,
          userId: null, accessToken: null, username: null, userAccessToken: null,
          facebookPageId: null, facebookPageName: null, expiresAt: null,
        } as unknown as NonNullable<UpdateAccountRequest["platforms"]>["instagram"],
      };
    } else if (!opts.production && ig.connected === true && ig.userId === "mock-user-id" && !("accessToken" in ig) && !("userAccessToken" in ig)) {
      // Dev-only "skip connect" mock from the onboarding page.
      out.platforms = {
        instagram: { connected: true, userId: "mock-user-id", username: str(ig.username, 60) ? (ig.username as string) : "demo_account", connectedAt: new Date() },
      };
    } else {
      return { ok: false, error: "Instagram can only be connected through the Instagram login, and only disconnected here" };
    }
  }
  return { ok: true, updates: out };
}
