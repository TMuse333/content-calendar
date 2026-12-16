/**
 * STUDY FIRST (Thomas, 2026-12-16): before analyze searches its library for "who has done
 * this?", optionally have it study something new: specific posts (teardown each) and/or
 * creators (scan free → tear down their top outliers). Costs are estimated up front.
 * When the studies finish, "References" searches a library that includes them.
 */
import type { Db } from "mongodb";

export const COST_PER_TEARDOWN = { low: 0.1, high: 0.16 };

export interface StudyInput {
  urls: string[];
  handles: string[];
}

/** One item per line or space: post links → teardown; @handle or a profile link → creator. Pure. */
export function parseStudyInput(text: string): StudyInput {
  const urls: string[] = [];
  const handles: string[] = [];
  for (const raw of text.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean)) {
    const handle = raw.match(/^@([a-z0-9._]{1,30})$/i)?.[1] ?? raw.match(/^https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9._]{1,30})\/?$/i)?.[1];
    if (handle && !["p", "reel", "reels", "tv", "stories"].includes(handle.toLowerCase())) {
      if (!handles.includes(handle.toLowerCase())) handles.push(handle.toLowerCase());
    } else if (/^https?:\/\/\S+\.\S+/.test(raw)) {
      if (!urls.includes(raw)) urls.push(raw);
    }
  }
  return { urls: urls.slice(0, 20), handles: handles.slice(0, 5) };
}

export function estimate(inp: StudyInput, topN: number): { teardowns: number; low: number; high: number } {
  const teardowns = inp.urls.length + inp.handles.length * topN;
  return { teardowns, low: +(teardowns * COST_PER_TEARDOWN.low).toFixed(2), high: +(teardowns * COST_PER_TEARDOWN.high).toFixed(2) };
}

export interface StudyEntry {
  kind: "post" | "creator";
  target: string;      // url or handle
  refId: string;       // analyze analysis id or batch id
  startedAt: string;
}

const base = () => (process.env.ANALYZE_URL ? process.env.ANALYZE_URL.replace(/\/$/, "") : null);
const headers = () => ({ "content-type": "application/json", ...(process.env.ANALYZE_PASSWORD ? { authorization: `Bearer ${process.env.ANALYZE_PASSWORD}` } : {}) });

export async function startStudy(inp: StudyInput, topN: number): Promise<{ entries: StudyEntry[]; errors: string[] }> {
  const b = base();
  if (!b) return { entries: [], errors: ["ANALYZE_URL not set: studying is off"] };
  const at = new Date().toISOString();
  const entries: StudyEntry[] = [];
  const errors: string[] = [];
  for (const url of inp.urls) {
    try {
      const r = await fetch(`${b}/api/analyze`, { method: "POST", headers: headers(), body: JSON.stringify({ url }), signal: AbortSignal.timeout(20000) });
      const j = (await r.json()) as { id?: string; error?: string };
      if (j.id) entries.push({ kind: "post", target: url, refId: j.id, startedAt: at });
      else errors.push(`${url}: ${j.error ?? `HTTP ${r.status}`}`);
    } catch (e) {
      errors.push(`${url}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (inp.handles.length) {
    try {
      const r = await fetch(`${b}/api/batch`, { method: "POST", headers: headers(), body: JSON.stringify({ handles: inp.handles, topN, playbook: false }), signal: AbortSignal.timeout(20000) });
      const j = (await r.json()) as { id?: string; error?: string };
      if (j.id) inp.handles.forEach((h) => entries.push({ kind: "creator", target: `@${h}`, refId: j.id!, startedAt: at }));
      else errors.push(`creators: ${j.error ?? `HTTP ${r.status}`}`);
    } catch (e) {
      errors.push(`creators: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { entries, errors };
}

/** Live stage of each study (never throws). */
export async function studyStatus(entries: StudyEntry[]): Promise<Array<StudyEntry & { stage: string; done: boolean }>> {
  const b = base();
  const batches = new Map<string, unknown>();
  return Promise.all(
    entries.map(async (e) => {
      if (!b) return { ...e, stage: "unknown (ANALYZE_URL not set)", done: false };
      try {
        if (e.kind === "post") {
          const j = (await (await fetch(`${b}/api/analyses/${e.refId}`, { headers: headers(), cache: "no-store" })).json()) as { analysis?: { stage: string } };
          const stage = j.analysis?.stage ?? "unknown";
          return { ...e, stage, done: stage === "complete" || stage === "failed" };
        }
        if (!batches.has(e.refId)) batches.set(e.refId, await (await fetch(`${b}/api/batch/${e.refId}`, { headers: headers(), cache: "no-store" })).json());
        const batch = (batches.get(e.refId) as { batch?: { creators: { handle: string; status: string; picked?: unknown[] }[] } }).batch;
        const c = batch?.creators.find((x) => `@${x.handle}` === e.target);
        const stage = c ? `${c.status}${c.picked ? ` (${c.picked.length} picked)` : ""}` : "unknown";
        return { ...e, stage, done: c?.status === "done" || c?.status === "failed" };
      } catch {
        return { ...e, stage: "analyze unreachable", done: false };
      }
    })
  );
}

export async function getStudies(db: Db, accountId: string): Promise<StudyEntry[]> {
  const d = await db.collection("studies").findOne({ id: accountId });
  return ((d?.entries as StudyEntry[]) ?? []).slice(-30);
}
export async function addStudies(db: Db, accountId: string, entries: StudyEntry[]) {
  if (!entries.length) return;
  await db.collection("studies").updateOne({ id: accountId }, { $set: { id: accountId, accountId }, $push: { entries: { $each: entries } } } as never, { upsert: true });
}
