/**
 * Batch API routes end to end, with Mongo replaced by an in-memory store.
 * Covers: create (+ parts continue from earlier batches), edit, swap banner,
 * approve → unapprove → approve → send (stub, payload stored), status guards,
 * the cycle events, and that the routes sit behind the operator login.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { ITEMS } from "./fixtures";
import type { Batch } from "@/lib/batches/types";

// ── in-memory store ─────────────────────────────────────────────────────────
let rows: Batch[] = [];
let seq = 0;
vi.mock("@/lib/batches/store", () => ({
  listBatches: vi.fn(async (accountId: string) =>
    rows.filter((b) => b.accountId === accountId).sort((a, b) => b.number - a.number)),
  getBatch: vi.fn(async (accountId: string, id: string) => rows.find((b) => b.accountId === accountId && b.id === id) ?? null),
  insertBatch: vi.fn(async (accountId: string, input: Partial<Batch> & { sentAt?: Date }) => {
    const b = { ...input, id: `batch${++seq}`, accountId, status: input.status ?? "draft", createdAt: "", updatedAt: "",
      sentAt: input.sentAt?.toISOString() } as Batch;
    rows.push(b);
    return b;
  }),
  updateBatch: vi.fn(async (accountId: string, id: string, expect: string, patch: Record<string, unknown>) => {
    const b = rows.find((x) => x.accountId === accountId && x.id === id && x.status === expect);
    if (!b) return null;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (b as any)[k] = v === null ? undefined : v instanceof Date ? v.toISOString() : v;
    }
    return { ...b };
  }),
  deleteDraftBatch: vi.fn(async (accountId: string, id: string) => {
    const i = rows.findIndex((b) => b.accountId === accountId && b.id === id && b.status === "draft");
    if (i < 0) return false;
    rows.splice(i, 1);
    return true;
  }),
}));
vi.mock("@/lib/strategy-lists/store", () => ({ listItems: vi.fn(async () => ITEMS) }));
vi.mock("@/lib/mongodb/accounts", () => ({
  getAccountById: vi.fn(async (id: string) => (id === "syntellic" ? { id: "syntellic", name: "Syntellic" } : null)),
}));
const posts: Record<string, unknown> = {
  P1: { permalink: "https://instagram.com/p/P1", metrics: { videoViews: 570, reach: 372, likes: 23, comments: 5 } },
  P2: { permalink: "https://instagram.com/p/P2", metrics: { videoViews: 470, reach: 309, likes: 15, comments: 1 } },
};
vi.mock("@/lib/mongodb/posts", () => ({
  getPostByInstagramId: vi.fn(async (_a: string, ig: string) => posts[ig] ?? null),
}));
const emitted: string[] = [];
vi.mock("@/lib/batches/cycle", () => ({ emitCycleEvent: vi.fn((e: string) => void emitted.push(e)) }));

import * as list from "@/app/api/accounts/[id]/batches/route";
import * as one from "@/app/api/accounts/[id]/batches/[batchId]/route";
import * as act from "@/app/api/accounts/[id]/batches/[batchId]/[action]/route";
import { proxy } from "@/proxy";

const URL = "http://localhost/api/accounts/syntellic/batches";
function req(method: string, body?: unknown, url = URL) {
  return new NextRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json" } });
}
const p = (id = "syntellic") => ({ params: Promise.resolve({ id }) });
const pb = (batchId: string) => ({ params: Promise.resolve({ id: "syntellic", batchId }) });
const pa = (batchId: string, action: string) => ({ params: Promise.resolve({ id: "syntellic", batchId, action }) });

/** Parts 1–2, posted before batches existed (as the seed records them). */
function seedHistory() {
  rows.push({ id: "hist", accountId: "syntellic", number: 0, title: "Parts 1–2", status: "sent", historical: true, createdAt: "", updatedAt: "",
    videos: [
      { id: "h1", part: 1, order: 0, questionId: "q1", archetype: "problem_solution", hookType: "question", ctaType: "comment_keyword", hook: "", cta: "", why: "", results: [{ instagramId: "P1", at: "" }] },
      { id: "h2", part: 2, order: 1, questionId: "q2", archetype: "tutorial", hookType: "question", ctaType: "save", hook: "", cta: "", why: "", results: [{ instagramId: "P2", at: "" }] },
    ] });
}

beforeEach(() => {
  rows = [];
  seq = 0;
  emitted.length = 0;
});

describe("batch API", () => {
  it("404s for an unknown account", async () => {
    expect((await list.GET(req("GET"), p("nobody"))).status).toBe(404);
    expect((await list.POST(req("POST", {}), p("nobody"))).status).toBe(404);
  });

  it("New batch: drafts one video per question, parts continue after Parts 1–2, starts a cycle", async () => {
    seedHistory();
    const res = await list.POST(req("POST", { questionIds: ["q3", "q4", "q8"] }), p());
    expect(res.status).toBe(201);
    const { data } = await res.json();
    expect(data).toMatchObject({ number: 1, title: "Batch 1", status: "draft" });
    expect(data.videos.map((v: { part: number; questionId: string }) => [v.part, v.questionId])).toEqual([[3, "q3"], [4, "q4"], [5, "q8"]]);
    expect(emitted).toEqual(["batch_started"]);
    // only one open batch at a time
    expect((await list.POST(req("POST", {}), p())).status).toBe(409);
  });

  it("GET shows the swap suggestion from live post numbers; dismiss hides it; swapping Q1 in removes it", async () => {
    seedHistory();
    const { data: b } = await (await list.POST(req("POST", { questionIds: ["q3", "q4", "q8"] }), p())).json();
    let view = (await (await one.GET(req("GET"), pb(b.id))).json()).data;
    expect(view.suggestion).toMatchObject({ questionId: "q1", winner: { part: 1, views: 570, reach: 372, interactions: 28 }, loser: { part: 2, views: 470 } });
    expect(view.priorParts).toHaveLength(2);

    // swap Q1 in for Q8 (the client sends the new pick order)
    const swapped = (await (await one.PATCH(req("PATCH", { questionIds: ["q3", "q4", "q1"] }), pb(b.id))).json()).data;
    expect(swapped.videos.map((v: { questionId: string; part: number }) => [v.questionId, v.part])).toEqual([["q3", 3], ["q4", 4], ["q1", 5]]);
    view = (await (await one.GET(req("GET"), pb(b.id))).json()).data;
    expect(view.suggestion).toBeNull();

    await one.PATCH(req("PATCH", { questionIds: ["q3"], swapDismissed: true }), pb(b.id));
    view = (await (await one.GET(req("GET"), pb(b.id))).json()).data;
    expect(view.suggestion).toBeNull();
  });

  it("edits fields, marks them edited, validates vocabulary and ids", async () => {
    const { data: b } = await (await list.POST(req("POST", { questionIds: ["q4"] }), p())).json();
    const vid = b.videos[0].id;
    const res = await one.PATCH(req("PATCH", { videos: [{ id: vid, featureId: "f2", ctaType: "follow" }] }), pb(b.id));
    const v = (await res.json()).data.videos[0];
    expect(v).toMatchObject({ featureId: "f2", ctaType: "follow", cta: "Follow for the next part", hook: "Here's results per topic, working on a real account." });
    expect(v.edited.sort()).toEqual(["ctaType", "featureId"]);

    const typed = (await (await one.PATCH(req("PATCH", { videos: [{ id: vid, hook: "107 posts, one realtor in PEI." }] }), pb(b.id))).json()).data.videos[0];
    expect(typed.hook).toBe("107 posts, one realtor in PEI.");

    for (const bad of [{ archetype: "vlog" }, { hookType: "contrarian_take" }, { featureId: "a1" }, { actionId: "zzz" }, { hook: 5 }]) {
      expect((await one.PATCH(req("PATCH", { videos: [{ id: vid, ...bad }] }), pb(b.id))).status).toBe(400);
    }
    expect((await one.PATCH(req("PATCH", { videos: [{ id: "other", hook: "x" }] }), pb(b.id))).status).toBe(400);
  });

  it("approve → back to editing → approve → send (stub stores the payload); locked after", async () => {
    const { data: b } = await (await list.POST(req("POST", { questionIds: ["q3", "q4"] }), p())).json();
    expect((await act.POST(req("POST"), pa(b.id, "send"))).status).toBe(409); // not approved yet

    expect((await act.POST(req("POST"), pa(b.id, "approve"))).status).toBe(200);
    expect((await one.PATCH(req("PATCH", { title: "x" }), pb(b.id))).status).toBe(409); // approved = locked
    expect((await act.POST(req("POST"), pa(b.id, "approve"))).status).toBe(409);
    const back = (await (await act.POST(req("POST"), pa(b.id, "unapprove"))).json()).data;
    expect(back.status).toBe("draft");
    expect(back.approvedAt).toBeUndefined();
    await act.POST(req("POST"), pa(b.id, "approve"));

    const sent = (await (await act.POST(req("POST"), pa(b.id, "send"))).json()).data;
    expect(sent.status).toBe("sent");
    expect(sent.handoff).toMatchObject({ contract: "strategy.batch.v1", mode: "stub", delivered: false });
    expect(sent.handoff.payload.episodes.map((e: { part: number; title: string }) => [e.part, e.title])).toEqual([
      [1, "How do I keep posting without losing my week?"],
      [2, "Has it worked for a realtor like me?"],
    ]);
    expect(emitted).toEqual(["batch_started", "batch_approved", "batch_approved", "batch_sent"]);

    expect((await act.POST(req("POST"), pa(b.id, "send"))).status).toBe(409);
    expect((await act.POST(req("POST"), pa(b.id, "unapprove"))).status).toBe(409);
    expect((await one.DELETE(req("DELETE"), pb(b.id))).status).toBe(409);
    expect((await act.POST(req("POST"), pa(b.id, "publish"))).status).toBe(404);
    // a new batch can start once the last one is sent
    expect((await list.POST(req("POST", {}), p())).status).toBe(201);
  });

  it("empty batch can't be approved; drafts can be deleted", async () => {
    const { data: b } = await (await list.POST(req("POST", {}), p())).json();
    expect((await act.POST(req("POST"), pa(b.id, "approve"))).status).toBe(400);
    expect((await one.DELETE(req("DELETE"), pb(b.id))).status).toBe(200);
    expect((await one.GET(req("GET"), pb(b.id))).status).toBe(404);
  });
});

describe("batch routes sit behind the operator login", () => {
  it("401 without credentials, through with the password or a service key", () => {
    vi.stubEnv("STRATEGY_ADMIN_PASSWORD", "test-password-123");
    vi.stubEnv("STRATEGY_SERVICE_KEY", "service-key-123");
    for (const [m, u] of [["GET", URL], ["POST", URL], ["PATCH", `${URL}/x`], ["POST", `${URL}/x/approve`], ["POST", `${URL}/x/send`]]) {
      expect(proxy(req(m, undefined, u)).status, `${m} ${u}`).toBe(401);
    }
    const basic = new NextRequest(`${URL}/x/send`, { method: "POST", headers: { authorization: `Basic ${btoa("thomas:test-password-123")}` } });
    expect(proxy(basic).headers.get("x-middleware-next")).toBe("1");
    const bearer = new NextRequest(URL, { headers: { authorization: "Bearer service-key-123" } });
    expect(proxy(bearer).headers.get("x-middleware-next")).toBe("1");
    vi.unstubAllEnvs();
  });
});
