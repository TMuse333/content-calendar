/**
 * Batch operations — the rules the API routes run. Each returns
 * { ok: true, data } or { ok: false, status, error } so routes stay thin.
 *
 * Approve and Send are only reachable from the page (no MCP write tool).
 */
import { randomUUID } from "crypto";
import { getPostByInstagramId } from "@/lib/mongodb/posts";
import { listItems } from "@/lib/strategy-lists/store";
import type { StrategyItem } from "@/lib/strategy-lists/types";
import { emitCycleEvent } from "./cycle";
import { applyPicks, indexLists, redraftText, type DraftLists } from "./draft";
import { buildStudioPayload, sendToStudio } from "./handoff";
import { suggestSwap, type PartScore, type SwapSuggestion } from "./suggest";
import * as store from "./store";
import {
  EDITABLE_FIELDS,
  isArchetype,
  isCtaType,
  isHookType,
  type Batch,
  type BatchVideo,
  type EditableField,
} from "./types";

export type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

const fail = (status: number, error: string): Result<never> => ({ ok: false, status, error });

async function loadLists(accountId: string): Promise<{ items: StrategyItem[]; lists: DraftLists }> {
  const items = await listItems(accountId);
  return { items, lists: indexLists(items) };
}

/** Highest part number among batches other than `exceptId`. */
function maxPart(batches: Batch[], exceptId?: string): number {
  let m = 0;
  for (const b of batches) if (b.id !== exceptId) for (const v of b.videos) m = Math.max(m, v.part);
  return m;
}

/** Parts continue from every other batch (only one batch is open at a time). */
function firstPartFor(batches: Batch[], batch: Batch): number {
  return maxPart(batches, batch.id) + 1;
}

function stringList(v: unknown): string[] | null {
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
}

export async function createBatch(accountId: string, body: unknown): Promise<Result<Batch>> {
  const b = (body ?? {}) as Record<string, unknown>;
  const questionIds = b.questionIds === undefined ? [] : stringList(b.questionIds);
  if (!questionIds) return fail(400, "questionIds must be an array of ids");
  if (b.title !== undefined && typeof b.title !== "string") return fail(400, "title must be a string");

  const [batches, { lists }] = await Promise.all([store.listBatches(accountId), loadLists(accountId)]);
  const open = batches.find((x) => x.status !== "sent" && !x.historical);
  if (open) return fail(409, `Batch ${open.number} is still ${open.status}. Finish or delete it first.`);

  const number = Math.max(0, ...batches.map((x) => x.number)) + 1;
  const firstPart = maxPart(batches) + 1;
  const videos = applyPicks([], questionIds, lists, firstPart, randomUUID);
  const title = (typeof b.title === "string" && b.title.trim()) || `Batch ${number}`;
  const batch = await store.insertBatch(accountId, { number, title, videos });
  emitCycleEvent("batch_started", accountId, batch.id, { number, videos: videos.length });
  return { ok: true, data: batch };
}

interface VideoEdit {
  id: string;
  fields: Partial<Record<EditableField, string>>;
}

function parseEdits(v: unknown, lists: DraftLists): VideoEdit[] | string {
  if (!Array.isArray(v)) return "videos must be an array of { id, ...fields }";
  const out: VideoEdit[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object" || typeof (raw as { id?: unknown }).id !== "string") return "each video edit needs an id";
    const r = raw as Record<string, unknown>;
    const fields: VideoEdit["fields"] = {};
    for (const f of EDITABLE_FIELDS) {
      if (r[f] === undefined) continue;
      const val = r[f];
      if (typeof val !== "string") return `${f} must be a string`;
      if (f === "archetype" && !isArchetype(val)) return `archetype "${val}" is not in Analyze's list`;
      if (f === "hookType" && !isHookType(val)) return `hookType "${val}" is not in Analyze's list`;
      if (f === "ctaType" && !isCtaType(val)) return `ctaType "${val}" is not in Analyze's list`;
      if ((f === "featureId" || f === "actionId") && val !== "") {
        const item = lists.byId.get(val);
        const kind = f === "featureId" ? "feature" : "action";
        if (!item || item.kind !== kind) return `${f} is not a ${kind} on this account`;
      }
      if ((f === "hook" || f === "cta") && val.length > 500) return `${f} is too long (500 max)`;
      fields[f] = val;
    }
    out.push({ id: r.id as string, fields });
  }
  return out;
}

function applyEdit(video: BatchVideo, fields: VideoEdit["fields"], lists: DraftLists): BatchVideo {
  const next: BatchVideo = { ...video };
  const edited = new Set(video.edited ?? []);
  for (const [f, val] of Object.entries(fields) as [EditableField, string][]) {
    if (f === "featureId" || f === "actionId") next[f] = val || undefined;
    else if (f === "archetype" && isArchetype(val)) next.archetype = val;
    else if (f === "hookType" && isHookType(val)) next.hookType = val;
    else if (f === "ctaType" && isCtaType(val)) next.ctaType = val;
    else if (f === "hook" || f === "cta") next[f] = val;
    edited.add(f);
  }
  next.edited = [...edited];
  // Picking another feature/action or hook/CTA type re-drafts the words Thomas hasn't typed over.
  if (["featureId", "actionId", "hookType", "ctaType"].some((f) => f in fields)) {
    Object.assign(next, redraftText(next, lists));
  }
  return next;
}

/** Edit a draft: picks (order = parts), per-video fields, title, dismiss the swap banner. */
export async function updateDraft(accountId: string, id: string, body: unknown): Promise<Result<Batch>> {
  const b = (body ?? {}) as Record<string, unknown>;
  const batch = await store.getBatch(accountId, id);
  if (!batch) return fail(404, "Batch not found");
  if (batch.status !== "draft") return fail(409, `Batch is ${batch.status}; only drafts can change`);

  const [{ lists }, batches] = await Promise.all([loadLists(accountId), store.listBatches(accountId)]);
  let videos = batch.videos;

  if (b.questionIds !== undefined) {
    const q = stringList(b.questionIds);
    if (!q) return fail(400, "questionIds must be an array of ids");
    videos = applyPicks(videos, q, lists, firstPartFor(batches, batch), randomUUID);
  }
  if (b.videos !== undefined) {
    const edits = parseEdits(b.videos, lists);
    if (typeof edits === "string") return fail(400, edits);
    for (const e of edits) {
      const i = videos.findIndex((v) => v.id === e.id);
      if (i < 0) return fail(400, `video ${e.id} is not in this batch`);
      videos = videos.map((v, j) => (j === i ? applyEdit(v, e.fields, lists) : v));
    }
  }
  if (b.title !== undefined && (typeof b.title !== "string" || !b.title.trim())) return fail(400, "title must be text");
  if (b.swapDismissed !== undefined && typeof b.swapDismissed !== "boolean") return fail(400, "swapDismissed must be true/false");

  const saved = await store.updateBatch(accountId, id, "draft", {
    videos,
    title: typeof b.title === "string" ? b.title.trim() : undefined,
    swapDismissed: b.swapDismissed as boolean | undefined,
  });
  if (!saved) return fail(409, "Batch changed status while saving; reload");
  return { ok: true, data: saved };
}

export async function approveBatch(accountId: string, id: string): Promise<Result<Batch>> {
  const batch = await store.getBatch(accountId, id);
  if (!batch) return fail(404, "Batch not found");
  if (batch.status !== "draft") return fail(409, `Batch is already ${batch.status}`);
  if (!batch.videos.length) return fail(400, "Pick at least one question before approving");
  const saved = await store.updateBatch(accountId, id, "draft", { status: "approved", approvedAt: new Date() });
  if (!saved) return fail(409, "Batch changed status; reload");
  emitCycleEvent("batch_approved", accountId, id, { number: saved.number, videos: saved.videos.length });
  return { ok: true, data: saved };
}

export async function unapproveBatch(accountId: string, id: string): Promise<Result<Batch>> {
  const batch = await store.getBatch(accountId, id);
  if (!batch) return fail(404, "Batch not found");
  if (batch.status !== "approved") return fail(409, `Batch is ${batch.status}; only an approved batch goes back to editing`);
  const saved = await store.updateBatch(accountId, id, "approved", { status: "draft", approvedAt: null });
  if (!saved) return fail(409, "Batch changed status; reload");
  return { ok: true, data: saved };
}

export async function sendBatch(accountId: string, id: string): Promise<Result<Batch>> {
  const batch = await store.getBatch(accountId, id);
  if (!batch) return fail(404, "Batch not found");
  if (batch.status !== "approved") return fail(409, batch.status === "sent" ? "Batch was already sent" : "Approve the batch first");
  const { lists } = await loadLists(accountId);
  const sentAt = new Date();
  const payload = buildStudioPayload(batch, lists.byId, sentAt.toISOString());
  const handoff = await sendToStudio(payload);
  const saved = await store.updateBatch(accountId, id, "approved", { status: "sent", sentAt, handoff });
  if (!saved) return fail(409, "Batch changed status; reload");
  emitCycleEvent("batch_sent", accountId, id, { number: saved.number, episodes: payload.episodes.length, mode: handoff.mode });
  return { ok: true, data: saved };
}

export async function deleteBatch(accountId: string, id: string): Promise<Result<{ deleted: true }>> {
  const ok = await store.deleteDraftBatch(accountId, id);
  if (!ok) return fail(409, "Only a draft batch can be deleted");
  return { ok: true, data: { deleted: true } };
}

// ─── Results → swap suggestion ─────────────────────────────────────────────
/** Latest numbers for each posted part (live from synced posts, else the stored result). */
export async function priorPartScores(accountId: string, batches: Batch[], exceptId?: string): Promise<PartScore[]> {
  const out: PartScore[] = [];
  for (const b of batches) {
    if (b.id === exceptId || b.status !== "sent") continue;
    for (const v of b.videos) {
      const r = v.results?.[v.results.length - 1];
      if (!r) continue;
      let m = r.metrics ?? {};
      let postUrl = r.postUrl;
      if (r.instagramId) {
        const post = await getPostByInstagramId(accountId, r.instagramId).catch(() => null);
        if (post?.metrics) {
          m = {
            views: post.metrics.videoViews ?? post.metrics.impressions,
            reach: post.metrics.reach,
            likes: post.metrics.likes,
            comments: post.metrics.comments,
          };
          postUrl = postUrl ?? post.permalink;
        }
      }
      if (m.views === undefined && m.reach === undefined) continue;
      out.push({
        part: v.part,
        questionId: v.questionId,
        views: m.views ?? 0,
        reach: m.reach ?? 0,
        interactions: (m.likes ?? 0) + (m.comments ?? 0),
        postUrl,
      });
    }
  }
  return out.sort((a, b) => a.part - b.part);
}

export interface BatchView {
  batch: Batch;
  suggestion: SwapSuggestion | null;
  /** all posted parts with numbers, for context on the page */
  priorParts: PartScore[];
}

export async function getBatchView(accountId: string, id: string): Promise<Result<BatchView>> {
  const batches = await store.listBatches(accountId);
  const batch = batches.find((b) => b.id === id);
  if (!batch) return fail(404, "Batch not found");
  const priorParts = await priorPartScores(accountId, batches, id);
  const suggestion =
    batch.status === "draft" && !batch.swapDismissed
      ? suggestSwap(priorParts, batch.videos.map((v) => v.questionId))
      : null;
  return { ok: true, data: { batch, suggestion, priorParts } };
}
