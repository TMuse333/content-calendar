/** Shared plumbing for the /api/handoff/activation/* routes. */
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { handoffAuth, type HandoffApp } from "./auth";
import type { AccountsCol, DoorError } from "./activation";

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

/** Returns a response to send back (refusal) or null when the caller may proceed. */
export function refuse(req: Request, allowed: HandoffApp[]): NextResponse | null {
  const a = handoffAuth(req.headers.get("authorization"), allowed);
  return a.ok ? null : json({ ok: false, error: a.error }, a.status);
}

export async function accountsCol(): Promise<AccountsCol> {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI not set");
  return (await getDb()).collection("accounts") as unknown as AccountsCol;
}

export function fromResult(r: { ok: true } | DoorError, okStatus = 200): NextResponse {
  return r.ok ? json(r, okStatus) : json(r, r.status);
}

/**
 * Base of the client-facing intake link. Always the PUBLIC strategy app: Meta's
 * OAuth redirect URIs point at strategy.syntellic.ai, so Instagram can only be
 * connected there, even when this door runs locally.
 */
export function appUrl(): string {
  return process.env.STRATEGY_PUBLIC_URL || "https://strategy.syntellic.ai";
}

export async function body<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export function failed(err: unknown): NextResponse {
  console.error("[handoff:activation]", err);
  return json({ ok: false, error: err instanceof Error ? err.message : "internal error" }, 500);
}
