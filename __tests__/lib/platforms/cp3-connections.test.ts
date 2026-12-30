/**
 * Checkpoint 3.3 — Strategy uses publish for Instagram logins (System Spec §4,
 * 2026-12-14). No network, no db: Mongo, Meta and publish are all mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHmac } from "crypto";
import { readFileSync } from "fs";
import { NextRequest } from "next/server";

// ---------- mocks ----------
const db = {
  accounts: [] as Record<string, unknown>[],
  updates: [] as { op: string; filter: unknown; update: unknown }[],
};
const collection = () => ({
  findOne: async (q: { id: string }) => db.accounts.find((a) => a.id === q.id) ?? null,
  find: (q: Record<string, unknown>) => ({
    toArray: async () =>
      db.accounts.filter((a) => {
        const ig = (a.platforms as { instagram?: Record<string, unknown> })?.instagram ?? {};
        return (
          ig.userId === q["platforms.instagram.userId"] &&
          (q["platforms.instagram.apiHost"] === undefined || ig.apiHost === q["platforms.instagram.apiHost"])
        );
      }),
  }),
  updateOne: async (filter: unknown, update: unknown) => void db.updates.push({ op: "updateOne", filter, update }),
  updateMany: async (filter: unknown, update: unknown) => void db.updates.push({ op: "updateMany", filter, update }),
});
vi.mock("mongodb", () => ({
  MongoClient: { connect: async () => ({ db: () => ({ collection }), close: async () => {} }) },
}));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("@/lib/baseline/capture", () => ({ captureBaseline: vi.fn(async () => ({ status: "captured" })) }));
vi.mock("@/lib/platforms/ig-login", async (orig) => ({
  ...(await orig<typeof import("@/lib/platforms/ig-login")>()),
  exchangeIgLoginCode: vi.fn(async () => ({ accessToken: "IGL-NEW", expiresIn: 5184000, userId: "ig-2", username: "syn", accountType: "BUSINESS" })),
}));
const getAccountById = vi.fn();
vi.mock("@/lib/mongodb/accounts", () => ({ getAccountById: (...a: unknown[]) => getAccountById(...a) }));

// ---------- fake fetch (publish + Meta) ----------
type Hit = { url: string; method: string; headers: Record<string, string>; body?: Record<string, unknown> };
let hits: Hit[] = [];
let publishPutStatus = 200;
let publishCredsFor: Record<string, Record<string, unknown> | null> = {};
let refreshResult: Record<string, unknown> = {};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}));
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  hits.push({ url, method: init?.method ?? "GET", headers, body });
  if (url.startsWith("http://publish.test/api/connections/") && url.endsWith("/credentials")) {
    const id = decodeURIComponent(url.split("/api/connections/")[1].split("/")[0]);
    const c = publishCredsFor[id];
    return c ? json(c) : json({ error: `no instagram connection for ${id}` }, 404);
  }
  if (url.startsWith("http://publish.test/api/connections/")) {
    if (init?.method === "PUT") return publishPutStatus === 200 ? json({ ok: true, outcome: "inserted" }) : json({ error: "boom" }, publishPutStatus);
    if (init?.method === "DELETE") return json({ ok: true, removed: true });
  }
  if (url.startsWith("http://publish.test/api/cron/refresh-tokens")) return json(refreshResult);
  if (url.includes("graph.facebook.com/v21.0/oauth/access_token")) {
    return url.includes("fb_exchange_token") ? json({ access_token: "FB-USER-NEW", expires_in: 5184000 }) : json({ access_token: "FB-SHORT" });
  }
  if (url.includes("graph.facebook.com/v21.0/me/accounts")) {
    return json({ data: [{ id: "page-1", name: "Page", access_token: "FB-PAGE-NEW", instagram_business_account: { id: "ig-1", username: "thomas__musial" } }] });
  }
  if (url.includes("graph.instagram.com/ig-1") || url.includes("graph.facebook.com/v21.0/ig-1") || url.includes("graph.facebook.com/ig-1")) {
    return json({ id: "ig-1", username: "thomas__musial" });
  }
  return json({ error: { message: `unexpected ${url}` } }, 500);
});

const ENV = {
  PUBLISH_SERVICE_URL: "http://publish.test",
  PUBLISH_API_KEY: "test-key",
  INSTAGRAM_APP_ID: "fb-app",
  INSTAGRAM_APP_SECRET: "fb-secret",
  IG_LOGIN_APP_ID: "igl-app",
  IG_LOGIN_APP_SECRET: "igl-secret",
  MONGODB_URI: "mongodb://fake",
  INSTAGRAM_ID: "ENV-IG-ID",
  INSTAGRAM_ACCESS_TOKEN: "ENV-TOKEN",
};
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  hits = [];
  db.accounts = [];
  db.updates = [];
  publishPutStatus = 200;
  publishCredsFor = {};
  refreshResult = {};
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  vi.stubGlobal("fetch", fakeFetch);
});
afterEach(() => {
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.unstubAllGlobals();
});

const STALE = { connected: true, userId: "ig-1", username: "thomas__musial", accessToken: "STALE-STRATEGY-TOKEN", apiHost: "instagram" };
const noStaleToken = () => hits.every((h) => !h.url.includes("STALE") && !JSON.stringify(h.body ?? {}).includes("STALE"));

// ---------- helper ----------
describe("getIgCredentials / loadIgCredentials", () => {
  it("returns publish's credentials, with the service key", async () => {
    const { loadIgCredentials } = await import("@/lib/platforms/credentials");
    publishCredsFor["syntellic"] = { igUserId: "ig-9", accessToken: "FRESH", apiHost: "instagram", username: "syntellic", expiresAt: "2027-01-21T00:00:00Z" };
    const r = await loadIgCredentials("syntellic");
    expect(r).toEqual({ ok: true, creds: { instagramId: "ig-9", accessToken: "FRESH", apiHost: "instagram", username: "syntellic", expiresAt: "2027-01-21T00:00:00Z" } });
    expect(hits[0].url).toBe("http://publish.test/api/connections/syntellic/credentials");
    expect(hits[0].headers.authorization).toBe("Bearer test-key");
  });
  it("404 → not_connected; network error / missing env → unavailable", async () => {
    const { loadIgCredentials, getIgCredentials, unavailableStatus } = await import("@/lib/platforms/credentials");
    const nc = await loadIgCredentials("nobody");
    expect(nc).toMatchObject({ ok: false, reason: "not_connected" });
    if (!nc.ok) expect(unavailableStatus(nc, 400)).toBe(400);

    const down = await loadIgCredentials("x", async () => {
      throw new Error("ECONNREFUSED");
    });
    expect(down).toMatchObject({ ok: false, reason: "unavailable" });
    if (!down.ok) {
      expect(down.error).toMatch(/publish unreachable/);
      expect(unavailableStatus(down, 400)).toBe(502);
    }

    delete process.env.PUBLISH_SERVICE_URL;
    expect(await loadIgCredentials("x")).toMatchObject({ ok: false, reason: "unavailable" });
    await expect(getIgCredentials("x")).rejects.toThrow(/PUBLISH_SERVICE_URL/);
  });
});

describe("env-var fallback removed", () => {
  it("getInstagramCredentials() never uses INSTAGRAM_ID / INSTAGRAM_ACCESS_TOKEN", async () => {
    const { getInstagramCredentials } = await import("@/lib/platforms/instagram");
    expect(getInstagramCredentials()).toEqual({ valid: false, error: "Missing Instagram credentials" });
    expect(getInstagramCredentials({ instagramId: "a", accessToken: "b" })).toMatchObject({ valid: true, instagramId: "a" });
  });
});

// ---------- readers ----------
describe("switched readers use publish, never Strategy's stored token", () => {
  it("status route: Graph call carries publish's token", async () => {
    getAccountById.mockResolvedValue({ id: "thomas-musial", platforms: { instagram: STALE } });
    publishCredsFor["thomas-musial"] = { igUserId: "ig-1", accessToken: "FRESH-FROM-PUBLISH", apiHost: "instagram", username: "thomas__musial" };
    const { GET } = await import("@/app/api/accounts/[id]/instagram/status/route");
    const res = await GET(new NextRequest("http://s.test/api/accounts/thomas-musial/instagram/status"), { params: Promise.resolve({ id: "thomas-musial" }) });
    expect(await res.json()).toMatchObject({ connected: true, username: "thomas__musial" });
    expect(hits.some((h) => h.url.includes("access_token=FRESH-FROM-PUBLISH"))).toBe(true);
    expect(noStaleToken()).toBe(true);
  });
  it("status route: publish has no login → not connected (same shape as before)", async () => {
    getAccountById.mockResolvedValue({ id: "thomas-musial", platforms: { instagram: STALE } });
    const { GET } = await import("@/app/api/accounts/[id]/instagram/status/route");
    const res = await GET(new NextRequest("http://s.test/x"), { params: Promise.resolve({ id: "thomas-musial" }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ connected: false, error: "Instagram not connected for this account" });
    expect(noStaleToken()).toBe(true);
  });
  it("Strategy says disconnected → no publish call at all", async () => {
    getAccountById.mockResolvedValue({ id: "a", platforms: { instagram: { connected: false } } });
    const { GET } = await import("@/app/api/accounts/[id]/instagram/status/route");
    await GET(new NextRequest("http://s.test/x"), { params: Promise.resolve({ id: "a" }) });
    expect(hits).toHaveLength(0);
  });
  it("no switched file reads instagram.accessToken any more", () => {
    const files = [
      "src/app/api/accounts/[id]/instagram/insights/route.ts",
      "src/app/api/accounts/[id]/instagram/status/route.ts",
      "src/app/api/accounts/[id]/posts/[postId]/transcribe/route.ts",
      "src/app/api/accounts/[id]/posts/transcribe-all/route.ts",
      "src/app/api/accounts/[id]/posts/preview/route.ts",
      "src/app/api/accounts/[id]/reports/route.ts",
      "src/lib/sync/instagram-posts.ts",
      "src/lib/mcp/publish-tools.ts",
      "src/app/api/cron/orchestrator/route.ts",
    ];
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/instagram\??\.accessToken|ig\??\.accessToken|platforms\.instagram\.accessToken/);
  });
});

// ---------- connect callbacks ----------
describe("connect callbacks hand the login to publish", () => {
  // The connect routes sign their state and set a nonce cookie (security PR #6),
  // so a callback is only accepted with a signed state and the matching cookie.
  const cb = async (path: string, accountId: string, secret: string) => {
    const { createOAuthState, OAUTH_NONCE_COOKIE } = await import("@/lib/security/oauth-state");
    const { state, nonce } = createOAuthState({ accountId }, secret);
    return new NextRequest(`https://s.test${path}?code=c&state=${encodeURIComponent(state)}`, {
      headers: { cookie: `${OAUTH_NONCE_COOKIE}=${nonce}` },
    });
  };

  it("Instagram login: one PUT with loginType instagram + expiry, then success redirect", async () => {
    db.accounts = [{ id: "syntellic", notion: {} }];
    const { GET } = await import("@/app/api/auth/instagram-login/callback/route");
    const res = await GET(await cb("/api/auth/instagram-login/callback", "syntellic", "igl-secret"));
    const puts = hits.filter((h) => h.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toBe("http://publish.test/api/connections/syntellic");
    expect(puts[0].headers.authorization).toBe("Bearer test-key");
    expect(puts[0].body).toMatchObject({ loginType: "instagram", igUserId: "ig-2", username: "syn", accessToken: "IGL-NEW" });
    expect(puts[0].body).not.toHaveProperty("userAccessToken");
    const days = (Date.parse(puts[0].body!.expiresAt as string) - Date.now()) / 864e5;
    expect(days).toBeGreaterThan(59.9);
    expect(res.headers.get("location")).toMatch(/status=ok|instagram=connected/);
  });
  it("Instagram login: publish refuses → error redirect, not a silent success", async () => {
    db.accounts = [{ id: "syntellic" }];
    publishPutStatus = 500;
    const { GET } = await import("@/app/api/auth/instagram-login/callback/route");
    const res = await GET(await cb("/api/auth/instagram-login/callback", "syntellic", "igl-secret"));
    expect(res.headers.get("location")).toMatch(/status=error/);
    expect(decodeURIComponent(res.headers.get("location")!)).toMatch(/saving the login failed/);
  });
  it("Facebook login: one PUT with loginType facebook, page token + user token + expiry", async () => {
    db.accounts = [{ id: "thomas-musial", notion: { postsDataSourceId: "x" }, platforms: { instagram: { userId: "ig-1" } } }];
    const { GET } = await import("@/app/api/auth/instagram/callback/route");
    const res = await GET(await cb("/api/auth/instagram/callback", "thomas-musial", "fb-secret"));
    const puts = hits.filter((h) => h.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].body).toMatchObject({ loginType: "facebook", igUserId: "ig-1", username: "thomas__musial", accessToken: "FB-PAGE-NEW", userAccessToken: "FB-USER-NEW" });
    expect(Date.parse(puts[0].body!.expiresAt as string)).toBeGreaterThan(Date.now() + 59 * 864e5);
    expect(res.headers.get("location")).toMatch(/instagram=connected/);
  });
  it("Facebook login: publish refuses → error redirect", async () => {
    db.accounts = [{ id: "thomas-musial", platforms: { instagram: { userId: "ig-1" } } }];
    publishPutStatus = 502;
    const { GET } = await import("@/app/api/auth/instagram/callback/route");
    const res = await GET(await cb("/api/auth/instagram/callback", "thomas-musial", "fb-secret"));
    expect(decodeURIComponent(res.headers.get("location")!)).toMatch(/error=.*saving the login failed/);
  });
});

// ---------- deauthorize / data deletion ----------
const sign = (payload: Record<string, unknown>, secret = "igl-secret") => {
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${createHmac("sha256", secret).update(p).digest("base64url")}.${p}`;
};
const form = (signed: string) => {
  const f = new FormData();
  f.set("signed_request", signed);
  return new NextRequest("https://s.test/x", { method: "POST", body: f });
};

describe("signed_request verification", () => {
  it("accepts a correctly signed request, rejects forged / unsigned / wrong secret", async () => {
    const { verifySignedRequest } = await import("@/lib/platforms/signed-request");
    const good = sign({ algorithm: "HMAC-SHA256", user_id: "ig-2" });
    expect(verifySignedRequest(good, "igl-secret")).toMatchObject({ user_id: "ig-2" });
    expect(verifySignedRequest(good, "other-secret")).toBeNull();
    expect(verifySignedRequest(sign({ user_id: "ig-2" }, "attacker"), "igl-secret")).toBeNull();
    expect(verifySignedRequest(`x.${Buffer.from('{"user_id":"ig-2"}').toString("base64url")}`, "igl-secret")).toBeNull();
    expect(verifySignedRequest(good, undefined)).toBeNull();
    expect(verifySignedRequest(null, "igl-secret")).toBeNull();
  });
});

describe("deauthorize + data deletion remove the login from publish", () => {
  beforeEach(() => {
    db.accounts = [{ id: "syntellic", platforms: { instagram: { userId: "ig-2", apiHost: "instagram", connected: true } } }];
  });
  it("deauthorize: verified → Strategy disconnected + one DELETE on publish", async () => {
    const { POST } = await import("@/app/api/auth/instagram-login/deauthorize/route");
    const res = await POST(form(sign({ algorithm: "HMAC-SHA256", user_id: "ig-2" })));
    expect(res.status).toBe(200);
    expect(db.updates).toHaveLength(1);
    const dels = hits.filter((h) => h.method === "DELETE");
    expect(dels.map((d) => d.url)).toEqual(["http://publish.test/api/connections/syntellic"]);
  });
  it("deauthorize: forged → 400, nothing changed anywhere", async () => {
    const { POST } = await import("@/app/api/auth/instagram-login/deauthorize/route");
    const res = await POST(form(sign({ user_id: "ig-2" }, "attacker")));
    expect(res.status).toBe(400);
    expect(db.updates).toHaveLength(0);
    expect(hits).toHaveLength(0);
  });
  it("data deletion: verified → $unset + DELETE on publish + confirmation code", async () => {
    const { POST } = await import("@/app/api/auth/instagram-login/data-deletion/route");
    const res = await POST(form(sign({ algorithm: "HMAC-SHA256", user_id: "ig-2" })));
    const body = await res.json();
    expect(body.confirmation_code).toMatch(/^[0-9a-f]{16}$/);
    expect(db.updates[0]).toMatchObject({ op: "updateMany", update: { $unset: { "platforms.instagram": "" } } });
    expect(hits.filter((h) => h.method === "DELETE")).toHaveLength(1);
  });
  it("data deletion: unsigned → 400, nothing changed", async () => {
    const { POST } = await import("@/app/api/auth/instagram-login/data-deletion/route");
    const res = await POST(form("not-a-signed-request"));
    expect(res.status).toBe(400);
    expect(db.updates).toHaveLength(0);
    expect(hits).toHaveLength(0);
  });
});

// ---------- Strategy never renews ----------
describe("Strategy no longer renews tokens", () => {
  it("bulk renewal (POST without accountId) and GET → 410, no Meta call", async () => {
    const { POST, GET } = await import("@/app/api/auth/instagram/refresh/route");
    expect((await POST(new NextRequest("https://s.test/api/auth/instagram/refresh", { method: "POST" }))).status).toBe(410);
    expect((await GET()).status).toBe(410);
    expect(hits).toHaveLength(0);
  });
  it("settings button (POST ?accountId) asks publish to renew; maps the result for the button", async () => {
    const { POST } = await import("@/app/api/auth/instagram/refresh/route");
    refreshResult = { results: [{ accountId: "thomas-musial", outcome: "renewed", newExpiresAt: "2027-02-12T00:00:00Z" }] };
    let res = await POST(new NextRequest("https://s.test/api/auth/instagram/refresh?accountId=thomas-musial", { method: "POST" }));
    expect(await res.json()).toEqual({ results: [{ accountId: "thomas-musial", success: true, newExpiresAt: "2027-02-12T00:00:00Z" }] });
    expect(hits[0].url).toBe("http://publish.test/api/cron/refresh-tokens?accountId=thomas-musial");
    expect(hits[0].headers.authorization).toBe("Bearer test-key");
    expect(hits.some((h) => h.url.includes("graph."))).toBe(false);

    refreshResult = { results: [{ accountId: "thomas-musial", outcome: "skipped", reason: "renewed 2026-12-14 (< 24h ago)" }] };
    res = await POST(new NextRequest("https://s.test/api/auth/instagram/refresh?accountId=thomas-musial", { method: "POST" }));
    expect((await res.json()).results[0]).toMatchObject({ success: false, error: expect.stringMatching(/24h/) });
  });
  it("orchestrator has no token-refresh step and gates metrics-sync on `connected` only", () => {
    const src = readFileSync("src/app/api/cron/orchestrator/route.ts", "utf8");
    expect(src).not.toMatch(/step\("token-refresh"/);
    expect(src).not.toMatch(/fetch\([^)]*\/api\/auth\/instagram\/refresh/);
    expect(src).toMatch(/if \(!ig\?\.connected\) continue;/);
  });
  it("the local renewal script is gone", () => {
    expect(() => readFileSync("scripts/refresh-tokens.mjs")).toThrow();
  });
});
