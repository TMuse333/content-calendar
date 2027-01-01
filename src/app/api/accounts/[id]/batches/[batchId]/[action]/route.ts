/**
 * Batch status moves — only the batch page calls these (no MCP write tool).
 * POST …/approve    draft → approved      (cycle event batch_approved)
 * POST …/unapprove  approved → draft      ("Back to editing")
 * POST …/send       approved → sent       (Send to Studio: STUB, stores the payload; batch_sent)
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mongodb/accounts";
import { approveBatch, sendBatch, unapproveBatch } from "@/lib/batches/service";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string; batchId: string; action: string }>;
}

const ACTIONS = { approve: approveBatch, unapprove: unapproveBatch, send: sendBatch } as const;

export async function POST(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id, batchId, action } = await params;
    const run = ACTIONS[action as keyof typeof ACTIONS];
    if (!run) return NextResponse.json({ error: `Unknown action "${action}"` }, { status: 404 });
    if (!(await getAccountById(id))) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });
    const r = await run(id, batchId);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ data: r.data });
  } catch (error) {
    console.error("[api:batch action]", error);
    return NextResponse.json({ error: "Failed to update batch" }, { status: 500 });
  }
}
