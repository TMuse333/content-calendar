// LOCKED (rev 4 B2): the schedule draft loop, the default count and the Notion mapping.
import { describe, it, expect } from "vitest";
import { defaultCount, draftPrompt, draftSchedule, normalize, notionProps, type Drafter, type ScheduleFacts } from "@/lib/schedule/draft";

const facts = (over: Partial<ScheduleFacts> = {}): ScheduleFacts => ({
  accountName: "Syntellic",
  relationship: { speaker: "Syntellic, a marketing agency", audience: "real estate agents" },
  window: { start: "2026-12-18", end: "2026-12-21" },
  count: 2,
  tree: [{ id: "a", name: "Views but no calls", level: "Situation" }],
  intake: { summary: "Wants fewer, better videos." },
  baselineLine: "37 followers",
  deal: { plan: "Core", videosPerMonth: 8 },
  ...over,
});
const good = [
  { date: "2026-12-19", level: "L6" as const, uncertainty: "Why no calls?", job: "convert" as const, nodeId: "a", format: "Video" as const, title: "Views aren't leads", why: "core", basis: ["tree: Views but no calls"] },
  { date: "2026-12-18", level: "L1" as const, uncertainty: "Who are you?", job: "reach" as const, nodeId: "", format: "Carousel" as const, title: "Meet Syntellic", why: "intro", basis: ["relationship"] },
];

describe("default count", () => {
  it("prorates the deal's videos/month to the window", () => {
    expect(defaultCount(8, "2026-12-18", "2026-12-27")).toBe(3); // 10 days of 8/30
    expect(defaultCount(8, "2027-01-01", "2027-01-30")).toBe(8);
    expect(defaultCount(undefined, "2026-12-18", "2026-12-27")).toBe(4);
    expect(defaultCount(30, "2026-12-18", "2026-12-19")).toBe(2); // never more than one a day
  });
});

describe("prompt", () => {
  it("speaks from the relationship and carries the rules and tree ids", () => {
    const p = draftPrompt(facts());
    expect(p).toContain("Syntellic, a marketing agency → real estate agents");
    expect(p).toContain("id a · Situation · Views but no calls");
    expect(p).toContain("Exactly 2 items");
    expect(draftPrompt(facts(), ["X broke R4"])).toContain("Fix every one:\n- X broke R4");
  });
});

describe("draft loop", () => {
  it("a clean first draft is used as is, sorted, keyed", async () => {
    let calls = 0;
    const drafter: Drafter = async () => (calls++, { items: good });
    const r = await draftSchedule(facts(), drafter);
    expect(calls).toBe(1);
    expect(r.check.ok).toBe(true);
    expect(r.items.map((i) => [i.key, i.date, i.nodeId])).toEqual([["v1", "2026-12-18", null], ["v2", "2026-12-19", "a"]]);
  });
  it("a broken draft is redrafted once with the problems spelled out", async () => {
    const prompts: string[] = [];
    const drafter: Drafter = async (p) => (prompts.push(p), { items: prompts.length === 1 ? [{ ...good[0], nodeId: "" }, good[1]] : good });
    const r = await draftSchedule(facts(), drafter);
    expect(r.attempts).toBe(2);
    expect(r.firstProblems?.join(" ")).toMatch(/L6/);
    expect(prompts[1]).toContain("PREVIOUS DRAFT BROKE THESE RULES");
    expect(r.check.ok).toBe(true);
  });
  it("still broken after the redraft → returned with its errors (approval will refuse)", async () => {
    const drafter: Drafter = async () => ({ items: [good[0]] });
    const r = await draftSchedule(facts(), drafter);
    expect(r.attempts).toBe(2);
    expect(r.check.ok).toBe(false);
  });
});

describe("Notion row", () => {
  it("maps an item onto the Client Template's Posts columns", () => {
    const [l1, l6] = normalize(good);
    expect(notionProps(l6)).toMatchObject({
      Status: { status: { name: "Idea" } },
      "Post date": { date: { start: "2026-12-19" } },
      Type: { select: { name: "Video explainer" } },
      Level: { select: { name: "L6 Situations" } },
      "Success metric": { select: { name: "DMs" } },
      Node: { relation: [{ id: "a" }] },
    });
    expect(notionProps(l1)).toMatchObject({ Type: { select: { name: "Carousel" } }, "Success metric": { select: { name: "Reach" } } });
    expect("Node" in notionProps(l1)).toBe(false);
  });
});

// ---- edits (rev 4 B2) ----
import { editItems } from "@/lib/schedule/store";
describe("your edits", () => {
  const items = normalize(good);
  it("patches only editable fields, marks the basis, keeps date order", () => {
    const e = editItems(items, "v2", { title: "New", date: "2026-12-17", notionPageId: "hack" } as never);
    expect(e[0]).toMatchObject({ key: "v2", title: "New", date: "2026-12-17" });
    expect(e[0].notionPageId).toBeUndefined();
    expect(e[0].basis).toContain("edited by Thomas");
  });
  it("removes, and refuses unknown keys", () => {
    expect(editItems(items, "v1", null).map((i) => i.key)).toEqual(["v2"]);
    expect(() => editItems(items, "zz", {})).toThrow();
  });
  it("an empty node id becomes null", () => {
    expect(editItems(items, "v2", { nodeId: "" as never })[1].nodeId).toBeNull();
  });
});

// ---- study first (Thomas 2026-12-16) ----
import { estimate, parseStudyInput } from "@/lib/schedule/study";
describe("study first", () => {
  it("sorts links into posts and creators", () => {
    const s = parseStudyInput("@GaryVee https://www.instagram.com/reel/ABC123/ https://instagram.com/chris.yournetworkrealtor/\nhttps://www.tiktok.com/@x/video/1 @garyvee nonsense");
    expect(s.handles).toEqual(["garyvee", "chris.yournetworkrealtor"]);
    expect(s.urls).toEqual(["https://www.instagram.com/reel/ABC123/", "https://www.tiktok.com/@x/video/1"]);
  });
  it("estimates the cost before anything starts", () => {
    expect(estimate({ urls: ["a", "b"], handles: ["c"] }, 3)).toEqual({ teardowns: 5, low: 0.5, high: 0.8 });
  });
});
