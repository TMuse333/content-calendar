/**
 * THE ACTIVATION HANDOFF — strategy's side of the Activation cycle
 * (notify src/lib/cycles.ts: A4 activated → A5 baseline → A6 intake analyzed → …).
 *
 * The purser (onboard) signs and bills a client, then hands them to strategy
 * through this door. Rules, enforced here (not just in the UI):
 *  - PROTECTED accounts are never created, linked or modified through the door.
 *  - Create = $setOnInsert only. An existing account is LINKED: the door adds
 *    its own `activation` record and changes nothing else.
 *  - Never overwrite: Notion and Drive are written only when empty; a different
 *    value comes back as a conflict.
 *  - Idempotent: the same call twice → "unchanged".
 * Pure functions over a minimal collection interface, so tests need no Mongo.
 */
import { createHash } from "node:crypto";
import type { ActivationRecord, BillingTerm, SoldPlan } from "@/lib/types/account";

export const PROTECTED_ACCOUNTS = new Set(["greg-caseley", "thomas-musial"]);
export const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;

/** Minimal slice of the Mongo collection API used here. */
export interface AccountsCol {
  findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  insertOne(doc: Record<string, unknown>): Promise<unknown>;
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<unknown>;
}

export type DoorError = { ok: false; status: 400 | 403 | 404 | 409 | 422 | 502; error: string; detail?: unknown };

export function guardId(id: string): DoorError | null {
  if (!SLUG.test(id)) return { ok: false, status: 400, error: `bad account id "${id}"` };
  if (PROTECTED_ACCOUNTS.has(id)) return { ok: false, status: 403, error: `"${id}" is a protected account: the activation door never touches it` };
  return null;
}

// ── A4.1 create or link ──────────────────────────────────────────────────────

export interface CreateInput {
  id: string;
  name: string;
  email?: string;
  handle?: string;
  isDemo?: boolean;
}

export interface AccountSummary {
  id: string;
  name: string;
  email: string | null;
  handle: string | null;
  isDemo: boolean;
}

function summary(a: Record<string, unknown>): AccountSummary {
  return {
    id: String(a.id),
    name: String(a.name ?? ""),
    email: (a.email as string) ?? null,
    handle: (a.handle as string) ?? null,
    isDemo: Boolean(a.isDemo),
  };
}

export type CreateResult =
  | { ok: true; action: "created" | "linked" | "already_linked"; account: AccountSummary; differences: Array<{ field: string; strategy: unknown; purser: unknown }> }
  | DoorError;

export async function createOrLink(col: AccountsCol, input: CreateInput, now = new Date()): Promise<CreateResult> {
  const bad = guardId(input.id);
  if (bad) return bad;
  if (!input.name?.trim()) return { ok: false, status: 400, error: "name is required" };

  const existing = await col.findOne({ id: input.id });
  if (existing) {
    const differences = (["name", "email", "handle"] as const)
      .filter((f) => input[f] !== undefined && (existing[f] ?? null) !== (input[f] ?? null))
      .map((f) => ({ field: f, strategy: existing[f] ?? null, purser: input[f] ?? null }));
    if (existing.activation) return { ok: true, action: "already_linked", account: summary(existing), differences };
    const activation: ActivationRecord = { source: "onboard", linkedAt: now, created: false };
    // The ONLY write on link: our own record, and only if there isn't one.
    await col.updateOne({ id: input.id, activation: { $exists: false } }, { $set: { activation } });
    return { ok: true, action: "linked", account: summary(existing), differences };
  }

  const doc = {
    id: input.id,
    name: input.name.trim(),
    ...(input.email ? { email: input.email } : {}),
    ...(input.handle ? { handle: input.handle } : {}),
    campaigns: [],
    platforms: {},
    brand: { primaryColor: "#06b6d4", secondaryColor: "#8b5cf6" },
    isDemo: Boolean(input.isDemo),
    activation: { source: "onboard", linkedAt: now, created: true } satisfies ActivationRecord,
    status: "active",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await col.insertOne(doc);
  } catch (err) {
    // Lost a race with another create → treat as link.
    if ((err as { code?: number })?.code === 11000) return createOrLink(col, input, now);
    throw err;
  }
  return { ok: true, action: "created", account: summary(doc), differences: [] };
}

// ── A4.2 the deal ────────────────────────────────────────────────────────────

export interface DealInput {
  plan: SoldPlan;
  term: BillingTerm;
}

export function dealHash(d: DealInput): string {
  const canon = JSON.stringify({
    plan: { name: d.plan.name, videosPerMonth: d.plan.videosPerMonth, storyCalls: d.plan.storyCalls, entitlements: d.plan.entitlements },
    term: { orderId: d.term.orderId, start: d.term.start, end: d.term.end, monthly: d.term.monthly, scheduled: d.term.scheduled, stripeMode: d.term.stripeMode },
  });
  return createHash("sha256").update(canon).digest("hex").slice(0, 16);
}

export function validateDeal(d: unknown): string | null {
  const x = d as DealInput;
  if (!x?.plan || !x?.term) return "deal needs plan and term";
  if (typeof x.plan.name !== "string" || !x.plan.name) return "plan.name required";
  if (!Number.isFinite(x.plan.videosPerMonth) || !Number.isFinite(x.plan.storyCalls)) return "plan.videosPerMonth and plan.storyCalls must be numbers";
  if (!Array.isArray(x.plan.entitlements)) return "plan.entitlements must be an array";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.term.start) || !/^\d{4}-\d{2}-\d{2}$/.test(x.term.end)) return "term.start/end must be YYYY-MM-DD";
  if (!x.term.orderId || !Number.isFinite(x.term.monthly)) return "term.orderId and term.monthly required";
  if (x.term.stripeMode !== "test" && x.term.stripeMode !== "live") return "term.stripeMode must be test|live";
  return null;
}

export async function linkedAccount(col: AccountsCol, id: string): Promise<Record<string, unknown> | DoorError> {
  const bad = guardId(id);
  if (bad) return bad;
  const a = await col.findOne({ id });
  if (!a) return { ok: false, status: 404, error: `no strategy account "${id}": run create/link first` };
  if (!a.activation) return { ok: false, status: 409, error: `"${id}" is not linked to activation: run create/link first` };
  return a;
}

export const isErr = (x: unknown): x is DoorError => (x as DoorError)?.ok === false;

export type DealResult = { ok: true; action: "set" | "unchanged"; hash: string } | DoorError;

export async function setDeal(col: AccountsCol, id: string, deal: DealInput, now = new Date()): Promise<DealResult> {
  const why = validateDeal(deal);
  if (why) return { ok: false, status: 400, error: why };
  const a = await linkedAccount(col, id);
  if (isErr(a)) return a;
  const hash = dealHash(deal);
  if ((a.activation as ActivationRecord).dealHash === hash) return { ok: true, action: "unchanged", hash };
  await col.updateOne(
    { id },
    { $set: { "package.plan": deal.plan, "billing.term": deal.term, "activation.dealAt": now, "activation.dealHash": hash, updatedAt: now } }
  );
  return { ok: true, action: "set", hash };
}

// ── A4.4 Drive ───────────────────────────────────────────────────────────────

export function parseDriveFolderId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/folders\/([A-Za-z0-9_-]{10,})/) ?? s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}

export type FieldResult = { ok: true; action: "set" | "unchanged" } | DoorError;

export async function setDrive(col: AccountsCol, id: string, folder: string, now = new Date()): Promise<FieldResult> {
  const folderId = parseDriveFolderId(folder);
  if (!folderId) return { ok: false, status: 400, error: "not a Drive folder link or id" };
  const a = await linkedAccount(col, id);
  if (isErr(a)) return a;
  if (a.driveFolderId === folderId) return { ok: true, action: "unchanged" };
  if (a.driveFolderId) return { ok: false, status: 409, error: "a different Drive folder is already set", detail: { strategy: a.driveFolderId, purser: folderId } };
  await col.updateOne({ id }, { $set: { driveFolderId: folderId, "activation.driveAt": now, updatedAt: now } });
  return { ok: true, action: "set" };
}

// ── A4.3 Notion: discover the duplicated Client Template's databases ─────────

/** Database titles in "Waterline — Client Template" (Notion page 40f08d8f…0d32b3). */
export const NOTION_DBS = {
  posts: /(^|\s)posts\s*$/i,
  tree: /tree\s*$/i, // "Tree" — but not "Tree changes" (checked below)
  treeChanges: /tree changes/i,
  calls: /calls\s*$/i,
  stories: /stories\s*$/i,
  asks: /asks\s*$/i,
  analytics: /analytics/i,
} as const;
export type NotionDbKey = keyof typeof NOTION_DBS;

export function parseNotionPageId(input: string): string | null {
  const s = input.trim().split("?")[0].split("#")[0];
  const dashed = s.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/i);
  if (dashed) return dashed[1].replace(/-/g, "").toLowerCase();
  const plain = s.match(/([0-9a-f]{32})\s*$/i);
  return plain ? plain[1].toLowerCase() : null;
}

export function classifyDbTitle(title: string): NotionDbKey | null {
  if (NOTION_DBS.treeChanges.test(title)) return "treeChanges";
  for (const key of ["posts", "tree", "calls", "stories", "asks", "analytics"] as const) {
    if (NOTION_DBS[key].test(title)) return key;
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NotionLike = any;

export interface NotionDiscovery {
  pageId: string;
  found: Partial<Record<NotionDbKey, { title: string; dataSourceId: string }>>;
  missing: NotionDbKey[];
}

export async function discoverNotionPage(notion: NotionLike, pageUrl: string): Promise<{ ok: true; discovery: NotionDiscovery } | DoorError> {
  const pageId = parseNotionPageId(pageUrl);
  if (!pageId) return { ok: false, status: 400, error: "not a Notion page link" };
  const found: NotionDiscovery["found"] = {};
  try {
    let cursor: string | undefined;
    do {
      const res = await notion.blocks.children.list({ block_id: pageId, start_cursor: cursor, page_size: 100 });
      for (const b of res.results ?? []) {
        if (b.type !== "child_database") continue;
        const title: string = b.child_database?.title ?? "";
        const key = classifyDbTitle(title);
        if (!key || found[key]) continue;
        const db = await notion.databases.retrieve({ database_id: b.id });
        const ds: string | undefined = db?.data_sources?.[0]?.id;
        if (ds) found[key] = { title, dataSourceId: `collection://${ds}` };
      }
      cursor = res.has_more ? res.next_cursor : undefined;
    } while (cursor);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "object_not_found" || code === "unauthorized" || code === "restricted_resource") {
      return { ok: false, status: 422, error: "Can't see this page: share it with the strategy integration in Notion (••• → Connections)" };
    }
    return { ok: false, status: 502, error: `Notion: ${err instanceof Error ? err.message : String(err)}` };
  }
  const missing = (Object.keys(NOTION_DBS) as NotionDbKey[]).filter((k) => !found[k]);
  return { ok: true, discovery: { pageId, found, missing } };
}

export type NotionResult = { ok: true; action: "preview" | "set" | "unchanged"; discovery: NotionDiscovery } | DoorError;

export async function linkNotion(col: AccountsCol, notion: NotionLike, id: string, pageUrl: string, save: boolean, now = new Date()): Promise<NotionResult> {
  const a = await linkedAccount(col, id);
  if (isErr(a)) return a;
  const d = await discoverNotionPage(notion, pageUrl);
  if (!d.ok) return d;
  const { discovery } = d;
  if (!save) return { ok: true, action: "preview", discovery };
  const posts = discovery.found.posts?.dataSourceId;
  if (!posts) return { ok: false, status: 422, error: "No Posts database on this page: is it a copy of the Client Template?", detail: discovery };
  const current = a.notion as { postsDataSourceId?: string } | undefined;
  if (current?.postsDataSourceId === posts) return { ok: true, action: "unchanged", discovery };
  if (current?.postsDataSourceId) {
    return { ok: false, status: 409, error: "This account already points at a different Notion Posts database", detail: { strategy: current.postsDataSourceId, page: posts } };
  }
  const notionConfig = {
    postsDataSourceId: posts,
    topicsDataSourceId: "", // the Client Template has no Topics database (every reader already guards "")
    ...(discovery.found.tree ? { treeDataSourceId: discovery.found.tree.dataSourceId } : {}),
    ...(discovery.found.stories ? { storiesDataSourceId: discovery.found.stories.dataSourceId } : {}),
    ...(discovery.found.calls ? { callsDataSourceId: discovery.found.calls.dataSourceId } : {}),
  };
  await col.updateOne({ id, "notion.postsDataSourceId": { $exists: false } }, { $set: { notion: notionConfig, "activation.notionAt": now, updatedAt: now } });
  return { ok: true, action: "set", discovery };
}

// ── status (read-only) ───────────────────────────────────────────────────────

export interface ActivationStatus {
  exists: boolean;
  protected: boolean;
  linked: boolean;
  account?: AccountSummary;
  deal?: { at: string; hash?: string; plan?: SoldPlan; term?: BillingTerm };
  notion?: { postsDataSourceId: string; tree: boolean; calls: boolean; stories: boolean };
  driveFolderId?: string;
  instagram: { connected: boolean; username?: string };
  baseline?: { baselineId: string; at?: string };
  review?: { reviewId: string };
  initializedAt?: string;
  scheduleApprovedAt?: string;
  homePath?: string;
  references?: string[];
  plan?: { id: string; sharedAt?: string; approvedAt?: string; approved: number; total: number };
  intakeLink: string;
}

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ? String(d) : undefined);

export function activationStatus(a: Record<string, unknown> | null, id: string, appUrl: string): ActivationStatus {
  const intakeLink = `${appUrl.replace(/\/$/, "")}/onboard/${id}`;
  const prot = PROTECTED_ACCOUNTS.has(id);
  if (!a) return { exists: false, protected: prot, linked: false, instagram: { connected: false }, intakeLink };
  const act = a.activation as ActivationRecord | undefined;
  const ig = (a.platforms as { instagram?: { connected?: boolean; username?: string } } | undefined)?.instagram;
  const notion = a.notion as { postsDataSourceId?: string; treeDataSourceId?: string; callsDataSourceId?: string; storiesDataSourceId?: string } | undefined;
  const pkg = a.package as { plan?: SoldPlan } | undefined;
  const bill = a.billing as { term?: BillingTerm } | undefined;
  return {
    exists: true,
    protected: prot,
    linked: Boolean(act),
    account: summary(a),
    ...(act?.dealAt ? { deal: { at: iso(act.dealAt)!, hash: act.dealHash, plan: pkg?.plan, term: bill?.term } } : {}),
    ...(notion?.postsDataSourceId
      ? { notion: { postsDataSourceId: notion.postsDataSourceId, tree: Boolean(notion.treeDataSourceId), calls: Boolean(notion.callsDataSourceId), stories: Boolean(notion.storiesDataSourceId) } }
      : {}),
    ...(a.driveFolderId ? { driveFolderId: String(a.driveFolderId) } : {}),
    instagram: { connected: Boolean(ig?.connected), username: ig?.username },
    ...(act?.baselineId ? { baseline: { baselineId: act.baselineId, at: iso(act.baselineAt) } } : {}),
    ...(act?.reviewId ? { review: { reviewId: act.reviewId } } : {}),
    ...(act?.initializedAt ? { initializedAt: iso(act.initializedAt) } : {}),
    ...(act?.scheduleApprovedAt ? { scheduleApprovedAt: iso(act.scheduleApprovedAt) } : {}),
    ...(((a.clientHome as { references?: { url: string }[] } | undefined)?.references ?? []).length ? { references: (a.clientHome as { references: { url: string }[] }).references.map((r) => r.url) } : {}),
    ...((a.clientHome as { token?: string } | undefined)?.token ? { homePath: `/c/${(a.clientHome as { token: string }).token}` } : {}),
    ...(act?.plan ? { plan: { id: act.plan.id, sharedAt: iso(act.plan.sharedAt), approvedAt: iso(act.plan.approvedAt), approved: act.plan.approved ?? 0, total: act.plan.total ?? 0 } } : {}),
    intakeLink,
  };
}

export const lineageFor = (id: string) => ({ projectId: `activation:${id}` });

// ── A5 baseline: publish pulls it; strategy asks and records the id ──────────

export interface PublishBaselineReply {
  status: "captured" | "exists" | "dry-run" | "failed";
  error?: string;
  baseline?: { baselineId: string; capturedAt: string; windowStart: string; windowEnd: string; posts: unknown[]; account?: Record<string, unknown> };
}
export type PublishCall = (path: string, body: unknown) => Promise<{ status: number; body: PublishBaselineReply }>;

export type BaselineResult = { ok: true; reply: PublishBaselineReply } | DoorError;

export async function requestBaseline(col: AccountsCol, publish: PublishCall, id: string, opts: { dryRun?: boolean; force?: boolean; days?: number }, now = new Date()): Promise<BaselineResult> {
  const a = await linkedAccount(col, id);
  if (isErr(a)) return a;
  const ig = (a.platforms as { instagram?: { connected?: boolean } } | undefined)?.instagram;
  if (!ig?.connected) return { ok: false, status: 409, error: "Instagram not connected yet: the client opens the intake link first" };
  let r: { status: number; body: PublishBaselineReply };
  try {
    r = await publish(`/api/baseline/${encodeURIComponent(id)}`, { dryRun: Boolean(opts.dryRun), force: Boolean(opts.force), ...(opts.days ? { days: opts.days } : {}) });
  } catch (err) {
    return { ok: false, status: 502, error: `publish unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (r.status >= 400 || r.body.status === "failed") {
    return { ok: false, status: 502, error: `publish: ${r.body.error ?? `HTTP ${r.status}`}` };
  }
  const b = r.body.baseline;
  if (!opts.dryRun && b?.baselineId && (r.body.status === "captured" || r.body.status === "exists")) {
    await col.updateOne({ id }, { $set: { "activation.baselineId": b.baselineId, "activation.baselineAt": new Date(b.capturedAt ?? now), updatedAt: now } });
  }
  return { ok: true, reply: r.body };
}

// ── A6 intake review: analyze sends it; strategy keeps it ────────────────────

export interface ReviewsCol {
  findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export interface IntakeReviewInput {
  baselineId?: string;
  summary: string;
  ownPosts: unknown[];
  references: unknown[];
  candidateSituations?: unknown[];
  costUsd?: number;
  promptVersions?: Record<string, string>;
}

export type ReviewResult = { ok: true; action: "stored" | "unchanged"; reviewId: string } | DoorError;

export async function storeIntakeReview(accounts: AccountsCol, reviews: ReviewsCol, id: string, review: IntakeReviewInput, now = new Date()): Promise<ReviewResult> {
  if (!review || typeof review.summary !== "string" || !Array.isArray(review.ownPosts) || !Array.isArray(review.references)) {
    return { ok: false, status: 400, error: "review needs summary, ownPosts[], references[]" };
  }
  const a = await linkedAccount(accounts, id);
  if (isErr(a)) return a;
  const hash = createHash("sha256").update(JSON.stringify(review)).digest("hex").slice(0, 16);
  const reviewId = `intake_${id}`;
  const existing = await reviews.findOne({ id: reviewId });
  if (existing?.hash === hash) return { ok: true, action: "unchanged", reviewId };
  await reviews.updateOne(
    { id: reviewId },
    {
      $set: { id: reviewId, accountId: id, hash, review, receivedAt: now, version: Number(existing?.version ?? 0) + 1 },
      ...(existing ? { $push: { history: { hash: existing.hash, receivedAt: existing.receivedAt } } } : {}),
    },
    { upsert: true }
  );
  await accounts.updateOne({ id }, { $set: { "activation.reviewId": reviewId, updatedAt: now } });
  return { ok: true, action: "stored", reviewId };
}

// ── the client home (Waterline home): one token per account ──────────────────

export type HomeResult = { ok: true; action: "created" | "exists"; token: string; path: string } | DoorError;

/** What onboard tells the home about the setup call: the time booked on the sales call, or the booking link. */
export interface HomeExtras {
  setupCall?: { start: string; minutes?: number; joinUrl?: string } | null;
  bookingUrl?: string | null;
}

function homeExtrasSet(x?: HomeExtras): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  if (!x) return set;
  if (x.setupCall && !Number.isNaN(Date.parse(x.setupCall.start))) {
    set["clientHome.setupCall"] = { start: x.setupCall.start, minutes: Number(x.setupCall.minutes) > 0 ? Number(x.setupCall.minutes) : 45, ...(x.setupCall.joinUrl ? { joinUrl: x.setupCall.joinUrl } : {}) };
  }
  if (x.bookingUrl && /^https:\/\//.test(x.bookingUrl)) set["clientHome.bookingUrl"] = x.bookingUrl;
  return set;
}

export async function ensureClientHome(col: AccountsCol, id: string, newToken: () => string, now = new Date(), extras?: HomeExtras): Promise<HomeResult> {
  const a = await linkedAccount(col, id);
  if (isErr(a)) return a;
  const extra = homeExtrasSet(extras);
  const existing = (a.clientHome as { token?: string } | undefined)?.token;
  if (existing) {
    if (Object.keys(extra).length) await col.updateOne({ id }, { $set: extra });
    return { ok: true, action: "exists", token: existing, path: `/c/${existing}` };
  }
  const token = newToken();
  await col.updateOne({ id, "clientHome.token": { $exists: false } }, { $set: { clientHome: { token, createdAt: now }, updatedAt: now } });
  const after = await col.findOne({ id });
  const t = (after?.clientHome as { token?: string } | undefined)?.token ?? token;
  if (Object.keys(extra).length) await col.updateOne({ id }, { $set: extra });
  return { ok: true, action: "created", token: t, path: `/c/${t}` };
}
