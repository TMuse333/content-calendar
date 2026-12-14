/**
 * POST /api/handoff/activation/[id]/baseline — A5: ask publish to pull the baseline
 * (last 30 days of posts × per-post metrics + account totals). publish reads the
 * Instagram login itself (CP3: publish owns logins); strategy never sends a token.
 * Body: { dryRun?, force?, days? (7–365, default 30) }. Caller: purser (the activation page's "Pull baseline").
 * publish emits baseline.captured.
 */
import { requestBaseline, type PublishCall } from "@/lib/handoff/activation";
import { publishBase } from "@/lib/publish/writeback";
import { accountsCol, body, failed, fromResult, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const callPublish: PublishCall = async (path, payload) => {
  const res = await fetch(`${publishBase()}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.PUBLISH_API_KEY ?? ""}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status} non-JSON response`);
  }
  return { status: res.status, body: parsed as Awaited<ReturnType<PublishCall>>["body"] };
};

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  const b = (await body<{ dryRun?: boolean; force?: boolean; days?: number }>(req)) ?? {};
  try {
    return fromResult(await requestBaseline(await accountsCol(), callPublish, id, b));
  } catch (err) {
    return failed(err);
  }
}
