/**
 * GET /api/accounts/[id]/site-object → { siteObject }
 *
 * Read only, for the chatbot app. Needs its own key, not the login:
 *   Authorization: Bearer $STRATEGY_READ_KEY
 * 503 when the key isn't set (at least 20 characters), 401 when it's wrong.
 * A login in front of the app must let this one path through; see site-read.ts.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mongodb/accounts";
import { getLibrary } from "@/lib/strategy-lists/library";
import { readSiteObject } from "@/lib/strategy-lists/site-read";
import { listItems } from "@/lib/strategy-lists/store";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const { status, body } = await readSiteObject(
      request.headers.get("authorization"),
      process.env.STRATEGY_READ_KEY,
      { account: () => getAccountById(id), items: () => listItems(id), library: getLibrary }
    );
    return NextResponse.json(body, { status });
  } catch (error) {
    console.error("[api:site-object]", error);
    return NextResponse.json({ error: "Failed to read the site object" }, { status: 500 });
  }
}
