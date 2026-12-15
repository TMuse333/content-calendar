/**
 * Instagram calls this when a user removes the app. We mark the connection
 * as disconnected. The signed_request is verified with the app secret first.
 */
import { NextRequest, NextResponse } from "next/server";
import { MongoClient } from "mongodb";
import { verifySignedRequest } from "@/lib/security/oauth-state";

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const secret = process.env.IG_LOGIN_APP_SECRET;
  const payload = secret ? verifySignedRequest((form?.get("signed_request") as string) ?? null, secret) : null;
  if (!payload) return NextResponse.json({ error: "Invalid signed_request" }, { status: 400 });
  const userId = payload.user_id ? String(payload.user_id) : null;
  if (userId && process.env.MONGODB_URI) {
    const client = await MongoClient.connect(process.env.MONGODB_URI);
    try {
      await client
        .db("strategy")
        .collection("accounts")
        .updateMany(
          { "platforms.instagram.userId": userId, "platforms.instagram.apiHost": "instagram" },
          { $set: { "platforms.instagram.connected": false, "platforms.instagram.accessToken": null } }
        );
    } finally {
      await client.close();
    }
  }
  return NextResponse.json({ success: true });
}
