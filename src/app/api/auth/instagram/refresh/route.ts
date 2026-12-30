/**
 * Instagram token renewal — RETIRED in Strategy (System Spec §4, 2026-12-14).
 * The publish app is the only app that renews tokens (its daily
 * /api/cron/refresh-tokens). This route no longer renews anything itself:
 *
 * - POST ?accountId=x  (settings-page "Refresh token" button) → asks publish to
 *   renew that one login and returns the button's { results: [{ success, error }] }
 *   shape. Publish skips a login renewed < 24h ago.
 * - without accountId (the old nightly bulk renewal) → 410 Gone.
 */
import { NextRequest, NextResponse } from "next/server";
import { publishBase } from "@/lib/publish/writeback";

export async function POST(request: NextRequest) {
  const accountId = request.nextUrl.searchParams.get("accountId");
  if (!accountId) {
    return NextResponse.json(
      { error: "Gone: Instagram tokens are renewed by the publish app (/api/cron/refresh-tokens), not Strategy." },
      { status: 410 }
    );
  }

  let base: string;
  try {
    base = publishBase();
  } catch (err) {
    return NextResponse.json({ results: [{ accountId, success: false, error: err instanceof Error ? err.message : "publish URL not set" }] }, { status: 502 });
  }
  try {
    const res = await fetch(`${base}/api/cron/refresh-tokens?accountId=${encodeURIComponent(accountId)}`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.PUBLISH_API_KEY ?? ""}` },
      cache: "no-store",
    });
    const body = ((res.headers.get("content-type") ?? "").includes("json") ? await res.json() : {}) as {
      error?: string;
      results?: { outcome: string; reason?: string; newExpiresAt?: string }[];
    };
    if (!res.ok) {
      return NextResponse.json({ results: [{ accountId, success: false, error: body.error ?? `publish HTTP ${res.status}` }] }, { status: res.status === 404 ? 404 : 502 });
    }
    const r = body.results?.[0];
    if (!r) return NextResponse.json({ results: [{ accountId, success: false, error: "publish returned no result" }] }, { status: 502 });
    return NextResponse.json({
      results: [
        r.outcome === "renewed"
          ? { accountId, success: true, newExpiresAt: r.newExpiresAt }
          : { accountId, success: false, error: r.reason ?? r.outcome },
      ],
    });
  } catch (err) {
    return NextResponse.json({ results: [{ accountId, success: false, error: `publish unreachable: ${err instanceof Error ? err.message : String(err)}` }] }, { status: 502 });
  }
}

export async function GET() {
  return NextResponse.json({ error: "Gone: use POST ?accountId= (asks publish to renew)." }, { status: 410 });
}
