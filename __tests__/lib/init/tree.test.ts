import { describe, it, expect } from "vitest";
import { addNode, copyPlan, markTreeReady, outline, relationshipLine, templateSources, validateNode, validateRelationship, type TemplateNode, type TemplateSource } from "@/lib/init/tree";
import type { TreeNode } from "@/lib/notion/tree";

const node = (over: Partial<TreeNode>): TreeNode => ({ id: "n", name: "x", level: "Situation", childIds: [], storyIds: [], postIds: [], callIds: [], askIds: [], changeIds: [], ...over });
const SEED: TemplateSource = { key: "seed", label: "Seed", relationship: "agent → buyers", isSeed: true, dataSourceId: "ds" };
const EX: TemplateSource = { key: "ex1", label: "Example", relationship: "", isSeed: false, dataSourceId: "ds2" };

describe("templates", () => {
  it("always offers the Seed Tree, plus examples from env", () => {
    expect(templateSources("").map((s) => s.key)).toEqual(["seed"]);
    const s = templateSources("Greg's tree [agent → buyers]:collection://abc, def");
    expect(s[0].relationship).toBe("agent → home buyers & sellers");
    expect(s.slice(1)).toMatchObject([{ label: "Greg's tree", relationship: "agent → buyers", dataSourceId: "abc", isSeed: false }, { label: "Example 2", relationship: "", dataSourceId: "def" }]);
  });
  it("outline puts parents before children with depth", () => {
    const o = outline([{ id: "c", name: "child", parentId: "p" }, { id: "p", name: "parent" }, { id: "z", name: "orphan", parentId: "gone" }]);
    expect(o.map((n) => [n.name, n.depth])).toEqual([["orphan", 0], ["parent", 0], ["child", 1]]);
  });
});

describe("writing the tree (operator only, nothing generated)", () => {
  const tree = [node({ id: "a", name: "Sellers", level: "Structure" }), node({ id: "b", name: "Moving from away", parentId: "a", fromSeedId: "s1" })];
  it("validates name, level, parent, duplicates", () => {
    expect(validateNode({ name: " ", level: "Situation" }, tree)).toMatch(/name/);
    expect(validateNode({ name: "x", level: "Idea" }, tree)).toMatch(/Level/);
    expect(validateNode({ name: "x", level: "Situation", parentId: "nope" }, tree)).toMatch(/parent/);
    expect(validateNode({ name: "moving FROM away", level: "Situation", parentId: "a" }, tree)).toMatch(/already exists/);
    expect(validateNode({ name: "New one", level: "Situation", parentId: "a" }, tree)).toBeNull();
  });
  it("creates one Untested row with only the fields given", async () => {
    const calls: Record<string, unknown>[] = [];
    const notion = { pages: { create: async (p: Record<string, unknown>) => (calls.push(p), { id: "new" }) } };
    expect(await addNode(notion, "collection://tree", { name: "New one", level: "Situation", parentId: "a", why: "heard on the call" }, tree)).toEqual({ ok: true, id: "new" });
    expect(calls[0]).toMatchObject({ parent: { data_source_id: "tree" }, properties: { Status: { select: { name: "Untested" } }, Parent: { relation: [{ id: "a" }] } } });
    expect((calls[0].properties as Record<string, unknown>)["From seed"]).toBeUndefined();
    expect(await addNode(notion, "t", { name: "", level: "Situation" }, tree)).toMatchObject({ ok: false });
    expect(calls.length).toBe(1);
  });
  it("copy from the Seed Tree sets From seed and finds the parent already copied", () => {
    const template: TemplateNode[] = [{ id: "s0", name: "Sellers", level: "Structure" }, { id: "s1", name: "Moving from away", level: "Situation", parentId: "s0" }, { id: "s2", name: "Downsizing", level: "Situation", parentId: "s1" }];
    const t = [node({ id: "b", name: "Moving from away", fromSeedId: "s1" })];
    expect(copyPlan(template[2], SEED, template, t)).toEqual({ name: "Downsizing", level: "Situation", parentId: "b", notes: undefined, fromSeedId: "s2" });
    expect(copyPlan(template[2], EX, template, t).fromSeedId).toBeUndefined();
  });
});

describe("Tree ready", () => {
  function cols(account: Record<string, unknown> | null) {
    const writes: string[] = [];
    let acc = account;
    return {
      writes,
      accounts: { findOne: async () => acc, updateOne: async (_f: unknown, u: Record<string, Record<string, unknown>>) => { writes.push("account"); acc = { ...acc, activation: { ...(acc?.activation as object), initializedAt: u.$set["activation.initializedAt"] } }; } },
      briefs: { findOne: async () => null, updateOne: async () => { writes.push("brief"); } },
    };
  }
  it("refuses an empty tree (or one with only dropped situations)", async () => {
    const c = cols({ id: "syntellic", activation: {} });
    expect(await markTreeReady(c.accounts, c.briefs, "syntellic", [node({ status: "Dropped" })], undefined)).toMatchObject({ ok: false });
    expect(c.writes).toEqual([]);
  });
  it("saves the brief once; second time says already ready", async () => {
    const c = cols({ id: "syntellic", activation: { baselineId: "bl", reviewId: "intake_syntellic" } });
    const tree = [node({ id: "a", level: "Structure" }), node({ id: "b", name: "s1" }), node({ id: "c", name: "s2", status: "Testing" })];
    expect(await markTreeReady(c.accounts, c.briefs, "syntellic", tree, "call1")).toEqual({ ok: true, action: "ready", situations: 2 });
    expect(await markTreeReady(c.accounts, c.briefs, "syntellic", tree, "call1")).toMatchObject({ ok: true, action: "already_ready" });
    expect(c.writes).toEqual(["brief", "account"]);
  });
});

describe("relationship (rev 4 B1)", () => {
  it("needs both sides", () => {
    expect(validateRelationship({ speaker: "Syntellic", audience: " " })).toMatch(/whom/);
    expect(validateRelationship(null)).toMatch(/whom/);
    expect(validateRelationship({ speaker: "Syntellic, a marketing agency", audience: "real estate agents" })).toBeNull();
    expect(relationshipLine({ speaker: " Syntellic ", audience: "agents" })).toBe("Syntellic → agents");
  });
});
