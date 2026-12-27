/**
 * THE RULES — Thomas's entropy-reduction rules as a check (rev 4, B3).
 *
 * Every drafted schedule runs through checkSchedule() before anyone sees it, and
 * approval is refused while any ERROR stands. Warnings (the level mix) are shown,
 * not blocking: with 8 videos a month the mix can't hit percentages exactly.
 *
 * Pure: no Notion, no Mongo, no model. Locked by __tests__/lib/schedule/rules.test.ts.
 */
import { DEFAULT_TARGET_MIX, type EntropyLevel } from "@/lib/entropy/constants";

export const LEVELS: EntropyLevel[] = ["L1", "L2", "L3", "L4", "L5", "L6", "L7"];
export type Job = "reach" | "convert";
export type Format = "Video" | "Carousel";

export interface ScheduleItem {
  key: string;            // stable within a schedule
  date: string;           // YYYY-MM-DD
  level: EntropyLevel;
  uncertainty: string;    // the audience's question this video answers
  job: Job;
  nodeId: string | null;  // a node on the client's tree
  format: Format;
  title: string;
  why: string;            // why it's in the schedule (internal; the plan words its own)
  basis: string[];        // the inputs it rests on ("tree: …", "intake", "baseline", "relationship")
  references?: Reference[];
  notionPageId?: string;  // set once approved and written to Notion Posts
}

export interface Reference {
  analysisId: string;
  creator: string;
  url: string;
  outlierScore: number | null;
  title: string;
  matched: string[];
  whyItWorks?: string;
  /** from analyze: strong = shown to clients as proof; weak = operator only */
  strength?: "strong" | "weak";
}

export interface TreeNodeLite {
  id: string;
  name: string;
  level: string;   // Structure | Situation | Sub-branch
  status?: string;
}

export interface Violation {
  severity: "error" | "warning";
  rule: string;
  key?: string;
  message: string;
}

export interface CheckInput {
  count: number;
  window: { start: string; end: string }; // inclusive YYYY-MM-DD
  tree: TreeNodeLite[];
  targetMix?: Record<EntropyLevel, number>;
}

export interface CheckResult {
  ok: boolean; // no errors
  violations: Violation[];
  mix: Record<EntropyLevel, { actual: number; expected: number }>;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Expected count per level for n videos (largest-remainder rounding, sums to n). */
export function expectedMix(n: number, target: Record<EntropyLevel, number> = DEFAULT_TARGET_MIX): Record<EntropyLevel, number> {
  const total = LEVELS.reduce((s, l) => s + target[l], 0) || 1;
  const raw = LEVELS.map((l) => ({ l, v: (target[l] / total) * n }));
  const out = Object.fromEntries(raw.map((r) => [r.l, Math.floor(r.v)])) as Record<EntropyLevel, number>;
  let left = n - LEVELS.reduce((s, l) => s + out[l], 0);
  for (const r of [...raw].sort((a, b) => b.v - Math.floor(b.v) - (a.v - Math.floor(a.v)))) {
    if (left <= 0) break;
    out[r.l]++;
    left--;
  }
  return out;
}

export function checkSchedule(items: ScheduleItem[], inp: CheckInput): CheckResult {
  const v: Violation[] = [];
  const err = (rule: string, message: string, key?: string) => v.push({ severity: "error", rule, key, message });
  const nodes = new Map(inp.tree.map((n) => [n.id, n]));

  // R1 count
  if (items.length !== inp.count) err("R1-count", `${items.length} videos drafted, ${inp.count} asked for`);

  // R2 dates: in the window, at most one per day
  const seen = new Map<string, string>();
  for (const it of items) {
    if (!YMD.test(it.date) || it.date < inp.window.start || it.date > inp.window.end) {
      err("R2-window", `“${it.title}” is dated ${it.date}, outside ${inp.window.start} → ${inp.window.end}`, it.key);
    } else if (seen.has(it.date)) {
      err("R2-one-per-day", `Two videos on ${it.date}: “${seen.get(it.date)}” and “${it.title}”`, it.key);
    } else {
      seen.set(it.date, it.title);
    }
  }

  for (const it of items) {
    // R3 complete
    const missing = [
      !LEVELS.includes(it.level) && "level",
      it.job !== "reach" && it.job !== "convert" && "job",
      !it.uncertainty?.trim() && "the question it answers",
      !it.title?.trim() && "title",
      !it.why?.trim() && "why",
    ].filter(Boolean);
    if (missing.length) err("R3-complete", `“${it.title || it.key}” is missing: ${missing.join(", ")}`, it.key);

    // R6 node exists
    const node = it.nodeId ? nodes.get(it.nodeId) : undefined;
    if (it.nodeId && !node) err("R6-node-exists", `“${it.title}” points at a node that isn't on the tree`, it.key);

    // R4 L6 → a situation on the tree
    if (it.level === "L6" && !(node && (node.level === "Situation" || node.level === "Sub-branch"))) {
      err("R4-L6-situation", `“${it.title}” is L6 (their exact situation) but doesn't point at a situation on the tree`, it.key);
    }
    // R5 convert → a tree node
    if (it.job === "convert" && !node) err("R5-convert-node", `“${it.title}” is a convert video but isn't tied to a tree node`, it.key);
    if (node?.status === "Dropped") err("R6-node-exists", `“${it.title}” points at a dropped node (${node.name})`, it.key);

    // R7 basis: facts come from inputs
    if (!it.basis?.length) err("R7-basis", `“${it.title}” doesn't say which inputs it rests on`, it.key);
  }

  // R8 mix (warnings)
  const expected = expectedMix(items.length || inp.count, inp.targetMix);
  const tol = Math.max(1, Math.round((items.length || inp.count) * 0.15));
  const mix = Object.fromEntries(LEVELS.map((l) => [l, { actual: items.filter((i) => i.level === l).length, expected: expected[l] }])) as CheckResult["mix"];
  for (const l of LEVELS) {
    const d = mix[l].actual - mix[l].expected;
    if (Math.abs(d) > tol) {
      v.push({ severity: "warning", rule: "R8-mix", message: `${l}: ${mix[l].actual} video${mix[l].actual === 1 ? "" : "s"}, the target mix suggests about ${mix[l].expected}` });
    }
  }

  return { ok: !v.some((x) => x.severity === "error"), violations: v, mix };
}
