import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { parseItemInput } from "@/lib/strategy-lists/validate";
import { nestSituations, questionFields, siteObjectFromLists } from "@/lib/strategy-lists/site-input";
import { siteObject } from "@/lib/strategy-lists/site-object";
import { checkReadKey, readSiteObject } from "@/lib/strategy-lists/site-read";
import type { LibraryItem, StrategyItem } from "@/lib/strategy-lists/types";

const KEY = "test-key-that-is-long-enough";
const links = { situationIds: [], questionIds: [], featureIds: [], actionIds: [] };
const base = { accountId: "rehearsal", createdAt: "", updatedAt: "", status: "draft" as const, order: 1, links };

const items: StrategyItem[] = [
  { ...base, id: "sell", kind: "situation", text: "Selling", level: "Branch", note: "internal" },
  { ...base, id: "winter", kind: "situation", text: "Selling in winter", level: "Situation", parentId: "sell" },
  // saved before the four fields existed
  { ...base, id: "old", kind: "question", text: "Is now a bad time?", levels: ["L5"], note: "internal", links: { ...links, situationIds: ["winter"] } },
  { ...base, id: "like", kind: "question", text: "What are they like?", levels: ["L7"], owner: true, contentIds: ["about", "draft-post"],
    alsoAsked: ["Are they nice?"], publicText: "What is Sam like?" },
  { ...base, id: "feat", kind: "feature", text: "Animations" },
];
const library: LibraryItem[] = [{ id: "about", title: "About Sam", gated: false }];

describe("question fields for the site object", () => {
  it("fills in the defaults for a question saved before they existed", () => {
    assert.deepEqual(questionFields({}), { owner: false, contentIds: [], alsoAsked: [], publicText: null });
  });

  it("keeps what is stored", () => {
    const stored = { owner: true, contentIds: ["a"], alsoAsked: ["b"], publicText: "c" };
    assert.deepEqual(questionFields(stored), stored);
  });

  it("a save from an older client carries none of them, so the store leaves them alone", () => {
    const r = parseItemInput({ text: "Q", levels: ["L1"], links: { situationIds: ["s"] } }, { requireText: false });
    assert.deepEqual(r, { ok: true, input: { text: "Q", levels: ["L1"], links: { situationIds: ["s"] } } });
  });

  it("cleans them: trims, drops blanks and repeats, and a blank public wording is none", () => {
    const r = parseItemInput(
      { owner: true, contentIds: ["a", " a ", "b", ""], alsoAsked: [" How much? ", "", "How much?"], publicText: "  " },
      { requireText: false }
    );
    assert.deepEqual(r, { ok: true, input: { owner: true, contentIds: ["a", "b"], alsoAsked: ["How much?"], publicText: null } });
  });

  it("lets each one be emptied", () => {
    const input = { owner: false, contentIds: [], alsoAsked: [], publicText: null };
    assert.deepEqual(parseItemInput(input, { requireText: false }), { ok: true, input });
  });

  it("rejects the wrong types", () => {
    const wrong = [{ owner: "yes" }, { owner: null }, { contentIds: "a" }, { contentIds: [1] }, { alsoAsked: null }, { publicText: 3 }];
    for (const body of wrong) assert.equal(parseItemInput(body, { requireText: false }).ok, false, JSON.stringify(body));
  });
});

describe("the site object from the stored lists", () => {
  it("reads situations and questions, old ones included, and only what the library holds", () => {
    const site = siteObjectFromLists(items, library);
    assert.deepEqual(site.owner.lines, [
      { questionId: "like", text: "What are they like?", publicText: "What is Sam like?", kind: "agent",
        itemIds: ["about"], gatedItemIds: [], alsoAsked: ["Are they nice?"] },
    ]);
    assert.deepEqual(site.situations.map((p) => [p.situationId, p.parentId, p.lines.map((l) => l.questionId)]), [
      ["sell", null, []],
      ["winter", "sell", ["old"]],
    ]);
    assert.deepEqual(site.situations[1]!.gaps.noContent, ["old"]);
  });

  it("nests situations, puts one with an unknown parent on top, and shows a loop once", () => {
    const { situations } = siteObject({
      situations: [
        { id: "low", text: "", parentId: "top" }, { id: "top", text: "", parentId: null }, { id: "lost", text: "", parentId: "gone" },
        { id: "a", text: "", parentId: "b" }, { id: "b", text: "", parentId: "a" }, { id: "self", text: "", parentId: "self" },
      ],
      questions: [], items: [],
    });
    type Node = ReturnType<typeof nestSituations>[number];
    const shape = (n: Node): unknown => [n.part.situationId, n.children.map(shape)];
    assert.deepEqual(nestSituations(situations).map(shape), [
      ["top", [["low", []]]], ["lost", []], ["a", [["b", []]]], ["self", []],
    ]);
  });
});

describe("the read for the chatbot app", () => {
  /** Runs one read and counts how often the data was touched. */
  async function read(authorization: string | null, key: string | undefined, found = true) {
    let reads = 0;
    const res = await readSiteObject(authorization, key, {
      account: async () => { reads++; return found ? { id: "rehearsal" } : null; },
      items: async () => { reads++; return items; },
      library: async () => { reads++; return library; },
    });
    return { ...res, reads };
  }

  it("answers 503 and reads nothing when the key isn't set, is empty or is too short", async () => {
    for (const key of [undefined, "", "short"]) {
      for (const auth of [null, "Bearer ", `Bearer ${key}`, "Bearer undefined"]) {
        const res = await read(auth, key);
        assert.equal(res.status, 503);
        assert.equal(res.reads, 0);
      }
    }
  });

  it("answers 401 and reads nothing without the right key", async () => {
    for (const auth of [null, "", "Bearer", "Bearer ", KEY, `Basic ${KEY}`, `Bearer ${KEY}x`, `Bearer ${KEY.slice(1)}`]) {
      const res = await read(auth, KEY);
      assert.equal(res.status, 401, String(auth));
      assert.equal(res.reads, 0);
    }
  });

  it("knows the right key", () => {
    assert.equal(checkReadKey(`Bearer ${KEY}`, KEY), "ok");
  });

  it("returns the site object and nothing else", async () => {
    const res = await read(`Bearer ${KEY}`, KEY);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { siteObject: siteObjectFromLists(items, library) });
    const text = JSON.stringify(res.body);
    for (const hidden of ["internal", "rehearsal", "draft", "About Sam", "Animations"]) assert.ok(!text.includes(hidden), hidden);
  });

  it("answers 404 for an account that isn't there, only after the key check", async () => {
    assert.equal((await read(`Bearer ${KEY}`, KEY, false)).status, 404);
    assert.equal((await read("Bearer nope", KEY, false)).status, 401);
  });

  it("passes a failed library read on, instead of calling every question unanswered", async () => {
    await assert.rejects(readSiteObject(`Bearer ${KEY}`, KEY, {
      account: async () => ({}), items: async () => items, library: async () => { throw new Error("Notion 502"); },
    }), /Notion 502/);
  });
});
