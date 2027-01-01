/**
 * Drafting rules — one video card per picked question. Deterministic: the same
 * lists always give the same draft. No LLM calls.
 *
 *   feature   = the question's first linked feature (list order)
 *   action    = the question's first linked action step; else the feature's first
 *   situation = the question's first linked situation (and its branch, for "why")
 *   format    = from the question's entropy level (table below)
 *   hook      = a starter line from the hook type + question / situation / feature
 *   cta       = a line from the CTA type, keyword from the feature's name
 *   why       = the rules above, in plain words
 *
 * Thomas adjusts any field on the page; those edits are kept over re-drafts.
 */
import type { EntropyLevel } from "@/lib/entropy/constants";
import type { StrategyItem } from "@/lib/strategy-lists/types";
import type { Archetype, BatchVideo, CtaType, HookType } from "./types";

export interface FormatRule {
  archetype: Archetype;
  hookType: HookType;
  ctaType: CtaType;
  /** plain-words reason shown in "why this draft" */
  reason: string;
}

/** Level → format. L-levels: L1 Identity … L7 Personality (System Spec §1). */
export const LEVEL_FORMAT: Record<EntropyLevel, FormatRule> = {
  L1: { archetype: "story", hookType: "curiosity_gap", ctaType: "follow", reason: "L1 Identity: tell the story, invite a follow" },
  L2: { archetype: "qa", hookType: "callout", ctaType: "dm", reason: "L2 Offer: answer it straight, call out who it's for, DM to start" },
  L3: { archetype: "tutorial", hookType: "question", ctaType: "save", reason: "L3 Process: walk through the steps, worth saving" },
  L4: { archetype: "results_proof", hookType: "result_first", ctaType: "dm", reason: "L4 Proof: lead with the result, DM for the numbers" },
  L5: { archetype: "problem_solution", hookType: "bold_claim", ctaType: "comment_keyword", reason: "L5 Expertise: name the problem, show the fix, comment a keyword" },
  L6: { archetype: "myth_bust", hookType: "callout", ctaType: "comment_keyword", reason: "L6 Situations: bust the worry for people in that spot" },
  L7: { archetype: "behind_scenes", hookType: "pattern_interrupt", ctaType: "follow", reason: "L7 Personality: behind the scenes, invite a follow" },
};

/** No level on the question yet. */
export const DEFAULT_FORMAT: FormatRule = {
  archetype: "qa",
  hookType: "question",
  ctaType: "comment_keyword",
  reason: "No entropy level yet: answer the question as asked",
};

const STOP = new Set(["your", "with", "from", "that", "this", "what", "when", "have", "they", "their", "into", "each"]);

/** CTA keyword: first word of 4+ letters in the feature (else question), uppercased. */
export function ctaKeyword(feature?: StrategyItem, question?: StrategyItem): string {
  for (const src of [feature?.text, question?.text]) {
    const words = (src ?? "").split(/[^A-Za-z]+/).filter((w) => w.length >= 4 && !STOP.has(w.toLowerCase()));
    if (words.length) return words[0].toUpperCase();
  }
  return "INFO";
}

function lowerFirst(s: string): string {
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}
function stripEnd(s: string): string {
  return s.trim().replace(/[.?!]+$/, "");
}

export function draftHook(
  hookType: HookType,
  ctx: { question: StrategyItem; situation?: StrategyItem; feature?: StrategyItem; action?: StrategyItem }
): string {
  const q = ctx.question.text.trim();
  const qBare = stripEnd(q);
  switch (hookType) {
    case "question":
      return q;
    case "bold_claim":
      return `"${qBare}?" You don't have to guess.`;
    case "callout":
      return ctx.situation ? `${stripEnd(ctx.situation.text)}? This one's for you.` : `If you've asked "${qBare}?", this is for you.`;
    case "result_first":
      return ctx.feature ? `Here's ${lowerFirst(stripEnd(ctx.feature.text))}, working on a real account.` : `Here's what happened when we answered "${qBare}?"`;
    case "curiosity_gap":
      return `${q} The answer isn't what you'd expect.`;
    case "negative_warning":
      return `Stop guessing at "${qBare}?"`;
    case "pattern_interrupt":
      return `Wait. Before you ask "${qBare}?", watch this.`;
    case "statistic":
      return `One number answers "${qBare}?"`;
    case "none":
    default:
      return q;
  }
}

export function draftCta(ctaType: CtaType, ctx: { question: StrategyItem; feature?: StrategyItem; action?: StrategyItem }): string {
  const kw = ctaKeyword(ctx.feature, ctx.question);
  switch (ctaType) {
    case "comment_keyword":
      return `Comment "${kw}" and I'll send you the first step`;
    case "dm":
      return `DM me "${kw}"`;
    case "follow":
      return "Follow for the next part";
    case "save":
      return ctx.action ? `Save this, then: ${lowerFirst(stripEnd(ctx.action.text))}` : "Save this for later";
    case "share":
      return `Share this with someone who asks "${stripEnd(ctx.question.text)}?"`;
    case "link":
      return "Tap the link in my bio";
    case "none":
    default:
      return "";
  }
}

export interface DraftLists {
  byId: Map<string, StrategyItem>;
}

export function indexLists(items: StrategyItem[]): DraftLists {
  return { byId: new Map(items.map((i) => [i.id, i])) };
}

/** First linked id of a kind, in that list's order (order, then code). */
function firstLinked(ids: string[], lists: DraftLists): StrategyItem | undefined {
  return ids
    .map((id) => lists.byId.get(id))
    .filter((x): x is StrategyItem => Boolean(x))
    .sort((a, b) => a.order - b.order || (a.code ?? "").localeCompare(b.code ?? ""))[0];
}

function ref(i: StrategyItem | undefined): string {
  if (!i) return "";
  return i.code ? `${i.code} (${i.text})` : i.text;
}

export type DraftedVideo = Omit<BatchVideo, "id" | "part" | "order" | "edited" | "results">;

/** Draft one video for a question. Pure. */
export function draftVideo(question: StrategyItem, lists: DraftLists): DraftedVideo {
  const situation = firstLinked(question.links.situationIds, lists);
  const branch = situation?.parentId ? lists.byId.get(situation.parentId) : undefined;
  const feature = firstLinked(question.links.featureIds, lists);
  let action = firstLinked(question.links.actionIds, lists);
  let actionFromFeature = false;
  if (!action && feature) {
    action = firstLinked(feature.links.actionIds, lists);
    actionFromFeature = Boolean(action);
  }
  const level = question.levels?.[0];
  const rule = level ? LEVEL_FORMAT[level] : DEFAULT_FORMAT;
  const ctx = { question, situation, feature, action };

  const why: string[] = [rule.reason + "."];
  if (feature) why.push(`Shows ${ref(feature)}, the question's first linked feature.`);
  else why.push("No feature linked yet (gap): pick one or link it on the lists.");
  if (action) why.push(`Viewer's step: ${ref(action)}${actionFromFeature ? ", via the feature" : ""}.`);
  else why.push("No action step linked yet.");
  if (situation) why.push(`From ${situation.code ?? "the tree"}${branch ? ` in ${branch.text}` : ""}.`);

  return {
    questionId: question.id,
    situationId: situation?.id,
    featureId: feature?.id,
    actionId: action?.id,
    archetype: rule.archetype,
    hookType: rule.hookType,
    ctaType: rule.ctaType,
    hook: draftHook(rule.hookType, ctx),
    cta: draftCta(rule.ctaType, ctx),
    why: why.join(" "),
  };
}

/**
 * Rebuild a batch's video list for a new pick order. Videos already in the
 * batch keep their edits; new questions get a fresh draft. Parts run from
 * `firstPart` in pick order.
 */
export function applyPicks(
  current: BatchVideo[],
  questionIds: string[],
  lists: DraftLists,
  firstPart: number,
  newId: () => string
): BatchVideo[] {
  const byQ = new Map(current.map((v) => [v.questionId, v]));
  const out: BatchVideo[] = [];
  for (const qid of [...new Set(questionIds)]) {
    const q = lists.byId.get(qid);
    if (!q || q.kind !== "question") continue;
    const existing = byQ.get(qid);
    const base: BatchVideo = existing ?? { id: newId(), part: 0, order: 0, ...draftVideo(q, lists) };
    out.push({ ...base, order: out.length, part: firstPart + out.length });
  }
  return out;
}

/**
 * Re-draft a video after Thomas changes the feature or action: fields he has
 * not edited follow the new pick (hook/cta text that mention the feature).
 */
export function redraftText(video: BatchVideo, lists: DraftLists): Pick<BatchVideo, "hook" | "cta"> {
  const question = lists.byId.get(video.questionId);
  if (!question) return { hook: video.hook, cta: video.cta };
  const ctx = {
    question,
    situation: video.situationId ? lists.byId.get(video.situationId) : undefined,
    feature: video.featureId ? lists.byId.get(video.featureId) : undefined,
    action: video.actionId ? lists.byId.get(video.actionId) : undefined,
  };
  const edited = new Set(video.edited ?? []);
  return {
    hook: edited.has("hook") ? video.hook : draftHook(video.hookType, ctx),
    cta: edited.has("cta") ? video.cta : draftCta(video.ctaType, ctx),
  };
}
