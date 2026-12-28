/** The client's Waterline home (/c/<token>): token lookup + the client-safe payload. */
import type { Db } from "mongodb";
import { getDb } from "@/lib/db";
import { clientView } from "./plan";
import { clientPlans } from "./store";

export const TOKEN = /^[a-f0-9]{32}$/;

export async function accountByToken(token: string): Promise<{ db: Db; account: Record<string, unknown> } | null> {
  if (!TOKEN.test(token)) return null;
  const db = await getDb();
  const account = await db.collection("accounts").findOne(
    { "clientHome.token": token, "clientHome.revokedAt": { $exists: false } },
    { projection: { _id: 0, id: 1, name: 1, platforms: 1, billing: 1, activation: 1, clientHome: 1, package: 1 } }
  );
  return account ? { db, account: account as Record<string, unknown> } : null;
}

/** Everything the client may see. Built field by field: nothing passes through by accident. */
export async function homePayload(db: Db, a: Record<string, unknown>, publicBase: string) {
  const id = String(a.id);
  const ig = (a.platforms as { instagram?: { connected?: boolean; username?: string } } | undefined)?.instagram;
  const term = (a.billing as { term?: { start: string; end: string; monthly: number; scheduled: boolean } } | undefined)?.term;
  const plan = (a.package as { plan?: { name: string; videosPerMonth: number; storyCalls: number } } | undefined)?.plan;
  const act = (a.activation ?? {}) as { reviewId?: string; initializedAt?: unknown };
  const plans = (await clientPlans(db, id)).map(clientView);
  const refs = ((a.clientHome as { references?: { url: string; at: string }[] } | undefined)?.references ?? []).map((r) => ({ url: r.url, at: r.at }));
  const ch = (a.clientHome ?? {}) as { setupCall?: { start: string; minutes: number; joinUrl?: string }; bookingUrl?: string };
  return {
    name: String(a.name ?? ""),
    plan: plan ? { name: plan.name, videosPerMonth: plan.videosPerMonth, storyCalls: plan.storyCalls } : null,
    term: term ? { start: term.start, end: term.end } : null,
    steps: {
      signed: Boolean(term),
      card: Boolean(term?.scheduled),
      instagram: { done: Boolean(ig?.connected), username: ig?.connected ? ig?.username ?? null : null },
      meeting: Boolean(act.reviewId || act.initializedAt),
      planApproved: plans.some((p) => p.status === "approved"),
    },
    // Meta's redirect URLs live on the public strategy app, so the connect always starts there.
    // Instagram Login first (no Facebook Page needed); Facebook Login as the fallback.
    connectUrl: `${publicBase.replace(/\/$/, "")}/api/auth/instagram-login/connect?accountId=${encodeURIComponent(id)}&source=onboard`,
    connectFacebookUrl: `${publicBase.replace(/\/$/, "")}/api/auth/instagram/connect?accountId=${encodeURIComponent(id)}&source=onboard`,
    references: refs,
    // the setup call: booked on the sales call (time + join link), or the link to book it
    setupCall: ch.setupCall ?? null,
    bookingUrl: ch.bookingUrl ?? null,
    // demos and the rehearsal: Instagram is connected together on the setup call, never from here
    instagramOnCall: process.env.CLIENT_HOME_DEMO === "1",
    plans,
  };
}
