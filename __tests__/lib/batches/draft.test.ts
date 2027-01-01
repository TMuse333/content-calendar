import { describe, it, expect } from "vitest";
import { applyPicks, ctaKeyword, draftVideo, indexLists, LEVEL_FORMAT, redraftText } from "@/lib/batches/draft";
import { suggestSwap, winsOn, type PartScore } from "@/lib/batches/suggest";
import { buildStudioPayload } from "@/lib/batches/handoff";
import { cycleEventBody } from "@/lib/batches/cycle";
import { ARCHETYPES, CTA_TYPES, HOOK_TYPES, type Batch } from "@/lib/batches/types";
import { ITEMS } from "./fixtures";

const lists = indexLists(ITEMS);
const q = (id: string) => lists.byId.get(id)!;
let n = 0;
const newId = () => `v${++n}`;

describe("drafting rules", () => {
  it("every level's format uses Analyze's vocabulary", () => {
    for (const r of Object.values(LEVEL_FORMAT)) {
      expect(ARCHETYPES).toContain(r.archetype);
      expect(HOOK_TYPES).toContain(r.hookType);
      expect(CTA_TYPES).toContain(r.ctaType);
    }
  });

  it("feature = first linked by list order, action = the question's own, situation from links", () => {
    const v = draftVideo(q("q1"), lists);
    expect(v).toMatchObject({ questionId: "q1", situationId: "s1", featureId: "f2", actionId: "a1" });
    expect(v).toMatchObject({ archetype: "problem_solution", hookType: "bold_claim", ctaType: "comment_keyword" });
    expect(v.hook).toBe(`"How do I know they want what I post?" You don't have to guess.`);
    expect(v.cta).toBe(`Comment "RESULTS" and I'll send you the first step`);
    expect(v.why).toMatch(/L5 Expertise/);
    expect(v.why).toMatch(/Shows F2 \(Results per topic\)/);
    expect(v.why).toMatch(/From S1 in Attention/);
  });

  it("no action on the question → the feature's first action step", () => {
    const v = draftVideo(q("q3"), lists);
    expect(v).toMatchObject({ featureId: "f4", actionId: "a3", archetype: "tutorial", hookType: "question", ctaType: "save" });
    expect(v.hook).toBe("How do I keep posting without losing my week?");
    expect(v.cta).toBe("Save this, then: record 3 videos back to back");
    expect(v.why).toMatch(/via the feature/);
  });

  it("L4 proof leads with the result and the feature", () => {
    const v = draftVideo(q("q4"), lists);
    expect(v).toMatchObject({ archetype: "results_proof", hookType: "result_first", ctaType: "dm" });
    expect(v.hook).toBe("Here's client results report, working on a real account.");
    expect(v.cta).toBe(`DM me "CLIENT"`);
  });

  it("gaps are named, not invented", () => {
    const v = draftVideo(q("q8"), lists);
    expect(v.featureId).toBeUndefined();
    expect(v.actionId).toBeUndefined();
    expect(v.hook).toBe("Hates being on camera? This one's for you.");
    expect(v.why).toMatch(/No feature linked yet \(gap\)/);
    expect(v.why).toMatch(/No action step linked yet/);
  });

  it("no level → the default format", () => {
    expect(draftVideo(q("q9"), lists)).toMatchObject({ archetype: "qa", hookType: "question", ctaType: "comment_keyword", hook: "What does it cost?" });
  });

  it("is deterministic", () => {
    expect(draftVideo(q("q2"), lists)).toEqual(draftVideo(q("q2"), lists));
  });

  it("keyword skips short/common words and falls back to the question", () => {
    expect(ctaKeyword(q("f1"))).toBe("STRATEGY");
    expect(ctaKeyword(undefined, q("q8"))).toBe("GOOD");
  });
});

describe("picks → parts", () => {
  it("numbers parts in pick order from the first part, keeps edited videos, ignores non-questions", () => {
    const first = applyPicks([], ["q3", "q4", "f1", "nope"], lists, 3, newId);
    expect(first.map((v) => [v.questionId, v.part, v.order])).toEqual([["q3", 3, 0], ["q4", 4, 1]]);
    const edited = [{ ...first[1], hook: "My words", edited: ["hook" as const] }, first[0]];
    const next = applyPicks(edited, ["q4", "q1", "q3"], lists, 3, newId);
    expect(next.map((v) => [v.questionId, v.part])).toEqual([["q4", 3], ["q1", 4], ["q3", 5]]);
    expect(next[0].hook).toBe("My words");
    expect(next[0].id).toBe(first[1].id);
  });

  it("changing the feature re-drafts words Thomas didn't type", () => {
    const [v] = applyPicks([], ["q4"], lists, 1, newId);
    const moved = { ...v, featureId: "f2", edited: ["featureId" as const] };
    expect(redraftText(moved, lists).hook).toBe("Here's results per topic, working on a real account.");
    const typed = { ...moved, hook: "Mine", edited: ["featureId" as const, "hook" as const] };
    expect(redraftText(typed, lists).hook).toBe("Mine");
  });
});

describe("swap suggestion from results", () => {
  const p1: PartScore = { part: 1, questionId: "q1", views: 570, reach: 372, interactions: 28 };
  const p2: PartScore = { part: 2, questionId: "q2", views: 470, reach: 309, interactions: 16 };

  it("Part 1 beats Part 2 → offer Q1 when the batch lacks it", () => {
    expect(winsOn(p1, p2)).toBe(3);
    expect(suggestSwap([p1, p2], ["q3", "q4"])).toEqual({ winner: p1, loser: p2, questionId: "q1" });
  });
  it("no offer when Q1 is already picked, nothing is picked, or only one part has results", () => {
    expect(suggestSwap([p1, p2], ["q1", "q3"])).toBeNull();
    expect(suggestSwap([p1, p2], [])).toBeNull();
    expect(suggestSwap([p1], ["q3"])).toBeNull();
  });
  it("a split decision (wins on 1 of 3) is not a win", () => {
    const close = { ...p2, reach: 400, interactions: 30 };
    expect(suggestSwap([p1, close], ["q3"])?.questionId).toBe("q2");
    const tie = { ...p2, views: 600, reach: 372, interactions: 28 };
    expect(winsOn(p1, tie)).toBe(0);
  });
});

describe("Studio payload (strategy.batch.v1)", () => {
  it("maps each video to a Studio episode with refs, format and must-communicate", () => {
    const videos = applyPicks([], ["q3", "q8"], lists, 3, newId);
    const batch: Batch = { id: "B", accountId: "syntellic", number: 1, title: "Batch 1", status: "approved", videos,
      createdAt: "", updatedAt: "", approvedAt: "2027-01-01T00:00:00.000Z" };
    const p = buildStudioPayload(batch, lists.byId, "2027-01-01T01:00:00.000Z");
    expect(p.contract).toBe("strategy.batch.v1");
    expect(p.series.strategy).toEqual({ accountId: "syntellic", campaignId: null, batchId: "B" });
    expect(p.episodes).toHaveLength(2);
    expect(p.episodes[0]).toMatchObject({
      part: 3,
      title: "How do I keep posting without losing my week?",
      answers: [{ question: "How do I keep posting without losing my week?", level: "L3", nodeId: "s4", uncertaintyId: "q3", source: "strategy" }],
      practicalQuestions: ["Record 3 videos back to back"],
      talkingPoints: [],
      mustCommunicate: ["Show: Batch recording, hands-off editing", "Viewer's step: Record 3 videos back to back", "CTA: Save this, then: record 3 videos back to back"],
      format: { archetype: "tutorial", hookType: "question", ctaType: "save" },
      strategyRefs: { batchId: "B", questionId: "q3", situationId: "s4", featureId: "f4", actionId: "a3" },
    });
    expect(p.episodes[1]).toMatchObject({ part: 4, practicalQuestions: [], strategyRefs: { featureId: null, actionId: null } });
  });
});

describe("cycle events", () => {
  it("groups a batch's events under one lineage", () => {
    const b = cycleEventBody("batch_sent", "syntellic", "B", { episodes: 3 });
    expect(b).toMatchObject({ event: "batch_sent", app: "strategy", accountId: "syntellic", batchId: "B", lineage: { projectId: "batch:B" }, data: { episodes: 3 } });
  });
});
