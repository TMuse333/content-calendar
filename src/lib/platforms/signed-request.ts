/**
 * Meta signed_request verification (deauthorize / data-deletion callbacks).
 * Format: base64url(HMAC-SHA256(payloadPart, appSecret)) + "." + base64url(JSON payload).
 * These callbacks remove the publish login (the only copy), so an unsigned or
 * forged request must change nothing.
 */
import { createHmac, timingSafeEqual } from "crypto";

export function verifySignedRequest(signed: string | null | undefined, appSecret: string | undefined): Record<string, unknown> | null {
  if (!signed || !appSecret) return null;
  const [sigPart, payloadPart] = signed.split(".");
  if (!sigPart || !payloadPart) return null;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString());
  } catch {
    return null;
  }
  if (typeof payload.algorithm === "string" && payload.algorithm.toUpperCase() !== "HMAC-SHA256") return null;
  const expected = createHmac("sha256", appSecret).update(payloadPart).digest();
  const given = Buffer.from(sigPart, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return payload;
}

export function userIdFromVerified(payload: Record<string, unknown> | null): string | null {
  return payload?.user_id != null ? String(payload.user_id) : null;
}
