/**
 * OPERATOR LOGIN: every page and API route needs a login unless listed as
 * public below. Added Dec 15, 2026 after the security audit found that
 * strategy.syntellic.ai had no auth at all (anyone could read, edit and delete
 * every account).
 *
 * How a request gets through:
 *   1. It's on the PUBLIC list (client links, Meta callbacks, routes that check
 *      their own secret, the embeddable chat and tracking endpoints).
 *   2. Browser login: HTTP Basic auth, any username, password =
 *      STRATEGY_ADMIN_PASSWORD (the same pattern notify and syntellic-agent use).
 *   3. Server-to-server: `Authorization: Bearer <CRON_SECRET>` (the orchestrator's
 *      self-calls) or `Bearer <STRATEGY_SERVICE_KEY>` (other apps, once set), or
 *      `x-publish-secret: <PUBLISH_SECRET>` (the header the publish, caption and
 *      call-analysis routes already check).
 *
 * Fails CLOSED: if STRATEGY_ADMIN_PASSWORD is unset in production, protected
 * routes answer 503 instead of opening up. Local dev (NODE_ENV !== production)
 * with no password set stays open.
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/** Path prefixes that stay public. Each one is either meant for clients or
 *  already checks its own secret/token. */
const PUBLIC_PREFIXES = [
  // Client-facing links (each checks its own random token or share code)
  "/r/",
  "/s/",
  "/review/",
  "/connected",
  "/api/review/",
  "/api/share/",
  // The client's Waterline home (onboarding branch): /c/<token> and its API.
  // Each request is looked up by a random 128-bit token; unknown or revoked → 404.
  "/c/",
  "/api/c/",
  // Routes that check their own secret
  "/api/cron/", // CRON_SECRET bearer
  "/api/mcp/", // secret in path, timing-safe
  "/api/mcp-publish/", // secret in path, timing-safe
  "/api/handoff/", // onboard's automatic setup: per-app Bearer keys (HANDOFF_APP_KEYS), 503 when unset
  // Meta / Instagram OAuth: Meta redirects the client's browser here, and
  // calls deauthorize/data-deletion server-to-server
  // Instagram: the connect routes stay behind the login (only the operator's
  // pages start a connection); Meta's redirects and callbacks stay public.
  "/api/auth/instagram/callback",
  "/api/auth/instagram-login/callback",
  "/api/auth/instagram-login/deauthorize",
  "/api/auth/instagram-login/data-deletion",
  // Embeddable chat + website tracking (CORS *, called from client sites)
  "/api/chat",
  "/api/tracking/event",
  "/api/health",
];

/** Read-only routes another app still calls without a key (syntellic-agent's
 *  strategyAccount.ts reads the account list and one account; both strip
 *  tokens via toPublicAccount). GET only. Remove once that app sends
 *  STRATEGY_SERVICE_KEY. */
const PUBLIC_GET_EXACT = [
  /^\/api\/accounts\/?$/,
  /^\/api\/accounts\/[^/]+\/?$/,
  // The chatbot app's read of a site object. The route checks its own key
  // (Bearer STRATEGY_READ_KEY) and answers 503 when that key isn't set.
  /^\/api\/accounts\/[^/]+\/site-object\/?$/,
];

function isPublic(req: NextRequest): boolean {
  const { pathname } = req.nextUrl;
  if (PUBLIC_PREFIXES.some((p) => pathname === p.replace(/\/$/, "") || pathname.startsWith(p))) {
    return true;
  }
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    if (PUBLIC_GET_EXACT.some((re) => re.test(pathname))) return true;
  }
  return false;
}

/** Constant-time string compare (works in any runtime, no node:crypto). */
function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function hasValidCredentials(req: NextRequest, password: string | undefined): boolean {
  const header = req.headers.get("authorization") ?? "";

  // Routes that already check x-publish-secret (publish, caption, calls/analyze)
  // keep working for callers that send it, with or without the login.
  const publishSecret = process.env.PUBLISH_SECRET;
  const givenPublish = req.headers.get("x-publish-secret");
  if (givenPublish && publishSecret && publishSecret.length >= 8 && safeEqual(givenPublish, publishSecret)) {
    return true;
  }

  if (header.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    if (!token) return false;
    for (const secret of [process.env.CRON_SECRET, process.env.STRATEGY_SERVICE_KEY]) {
      if (secret && secret.length >= 8 && safeEqual(token, secret)) return true;
    }
    return false;
  }

  if (header.startsWith("Basic ") && password) {
    let decoded = "";
    try {
      decoded = atob(header.slice(6).trim());
    } catch {
      return false;
    }
    const given = decoded.slice(decoded.indexOf(":") + 1);
    return safeEqual(given, password);
  }

  return false;
}

/** Top-level files served from /public, e.g. /next.svg, /robots.txt. */
const PUBLIC_FILE = /^\/[^/]+\.[a-zA-Z0-9]+$/;

export function proxy(req: NextRequest) {
  if (PUBLIC_FILE.test(req.nextUrl.pathname)) return NextResponse.next();
  if (isPublic(req)) return NextResponse.next();

  const password = process.env.STRATEGY_ADMIN_PASSWORD;
  if (hasValidCredentials(req, password)) return NextResponse.next();

  if (!password) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next(); // local dev
    return new NextResponse(
      "Login isn't set up yet: add STRATEGY_ADMIN_PASSWORD in Vercel and redeploy.",
      { status: 503, headers: { "content-type": "text/plain" } }
    );
  }

  return new NextResponse("Login required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Strategy", charset="UTF-8"' },
  });
}

export const config = {
  // Everything except Next's own static files. Top-level files from /public
  // (e.g. /next.svg) are let through in proxy() above.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
