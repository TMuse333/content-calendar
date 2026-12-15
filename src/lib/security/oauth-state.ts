/**
 * Signed OAuth `state` for the Instagram connect flows.
 *
 * connect: makes a random nonce, puts it in a short-lived httpOnly cookie, and
 * sends Meta a state of base64url(payload).hmac. The HMAC key is the flow's own
 * app secret, so no new env var is needed.
 * callback: accepts the state only if the HMAC matches, it hasn't expired, and
 * its nonce matches the cookie set in the same browser. This stops someone
 * forging a state that points at another client's account, or tricking a
 * browser into finishing a connection someone else started.
 *
 * Meta's signed_request (deauthorize / data deletion) is verified the same way
 * Meta documents: HMAC-SHA256 of the payload part with the app secret.
 */
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import type { NextRequest, NextResponse } from "next/server";

export const OAUTH_NONCE_COOKIE = "ig_oauth_nonce";
const TTL_MS = 15 * 60 * 1000;

export interface OAuthStatePayload {
  accountId: string;
  source?: string | null;
  targetUsername?: string | null;
}

function sign(data: string, secret: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function createOAuthState(payload: OAuthStatePayload, secret: string): { state: string; nonce: string } {
  const nonce = randomBytes(16).toString("base64url");
  const body = Buffer.from(JSON.stringify({ ...payload, n: nonce, exp: Date.now() + TTL_MS })).toString("base64url");
  return { state: `${body}.${sign(body, secret)}`, nonce };
}

export function setNonceCookie(res: NextResponse, nonce: string): NextResponse {
  res.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth",
    maxAge: TTL_MS / 1000,
  });
  return res;
}

export function clearNonceCookie(res: NextResponse): NextResponse {
  res.cookies.set(OAUTH_NONCE_COOKIE, "", { path: "/api/auth", maxAge: 0 });
  return res;
}

/**
 * Returns the payload if the state is genuine, unexpired and was started in this
 * browser; otherwise null.
 */
export function verifyOAuthState(
  state: string | null,
  secret: string,
  request: NextRequest
): OAuthStatePayload | null {
  if (!state) return null;
  const dot = state.lastIndexOf(".");
  if (dot < 1) return null;
  const body = state.slice(0, dot);
  const mac = state.slice(dot + 1);
  if (!safeEq(mac, sign(body, secret))) return null;
  let parsed: OAuthStatePayload & { n?: string; exp?: number };
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString());
  } catch {
    return null;
  }
  if (typeof parsed.exp !== "number" || parsed.exp < Date.now()) return null;
  const cookie = request.cookies.get(OAUTH_NONCE_COOKIE)?.value ?? "";
  if (!parsed.n || !cookie || !safeEq(parsed.n, cookie)) return null;
  if (typeof parsed.accountId !== "string" || !parsed.accountId) return null;
  return { accountId: parsed.accountId, source: parsed.source ?? null, targetUsername: parsed.targetUsername ?? null };
}

/** Verify a Meta signed_request; returns its payload or null. */
export function verifySignedRequest(signed: string | null, appSecret: string): Record<string, unknown> | null {
  if (!signed) return null;
  const [sig, payload] = signed.split(".");
  if (!sig || !payload) return null;
  // Compare raw bytes so padding or alphabet differences in Meta's encoding don't matter.
  const given = Buffer.from(sig, "base64url");
  const expected = createHmac("sha256", appSecret).update(payload).digest();
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (data.algorithm && String(data.algorithm).toUpperCase() !== "HMAC-SHA256") return null;
    return data;
  } catch {
    return null;
  }
}
