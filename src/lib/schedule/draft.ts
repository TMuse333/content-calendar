/**
 * THE SCHEDULE — create-package v1 (rev 4 B2; go from Thomas 2026-12-16).
 *
 * Strategy drafts the window's videos from facts only: the relationship (who → whom),
 * the tree Thomas wrote, the intake review, the baseline and the deal's video count.
 * Every draft runs through the rules (rules.ts); if it breaks one, it is redrafted ONCE
 * with the broken rules spelled out. What's left is shown to Thomas with its flags;
 * approval is refused while an error stands.
 *
 * The model is injected (Drafter) so the loop is tested without calling Claude.
 */
import Anthropic from "@anthropic-ai/sdk";
import { ENTROPY_LEVELS, DEFAULT_TARGET_MIX } from "@/lib/entropy/constants";
import { checkSchedule, expectedMix, LEVELS, type CheckResult, type ScheduleItem, type TreeNodeLite } from "./rules";

export interface ScheduleFacts {
  accountName: string;
  relationship: { speaker: string; audience: string };
  window: { start: string; end: string };
  count: number;
  tree: (TreeNodeLite & { parentId?: string; why?: string })[];
  intake?: { summary?: string; situationsHeard?: { situation: string; source: string }[]; gaps?: string[] } | null;
  baselineLine?: string | null;
  deal?: { plan: string; videosPerMonth: number } | null;
}

/** Default count: the deal's videos/month prorated to the window (inclusive days), at least 1. */
export function defaultCount(videosPerMonth: number | undefined, start: string, end: string): number {
  const days = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86_400_000) + 1;
  if (!videosPerMonth || days < 1) return Math.max(1, Math.min(days, 4));
  return Math.max(1, Math.min(days, Math.round((videosPerMonth * days) / 30)));
}

export const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["date", "level", "uncertainty", "job", "nodeId", "format", "title", "why", "basis"],
        properties: {
          date: { type: "string" },
          level: { type: "string", enum: LEVELS },
          uncertainty: { type: "string" },
          job: { type: "string", enum: ["reach", "convert"] },
          nodeId: { type: "string" },
          format: { type: "string", enum: ["Video", "Carousel"] },
          title: { type: "string" },
          why: { type: "string" },
          basis: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
} as const;

export function draftPrompt(f: ScheduleFacts, problems?: string[]): string {
  const mix = expectedMix(f.count, DEFAULT_TARGET_MIX);
  const levels = LEVELS.map((l) => `- ${l} ${ENTROPY_LEVELS[l].name}: the audience asks "${ENTROPY_LEVELS[l].question}"`).join("\n");
  const nodes = f.tree
    .filter((n) => n.status !== "Dropped")
    .map((n) => `- id ${n.id} · ${n.level} · ${n.name}${n.why ? ` (why: ${n.why.slice(0, 160)})` : ""}`)
    .join("\n");
  return `You plan a short-form content schedule for ${f.accountName} using the entropy-reduction method: every post reduces ONE uncertainty a member of the audience has, and the levels move from "who is this?" to "they understand my exact situation".

WHO SPEAKS TO WHOM: ${f.relationship.speaker} → ${f.relationship.audience}. Every uncertainty is a question THE AUDIENCE (${f.relationship.audience}) would ask.

THE LEVELS:
${levels}

THE TREE (written by the strategist; use these ids exactly):
${nodes || "(empty)"}

RULES (a draft that breaks any of these is rejected):
1. Exactly ${f.count} items.
2. Dates are YYYY-MM-DD between ${f.window.start} and ${f.window.end} inclusive, at most one item per day.
3. Every item has a level, a job, the audience's question (uncertainty), a short working title and a one-sentence why.
4. Every L6 item points at a Situation or Sub-branch node id from the tree.
5. Every "convert" item points at a node id from the tree. "reach" items may use nodeId "".
6. Never invent a node id; use "" when no node fits.
7. "basis" lists which inputs the item rests on, e.g. "tree: <node name>", "intake", "baseline", "relationship", "deal". Use only facts present below; never invent results, numbers, quotes or clients.
Aim for this level mix (counts): ${LEVELS.map((l) => `${l} ${mix[l]}`).join(" · ")}. Put reach items (L1, L2, L7 mostly) early and convert items (L5, L6) after them.

INPUTS:
- Deal: ${f.deal ? `${f.deal.plan}, ${f.deal.videosPerMonth} videos a month` : "unknown"}
- Baseline: ${f.baselineLine || "none"}
- Intake summary: ${f.intake?.summary || "none"}
- Situations heard at intake (notes): ${(f.intake?.situationsHeard ?? []).map((s) => s.situation).join("; ") || "none"}
- Gaps the intake review found: ${(f.intake?.gaps ?? []).join("; ") || "none"}
${problems?.length ? `\nYOUR PREVIOUS DRAFT BROKE THESE RULES. Fix every one:\n${problems.map((p) => `- ${p}`).join("\n")}\n` : ""}
Return only JSON per the schema.`;
}

export type Drafter = (prompt: string) => Promise<{ items: Omit<ScheduleItem, "key">[] }>;

/** Claude Opus 5.5: effort high, structured output, server-side refusal fallbacks. */
export function claudeDrafter(client: Pick<Anthropic, "beta"> = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })): Drafter {
  return async (prompt) => {
    const res = (await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      output_config: { effort: "high", format: { type: "json_schema", schema: DRAFT_SCHEMA } },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: prompt }],
    } as unknown as Parameters<Anthropic["beta"]["messages"]["create"]>[0])) as unknown as Anthropic.Message;
    if (res.stop_reason === "refusal") throw new Error("The draft was refused");
    const t = res.content.find((b) => b.type === "text");
    if (!t || t.type !== "text") throw new Error("No draft output");
    return JSON.parse(t.text);
  };
}

export function normalize(raw: Omit<ScheduleItem, "key">[]): ScheduleItem[] {
  return raw
    .map((r, i) => ({
      key: `v${i + 1}`,
      date: String(r.date ?? "").slice(0, 10),
      level: r.level,
      uncertainty: String(r.uncertainty ?? "").trim(),
      job: r.job,
      nodeId: r.nodeId ? String(r.nodeId) : null,
      format: r.format === "Carousel" ? "Carousel" : "Video",
      title: String(r.title ?? "").trim(),
      why: String(r.why ?? "").trim(),
      basis: Array.isArray(r.basis) ? r.basis.map(String).filter(Boolean) : [],
    }) as ScheduleItem)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((it, i) => ({ ...it, key: `v${i + 1}` }));
}

export interface DraftOutcome {
  items: ScheduleItem[];
  check: CheckResult;
  attempts: number; // 1, or 2 when the first draft broke a rule
  firstProblems?: string[];
}

export async function draftSchedule(f: ScheduleFacts, drafter: Drafter): Promise<DraftOutcome> {
  const checkIn = { count: f.count, window: f.window, tree: f.tree };
  let items = normalize((await drafter(draftPrompt(f))).items ?? []);
  let check = checkSchedule(items, checkIn);
  if (check.ok) return { items, check, attempts: 1 };
  const firstProblems = check.violations.filter((v) => v.severity === "error").map((v) => v.message);
  items = normalize((await drafter(draftPrompt(f, firstProblems))).items ?? []);
  check = checkSchedule(items, checkIn);
  return { items, check, attempts: 2, firstProblems };
}

// ── Notion: an approved item becomes a Posts row ─────────────────────────────

export const NOTION_LEVEL: Record<string, string> = {
  L1: "L1 Identity", L2: "L2 Offer", L3: "L3 Process", L4: "L4 Proof", L5: "L5 Expertise", L6: "L6 Situations", L7: "L7 Personality",
};

/** Posts properties for one approved item (pure; the Client Template's Posts schema). */
export function notionProps(it: ScheduleItem) {
  const notes = `${it.why}${it.basis.length ? ` · basis: ${it.basis.join(", ")}` : ""}`.slice(0, 1900);
  return {
    Post: { title: [{ text: { content: it.title.slice(0, 200) } }] },
    Status: { status: { name: "Idea" } },
    "Post date": { date: { start: it.date } },
    Type: { select: { name: it.format === "Carousel" ? "Carousel" : "Video explainer" } },
    Level: { select: { name: NOTION_LEVEL[it.level] } },
    "Question answered": { rich_text: [{ text: { content: it.uncertainty.slice(0, 1900) } }] },
    "Success metric": { select: { name: it.job === "reach" ? "Reach" : "DMs" } },
    "Strategy notes": { rich_text: [{ text: { content: notes } }] },
    ...(it.nodeId ? { Node: { relation: [{ id: it.nodeId }] } } : {}),
  };
}
