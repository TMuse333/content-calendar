/**
 * The read behind GET /api/accounts/[id]/site-object, for the chatbot app.
 * It has its own key (STRATEGY_READ_KEY), sent as `Authorization: Bearer <key>`.
 * No key set, or one under 20 characters, means the endpoint is off (503).
 * The database reads are passed in, so the key check can be tested without one.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { siteObjectFromLists } from "./site-input";
import type { SiteObject } from "./site-object";
import type { LibraryItem, StrategyItem } from "./types";

const MIN_KEY = 20;

export type KeyCheck = "ok" | "off" | "wrong";

/** Compares in constant time. Both sides are hashed, so the length doesn't show either. */
export function checkReadKey(authorization: string | null, key: string | undefined): KeyCheck {
  if (!key || key.length < MIN_KEY) return "off";
  const given = authorization?.match(/^Bearer (.+)$/i)?.[1] ?? "";
  const hash = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(given), hash(key)) ? "ok" : "wrong";
}

export interface SiteReadSource<Account> {
  account: () => Promise<Account | null>;
  items: () => Promise<StrategyItem[]>;
  library: (account: Account) => Promise<LibraryItem[]>;
}

export async function readSiteObject<Account>(
  authorization: string | null,
  key: string | undefined,
  source: SiteReadSource<Account>
): Promise<{ status: number; body: { siteObject: SiteObject } | { error: string } }> {
  const check = checkReadKey(authorization, key);
  if (check === "off") return { status: 503, body: { error: "This endpoint isn't set up" } };
  if (check === "wrong") return { status: 401, body: { error: "Unauthorized" } };

  const account = await source.account();
  if (!account) return { status: 404, body: { error: "Account not found" } };
  const [items, library] = await Promise.all([source.items(), source.library(account)]);
  return { status: 200, body: { siteObject: siteObjectFromLists(items, library) } };
}
