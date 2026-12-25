/**
 * Strategy lists API (app-owned, Mongo)
 * GET  /api/accounts/[id]/strategy-lists[?kind=question]  → all four lists, links resolved
 * POST /api/accounts/[id]/strategy-lists                  → create { kind, text, ... }
 *
 * Same auth model as the other /api/accounts/[id]/* routes.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mongodb/accounts";
import { createItem, listItems } from "@/lib/strategy-lists/store";
import { isListKind, LIST_KINDS, type ListKind, type StrategyItem } from "@/lib/strategy-lists/types";
import { parseItemInput } from "@/lib/strategy-lists/validate";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const account = await getAccountById(id);
    if (!account) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });

    const kindParam = request.nextUrl.searchParams.get("kind");
    if (kindParam && !isListKind(kindParam)) {
      return NextResponse.json({ error: `kind must be one of ${LIST_KINDS.join(", ")}` }, { status: 400 });
    }
    const items = await listItems(id, (kindParam as ListKind) || undefined);
    const lists = Object.fromEntries(LIST_KINDS.map((k) => [k, items.filter((i) => i.kind === k)])) as Record<
      ListKind,
      StrategyItem[]
    >;
    return NextResponse.json({ data: lists, count: items.length });
  } catch (error) {
    console.error("[api:strategy-lists GET]", error);
    return NextResponse.json({ error: "Failed to read strategy lists" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const account = await getAccountById(id);
    if (!account) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });

    const body = await request.json().catch(() => null);
    const kind = body?.kind;
    if (!isListKind(kind)) {
      return NextResponse.json({ error: `kind must be one of ${LIST_KINDS.join(", ")}` }, { status: 400 });
    }
    const parsed = parseItemInput(body, { requireText: true });
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const item = await createItem(id, kind, parsed.input);
    return NextResponse.json({ data: item }, { status: 201 });
  } catch (error) {
    console.error("[api:strategy-lists POST]", error);
    return NextResponse.json({ error: "Failed to create item" }, { status: 500 });
  }
}
