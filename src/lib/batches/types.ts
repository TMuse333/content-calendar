/**
 * Video batches — step 2 of Strategy-led batches.
 *
 * A batch is a set of videos Thomas picks from the strategy lists:
 *   pick questions → the app drafts one video per question (from the links)
 *   → Thomas adjusts → Approve → Send to Studio.
 *
 * Status only moves forward through the page: draft → approved → sent
 * ("Back to editing" takes approved back to draft; sent is final).
 * Stored in Mongo db `strategy`, collection `strategy_batches`.
 */

/** Format vocabulary, copied from Analyze (analyze/src/lib/types.ts). Keep in sync. */
export const ARCHETYPES = [
  "problem_solution", "this_vs_that", "common_mistakes", "results_proof",
  "story", "listicle", "tutorial", "contrarian_take", "myth_bust",
  "behind_scenes", "day_in_life", "qa", "challenge", "other",
] as const;
export const HOOK_TYPES = [
  "bold_claim", "question", "callout", "negative_warning", "result_first",
  "curiosity_gap", "pattern_interrupt", "statistic", "none",
] as const;
export const CTA_TYPES = ["comment_keyword", "follow", "save", "share", "dm", "link", "none"] as const;

export type Archetype = (typeof ARCHETYPES)[number];
export type HookType = (typeof HOOK_TYPES)[number];
export type CtaType = (typeof CTA_TYPES)[number];

export type BatchStatus = "draft" | "approved" | "sent";
export const BATCH_STATUSES: BatchStatus[] = ["draft", "approved", "sent"];

/** One measured result of a posted video. Written later (Publish's 48h pull, or a seed for older parts). */
export interface VideoResult {
  instagramId?: string;
  postUrl?: string;
  at: string;            // ISO date measured (or linked)
  window?: string;       // e.g. "48h"
  metrics?: { views?: number; reach?: number; likes?: number; comments?: number; saves?: number; shares?: number };
}

/** The fields Thomas can change on a drafted video. */
export const EDITABLE_FIELDS = [
  "featureId", "actionId", "archetype", "hookType", "ctaType", "hook", "cta",
] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];

export interface BatchVideo {
  id: string;             // stable id inside the batch
  part: number;           // series part number (batch 1 = Parts 3–5)
  order: number;          // 0-based position in the batch
  questionId: string;
  situationId?: string;
  featureId?: string;
  actionId?: string;
  archetype: Archetype;
  hookType: HookType;
  ctaType: CtaType;
  hook: string;           // exact opening words
  cta: string;
  why: string;            // why this draft (plain words)
  /** fields Thomas changed after the draft */
  edited?: EditableField[];
  results?: VideoResult[];
}

/** What "Send to Studio" handed over (the payload is stored as sent). */
export interface BatchHandoff {
  contract: string;            // "strategy.batch.v1"
  mode: "stub" | "live";
  delivered: boolean;          // true only once Studio confirms (never in stub mode)
  sentAt: string;
  payload: StudioBatchPayload;
  response?: unknown;
  error?: string;
}

export interface Batch {
  id: string;
  accountId: string;
  number: number;              // 1, 2, … per account (0 = parts made before batches existed)
  title: string;
  status: BatchStatus;
  videos: BatchVideo[];
  /** Part 1 / Part 2 style results banner was dismissed for this batch. */
  swapDismissed?: boolean;
  /** recorded after the fact (e.g. Parts 1–2), not made through this page */
  historical?: boolean;
  note?: string;
  handoff?: BatchHandoff;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
  sentAt?: string;
}

// ─── Studio handoff contract (strategy.batch.v1) ───────────────────────────
/** One episode as Studio would create it. Field names follow Studio's VideoSeries Episode where one exists. */
export interface StudioEpisodeIn {
  part: number;
  title: string;                       // the question, in the viewer's words
  answers: {
    question: string;
    level: string | null;              // L1–L7 (first level on the question)
    nodeId: string | null;             // strategy situation id
    uncertaintyId: string | null;      // strategy question id
    source: "strategy";
  }[];
  practicalQuestions: string[];        // the action step
  hook: string;                        // exact words
  talkingPoints: string[];             // left empty: Studio's own step writes notes
  mustCommunicate: string[];           // feature shown + action step + CTA
  /** NEW on Studio's Episode: */
  format: { archetype: Archetype; hookType: HookType; ctaType: CtaType };
  cta: string;
  why: string;
  strategyRefs: {
    batchId: string;
    videoId: string;
    questionId: string;
    situationId: string | null;
    featureId: string | null;
    actionId: string | null;
  };
}

export interface StudioBatchPayload {
  contract: "strategy.batch.v1";
  accountId: string;
  batch: { id: string; number: number; title: string; approvedAt: string | null; sentAt: string };
  series: { strategy: { accountId: string; campaignId: null; batchId: string } };
  episodes: StudioEpisodeIn[];
}

export function isArchetype(v: unknown): v is Archetype {
  return typeof v === "string" && (ARCHETYPES as readonly string[]).includes(v);
}
export function isHookType(v: unknown): v is HookType {
  return typeof v === "string" && (HOOK_TYPES as readonly string[]).includes(v);
}
export function isCtaType(v: unknown): v is CtaType {
  return typeof v === "string" && (CTA_TYPES as readonly string[]).includes(v);
}
