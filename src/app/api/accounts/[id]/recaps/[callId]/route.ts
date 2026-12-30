/**
 * Recap lifecycle actions for one call.
 *
 *   GET                         → the recap doc (for the editor)
 *   POST { action: "edits",  edits }  → save operator overrides
 *   POST { action: "approve" }        → draft → approved (public link goes live)
 *   POST { action: "send", to }       → email the client (requires approved)
 *
 * The send action is the only outbound step; it runs solely from the operator's
 * explicit click and requires an approved recap + a recipient. The recipient must
 * be one of the account's own addresses (its email or the agent's notify email),
 * so this route can't be used to mail anyone else.
 */
import { NextRequest, NextResponse } from "next/server";
import { getRecap, saveEdits, approveRecap, markSent, effectiveRecap } from "@/lib/mongodb/recaps";
import { sendRecapEmail } from "@/lib/email/recap-email";
import { getAccountById } from "@/lib/mongodb/accounts";

export const dynamic = "force-dynamic";

/** The addresses a recap for this account may go to. */
async function allowedRecipients(accountId: string): Promise<string[]> {
  const account = await getAccountById(accountId);
  if (!account) return [];
  const list = [account.email, account.agent?.notifyEmail]
    .filter((e): e is string => typeof e === "string" && e.trim() !== "")
    .map((e) => e.trim().toLowerCase());
  return [...new Set(list)];
}

interface RouteParams {
  params: Promise<{ id: string; callId: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id, callId } = await params;
  const doc = await getRecap(id, callId);
  if (!doc) return NextResponse.json({ error: "No recap for this call yet" }, { status: 404 });
  return NextResponse.json({
    status: doc.status,
    token: doc.token,
    sentTo: doc.sentTo ?? null,
    allowedRecipients: await allowedRecipients(id),
    data: effectiveRecap(doc),
    raw: doc.data,
  });
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { id, callId } = await params;
  const body = (await req.json()) as { action?: string; edits?: Record<string, unknown>; to?: string };

  const doc = await getRecap(id, callId);
  if (!doc) return NextResponse.json({ error: "No recap for this call yet" }, { status: 404 });

  try {
    if (body.action === "edits") {
      const edits = body.edits ?? {};
      if (typeof edits !== "object" || Array.isArray(edits) || JSON.stringify(edits).length > 100_000) {
        return NextResponse.json({ error: "Edits must be an object under 100 KB." }, { status: 400 });
      }
      await saveEdits(id, callId, edits);
      return NextResponse.json({ ok: true });
    }

    if (body.action === "approve") {
      await approveRecap(id, callId);
      return NextResponse.json({ ok: true, status: "approved" });
    }

    if (body.action === "send") {
      if (doc.status === "draft") {
        return NextResponse.json({ error: "Approve the recap before sending." }, { status: 400 });
      }
      const to = (typeof body.to === "string" ? body.to : "").trim().toLowerCase();
      if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
        return NextResponse.json({ error: "A valid recipient email is required." }, { status: 400 });
      }
      const allowed = await allowedRecipients(id);
      if (!allowed.includes(to)) {
        return NextResponse.json(
          { error: "Recaps can only go to this client's own email. Add it as the Notify email in the account's settings first." },
          { status: 400 }
        );
      }
      const data = effectiveRecap(doc);
      const link = `${req.nextUrl.origin}/r/${doc.token}`;
      const sent = await sendRecapEmail({ to, clientName: data.client, callTitle: data.callTitle, link });
      if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
      await markSent(id, callId, to);
      return NextResponse.json({ ok: true, status: "sent", to });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    console.error("[api:recaps]", e);
    return NextResponse.json({ error: "Action failed" }, { status: 500 });
  }
}
