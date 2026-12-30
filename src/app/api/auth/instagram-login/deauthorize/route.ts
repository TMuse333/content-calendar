/**
 * Instagram calls this when a user removes the app. We mark the connection
 * disconnected in Strategy and remove the login from publish (the only token
 * store, System Spec §4). The signed_request must verify against
 * IG_LOGIN_APP_SECRET; an unsigned or forged request changes nothing.
 */
import { NextRequest, NextResponse } from "next/server";
import { MongoClient } from "mongodb";
import { verifySignedRequest, userIdFromVerified } from "@/lib/platforms/signed-request";
import { deleteConnection } from "@/lib/platforms/publish-connections";

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const payload = verifySignedRequest((form?.get("signed_request") as string) ?? null, process.env.IG_LOGIN_APP_SECRET);
  if (!payload) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  const userId = userIdFromVerified(payload);

  if (userId && process.env.MONGODB_URI) {
    const client = await MongoClient.connect(process.env.MONGODB_URI);
    try {
      const accounts = client.db("strategy").collection("accounts");
      const filter = { "platforms.instagram.userId": userId, "platforms.instagram.apiHost": "instagram" };
      const affected = await accounts.find(filter, { projection: { id: 1 } }).toArray();
      await accounts.updateMany(filter, { $set: { "platforms.instagram.connected": false, "platforms.instagram.accessToken": null } });
      for (const a of affected) {
        const r = await deleteConnection(a.id as string);
        if (!r.ok) console.error(`[ig-deauthorize] publish delete failed for ${a.id}: ${r.error}`);
      }
    } finally {
      await client.close();
    }
  }
  return NextResponse.json({ success: true });
}
