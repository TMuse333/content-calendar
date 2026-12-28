/**
 * One strategy-list item
 * GET    /api/accounts/[id]/strategy-lists/[itemId]
 * PATCH  /api/accounts/[id]/strategy-lists/[itemId]  → fields and/or { links: { questionIds: [...] } }
 * DELETE /api/accounts/[id]/strategy-lists/[itemId]  → removes the item and its links
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mongodb/accounts";
import { deleteItem, getItem, updateItem } from "@/lib/strategy-lists/store";
import { parseItemInput } from "@/lib/strategy-lists/validate";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string; itemId: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id, itemId } = await params;
    const account = await getAccountById(id);
    if (!account) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });
    const item = await getItem(id, itemId);
    if (!item) return NextResponse.json({ error: "Item not found" }, { status: 404 });
    return NextResponse.json({ data: item });
  } catch (error) {
    console.error("[api:strategy-lists item GET]", error);
    return NextResponse.json({ error: "Failed to read item" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, itemId } = await params;
    const account = await getAccountById(id);
    if (!account) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });

    const parsed = parseItemInput(await request.json().catch(() => null), { requireText: false });
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    if (parsed.input.parentId && parsed.input.parentId === itemId) {
      return NextResponse.json({ error: "An item can't be its own parent" }, { status: 400 });
    }
    const item = await updateItem(id, itemId, parsed.input);
    if (!item) return NextResponse.json({ error: "Item not found" }, { status: 404 });
    return NextResponse.json({ data: item });
  } catch (error) {
    console.error("[api:strategy-lists item PATCH]", error);
    return NextResponse.json({ error: "Failed to update item" }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id, itemId } = await params;
    const account = await getAccountById(id);
    if (!account) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });
    const ok = await deleteItem(id, itemId);
    if (!ok) return NextResponse.json({ error: "Item not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[api:strategy-lists item DELETE]", error);
    return NextResponse.json({ error: "Failed to delete item" }, { status: 500 });
  }
}
