import { describe, it, expect } from "vitest";
import { applyEdit, clientView, CLIENT_POST_FIELDS, jobOf, mergeWords, monthRange, parsePost, planSkeleton, react, shareCheck, WORDS_SCHEMA, type DraftInputs } from "@/lib/plan/plan";

const notionPost = (id: string, date: string, extra: Record<string, unknown> = {}) => ({
  id,
  properties: {
    Post: { title: [{ plain_text: `Post ${id}` }] },
    "Post date": { date: { start: date } },
    Type: { select: { name: "Video explainer" } },
    "Video format": { select: { name: "Talking head (agent)" } },
    Node: { relation: [{ id: "n1" }] },
    "Question answered": { rich_text: [{ plain_text: "Why no calls?" }] },
    "Success metric": { select: { name: "DMs" } },
    Level: { select: { name: "L6 Situations" } },
    // internal fields that must never reach a plan:
    "Belief before": { rich_text: [{ plain_text: "SECRET-BELIEF" }] },
    "Human nature (lever)": { select: { name: "SECRET-LEVER" } },
    "Strategy notes": { rich_text: [{ plain_text: "SECRET-NOTES" }] },
    "Drive link": { url: "https://drive.google.com/SECRET" },
    "Made with": { select: { name: "SECRET-TOOL" } },
    ...extra,
  },
});

const inputs = (posts = [notionPost("p1", "2027-01-06"), notionPost("p2", "2027-01-09", { "Success metric": { select: { name: "Reach" } } })]): DraftInputs => ({
  accountId: "syntellic",
  accountName: "Syntellic",
  month: "2027-01",
  posts: posts.map(parsePost),
  tree: [{ id: "n1", name: "Agents whose videos get views but no calls", level: "Situation" }],
  baseline: { days: 180, account: { followers: 37 }, summary: { posts: 4, medianReach: 175 } },
  intake: { summary: "They want fewer, better videos." },
});

describe("facts (no model)", () => {
  it("job comes from the success metric", () => {
    expect([jobOf("Reach"), jobOf("Saves"), jobOf("DMs"), jobOf("Profile visits"), jobOf("Link taps"), jobOf(undefined)]).toEqual(["reach", "reach", "convert", "convert", "convert", "unset"]);
  });
  it("month range", () => {
    expect(monthRange("2027-12")).toEqual({ start: "2027-12-01", end: "2028-01-01" });
    expect(() => monthRange("2027-13")).toThrow();
  });
  it("skeleton: dates, node, question, job, baseline line; nothing internal", () => {
    const s = planSkeleton(inputs());
    expect(s.posts.map((p) => [p.date, p.job, p.forNode?.name])).toEqual([
      ["2027-01-06", "convert", "Agents whose videos get views but no calls"],
      ["2027-01-09", "reach", "Agents whose videos get views but no calls"],
    ]);
    expect(s.strategy.starting).toBe("37 followers · 4 posts in the last 180 days · median reach 175 per post");
    expect(s.strategy.judged).toMatch(/^1 reach post .* 1 convert post/);
    expect(JSON.stringify(s)).not.toMatch(/SECRET/);
  });
});

describe("words + edits + sharing", () => {
  it("merge ignores unknown ids and leaves missing ones empty", () => {
    const s = planSkeleton(inputs());
    const m = mergeWords(s, { who: " Agents. ", heard: "", posts: [{ id: "p1", why: "For agents…", sources: ["tree"] }, { id: "zzz", why: "x", sources: [] }] });
    expect(m.strategy.who).toBe("Agents.");
    expect(m.posts.map((p) => p.why)).toEqual(["For agents…", ""]);
    expect(shareCheck(m)).toMatch(/1 post has no "why"/);
  });
  it("share needs posts, every why, and who", () => {
    expect(shareCheck(planSkeleton(inputs([])))).toMatch(/No posts/);
    const m = applyEdit(mergeWords(planSkeleton(inputs()), { who: "", heard: "", posts: [] }), { posts: [{ id: "p1", why: "a" }, { id: "p2", why: "b" }] });
    expect(shareCheck(m)).toMatch(/who/);
    expect(shareCheck(applyEdit(m, { strategy: { who: "Agents" } }))).toBeNull();
  });
  it("the words schema is strict", () => {
    expect(WORDS_SCHEMA.additionalProperties).toBe(false);
    expect(WORDS_SCHEMA.properties.posts.items.additionalProperties).toBe(false);
  });
});

describe("client side", () => {
  const shared = () => ({ ...applyEdit(mergeWords(planSkeleton(inputs()), { who: "Agents", heard: "", posts: [{ id: "p1", why: "a", sources: ["s"] }, { id: "p2", why: "b", sources: ["s"] }] }), {}), status: "shared" as const });
  it("the client view is the allowlist only (no sources, no internal fields)", () => {
    const v = clientView(shared());
    expect(Object.keys(v.posts[0]).sort()).toEqual([...CLIENT_POST_FIELDS].sort());
    expect(JSON.stringify(v)).not.toMatch(/SECRET|sources/);
  });
  it("reactions: change needs a comment; all 👍 approves once", () => {
    let p = shared();
    expect(() => react(p, "p1", "change", " ")).toThrow(/change/);
    expect(() => react({ ...p, status: "draft" }, "p1", "up", undefined)).toThrow(/isn't shared/);
    let r = react(p, "p1", "change", "shorter please");
    expect(r.justApproved).toBe(false);
    p = r.plan;
    r = react(p, "p1", "up", undefined);
    p = r.plan;
    r = react(p, "p2", "up", undefined);
    expect(r.justApproved).toBe(true);
    expect(r.plan.status).toBe("approved");
    expect(react(r.plan, "p2", "up", undefined).justApproved).toBe(false);
  });
});

describe("the deliverable (rev 4 B5)", () => {
  it("plain-word level + only strong references reach the plan", () => {
    const refs = new Map([["p1", [
      { creator: "strongone", url: "https://x/1", outlierScore: 18, strength: "strong" },
      { creator: "weakone", url: "https://x/2", outlierScore: 40, strength: "weak" },
    ]]]);
    const s = planSkeleton(inputs(), null, refs);
    expect(s.posts[0].levelLabel).toBe("Your exact situation");
    expect(s.posts[0].references).toEqual([{ creator: "strongone", url: "https://x/1", outlierScore: 18 }]);
    expect(s.posts[1].references).toEqual([]);
    expect(Object.keys(clientView({ ...s, status: "shared" }).posts[0])).toContain("references");
  });
});
