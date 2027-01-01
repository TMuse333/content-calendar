/**
 * One batch
 * GET    → { batch, suggestion, priorParts } (suggestion = results-based swap offer)
 * PATCH  → edit a DRAFT: { questionIds?, videos?: [{ id, featureId?, actionId?, archetype?,
 *          hookType?, ctaType?, hook?, cta? }], title?, swapDismissed? }
 * DELETE → delete a DRAFT
 * Approve / back to editing / send: POST …/[batchId]/approve | unapprove | send.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mongodb/accounts";
import { deleteBatch, getBatchView, updateDraft } from "@/lib/batches/service";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string; batchId: string }>;
}

async function guard(id: string) {
  return (await getAccountById(id)) ? null : NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id, batchId } = await params;
    const g = await guard(id);
    if (g) return g;
    const r = await getBatchView(id, batchId);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ data: r.data });
  } catch (error) {
    console.error("[api:batch GET]", error);
    return NextResponse.json({ error: "Failed to read batch" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, batchId } = await params;
    const g = await guard(id);
    if (g) return g;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "JSON body required" }, { status: 400 });
    const r = await updateDraft(id, batchId, body);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ data: r.data });
  } catch (error) {
    console.error("[api:batch PATCH]", error);
    return NextResponse.json({ error: "Failed to save batch" }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id, batchId } = await params;
    const g = await guard(id);
    if (g) return g;
    const r = await deleteBatch(id, batchId);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ data: r.data });
  } catch (error) {
    console.error("[api:batch DELETE]", error);
    return NextResponse.json({ error: "Failed to delete batch" }, { status: 500 });
  }
}
