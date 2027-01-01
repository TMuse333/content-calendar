/**
 * Video batches API (app-owned, Mongo `strategy.strategy_batches`)
 * GET  /api/accounts/[id]/batches   → all batches for the account, newest first
 * POST /api/accounts/[id]/batches   → "New batch": { questionIds?, title? } → draft (starts a cycle)
 *
 * Auth: behind the operator login like every /api/accounts/[id]/* route
 * (src/proxy.ts — Basic STRATEGY_ADMIN_PASSWORD or a service Bearer key).
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mongodb/accounts";
import { createBatch } from "@/lib/batches/service";
import { listBatches } from "@/lib/batches/store";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    if (!(await getAccountById(id))) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });
    const batches = await listBatches(id);
    return NextResponse.json({ data: batches, count: batches.length });
  } catch (error) {
    console.error("[api:batches GET]", error);
    return NextResponse.json({ error: "Failed to read batches" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    if (!(await getAccountById(id))) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });
    const body = await request.json().catch(() => ({}));
    const r = await createBatch(id, body);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ data: r.data }, { status: 201 });
  } catch (error) {
    console.error("[api:batches POST]", error);
    return NextResponse.json({ error: "Failed to create batch" }, { status: 500 });
  }
}
