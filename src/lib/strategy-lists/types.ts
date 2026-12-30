/**
 * Strategy lists — four standalone, per-account lists that link to each other
 * many-to-many:
 *
 *   situation (tree node) ── question ── feature ── action step
 *        (any item can link to any item of another kind)
 *
 * App-owned in Mongo (db `strategy`). Thomas decided Dec 25, 2026: starting with
 * syntellic; existing Notion trees (Greg) stay on Notion until "Tree → Mongo".
 */
import type { EntropyLevel } from "@/lib/entropy/constants";

export type ListKind = "situation" | "question" | "feature" | "action";
export const LIST_KINDS: ListKind[] = ["situation", "question", "feature", "action"];

export type ItemStatus = "draft" | "active";
export const ITEM_STATUSES: ItemStatus[] = ["draft", "active"];

/** Tree depth for situations: a Branch groups Situations (Attention, Capacity…). */
export type SituationLevel = "Branch" | "Situation";

/**
 * Reserved for later: the result of each video that used this item.
 * Nothing writes this yet; Publish's 48h results will land here.
 */
export interface ItemResult {
  videoId?: string;          // Studio episode / Publish post id
  postUrl?: string;
  at: string;                // ISO date the result was measured
  window?: string;           // e.g. "48h"
  metrics?: Record<string, number>;
  note?: string;
}

export interface ListLinks {
  situationIds: string[];
  questionIds: string[];
  featureIds: string[];
  actionIds: string[];
}

/** What a question holds for the site object ("Entropy to reduce"). */
export interface QuestionFields {
  /** about the owner of the site, so it counts for every visitor */
  owner: boolean;
  /** the library items that answer it */
  contentIds: string[];
  /** other ways people word it */
  alsoAsked: string[];
  /** the wording visitors see; null = the question's own text */
  publicText: string | null;
}

/** A library item a question can point to. */
export interface LibraryItem {
  id: string;
  title: string;
  /** only given in exchange for an email */
  gated: boolean;
}

/** One item on any of the four lists, as the API returns it (links resolved). */
export interface StrategyItem extends Partial<QuestionFields> {
  id: string;
  accountId: string;
  kind: ListKind;
  code?: string;             // short reading code (Q1, F2…); optional
  text: string;              // name / question / step text
  description?: string;      // one-liner (features), or any note
  status: ItemStatus;
  note?: string;             // e.g. "gap · no video yet"
  order: number;
  /** questions only: entropy level(s), usually one (Q10 is L1 / L7). */
  levels?: EntropyLevel[];
  // owner, contentIds, alsoAsked, publicText: questions only, always filled in on read
  /** situations only */
  level?: SituationLevel;
  parentId?: string;
  results?: ItemResult[];
  links: ListLinks;
  createdAt: string;
  updatedAt: string;
}

export const LINK_FIELD: Record<ListKind, keyof ListLinks> = {
  situation: "situationIds",
  question: "questionIds",
  feature: "featureIds",
  action: "actionIds",
};

export const KIND_LABEL: Record<ListKind, string> = {
  situation: "Tree",
  question: "Questions",
  feature: "Features",
  action: "Action steps",
};

export function isListKind(v: unknown): v is ListKind {
  return typeof v === "string" && (LIST_KINDS as string[]).includes(v);
}
