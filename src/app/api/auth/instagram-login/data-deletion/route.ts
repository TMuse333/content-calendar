/**
 * Data deletion request callback (required for App Review). Removes the stored
 * Instagram connection for that user from Strategy and publish (the only token
 * store, System Spec §4) and returns a confirmation code + status URL. The
 * signed_request must verify against IG_LOGIN_APP_SECRET.
 */
import { NextRequest, NextResponse } from "next/server";
import { MongoClient } from "mongodb";
import { randomBytes } from "crypto";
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
      const filter = { "platforms.instagram.userId": userId };
      const affected = await accounts.find(filter, { projection: { id: 1 } }).toArray();
      await accounts.updateMany(filter, { $unset: { "platforms.instagram": "" } });
      for (const a of affected) {
        const r = await deleteConnection(a.id as string);
        if (!r.ok) console.error(`[ig-data-deletion] publish delete failed for ${a.id}: ${r.error}`);
      }
    } finally {
      await client.close();
    }
  }
  const code = randomBytes(8).toString("hex");
  const base = process.env.NEXTAUTH_URL || request.nextUrl.origin;
  return NextResponse.json({ url: `${base}/connected?status=deleted&code=${code}`, confirmation_code: code });
}
