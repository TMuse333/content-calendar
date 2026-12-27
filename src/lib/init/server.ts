/** Server-side plumbing for the init page routes (/api/accounts/[id]/init/*). */
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import type { NotionConfig } from "@/lib/notion/types";
import { publishBase } from "@/lib/publish/writeback";

/** Operator gate: the same x-publish-secret the calls page uses, but FAIL CLOSED when PUBLISH_SECRET is unset. */
export function operatorRefusal(req: Request): NextResponse | null {
  const want = process.env.PUBLISH_SECRET;
  if (!want || want.length < 20) return NextResponse.json({ error: "operator secret not configured (PUBLISH_SECRET)" }, { status: 503 });
  const got = req.headers.get("x-publish-secret") ?? "";
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return null;
}

export async function loadAccount(id: string) {
  const db = await getDb();
  const a = await db.collection("accounts").findOne({ id }, { projection: { _id: 0, "platforms.instagram.accessToken": 0, "platforms.instagram.pageAccessToken": 0 } });
  return { db, account: a as Record<string, unknown> | null };
}

export function notionConfigOf(a: Record<string, unknown>): NotionConfig | null {
  const n = a.notion as Partial<NotionConfig> | undefined;
  if (!n?.postsDataSourceId) return null;
  return { ...n, postsDataSourceId: n.postsDataSourceId, topicsDataSourceId: n.topicsDataSourceId || "" } as NotionConfig;
}

/** The frozen baseline from publish (null if none yet). Never throws. */
export async function fetchBaseline(id: string): Promise<{ baseline: Record<string, unknown> | null; error?: string }> {
  try {
    const res = await fetch(`${publishBase()}/api/baseline/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${process.env.PUBLISH_API_KEY ?? ""}` },
      cache: "no-store",
    });
    if (res.status === 404) return { baseline: null };
    if (!res.ok) return { baseline: null, error: `publish HTTP ${res.status}` };
    return { baseline: ((await res.json()) as { baseline: Record<string, unknown> }).baseline };
  } catch (err) {
    return { baseline: null, error: `publish unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
}
