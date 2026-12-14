/**
 * Strategy → publish: hand a new Instagram login to publish (the only token
 * store, System Spec §4) or remove it. Called by the connect callbacks and the
 * deauthorize / data-deletion callbacks. Never logs a token.
 */
import { publishBase } from "@/lib/publish/writeback";
import type { FetchLike } from "./credentials";

export interface ConnectionPush {
  loginType: "facebook" | "instagram";
  igUserId: string;
  username?: string | null;
  accessToken: string;
  /** Facebook login only (what renewal exchanges). */
  userAccessToken?: string | null;
  expiresAt: Date | null;
  connectedAt: Date;
}

export type PublishWriteResult = { ok: true; outcome?: string } | { ok: false; error: string };

async function call(
  method: "PUT" | "DELETE",
  accountId: string,
  body: unknown,
  fetchImpl: FetchLike
): Promise<PublishWriteResult & { body?: Record<string, unknown> }> {
  let base: string;
  try {
    base = publishBase();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "publish URL not set" };
  }
  try {
    const res = await fetchImpl(`${base}/api/connections/${encodeURIComponent(accountId)}`, {
      method,
      headers: { authorization: `Bearer ${process.env.PUBLISH_API_KEY ?? ""}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const json = ((res.headers.get("content-type") ?? "").includes("json") ? await res.json() : {}) as Record<string, unknown>;
    if (!res.ok) return { ok: false, error: `publish ${method} connection: ${(json.error as string) ?? `HTTP ${res.status}`}` };
    return { ok: true, outcome: json.outcome as string | undefined, body: json };
  } catch (err) {
    return { ok: false, error: `publish unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function pushConnection(accountId: string, c: ConnectionPush, fetchImpl: FetchLike = fetch): Promise<PublishWriteResult> {
  const r = await call(
    "PUT",
    accountId,
    {
      loginType: c.loginType,
      igUserId: c.igUserId,
      username: c.username ?? null,
      accessToken: c.accessToken,
      ...(c.loginType === "facebook" ? { userAccessToken: c.userAccessToken ?? null } : {}),
      expiresAt: c.expiresAt ? c.expiresAt.toISOString() : null,
      connectedAt: c.connectedAt.toISOString(),
    },
    fetchImpl
  );
  return r.ok ? { ok: true, outcome: r.outcome } : r;
}

export async function deleteConnection(accountId: string, fetchImpl: FetchLike = fetch): Promise<PublishWriteResult> {
  const r = await call("DELETE", accountId, undefined, fetchImpl);
  return r.ok ? { ok: true } : r;
}
