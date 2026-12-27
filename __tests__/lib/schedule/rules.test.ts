// LOCKED (rev 4 B3): Thomas's entropy-reduction rules. Change the rules doc first, then these.
import { describe, it, expect } from "vitest";
import { checkSchedule, expectedMix, type ScheduleItem } from "@/lib/schedule/rules";

const tree = [
  { id: "s", name: "Agents", level: "Structure" },
  { id: "a", name: "Views but no calls", level: "Situation", status: "Untested" },
  { id: "b", name: "No past-client stories", level: "Sub-branch" },
  { id: "x", name: "Old idea", level: "Situation", status: "Dropped" },
];
const item = (over: Partial<ScheduleItem> = {}): ScheduleItem => ({
  key: over.key ?? "k1", date: "2026-12-20", level: "L5", uncertainty: "Why do my videos get views but no calls?", job: "reach",
  nodeId: null, format: "Video", title: "Views aren't leads", why: "Opens the core problem", basis: ["intake"], ...over,
});
const base = { count: 1, window: { start: "2026-12-18", end: "2026-12-27" }, tree };
const rules = (items: ScheduleItem[], over = {}) => checkSchedule(items, { ...base, ...over }).violations.filter((v) => v.severity === "error").map((v) => v.rule);

describe("rules (errors block approval)", () => {
  it("a clean item passes", () => {
    expect(checkSchedule([item()], base).ok).toBe(true);
  });
  it("R1 count", () => {
    expect(rules([item()], { count: 2 })).toContain("R1-count");
  });
  it("R2 window and one per day", () => {
    expect(rules([item({ date: "2026-12-30" })])).toContain("R2-window");
    expect(rules([item({ date: "Dec 20" })])).toContain("R2-window");
    expect(rules([item(), item({ key: "k2" })], { count: 2 })).toContain("R2-one-per-day");
  });
  it("R3 complete", () => {
    expect(rules([item({ uncertainty: " " })])).toContain("R3-complete");
    expect(rules([item({ level: "L9" as never })])).toContain("R3-complete");
  });
  it("R4 every L6 points at a situation", () => {
    expect(rules([item({ level: "L6" })])).toContain("R4-L6-situation");
    expect(rules([item({ level: "L6", nodeId: "s" })])).toContain("R4-L6-situation"); // a Structure node isn't a situation
    expect(rules([item({ level: "L6", nodeId: "a" })])).toEqual([]);
    expect(rules([item({ level: "L6", nodeId: "b" })])).toEqual([]);
  });
  it("R5 every convert points at a tree node", () => {
    expect(rules([item({ job: "convert" })])).toContain("R5-convert-node");
    expect(rules([item({ job: "convert", nodeId: "a" })])).toEqual([]);
  });
  it("R6 nodes exist and aren't dropped", () => {
    expect(rules([item({ nodeId: "nope" })])).toContain("R6-node-exists");
    expect(rules([item({ nodeId: "x" })])).toContain("R6-node-exists");
  });
  it("R7 every item names its basis", () => {
    expect(rules([item({ basis: [] })])).toContain("R7-basis");
  });
});

describe("mix (warnings only)", () => {
  it("expected mix sums to n and follows the default target", () => {
    const e = expectedMix(8);
    expect(Object.values(e).reduce((s, n) => s + n, 0)).toBe(8);
    expect(e.L5).toBe(2); // 25% of 8
    expect(Object.values(expectedMix(20)).reduce((s, n) => s + n, 0)).toBe(20);
  });
  it("a lopsided month warns but still passes", () => {
    const items = Array.from({ length: 8 }, (_, i) => item({ key: `k${i}`, date: `2026-12-${18 + i}`, level: "L1" }));
    const r = checkSchedule(items, { ...base, count: 8 });
    expect(r.ok).toBe(true);
    expect(r.violations.some((v) => v.rule === "R8-mix" && v.message.startsWith("L1: 8"))).toBe(true);
  });
});
