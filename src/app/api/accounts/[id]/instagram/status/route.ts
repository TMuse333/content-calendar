/**
 * Account Instagram Status API
 * GET /api/accounts/[id]/instagram/status
 */

import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mongodb/accounts";
import { loadIgCredentials, unavailableStatus } from "@/lib/platforms/credentials";
import { checkInstagramConnection } from "@/lib/platforms/instagram";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const account = await getAccountById(id);

    if (!account) {
      return NextResponse.json(
        { connected: false, error: `Account "${id}" not found` },
        { status: 404 }
      );
    }

    const instagram = account.platforms?.instagram;

    if (!instagram?.connected) {
      return NextResponse.json({
        connected: false,
        error: "Instagram not connected for this account",
      });
    }
    const ig = await loadIgCredentials(id);
    if (!ig.ok) {
      return NextResponse.json({ connected: false, error: ig.error }, { status: unavailableStatus(ig, 200) });
    }

    // Check connection using the credentials publish holds
    const status = await checkInstagramConnection(ig.creds);

    return NextResponse.json(status);
  } catch (error) {
    console.error("[api:accounts/[id]/instagram/status]", error);
    return NextResponse.json(
      { connected: false, error: "Failed to check Instagram status" },
      { status: 500 }
    );
  }
}
