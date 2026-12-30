import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { siteObject } from "@/lib/strategy-lists/site-object";
import type { Level, QuestionRef, SitePart, SituationRef } from "@/lib/strategy-lists/site-object";

// ── builders ──
function sit(id: string, parentId: string | null = null, text = `Situation ${id}`): SituationRef {
  return { id, text, parentId };
}
function q(id: string, over: Partial<QuestionRef> = {}): QuestionRef {
  return { id, text: `Question ${id}?`, levels: ["L2"], owner: false, situationIds: [], contentIds: [],
    alsoAsked: [], publicText: null, ...over };
}
const free = (id: string) => ({ id, gated: false });
const gated = (id: string) => ({ id, gated: true });
const ids = (part: SitePart) => part.lines.map((l) => l.questionId);

/** The part for one situation. */
function partOf(situations: SitePart[], id: string): SitePart {
  const found = situations.find((p) => p.situationId === id);
  if (!found) throw new Error(`no part for ${id}`);
  return found;
}
/** The kind one question gets from its levels. */
function kindOf(levels: Level[]): string {
  const site = siteObject({ situations: [], questions: [q("a", { owner: true, levels })], items: [] });
  assert.equal(site.owner.lines.length, 1);
  return site.owner.lines[0]!.kind;
}

describe("siteObject", () => {
  it("57 · the owner part is always there, titled \"About the owner\" and tied to no situation", () => {
    const { owner, situations } = siteObject({ situations: [], questions: [], items: [] });
    assert.equal(owner.title, "About the owner");
    assert.equal(owner.situationId, null);
    assert.equal(owner.parentId, null);
    assert.deepEqual(owner.lines, []);
    assert.deepEqual(situations, []);
  });

  it("57 · the owner part holds the questions marked as being about the owner, and no others", () => {
    const { owner } = siteObject({
      situations: [sit("sell")],
      questions: [q("a", { owner: true }), q("b", { situationIds: ["sell"] }), q("c", { owner: true })],
      items: [],
    });
    assert.deepEqual(ids(owner), ["a", "c"]);
  });

  it("57 · there is one part per situation, in the order given, titled with the situation's text and keeping its parent", () => {
    const { situations } = siteObject({
      situations: [sit("winter", "sell", "Selling in winter"), sit("buy", null, "Buying"), sit("sell", null, "Selling")], questions: [], items: [],
    });
    assert.deepEqual(situations.map((p) => [p.situationId, p.title, p.parentId]),
      [["winter", "Selling in winter", "sell"], ["buy", "Buying", null], ["sell", "Selling", null]]);
  });

  it("57 · a situation holds only its own questions, not its parent's or its child's", () => {
    const { situations } = siteObject({
      situations: [sit("sell"), sit("winter", "sell")],
      questions: [q("a", { situationIds: ["sell"] }), q("b", { situationIds: ["winter"] })],
      items: [],
    });
    assert.deepEqual(ids(partOf(situations, "sell")), ["a"]);
    assert.deepEqual(ids(partOf(situations, "winter")), ["b"]);
  });

  it("57 · a question linked to two situations is in both", () => {
    const { situations } = siteObject({
      situations: [sit("sell"), sit("buy")], questions: [q("a", { situationIds: ["sell", "buy"] })], items: [],
    });
    assert.deepEqual(ids(partOf(situations, "sell")), ["a"]);
    assert.deepEqual(ids(partOf(situations, "buy")), ["a"]);
  });

  it("57 · a question about the owner sits only in the owner part, even when it is also linked to a situation", () => {
    const { owner, situations } = siteObject({
      situations: [sit("sell")], questions: [q("a", { owner: true, situationIds: ["sell"] })], items: [],
    });
    assert.deepEqual(ids(owner), ["a"]);
    assert.deepEqual(ids(partOf(situations, "sell")), []);
  });

  it("57 · a question that is neither about the owner nor linked to a situation is in no part", () => {
    const { owner, situations } = siteObject({ situations: [sit("sell")], questions: [q("a")], items: [] });
    assert.deepEqual(ids(owner), []);
    assert.deepEqual(ids(partOf(situations, "sell")), []);
  });

  it("57 · a situation with no questions still gets its part, with no lines", () => {
    const { situations } = siteObject({
      situations: [sit("sell"), sit("empty")], questions: [q("a", { situationIds: ["sell"] })], items: [],
    });
    assert.equal(situations.length, 2);
    assert.deepEqual(partOf(situations, "empty").lines, []);
  });

  it("58 · a question at level 1 or level 7 is an \"agent\" question", () => {
    assert.equal(kindOf(["L1"]), "agent");
    assert.equal(kindOf(["L7"]), "agent");
  });

  it("58 · level 1 or 7 wins over every other level, wherever it stands in the list", () => {
    assert.equal(kindOf(["L4", "L1"]), "agent");
    assert.equal(kindOf(["L2", "L4", "L7"]), "agent");
    assert.equal(kindOf(["L7", "L3"]), "agent");
  });

  it("58 · a question at level 4 without 1 or 7 is a \"proof\" question", () => {
    assert.equal(kindOf(["L4"]), "proof");
    assert.equal(kindOf(["L2", "L4"]), "proof");
    assert.equal(kindOf(["L4", "L6"]), "proof");
  });

  it("58 · levels 2, 3, 5 and 6 are \"facts\", and so is a question with no level", () => {
    for (const level of ["L2", "L3", "L5", "L6"] as Level[]) assert.equal(kindOf([level]), "facts", level);
    assert.equal(kindOf(["L2", "L3", "L5", "L6"]), "facts");
    assert.equal(kindOf([]), "facts");
  });

  it("59 · lines go facts, then proof, then agent, and inside a kind keep the order of the questions", () => {
    const list: [string, Level[]][] = [
      ["agent1", ["L7"]], ["proof1", ["L4"]], ["facts1", ["L5"]],
      ["agent2", ["L1"]], ["facts2", ["L2"]], ["proof2", ["L4"]],
    ];
    const expected = ["facts1", "facts2", "proof1", "proof2", "agent1", "agent2"];
    const inSituation = siteObject({
      situations: [sit("sell")], questions: list.map(([id, levels]) => q(id, { levels, situationIds: ["sell"] })), items: [],
    });
    assert.deepEqual(ids(partOf(inSituation.situations, "sell")), expected);
    const aboutOwner = siteObject({
      situations: [], questions: list.map(([id, levels]) => q(id, { levels, owner: true })), items: [],
    });
    assert.deepEqual(ids(aboutOwner.owner), expected);
  });

  it("60 · free and behind-the-email content are kept apart, in the question's own order, and content that isn't in the library is left out", () => {
    const { owner } = siteObject({
      situations: [],
      questions: [q("a", { owner: true, contentIds: ["post2", "guide2", "gone", "post1", "guide1"] })],
      items: [free("post1"), gated("guide1"), free("post2"), gated("guide2"), free("unlinked")],
    });
    assert.deepEqual(owner.lines[0]!.itemIds, ["post2", "post1"]);
    assert.deepEqual(owner.lines[0]!.gatedItemIds, ["guide2", "guide1"]);
  });

  it("60 · visitors see the question's own public wording when it has one", () => {
    const { owner } = siteObject({
      situations: [], questions: [q("a", { owner: true, text: "Proof for sellers?", publicText: "Has Sam helped someone like me?" })], items: [],
    });
    assert.equal(owner.lines[0]!.publicText, "Has Sam helped someone like me?");
    assert.equal(owner.lines[0]!.text, "Proof for sellers?");
  });

  it("60 · with no public wording, or a blank one, visitors see the question's text", () => {
    for (const publicText of [null, "", "   "]) {
      const { owner } = siteObject({
        situations: [], questions: [q("a", { owner: true, text: "Proof for sellers?", publicText })], items: [],
      });
      assert.equal(owner.lines[0]!.publicText, "Proof for sellers?", JSON.stringify(publicText));
    }
  });

  it("61 · a question with no content at all is listed as having none, also when its only content isn't in the library", () => {
    const { owner, situations } = siteObject({
      situations: [sit("sell")],
      questions: [
        q("none", { owner: true }), q("gone", { owner: true, contentIds: ["deleted"] }), q("ok", { owner: true, contentIds: ["post1"] }),
        q("email", { situationIds: ["sell"], contentIds: ["guide1"] }), q("none2", { situationIds: ["sell"] }),
      ],
      items: [free("post1"), gated("guide1")],
    });
    assert.deepEqual([...owner.gaps.noContent].sort(), ["gone", "none"]);
    assert.deepEqual(partOf(situations, "sell").gaps.noContent, ["none2"]);
  });

  it("61 · a question answered only behind the email is listed as such; one with a free answer too isn't", () => {
    const { owner } = siteObject({
      situations: [],
      questions: [
        q("only", { owner: true, contentIds: ["guide1"] }), q("both", { owner: true, contentIds: ["guide1", "post1"] }),
        q("none", { owner: true }),
      ],
      items: [free("post1"), gated("guide1")],
    });
    assert.deepEqual(owner.gaps.onlyBehindEmail, ["only"]);
  });

  it("61 · the owner part is missing \"agent\" until it has an agent question, however much else it has", () => {
    const missing = (levels: Level[][]) => siteObject({
      situations: [], questions: levels.map((l, i) => q(`q${i}`, { owner: true, levels: l })), items: [],
    }).owner.gaps.missing;
    assert.equal(missing([]), "agent");
    assert.equal(missing([["L2"], ["L4"]]), "agent");
    assert.equal(missing([["L2"], ["L7"]]), null);
  });

  it("61 · a situation is missing \"proof\" when it has no proof question, and isn't when it has one", () => {
    const { situations } = siteObject({
      situations: [sit("without"), sit("with"), sit("empty")],
      questions: [q("a", { situationIds: ["without"], levels: ["L2"] }), q("b", { situationIds: ["without"], levels: ["L7"] }),
        q("c", { situationIds: ["with"], levels: ["L4"] })],
      items: [],
    });
    assert.equal(partOf(situations, "without").gaps.missing, "proof");
    assert.equal(partOf(situations, "with").gaps.missing, null);
    assert.equal(partOf(situations, "empty").gaps.missing, "proof");
  });

  it("61 · proof in a parent, or in a parent's parent, counts for the situation; proof in a child doesn't count for its parent", () => {
    const situationList = [sit("top"), sit("mid", "top"), sit("low", "mid")];
    const missing = (proofIn: string) => siteObject({
      situations: situationList, questions: [q("p", { situationIds: [proofIn], levels: ["L4"] })], items: [],
    }).situations.map((p) => p.gaps.missing);
    assert.deepEqual(missing("top"), [null, null, null]);
    assert.deepEqual(missing("mid"), ["proof", null, null]);
    assert.deepEqual(missing("low"), ["proof", "proof", null]);
  });

  it("61 · proof in the owner part doesn't fill a situation's gap, because the owner part isn't its parent", () => {
    const { situations } = siteObject({
      situations: [sit("sell")], questions: [q("p", { owner: true, levels: ["L4"] })], items: [],
    });
    assert.equal(partOf(situations, "sell").gaps.missing, "proof");
  });

  it("61 · situations that are each other's parent don't make it hang, and proof is still found", () => {
    const loop = [sit("a", "b"), sit("b", "a"), sit("self", "self")];
    const without = siteObject({ situations: loop, questions: [], items: [] });
    assert.deepEqual(without.situations.map((p) => p.gaps.missing), ["proof", "proof", "proof"]);
    const withProof = siteObject({ situations: loop, questions: [q("p", { situationIds: ["b"], levels: ["L4"] })], items: [] });
    assert.deepEqual(withProof.situations.map((p) => p.gaps.missing), [null, null, "proof"]);
  });

  it("57-61 · the spec's worked example: Rehearsal Realty's whole site object", () => {
    const result = siteObject({
      situations: [sit("s_selling", null, "Selling"), sit("s_winter", "s_selling", "Selling in winter")],
      questions: [
        q("q_like", { text: "What are they like to work with?", levels: ["L7"], owner: true, contentIds: ["pg_about"] }),
        q("q_message", { text: "What happens if I message them?", levels: ["L6"], owner: true, contentIds: ["pg_contact"] }),
        q("q_helped", { text: "Have they helped someone in my situation?", levels: ["L4"], situationIds: ["s_selling"], contentIds: ["story"] }),
        q("q_fix", { text: "What should I fix first?", levels: ["L3"], situationIds: ["s_selling"], contentIds: ["fixes", "pg_selling"] }),
        q("q_cost", { text: "What will it cost me?", levels: ["L5"], situationIds: ["s_selling"], contentIds: ["guide"], alsoAsked: ["What are your fees?"] }),
        q("q_winter", { text: "Is now a bad time to sell?", levels: ["L2"], situationIds: ["s_winter"], contentIds: ["winter"] }),
      ],
      items: [free("winter"), free("fixes"), free("pg_selling"), gated("guide"), free("story"), free("pg_contact"), free("pg_about")],
    });
    assert.deepEqual(result, {
      owner: {
        situationId: null, title: "About the owner", parentId: null,
        lines: [
          { questionId: "q_message", text: "What happens if I message them?", publicText: "What happens if I message them?", kind: "facts",
            itemIds: ["pg_contact"], gatedItemIds: [], alsoAsked: [] },
          { questionId: "q_like", text: "What are they like to work with?", publicText: "What are they like to work with?", kind: "agent",
            itemIds: ["pg_about"], gatedItemIds: [], alsoAsked: [] },
        ],
        gaps: { noContent: [], onlyBehindEmail: [], missing: null },
      },
      situations: [
        {
          situationId: "s_selling", title: "Selling", parentId: null,
          lines: [
            { questionId: "q_fix", text: "What should I fix first?", publicText: "What should I fix first?", kind: "facts",
              itemIds: ["fixes", "pg_selling"], gatedItemIds: [], alsoAsked: [] },
            { questionId: "q_cost", text: "What will it cost me?", publicText: "What will it cost me?", kind: "facts",
              itemIds: [], gatedItemIds: ["guide"], alsoAsked: ["What are your fees?"] },
            { questionId: "q_helped", text: "Have they helped someone in my situation?", publicText: "Have they helped someone in my situation?", kind: "proof",
              itemIds: ["story"], gatedItemIds: [], alsoAsked: [] },
          ],
          gaps: { noContent: [], onlyBehindEmail: ["q_cost"], missing: null },
        },
        {
          situationId: "s_winter", title: "Selling in winter", parentId: "s_selling",
          lines: [
            { questionId: "q_winter", text: "Is now a bad time to sell?", publicText: "Is now a bad time to sell?", kind: "facts",
              itemIds: ["winter"], gatedItemIds: [], alsoAsked: [] },
          ],
          gaps: { noContent: [], onlyBehindEmail: [], missing: null },
        },
      ],
    });
  });
});
