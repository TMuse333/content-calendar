/**
 * Strategy → publish handover for carousels (Checkpoint 2 of
 * publish/docs/PLAN-carousels-logins-tagging.md).
 *
 * Strategy DECIDES what posts and when (Notion); publish DOES the posting.
 * Strategy no longer calls Instagram for carousels — it hands publish a job:
 *
 *   Notion slides ──sharp→JPEG──► Vercel Blob (durable; Notion's signed URLs
 *   expire within minutes and publish never reads Notion)
 *   ──► publish POST /api/jobs (create) · PATCH (update/cancel) · POST …/run (send now)
 *
 * Two entry points:
 *   enqueueScheduled()  nightly (orchestrator 23:30) + manual route. Posts with
 *                       Status=Scheduled become jobs for their post date at
 *                       20:00 UTC (or the next 20:00 if that's past).
 *   sendNow()           the manual button + MCP publish_post: job for "now",
 *                       then run it immediately on publish.
 *
 * Tags: passthrough.nicheNodeId stays null until Checkpoint 4 (tree node);
 * format is deliberately left out for now (Thomas, 2026-12-13).
 */
import { createHash } from "crypto";
import sharp from "sharp";
import { put } from "@vercel/blob";
import { getAccounts, getAccountById } from "@/lib/mongodb/accounts";
import { getPosts, getPostById, updatePostStatus } from "@/lib/notion";
import { getNotionClient } from "@/lib/notion/client";
import type { NotionConfig, NotionPost, PostStatus } from "@/lib/notion/types";
import { fetchAllJobs, publishBase, type PublishJob } from "./writeback";

export const MAX_SLIDES = 10;
const POST_HOUR_UTC = 20;

// ─── pure helpers (unit-tested) ──────────────────────────────────────────────

export function slideSources(post: Pick<NotionPost, "previewUrls" | "previewUrl">): string[] {
  return post.previewUrls?.length ? post.previewUrls : post.previewUrl ? [post.previewUrl] : [];
}

/**
 * Stable identity of a post's slides. Notion re-signs file URLs on every
 * read, so compare URL paths (the file's identity) without the query string.
 */
export function slideFingerprint(sources: string[]): string {
  const ids = sources.map((u) => u.split("?")[0]);
  return createHash("sha1").update(ids.join("\n")).digest("hex").slice(0, 10);
}

/** The fingerprint embedded in hosted slide URLs: …/carousel/<acct>/<post>/<fp>/slide-N.jpg */
export function fingerprintOfHosted(urls: string[] | undefined): string | null {
  const m = urls?.[0]?.match(/\/carousel\/[^/]+\/[^/]+\/([a-f0-9]{10})\/slide-/);
  return m ? m[1] : null;
}

/** Next 20:00 UTC strictly after `now`. */
export function nextPostTime(now: Date): Date {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), POST_HOUR_UTC));
  if (t <= now) t.setUTCDate(t.getUTCDate() + 1);
  return t;
}

/** Post date (YYYY-MM-DD) at 20:00 UTC; if that's not in the future, the next 20:00. */
export function desiredScheduledFor(postDate: string | undefined, now: Date): string {
  if (postDate && /^\d{4}-\d{2}-\d{2}/.test(postDate)) {
    const d = new Date(`${postDate.slice(0, 10)}T${String(POST_HOUR_UTC).padStart(2, "0")}:00:00.000Z`);
    if (d > now) return d.toISOString();
  }
  return nextPostTime(now).toISOString();
}

/** Why this post can't be a carousel job (empty = it can). */
export function postProblems(post: NotionPost): string[] {
  const problems: string[] = [];
  if (post.igPostLink) problems.push(`already posted: ${post.igPostLink}`);
  const n = slideSources(post).length;
  if (n === 0) problems.push("no slides attached in Notion");
  if (n > MAX_SLIDES) problems.push(`${n} slides — Instagram allows ${MAX_SLIDES}`);
  if (!post.caption?.trim()) problems.push("no caption");
  return problems;
}

export type Action = "create" | "update" | "cancel" | "skip";
export interface Decision {
  action: Action;
  reason: string;
  scheduledFor?: string;
  changes?: ("caption" | "slides" | "date")[];
}

/**
 * The handover decision for one post (or one orphaned job). `post` undefined
 * = the job's Notion post is no longer Scheduled. `job` must carry the FULL
 * caption (GET /api/jobs/:id), not the listing's truncated one.
 */
export function decide(post: NotionPost | undefined, job: PublishJob | undefined, now: Date): Decision {
  if (!post) {
    if (job && job.status === "scheduled" && job.kind === "carousel") {
      return { action: "cancel", reason: "Notion post is no longer Scheduled" };
    }
    return { action: "skip", reason: "nothing to do" };
  }

  const problems = postProblems(post);
  if (problems.length) return { action: "skip", reason: problems.join("; ") };

  const desired = desiredScheduledFor(post.postDate, now);
  if (!job) return { action: "create", reason: "new Scheduled post", scheduledFor: desired };

  if ((job.kind ?? "reel") !== "carousel") return { action: "skip", reason: `post already has a ${job.kind ?? "reel"} job` };
  if (job.status === "published" || job.status === "publishing") return { action: "skip", reason: `job is ${job.status}` };
  if (job.status === "failed") return { action: "skip", reason: "last attempt failed — needs a look in publish" };
  if (job.status === "canceled") return { action: "skip", reason: "job was canceled — one job per post, re-enable by hand" };

  const changes: Decision["changes"] = [];
  if ((job.payload?.caption ?? "") !== (post.caption ?? "")) changes.push("caption");
  if (fingerprintOfHosted(job.payload?.slides) !== slideFingerprint(slideSources(post))) changes.push("slides");
  const current = job.scheduledFor ? new Date(job.scheduledFor) : null;
  if (current && current > now && current.toISOString() !== desired) changes.push("date");

  if (changes.length === 0) return { action: "skip", reason: "job up to date" };
  return { action: "update", reason: `changed: ${changes.join(", ")}`, scheduledFor: desired, changes };
}

// ─── publish API ─────────────────────────────────────────────────────────────

async function publishApi<T>(path: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; body: T }> {
  const res = await fetch(`${publishBase()}${path}`, {
    method: init?.method ?? "GET",
    headers: { authorization: `Bearer ${process.env.PUBLISH_API_KEY ?? ""}`, "content-type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  if (!(res.headers.get("content-type") ?? "").includes("json")) {
    throw new Error(`publish ${path}: HTTP ${res.status} non-JSON response`);
  }
  return { status: res.status, body: (await res.json()) as T };
}

async function fullJob(jobId: string): Promise<PublishJob> {
  const r = await publishApi<PublishJob & { error?: string }>(`/api/jobs/${jobId}`);
  if (r.status !== 200) throw new Error(`publish job ${jobId}: HTTP ${r.status} ${r.body.error ?? ""}`);
  return r.body;
}

const normId = (id: string) => id.replace(/-/g, "").toLowerCase();

// ─── slide hosting ───────────────────────────────────────────────────────────

/** Notion slides → JPEG → public Blob, under a fingerprinted path. */
export async function hostSlides(accountId: string, postId: string, sources: string[]): Promise<string[]> {
  const fp = slideFingerprint(sources);
  const urls: string[] = [];
  for (let i = 0; i < sources.length; i++) {
    const res = await fetch(sources[i]);
    if (!res.ok) throw new Error(`slide ${i + 1} download failed (HTTP ${res.status})`);
    const jpeg = await sharp(Buffer.from(await res.arrayBuffer())).jpeg({ quality: 90 }).toBuffer();
    const blob = await put(`carousel/${accountId}/${normId(postId)}/${fp}/slide-${i + 1}.jpg`, jpeg, {
      access: "public",
      contentType: "image/jpeg",
      allowOverwrite: true,
    });
    urls.push(blob.url);
  }
  return urls;
}

// ─── accounts ────────────────────────────────────────────────────────────────

interface Target {
  accountId: string;
  notion: NotionConfig;
  igUsername?: string;
}

function targetOf(account: unknown): Target | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const a = account as any;
  const ds = a?.notion?.postsDataSourceId;
  const ig = a?.platforms?.instagram;
  if (!ds || !ig?.connected) return null;
  return {
    accountId: a.id,
    notion: { postsDataSourceId: ds, topicsDataSourceId: a.notion.topicsDataSourceId || "" },
    igUsername: ig.username,
  };
}

// ─── nightly handover ────────────────────────────────────────────────────────

export interface HandoverRow {
  accountId: string;
  postId: string;
  title?: string;
  action: Action;
  reason: string;
  scheduledFor?: string;
  slides?: number;
  jobId?: string;
  error?: string;
}

export interface HandoverReport {
  dryRun: boolean;
  ranAt: string;
  rows: HandoverRow[];
  errors: number;
}

/**
 * Hand every Scheduled carousel to publish. Dry run reads Notion + publish's
 * ledger and reports decisions; it uploads nothing and writes nothing.
 * `simulateScheduled` (dry run only): treat these Notion post ids as if they
 * were Scheduled — exercises the decisions on real posts without editing Notion.
 */
export async function enqueueScheduled(opts: {
  dryRun?: boolean;
  now?: Date;
  simulateScheduled?: string[];
} = {}): Promise<HandoverReport> {
  const dryRun = Boolean(opts.dryRun);
  if (opts.simulateScheduled?.length && !dryRun) throw new Error("simulateScheduled is dry-run only");
  const now = opts.now ?? new Date();
  const rows: HandoverRow[] = [];

  // Fail closed: no ledger, no handover (we'd risk duplicate or stale jobs).
  const jobs = await fetchAllJobs();
  const jobByPost = new Map<string, PublishJob>();
  for (const j of jobs) if (j.notionPostId) jobByPost.set(normId(j.notionPostId), j);

  const targets = (await getAccounts()).map(targetOf).filter((t): t is Target => t !== null);

  for (const t of targets) {
    let scheduled: NotionPost[];
    try {
      scheduled = await getPosts(t.notion, { status: "Scheduled" });
      for (const id of opts.simulateScheduled ?? []) {
        if (scheduled.some((p) => normId(p.id) === normId(id))) continue;
        const p = await getPostById(t.notion, id);
        if (p) scheduled.push({ ...p, status: "Scheduled" as PostStatus });
      }
    } catch (err) {
      rows.push({ accountId: t.accountId, postId: "-", action: "skip", reason: "Notion read failed", error: err instanceof Error ? err.message : String(err) });
      continue;
    }

    const seen = new Set<string>();
    for (const post of scheduled) {
      seen.add(normId(post.id));
      const listed = jobByPost.get(normId(post.id));
      const row: HandoverRow = { accountId: t.accountId, postId: post.id, title: post.title, action: "skip", reason: "" };
      try {
        const job = listed && listed.status === "scheduled" ? await fullJob(listed.jobId) : listed;
        const d = decide(post, job, now);
        Object.assign(row, { action: d.action, reason: d.reason, scheduledFor: d.scheduledFor, jobId: job?.jobId, slides: slideSources(post).length });
        if (!dryRun && d.action === "create") {
          const slides = await hostSlides(t.accountId, post.id, slideSources(post));
          const r = await publishApi<{ jobId?: string; error?: string }>("/api/jobs", {
            method: "POST",
            body: {
              kind: "carousel",
              accountId: t.accountId,
              notionPostId: post.id,
              slides,
              caption: post.caption ?? "",
              scheduledFor: d.scheduledFor,
              passthrough: { nicheNodeId: null },
            },
          });
          if (r.status >= 300) throw new Error(`create: HTTP ${r.status} ${r.body.error ?? ""}`);
          row.jobId = r.body.jobId;
        } else if (!dryRun && d.action === "update" && job) {
          const patch: Record<string, unknown> = { scheduledFor: d.scheduledFor };
          if (d.changes?.includes("caption") || d.changes?.includes("slides")) {
            const slides = d.changes.includes("slides")
              ? await hostSlides(t.accountId, post.id, slideSources(post))
              : job.payload?.slides ?? [];
            patch.payload = { slides, caption: post.caption ?? "" };
          }
          const r = await publishApi<{ error?: string }>(`/api/jobs/${job.jobId}`, { method: "PATCH", body: patch });
          if (r.status >= 300) throw new Error(`update: HTTP ${r.status} ${r.body.error ?? ""}`);
        }
      } catch (err) {
        row.error = err instanceof Error ? err.message : String(err);
      }
      rows.push(row);
    }

    // Jobs whose Notion post left Scheduled → cancel (carousel + still scheduled only).
    for (const job of jobs) {
      if (job.accountId !== t.accountId || !job.notionPostId || seen.has(normId(job.notionPostId))) continue;
      const d = decide(undefined, job, now);
      if (d.action !== "cancel") continue;
      const row: HandoverRow = { accountId: t.accountId, postId: job.notionPostId, action: "cancel", reason: d.reason, jobId: job.jobId };
      if (!dryRun) {
        try {
          const r = await publishApi<{ error?: string }>(`/api/jobs/${job.jobId}`, { method: "PATCH", body: { status: "canceled" } });
          if (r.status >= 300) throw new Error(`cancel: HTTP ${r.status} ${r.body.error ?? ""}`);
        } catch (err) {
          row.error = err instanceof Error ? err.message : String(err);
        }
      }
      rows.push(row);
    }
  }

  return { dryRun, ranAt: now.toISOString(), rows, errors: rows.filter((r) => r.error).length };
}

// ─── send now (manual button + MCP publish_post) ─────────────────────────────

export interface SendNowResult {
  dryRun: boolean;
  accountId: string;
  postId: string;
  title?: string;
  instagram?: string;
  plan: "create-and-run" | "update-and-run" | "run-existing";
  slides: number;
  captionChars: number;
  jobId?: string;
  permalink?: string;
  notionUpdated?: boolean;
  warning?: string;
}

export class SendNowError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * Post one Notion carousel NOW through publish. Refuses (SendNowError) when
 * the post isn't in an allowed status, can't be a carousel, or already has a
 * job that isn't "scheduled". Dry run uploads nothing and writes nothing.
 */
export async function sendNow(
  accountId: string,
  postId: string,
  opts: { dryRun?: boolean; allowedStatuses: PostStatus[] }
): Promise<SendNowResult> {
  const t = targetOf(await getAccountById(accountId));
  if (!t) throw new SendNowError(`Account "${accountId}" needs Notion config and a connected Instagram`, 400);
  const post = await getPostById(t.notion, postId);
  if (!post) throw new SendNowError("Post not found in Notion", 404);
  if (!opts.allowedStatuses.includes(post.status)) {
    throw new SendNowError(`Post is "${post.status}" — must be ${opts.allowedStatuses.join(" or ")}`, 400);
  }
  const problems = postProblems(post);
  if (problems.length) throw new SendNowError(`Not sent: ${problems.join("; ")}`, problems[0].startsWith("already") ? 409 : 400);

  const listed = (await fetchAllJobs()).find((j) => j.notionPostId && normId(j.notionPostId) === normId(post.id));
  if (listed && (listed.kind ?? "reel") !== "carousel") throw new SendNowError(`Post already has a ${listed.kind ?? "reel"} job in publish`, 409);
  if (listed && listed.status !== "scheduled") {
    throw new SendNowError(`Post's publish job is "${listed.status}" — not sending again (check publish first)`, 409);
  }
  const job = listed ? await fullJob(listed.jobId) : undefined;
  const sources = slideSources(post);
  const needsUpdate =
    job && ((job.payload?.caption ?? "") !== (post.caption ?? "") || fingerprintOfHosted(job.payload?.slides) !== slideFingerprint(sources));

  const base: SendNowResult = {
    dryRun: Boolean(opts.dryRun),
    accountId,
    postId: post.id,
    title: post.title,
    instagram: t.igUsername,
    plan: !job ? "create-and-run" : needsUpdate ? "update-and-run" : "run-existing",
    slides: sources.length,
    captionChars: (post.caption ?? "").length,
    jobId: job?.jobId,
  };
  if (opts.dryRun) return base;

  const nowIso = new Date().toISOString();
  let jobId = job?.jobId;
  if (!job) {
    const slides = await hostSlides(accountId, post.id, sources);
    const r = await publishApi<{ jobId?: string; error?: string }>("/api/jobs", {
      method: "POST",
      body: { kind: "carousel", accountId, notionPostId: post.id, slides, caption: post.caption ?? "", scheduledFor: nowIso, passthrough: { nicheNodeId: null } },
    });
    if (r.status >= 300 || !r.body.jobId) throw new SendNowError(`publish refused the job: ${r.body.error ?? `HTTP ${r.status}`}`, 502);
    jobId = r.body.jobId;
  } else {
    const patch: Record<string, unknown> = { scheduledFor: nowIso };
    if (needsUpdate) {
      const slides = fingerprintOfHosted(job.payload?.slides) !== slideFingerprint(sources) ? await hostSlides(accountId, post.id, sources) : job.payload?.slides;
      patch.payload = { slides, caption: post.caption ?? "" };
    }
    const r = await publishApi<{ error?: string }>(`/api/jobs/${job.jobId}`, { method: "PATCH", body: patch });
    if (r.status >= 300) throw new SendNowError(`publish refused the update: ${r.body.error ?? `HTTP ${r.status}`}`, 502);
  }

  const run = await publishApi<{ outcome?: string; permalink?: string; error?: string; status?: string }>(`/api/jobs/${jobId}/run`, { method: "POST", body: {} });
  if (run.status !== 200 || run.body.outcome !== "published" || !run.body.permalink) {
    const stuck = run.body.status === "publishing" ? " The job is stuck at the container stage — it may be live; check Instagram before anything else." : "";
    throw new SendNowError(`Instagram publish failed: ${run.body.error ?? `HTTP ${run.status}`}.${stuck} Do not retry blindly.`, 502);
  }

  // It's live. A Notion write-back failure must NOT read as a failed publish.
  // (The 23:30 write-back also catches it.)
  const out: SendNowResult = { ...base, jobId, permalink: run.body.permalink, notionUpdated: true };
  try {
    await updatePostStatus(t.notion, post.id, "Posted");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (getNotionClient().pages as any).update({ page_id: post.id, properties: { "IG post link": { url: run.body.permalink } } });
  } catch (err) {
    out.notionUpdated = false;
    out.warning = `Posted, but Notion write-back failed (${err instanceof Error ? err.message : "error"}); the 23:30 write-back will retry.`;
  }
  return out;
}
