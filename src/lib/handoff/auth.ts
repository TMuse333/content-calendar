/**
 * Auth for the activation handoff door (/api/handoff/activation/*).
 *
 * HANDOFF_APP_KEYS="purser:<key>,analyze:<key>" — one bearer key per calling app.
 * Fails CLOSED: no keys configured → 503 on every route; keys shorter than 20
 * characters are ignored. Each route names the apps it accepts.
 */
import { timingSafeEqual } from "node:crypto";

export type HandoffApp = "purser" | "analyze";
const APPS: HandoffApp[] = ["purser", "analyze"];

export function parseHandoffKeys(raw: string | undefined): Array<{ app: HandoffApp; key: string }> {
  return (raw ?? "")
    .split(",")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf(":");
      return { app: pair.slice(0, i) as HandoffApp, key: pair.slice(i + 1) };
    })
    .filter((k) => APPS.includes(k.app) && k.key.length >= 20);
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export type AuthResult = { ok: true; app: HandoffApp } | { ok: false; status: 401 | 403 | 503; error: string };

export function handoffAuth(authorization: string | null, allowed: HandoffApp[], raw = process.env.HANDOFF_APP_KEYS): AuthResult {
  const keys = parseHandoffKeys(raw);
  if (keys.length === 0) return { ok: false, status: 503, error: "handoff door closed: HANDOFF_APP_KEYS not configured" };
  const given = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  const match = given ? keys.find((k) => same(k.key, given)) : undefined;
  if (!match) return { ok: false, status: 401, error: "unauthorized" };
  if (!allowed.includes(match.app)) return { ok: false, status: 403, error: `${match.app} may not call this route` };
  return { ok: true, app: match.app };
}
