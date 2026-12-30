/**
 * Instagram credentials come from the publish app (System Spec §4, 2026-12-14):
 * publish is the only store of Instagram tokens and the only app that renews
 * them. Strategy asks per request and NEVER stores or logs what comes back.
 *
 *   GET {PUBLISH_SERVICE_URL}/api/connections/:accountId/credentials
 *   authorization: Bearer PUBLISH_API_KEY
 *
 * Strategy's own platforms.instagram.accessToken is legacy (stale once publish
 * renews) and must not be read.
 */
import type { InstagramCredentials } from "./instagram";
import { publishBase } from "@/lib/publish/writeback";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface IgCredentials extends InstagramCredentials {
  username?: string | null;
  expiresAt?: string | null;
}

export type IgCredentialsResult =
  | { ok: true; creds: IgCredentials }
  | { ok: false; reason: "not_connected" | "unavailable"; error: string };

export async function loadIgCredentials(
  accountId: string,
  fetchImpl: FetchLike = fetch
): Promise<IgCredentialsResult> {
  let base: string;
  try {
    base = publishBase();
  } catch (err) {
    return { ok: false, reason: "unavailable", error: err instanceof Error ? err.message : "publish URL not set" };
  }
  if (!process.env.PUBLISH_API_KEY) return { ok: false, reason: "unavailable", error: "PUBLISH_API_KEY not set" };

  let res: Response;
  try {
    res = await fetchImpl(`${base}/api/connections/${encodeURIComponent(accountId)}/credentials`, {
      headers: { authorization: `Bearer ${process.env.PUBLISH_API_KEY}` },
      cache: "no-store",
    });
  } catch (err) {
    return { ok: false, reason: "unavailable", error: `publish unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (res.status === 404) return { ok: false, reason: "not_connected", error: "Instagram not connected for this account" };
  if (!(res.headers.get("content-type") ?? "").includes("json")) {
    return { ok: false, reason: "unavailable", error: `publish credentials: HTTP ${res.status} non-JSON response` };
  }
  const body = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    return { ok: false, reason: "unavailable", error: `publish credentials: ${(body.error as string) ?? `HTTP ${res.status}`}` };
  }
  if (typeof body.accessToken !== "string" || typeof body.igUserId !== "string") {
    return { ok: false, reason: "unavailable", error: "publish credentials: malformed response" };
  }
  return {
    ok: true,
    creds: {
      instagramId: body.igUserId,
      accessToken: body.accessToken,
      apiHost: (body.apiHost as string | null) ?? null,
      username: (body.username as string | null) ?? null,
      expiresAt: (body.expiresAt as string | null) ?? null,
    },
  };
}

export class IgCredentialsError extends Error {
  constructor(message: string, public reason: "not_connected" | "unavailable") {
    super(message);
  }
}

/** Throwing variant for library code. */
export async function getIgCredentials(accountId: string, fetchImpl?: FetchLike): Promise<IgCredentials> {
  const r = await loadIgCredentials(accountId, fetchImpl);
  if (!r.ok) throw new IgCredentialsError(r.error, r.reason);
  return r.creds;
}

/** HTTP status a route should use for a failed lookup (not connected keeps each route's old status). */
export function unavailableStatus(r: Extract<IgCredentialsResult, { ok: false }>, notConnectedStatus: number): number {
  return r.reason === "not_connected" ? notConnectedStatus : 502;
}
