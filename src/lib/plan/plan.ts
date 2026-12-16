/**
 * THE PLAN — the client-facing content calendar plus the strategy behind it
 * ("here's what we're posting and why"). Activation A8–A9 for month 1, then monthly.
 *
 * Decided 2026-12-14 (Thomas): strategy drafts it, he edits and approves, the client
 * sees it on their Waterline home and approves post by post.
 *
 *  - POSTS come from the client's Notion Posts database (the month's rows), which Thomas
 *    fills for now; create-package fills them later. The plan doesn't care who filled them.
 *  - FACTS come from fields only (date, type, title, tree node, question, level, job).
 *    Job: Success metric Reach/Saves → reach; DMs/Profile visits/Link taps → convert.
 *  - WORDS (each post's "why" + the strategy summary) are drafted by Claude from those
 *    facts and the init inputs only, with sources per line; Thomas edits before sharing.
 *  - CLIENT-SAFE BY CONSTRUCTION: a plan holds only the allowlisted fields below. Drive
 *    links, Made with, beliefs, lever, device, pattern, strategy notes never enter it.
 */
import Anthropic from "@anthropic-ai/sdk";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NotionLike = any;

export type Job = "reach" | "convert" | "unset";

export interface PlanPost {
  id: string;            // Notion post page id
  date: string;          // YYYY-MM-DD
  type: string;          // Carousel | Video explainer | …
  format?: string;       // video format, client-safe label
  title: string;
  forNode?: { id: string; name: string };
  question?: string;     // "Question answered": the viewer's question
  job: Job;
  levelLabel?: string;   // what the video does, in plain words (from its entropy level)
  references?: { creator: string; url: string; outlierScore: number | null }[]; // who has done this (strong only)
  why: string;           // drafted, then edited by Thomas
  sources: string[];     // what the why line rests on
  reaction?: { value: "up" | "change"; comment?: string; at: string };
}

export interface PlanDoc {
  id: string;            // `${accountId}:${YYYY-MM}`
  accountId: string;
  month: string;         // YYYY-MM
  version: number;
  status: "draft" | "shared" | "approved";
  strategy: {
    who: string;         // who we're talking to (the tree branches, plain words)
    starting: string;    // where they're starting (baseline numbers)
    heard: string;       // what we heard (intake)
    judged: string;      // how we'll judge it (reach vs convert)
  };
  posts: PlanPost[];
  draftedAt?: string;
  editedAt?: string;
  sharedAt?: string;
  approvedAt?: string;
}

/** Exactly what the client may see. Anything not listed here never leaves strategy. */
export const CLIENT_POST_FIELDS = ["id", "date", "type", "format", "title", "forNode", "question", "job", "levelLabel", "references", "why", "reaction"] as const;

/** The entropy levels as a client reads them (no jargon). */
export const LEVEL_PLAIN: Record<string, string> = {
  L1: "Who we are", L2: "What we offer", L3: "How it works", L4: "Proof it works", L5: "What we know", L6: "Your exact situation", L7: "Who we are as people",
};
const levelCode = (notionLevel?: string) => notionLevel?.match(/^L[1-7]/)?.[0];
export function clientView(p: PlanDoc) {
  return {
    month: p.month,
    status: p.status,
    strategy: p.strategy,
    posts: p.posts.map((x) => Object.fromEntries(CLIENT_POST_FIELDS.map((k) => [k, x[k]])) as Pick<PlanPost, (typeof CLIENT_POST_FIELDS)[number]>),
    approved: p.posts.filter((x) => x.reaction?.value === "up").length,
    total: p.posts.length,
  };
}

export function jobOf(successMetric?: string): Job {
  if (!successMetric) return "unset";
  return /^(reach|saves)$/i.test(successMetric) ? "reach" : /^(dms|profile visits|link taps)$/i.test(successMetric) ? "convert" : "unset";
}

export function monthRange(month: string): { start: string; end: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("month must be YYYY-MM");
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { start: `${month}-01`, end: `${next}-01` };
}

// ── read the month's posts (fields only) ─────────────────────────────────────

const title = (p: unknown) => ((p as { title?: { plain_text?: string }[] })?.title ?? []).map((t) => t.plain_text ?? "").join("");
const text = (p: unknown) => ((p as { rich_text?: { plain_text?: string }[] })?.rich_text ?? []).map((t) => t.plain_text ?? "").join("") || undefined;
const select = (p: unknown) => (p as { select?: { name?: string } })?.select?.name || undefined;
const rel = (p: unknown) => ((p as { relation?: { id: string }[] })?.relation ?? []).map((r) => r.id);
const dateOf = (p: unknown) => (p as { date?: { start?: string } })?.date?.start;

export interface RawPost {
  id: string;
  title: string;
  date?: string;
  type?: string;
  format?: string;
  nodeId?: string;
  question?: string;
  level?: string;
  successMetric?: string;
}

export function parsePost(page: unknown): RawPost {
  const p = page as { id: string; properties: Record<string, unknown> };
  const pr = p.properties ?? {};
  return {
    id: p.id,
    title: title(pr["Post"]),
    date: dateOf(pr["Post date"])?.slice(0, 10),
    type: select(pr["Type"]),
    format: select(pr["Video format"]),
    nodeId: rel(pr["Node"])[0],
    question: text(pr["Question answered"]),
    level: select(pr["Level"]),
    successMetric: select(pr["Success metric"]),
  };
}

export async function readMonthPosts(notion: NotionLike, postsDataSourceId: string, month: string): Promise<RawPost[]> {
  const { start, end } = monthRange(month);
  let results: unknown[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion.dataSources.query({
      data_source_id: postsDataSourceId.replace("collection://", ""),
      page_size: 100,
      start_cursor: cursor,
      filter: { and: [{ property: "Post date", date: { on_or_after: start } }, { property: "Post date", date: { before: end } }] },
    });
    results = results.concat(res.results ?? []);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return results.map(parsePost).filter((p) => p.date).sort((a, b) => a.date!.localeCompare(b.date!));
}

// ── draft ─────────────────────────────────────────────────────────────────────

export interface DraftInputs {
  accountId: string;
  accountName: string;
  month: string;
  posts: RawPost[];
  tree: { id: string; name: string; level: string; parentId?: string; why?: string }[];
  baseline?: { days: number; account: { followers: number }; summary: { posts: number; medianReach: number } } | null;
  intake?: { summary?: string; situationsHeard?: { situation: string; source: string }[] } | null;
  relationship?: { speaker: string; audience: string } | null;
}

/** Strong references per Notion post id, from approved schedules (B4 → B5). Weak ones never reach the client. */
export type ReferencesByPost = Map<string, { creator: string; url: string; outlierScore: number | null; strength?: string }[]>;

/** The facts half of the plan — no model involved (pure, tested). */
export function planSkeleton(inp: DraftInputs, prev?: PlanDoc | null, refs: ReferencesByPost = new Map()): PlanDoc {
  const nodes = new Map(inp.tree.map((n) => [n.id, n]));
  const reach = inp.posts.filter((p) => jobOf(p.successMetric) === "reach").length;
  const convert = inp.posts.filter((p) => jobOf(p.successMetric) === "convert").length;
  return {
    id: `${inp.accountId}:${inp.month}`,
    accountId: inp.accountId,
    month: inp.month,
    version: (prev?.version ?? 0) + 1,
    status: "draft",
    strategy: {
      who: "",
      starting: inp.baseline
        ? `${inp.baseline.account.followers} followers · ${inp.baseline.summary.posts} posts in the last ${inp.baseline.days} days · median reach ${inp.baseline.summary.medianReach} per post`
        : "",
      heard: "",
      judged: `${reach} reach post${reach === 1 ? "" : "s"} (judged on reach, saves and follows) · ${convert} convert post${convert === 1 ? "" : "s"} (judged on DMs, profile visits and leads)`,
    },
    posts: inp.posts.map((p) => {
      const n = p.nodeId ? nodes.get(p.nodeId) : undefined;
      return {
        id: p.id,
        date: p.date!,
        type: p.type ?? "Post",
        format: p.format,
        title: p.title,
        forNode: n ? { id: n.id, name: n.name } : undefined,
        question: p.question,
        job: jobOf(p.successMetric),
        levelLabel: LEVEL_PLAIN[levelCode(p.level) ?? ""],
        references: (refs.get(p.id) ?? []).filter((r) => r.strength === "strong").slice(0, 3).map((r) => ({ creator: r.creator, url: r.url, outlierScore: r.outlierScore })),
        why: "",
        sources: [],
      };
    }),
  };
}

export const WORDS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["who", "heard", "posts"],
  properties: {
    who: { type: "string" },
    heard: { type: "string" },
    posts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "why", "sources"],
        properties: { id: { type: "string" }, why: { type: "string" }, sources: { type: "array", items: { type: "string" } } },
      },
    },
  },
} as const;

const WORDS_PROMPT = `You write the words of a client-facing content plan for a Waterline client: "here's what we're posting this month and why". The reader is the client (a business owner, not a marketer). Warm, plain, specific. No jargon (no "funnel", "entropy", "L5", "decision stage"), no hype.

The plan speaks to the client about THEIR audience (whoToWhom: speaker → audience).

You get facts only: the client's situation tree (written by their strategist), the month's planned posts with their fields, the baseline numbers, and what the intake review heard. Use ONLY these facts. Never invent results, numbers, quotes, audiences or promises.

Write:
- who: 2–3 sentences on who this month's posts speak to, built from the tree nodes the posts point at (plain words, not node labels if they're awkward).
- heard: 1–2 sentences on what we heard at the intake that shaped the month, from the intake summary. If there's no intake input, return an empty string.
- posts: for EVERY post id given, one "why" sentence (max 30 words) saying why this post is in the plan: the person it's for and the question it answers for them. A reach post's why may say it's there to bring new people in. In "sources", list the facts you used (e.g. "tree: <node name>", "question answered", "intake summary", "job: reach").

Return only JSON per the schema.`;

export interface WordsResult {
  who: string;
  heard: string;
  posts: { id: string; why: string; sources: string[] }[];
}

/** The words half: one Claude call over the facts. Injected client so tests don't call the API. */
export async function draftWords(
  skeleton: PlanDoc,
  inp: DraftInputs,
  client: Pick<Anthropic, "beta"> = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
): Promise<WordsResult> {
  const facts = {
    client: inp.accountName,
    whoToWhom: inp.relationship ? `${inp.relationship.speaker} → ${inp.relationship.audience}` : null,
    month: inp.month,
    tree: inp.tree.filter((n) => n.level !== "Structure").map((n) => ({ name: n.name, why: n.why })),
    posts: skeleton.posts.map((p) => ({ id: p.id, date: p.date, type: p.type, title: p.title, forNode: p.forNode?.name, question: p.question, job: p.job })),
    baseline: skeleton.strategy.starting || null,
    intake: inp.intake?.summary ?? null,
  };
  // Opus 5.5: effort set explicitly (default is medium); server-side refusal fallbacks opted in.
  const res = (await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    output_config: { effort: "high", format: { type: "json_schema", schema: WORDS_SCHEMA } },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: `${WORDS_PROMPT}\n\nFACTS:\n${JSON.stringify(facts, null, 2)}` }],
  } as unknown as Parameters<Anthropic["beta"]["messages"]["create"]>[0])) as unknown as Anthropic.Message;
  if (res.stop_reason === "refusal") throw new Error("The draft was refused");
  const t = res.content.find((b) => b.type === "text");
  if (!t || t.type !== "text") throw new Error("No draft output");
  return JSON.parse(t.text) as WordsResult;
}

/** Merge the words into the skeleton. Unknown ids are ignored; missing ones stay empty for Thomas. */
export function mergeWords(skeleton: PlanDoc, words: WordsResult): PlanDoc {
  const byId = new Map(words.posts.map((w) => [w.id, w]));
  return {
    ...skeleton,
    strategy: { ...skeleton.strategy, who: words.who.trim(), heard: words.heard.trim() },
    posts: skeleton.posts.map((p) => {
      const w = byId.get(p.id);
      return w ? { ...p, why: w.why.trim(), sources: w.sources } : p;
    }),
    draftedAt: new Date().toISOString(),
  };
}

// ── edits, sharing, reactions (pure state transitions) ───────────────────────

export interface PlanEdit {
  strategy?: Partial<PlanDoc["strategy"]>;
  posts?: { id: string; why: string }[];
}

export function applyEdit(p: PlanDoc, e: PlanEdit): PlanDoc {
  if (p.status !== "draft") throw new Error("Only a draft can be edited (this plan is already shared)");
  const why = new Map((e.posts ?? []).map((x) => [x.id, x.why]));
  return {
    ...p,
    strategy: { ...p.strategy, ...Object.fromEntries(Object.entries(e.strategy ?? {}).map(([k, v]) => [k, String(v ?? "").slice(0, 1200)])) },
    posts: p.posts.map((x) => (why.has(x.id) ? { ...x, why: String(why.get(x.id)).slice(0, 400) } : x)),
    editedAt: new Date().toISOString(),
  };
}

export function shareCheck(p: PlanDoc): string | null {
  if (p.status !== "draft") return "Already shared";
  if (p.posts.length === 0) return "No posts in this month yet: add them in Notion";
  const empty = p.posts.filter((x) => !x.why.trim()).length;
  if (empty) return `${empty} post${empty === 1 ? " has" : "s have"} no "why" yet`;
  if (!p.strategy.who.trim()) return "Write who we're talking to first";
  return null;
}

export function react(p: PlanDoc, postId: string, value: "up" | "change", comment: string | undefined, now = new Date()): { plan: PlanDoc; justApproved: boolean } {
  if (p.status === "draft") throw new Error("This plan isn't shared yet");
  if (!p.posts.some((x) => x.id === postId)) throw new Error("No such post in this plan");
  if (value === "change" && !comment?.trim()) throw new Error("Say what you'd change");
  const posts = p.posts.map((x) => (x.id === postId ? { ...x, reaction: { value, comment: comment?.trim().slice(0, 1000) || undefined, at: now.toISOString() } } : x));
  const allUp = posts.every((x) => x.reaction?.value === "up");
  const justApproved = allUp && p.status !== "approved";
  return { plan: { ...p, posts, ...(justApproved ? { status: "approved" as const, approvedAt: now.toISOString() } : {}) }, justApproved };
}
