import { describe, it, expect } from "vitest";
import { parseItemInput } from "@/lib/strategy-lists/validate";
import { situationsToTreeNodes } from "@/lib/strategy-lists/tree";
import type { StrategyItem } from "@/lib/strategy-lists/types";

describe("strategy lists: input validation", () => {
  it("requires text on create, trims it, keeps known fields only", () => {
    expect(parseItemInput({}, { requireText: true })).toEqual({ ok: false, error: "text is required" });
    const r = parseItemInput({ text: "  Q  ", status: "draft", levels: ["L1", "L7", "L1"], junk: 1 }, { requireText: true });
    expect(r).toEqual({ ok: true, input: { text: "Q", status: "draft", levels: ["L1", "L7"] } });
  });
  it("rejects bad status, levels and links", () => {
    expect(parseItemInput({ status: "live" }, { requireText: false }).ok).toBe(false);
    expect(parseItemInput({ levels: ["L9"] }, { requireText: false }).ok).toBe(false);
    expect(parseItemInput({ links: { questionIds: [1] } }, { requireText: false }).ok).toBe(false);
  });
  it("passes link edits through per kind", () => {
    const r = parseItemInput({ links: { questionIds: ["a"], featureIds: [] } }, { requireText: false });
    expect(r).toEqual({ ok: true, input: { links: { questionIds: ["a"], featureIds: [] } } });
  });
});

describe("strategy lists: Mongo situations → tree nodes", () => {
  const links = { situationIds: [], questionIds: [], featureIds: [], actionIds: [] };
  const base = { accountId: "x", createdAt: "", updatedAt: "", links, order: 1 };
  const items: StrategyItem[] = [
    { ...base, id: "b", kind: "situation", text: "Attention", status: "draft", level: "Branch" },
    { ...base, id: "s", kind: "situation", text: "Scroll past", status: "draft", level: "Situation", parentId: "b", note: "gap" },
    { ...base, id: "q", kind: "question", text: "Q", status: "draft" },
  ];
  it("maps branches to Structure, links children, marks drafts", () => {
    const nodes = situationsToTreeNodes(items);
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toMatchObject({ id: "b", level: "Structure", status: undefined, childIds: ["s"] });
    expect(nodes[1]).toMatchObject({ id: "s", level: "Situation", status: "Untested", parentId: "b", notes: "Draft · gap" });
  });
});
