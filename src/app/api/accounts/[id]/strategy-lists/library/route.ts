/**
 * GET /api/accounts/[id]/strategy-lists/library
 * The library items a question can point to ({ id, title, gated }), for the Strategy page.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mongodb/accounts";
import { getLibrary } from "@/lib/strategy-lists/library";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const account = await getAccountById(id);
    if (!account) return NextResponse.json({ error: `Account "${id}" not found` }, { status: 404 });
    return NextResponse.json({ data: await getLibrary(account) });
  } catch (error) {
    console.error("[api:strategy-lists library]", error);
    return NextResponse.json({ error: "Failed to read the library" }, { status: 500 });
  }
}
