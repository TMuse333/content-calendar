import { describe, it, expect } from "vitest";
import {
  createOrLink,
  setDeal,
  setDrive,
  linkNotion,
  requestBaseline,
  storeIntakeReview,
  activationStatus,
  ensureClientHome,
  parseNotionPageId,
  parseDriveFolderId,
  classifyDbTitle,
  type AccountsCol,
  type ReviewsCol,
  type DealInput,
  type PublishCall,
} from "@/lib/handoff/activation";
import { handoffAuth, parseHandoffKeys } from "@/lib/handoff/auth";

// ---------- a tiny in-memory collection (only what the door uses) ----------

type Doc = Record<string, unknown>;

function get(doc: Doc, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o == null ? undefined : (o as Doc)[k]), doc);
}
function set(doc: Doc, path: string, v: unknown) {
  const ks = path.split(".");
  let o = doc;
  for (const k of ks.slice(0, -1)) o = (o[k] ??= {}) as Doc;
  o[ks[ks.length - 1]] = v;
}
function matches(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([k, cond]) => {
    const v = get(doc, k);
    if (cond && typeof cond === "object" && "$exists" in (cond as Doc)) return (v !== undefined) === (cond as { $exists: boolean }).$exists;
    return v === cond;
  });
}

function fakeCol(initial: Doc[] = []) {
  const docs: Doc[] = initial.map((d) => structuredClone(d));
  const writes: Doc[] = [];
  const col: AccountsCol & ReviewsCol = {
    async findOne(f) {
      return docs.find((d) => matches(d, f)) ?? null;
    },
    async insertOne(doc) {
      if (docs.some((d) => d.id === doc.id)) throw Object.assign(new Error("dup"), { code: 11000 });
      docs.push(structuredClone(doc));
      writes.push({ op: "insert", id: doc.id });
    },
    async updateOne(f, u, opts) {
      let d = docs.find((x) => matches(x, f));
      if (!d && (opts as { upsert?: boolean } | undefined)?.upsert) docs.push((d = {}));
      if (!d) return;
      for (const [k, v] of Object.entries((u.$set ?? {}) as Doc)) set(d, k, v);
      for (const [k, v] of Object.entries((u.$push ?? {}) as Doc)) set(d, k, [...((get(d, k) as unknown[]) ?? []), v]);
      writes.push({ op: "update", filter: f, keys: Object.keys((u.$set ?? {}) as Doc) });
    },
  };
  return { col, docs, writes };
}

const GREG = { id: "greg-caseley", name: "Greg Caseley", platforms: { instagram: { connected: true } } };
const THOMAS = { id: "thomas-musial", name: "Thomas", platforms: {} };

const deal: DealInput = {
  plan: { name: "Core", videosPerMonth: 8, storyCalls: 2, entitlements: ["8 videos", "2 story calls"] },
  term: { orderId: "0003", start: "2027-01-01", end: "2027-03-31", monthly: 1200, scheduled: true, stripeMode: "test" },
};

// ---------- auth ----------

describe("handoff auth", () => {
  const raw = `purser:${"p".repeat(24)},analyze:${"a".repeat(24)},short:x,purser2:${"z".repeat(24)}`;
  it("ignores unknown apps and short keys", () => {
    expect(parseHandoffKeys(raw).map((k) => k.app)).toEqual(["purser", "analyze"]);
  });
  it("fails closed when no keys are configured", () => {
    expect(handoffAuth(`Bearer ${"p".repeat(24)}`, ["purser"], "")).toMatchObject({ ok: false, status: 503 });
    expect(handoffAuth(`Bearer ${"p".repeat(24)}`, ["purser"], "purser:tooshort")).toMatchObject({ ok: false, status: 503 });
  });
  it("401 on a wrong or missing key, 403 for the wrong app, ok for the right one", () => {
    expect(handoffAuth(null, ["purser"], raw)).toMatchObject({ ok: false, status: 401 });
    expect(handoffAuth("Bearer nope", ["purser"], raw)).toMatchObject({ ok: false, status: 401 });
    expect(handoffAuth(`Bearer ${"a".repeat(24)}`, ["purser"], raw)).toMatchObject({ ok: false, status: 403 });
    expect(handoffAuth(`Bearer ${"p".repeat(24)}`, ["purser"], raw)).toEqual({ ok: true, app: "purser" });
  });
});

// ---------- create / link ----------

describe("createOrLink", () => {
  it("refuses protected accounts without reading or writing", async () => {
    const { col, writes } = fakeCol([GREG, THOMAS]);
    for (const id of ["greg-caseley", "thomas-musial"]) {
      expect(await createOrLink(col, { id, name: "x" })).toMatchObject({ ok: false, status: 403 });
    }
    expect(writes).toEqual([]);
  });

  it("creates a fresh account with only safe defaults and an activation record", async () => {
    const { col, docs } = fakeCol([GREG]);
    const r = await createOrLink(col, { id: "syntellic", name: "Syntellic", email: "t@example.com", handle: "syntellic" });
    expect(r).toMatchObject({ ok: true, action: "created" });
    const d = docs.find((x) => x.id === "syntellic")!;
    expect(d).toMatchObject({ name: "Syntellic", platforms: {}, isDemo: false, status: "active", isActive: true });
    expect(d.activation).toMatchObject({ source: "onboard", created: true });
    expect(d.notion).toBeUndefined();
  });

  it("links an existing account: writes only the activation record, reports differences", async () => {
    const { col, docs, writes } = fakeCol([{ id: "acme", name: "Acme", email: "old@x.com", platforms: { instagram: { connected: true } } }]);
    const r = await createOrLink(col, { id: "acme", name: "Acme", email: "new@x.com" });
    expect(r).toMatchObject({ ok: true, action: "linked", differences: [{ field: "email", strategy: "old@x.com", purser: "new@x.com" }] });
    expect(writes).toEqual([{ op: "update", filter: { id: "acme", activation: { $exists: false } }, keys: ["activation"] }]);
    expect(docs[0].email).toBe("old@x.com");
  });

  it("is idempotent", async () => {
    const { col, writes } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    const again = await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    expect(again).toMatchObject({ ok: true, action: "already_linked" });
    expect(writes.length).toBe(1);
  });

  it("rejects bad slugs", async () => {
    const { col } = fakeCol();
    expect(await createOrLink(col, { id: "Bad Id!", name: "x" })).toMatchObject({ ok: false, status: 400 });
  });
});

// ---------- deal ----------

describe("setDeal", () => {
  it("needs a linked account", async () => {
    const { col } = fakeCol([{ id: "acme", name: "Acme" }]);
    expect(await setDeal(col, "acme", deal)).toMatchObject({ ok: false, status: 409 });
    expect(await setDeal(col, "nobody", deal)).toMatchObject({ ok: false, status: 404 });
  });
  it("writes package.plan + billing.term only, then reports unchanged", async () => {
    const { col, docs, writes } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    expect(await setDeal(col, "syntellic", deal)).toMatchObject({ ok: true, action: "set" });
    expect(writes.at(-1)?.keys).toEqual(["package.plan", "billing.term", "activation.dealAt", "activation.dealHash", "updatedAt"]);
    expect(get(docs[0], "billing.term.monthly")).toBe(1200);
    expect(await setDeal(col, "syntellic", deal)).toMatchObject({ ok: true, action: "unchanged" });
  });
  it("validates", async () => {
    const { col } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    expect(await setDeal(col, "syntellic", { ...deal, term: { ...deal.term, start: "Jan 1" } })).toMatchObject({ ok: false, status: 400 });
  });
  it("protected ids are refused even here", async () => {
    const { col } = fakeCol([{ ...GREG, activation: { source: "onboard" } }]);
    expect(await setDeal(col, "greg-caseley", deal)).toMatchObject({ ok: false, status: 403 });
  });
});

// ---------- drive ----------

describe("setDrive", () => {
  it("parses links, sets once, never overwrites", async () => {
    expect(parseDriveFolderId("https://drive.google.com/drive/folders/1AbCdEfGhIjK_lm?usp=sharing")).toBe("1AbCdEfGhIjK_lm");
    expect(parseDriveFolderId("not a link")).toBeNull();
    const { col } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    expect(await setDrive(col, "syntellic", "1AbCdEfGhIjK_lm")).toMatchObject({ ok: true, action: "set" });
    expect(await setDrive(col, "syntellic", "1AbCdEfGhIjK_lm")).toMatchObject({ ok: true, action: "unchanged" });
    expect(await setDrive(col, "syntellic", "9ZzZzZzZzZzZzZ")).toMatchObject({ ok: false, status: 409 });
  });
});

// ---------- notion ----------

function fakeNotion(children: Array<{ title: string; db: string; ds: string }>, fail?: string) {
  return {
    blocks: {
      children: {
        list: async () => {
          if (fail) throw Object.assign(new Error(fail), { code: fail });
          return { results: children.map((c) => ({ type: "child_database", id: c.db, child_database: { title: c.title } })), has_more: false };
        },
      },
    },
    databases: { retrieve: async ({ database_id }: { database_id: string }) => ({ data_sources: [{ id: children.find((c) => c.db === database_id)!.ds }] }) },
  };
}
const TEMPLATE = [
  { title: "Analytics snapshots", db: "d1", ds: "s1" },
  { title: "Tree", db: "d2", ds: "s2" },
  { title: "Tree changes", db: "d3", ds: "s3" },
  { title: "Calls", db: "d4", ds: "s4" },
  { title: "Asks", db: "d5", ds: "s5" },
  { title: "Stories", db: "d6", ds: "s6" },
  { title: "Posts", db: "d7", ds: "s7" },
];
const PAGE = "https://www.notion.so/Syntellic-Waterline-40f08d8fd60281618141d97cfa0d32b3?pvs=4";

describe("linkNotion", () => {
  it("parses page ids", () => {
    expect(parseNotionPageId(PAGE)).toBe("40f08d8fd60281618141d97cfa0d32b3");
    expect(parseNotionPageId("40f08d8f-d602-8161-8141-d97cfa0d32b3")).toBe("40f08d8fd60281618141d97cfa0d32b3");
    expect(parseNotionPageId("https://example.com")).toBeNull();
  });
  it("classifies the template's titles", () => {
    expect(TEMPLATE.map((t) => classifyDbTitle(t.title))).toEqual(["analytics", "tree", "treeChanges", "calls", "asks", "stories", "posts"]);
    expect(classifyDbTitle("Greg's Tree")).toBe("tree");
  });
  it("previews without writing, then saves only when empty", async () => {
    const { col, docs, writes } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    const n = writes.length;
    const p = await linkNotion(col, fakeNotion(TEMPLATE), "syntellic", PAGE, false);
    expect(p).toMatchObject({ ok: true, action: "preview" });
    expect(p.ok && p.discovery.missing).toEqual([]);
    expect(writes.length).toBe(n);
    expect(await linkNotion(col, fakeNotion(TEMPLATE), "syntellic", PAGE, true)).toMatchObject({ ok: true, action: "set" });
    expect(docs[0].notion).toEqual({
      postsDataSourceId: "collection://s7",
      topicsDataSourceId: "",
      treeDataSourceId: "collection://s2",
      storiesDataSourceId: "collection://s6",
      callsDataSourceId: "collection://s4",
    });
    expect(await linkNotion(col, fakeNotion(TEMPLATE), "syntellic", PAGE, true)).toMatchObject({ ok: true, action: "unchanged" });
    const other = TEMPLATE.map((t) => (t.title === "Posts" ? { ...t, ds: "OTHER" } : t));
    expect(await linkNotion(col, fakeNotion(other), "syntellic", PAGE, true)).toMatchObject({ ok: false, status: 409 });
  });
  it("lists missing databases and refuses to save without Posts", async () => {
    const { col } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    const noPosts = TEMPLATE.filter((t) => t.title !== "Posts");
    const p = await linkNotion(col, fakeNotion(noPosts), "syntellic", PAGE, false);
    expect(p.ok && p.discovery.missing).toEqual(["posts"]);
    expect(await linkNotion(col, fakeNotion(noPosts), "syntellic", PAGE, true)).toMatchObject({ ok: false, status: 422 });
  });
  it("a page the integration can't see → 422, nothing saved", async () => {
    const { col, docs } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    expect(await linkNotion(col, fakeNotion([], "object_not_found"), "syntellic", PAGE, true)).toMatchObject({ ok: false, status: 422 });
    expect(docs[0].notion).toBeUndefined();
  });
});

// ---------- baseline ----------

describe("requestBaseline", () => {
  const reply = { status: "captured" as const, baseline: { baselineId: "bl_1", capturedAt: "2026-12-14T00:00:00.000Z", windowStart: "x", windowEnd: "y", posts: [] } };
  it("waits for Instagram", async () => {
    const { col } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    const publish: PublishCall = async () => ({ status: 200, body: reply });
    expect(await requestBaseline(col, publish, "syntellic", {})).toMatchObject({ ok: false, status: 409 });
  });
  it("records the baseline id; dry run records nothing; failures are 502", async () => {
    const { col, docs } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    set(docs[0], "platforms.instagram.connected", true);
    const calls: unknown[] = [];
    const publish: PublishCall = async (path, body) => (calls.push([path, body]), { status: 200, body: reply });
    await requestBaseline(col, publish, "syntellic", { dryRun: true });
    expect(get(docs[0], "activation.baselineId")).toBeUndefined();
    expect(await requestBaseline(col, publish, "syntellic", {})).toMatchObject({ ok: true });
    expect(get(docs[0], "activation.baselineId")).toBe("bl_1");
    expect(calls[0]).toEqual(["/api/baseline/syntellic", { dryRun: true, force: false }]);
    const bad: PublishCall = async () => ({ status: 200, body: { status: "failed", error: "Graph said no" } });
    expect(await requestBaseline(col, bad, "syntellic", {})).toMatchObject({ ok: false, status: 502 });
  });
});

// ---------- intake review ----------

describe("storeIntakeReview", () => {
  it("stores, versions, and is idempotent", async () => {
    const acc = fakeCol();
    const rev = fakeCol();
    await createOrLink(acc.col, { id: "syntellic", name: "Syntellic" });
    const review = { summary: "s", ownPosts: [1], references: [2] };
    expect(await storeIntakeReview(acc.col, rev.col, "syntellic", review)).toMatchObject({ ok: true, action: "stored", reviewId: "intake_syntellic" });
    expect(await storeIntakeReview(acc.col, rev.col, "syntellic", review)).toMatchObject({ ok: true, action: "unchanged" });
    await storeIntakeReview(acc.col, rev.col, "syntellic", { ...review, summary: "s2" });
    expect(rev.docs[0]).toMatchObject({ version: 2, review: { summary: "s2" } });
    expect((rev.docs[0].history as unknown[]).length).toBe(1);
    expect(get(acc.docs[0], "activation.reviewId")).toBe("intake_syntellic");
  });
  it("validates", async () => {
    const acc = fakeCol();
    await createOrLink(acc.col, { id: "syntellic", name: "Syntellic" });
    expect(await storeIntakeReview(acc.col, fakeCol().col, "syntellic", { summary: "s" } as never)).toMatchObject({ ok: false, status: 400 });
  });
});

// ---------- status ----------

describe("activationStatus", () => {
  it("never leaks tokens and builds the intake link", () => {
    const s = activationStatus(
      { id: "syntellic", name: "Syntellic", platforms: { instagram: { connected: true, username: "syntellic", accessToken: "SECRET" } }, activation: { source: "onboard" } },
      "syntellic",
      "https://strategy.syntellic.ai/"
    );
    expect(JSON.stringify(s)).not.toContain("SECRET");
    expect(s).toMatchObject({ exists: true, linked: true, instagram: { connected: true, username: "syntellic" }, intakeLink: "https://strategy.syntellic.ai/onboard/syntellic" });
    expect(activationStatus(null, "greg-caseley", "x")).toMatchObject({ exists: false, protected: true });
  });
});

// ---------- client home ----------

describe("ensureClientHome", () => {
  it("mints one token per account and returns the same one after", async () => {
    const { col, docs } = fakeCol();
    await createOrLink(col, { id: "syntellic", name: "Syntellic" });
    let n = 0;
    const mint = () => `tok${++n}`;
    expect(await ensureClientHome(col, "syntellic", mint)).toMatchObject({ ok: true, action: "created", token: "tok1", path: "/c/tok1" });
    expect(await ensureClientHome(col, "syntellic", mint)).toMatchObject({ ok: true, action: "exists", token: "tok1" });
    expect(get(docs[0], "clientHome.token")).toBe("tok1");
    expect(activationStatus(docs[0], "syntellic", "x").homePath).toBe("/c/tok1");
  });
  it("needs a linked account; refuses protected ids", async () => {
    const { col } = fakeCol([{ id: "acme", name: "Acme" }, { ...GREG, activation: { source: "onboard" } }]);
    expect(await ensureClientHome(col, "acme", () => "t")).toMatchObject({ ok: false, status: 409 });
    expect(await ensureClientHome(col, "greg-caseley", () => "t")).toMatchObject({ ok: false, status: 403 });
  });
});
