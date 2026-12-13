/**
 * Publish → Notion write-back (Strategy→Publish split).
 *
 * The publish app posts reels from its own ledger and never touches Notion
 * (Notion writes stay in strategy-app). So a reel it publishes stays
 * "Approved"/"Scheduled" in Notion with no IG link — invisible to everything
 * that reads Notion "Posted", and re-publishable by this app's carousel paths,
 * which only skip a post once it has an IG link.
 *
 * This closes the loop: read publish's ledger, and for every published job
 * with a notionPostId, set that Notion post to Status=Posted + IG post link.
 *
 * Safety:
 *  - Read-only on publish (GET /api/jobs).
 *  - Only touches Notion pages that belong to the job account's own posts
 *    data source (getPostById checks the parent).
 *  - Never overwrites an existing, different IG link — reported as a conflict.
 *  - Idempotent: a post already Posted with the same link is skipped.
 *  - Every write returns the row's previous Status + IG link, so it can be
 *    put back exactly with revertWriteback().
 */
import { getAccountById } from "@/lib/mongodb/accounts";
import { getPostById, updatePostStatus } from "@/lib/notion";
import { getNotionClient } from "@/lib/notion/client";
import type { NotionConfig, PostStatus } from "@/lib/notion/types";

export interface PublishJob {
  jobId: string;
  accountId: string;
  notionPostId?: string;
  kind?: "reel" | "carousel"; // absent on rows from before carousels = reel
  status: string;
  scheduledFor?: string;
  payload?: { caption: string; slides?: string[]; videoUrl?: string };
  result?: { platformPostId: string; permalink: string; publishedAt: string };
}

export interface WritebackChange {
  accountId: string;
  notionPostId: string;
  jobId: string;
  title?: string;
  /** What the row held before (for undo). */
  before: { status: PostStatus; igPostLink: string | null };
  after: { status: "Posted"; igPostLink: string };
}

export interface WritebackResult {
  dryRun: boolean;
  checked: number;
  /** Written (or, in dry run, would be written). */
  changes: WritebackChange[];
  alreadyPosted: number;
  /** Row has a different IG link than publish's permalink — left alone. */
  conflicts: { notionPostId: string; jobId: string; notionLink: string; publishLink: string }[];
  skipped: { jobId: string; reason: string }[];
  errors: { jobId: string; error: string }[];
}

export function publishBase(): string {
  const base = process.env.PUBLISH_SERVICE_URL || process.env.METRICS_SOURCE_URL;
  if (!base) throw new Error("PUBLISH_SERVICE_URL (or METRICS_SOURCE_URL) not set");
  return base.replace(/\/$/, "");
}

export async function fetchAllJobs(): Promise<PublishJob[]> {
  const res = await fetch(`${publishBase()}/api/jobs`, {
    headers: { authorization: `Bearer ${process.env.PUBLISH_API_KEY ?? ""}` },
    cache: "no-store",
  });
  if (!(res.headers.get("content-type") ?? "").includes("json")) {
    throw new Error(`publish /api/jobs: HTTP ${res.status} non-JSON response`);
  }
  if (!res.ok) throw new Error(`publish /api/jobs: HTTP ${res.status}`);
  return ((await res.json()) as { jobs: PublishJob[] }).jobs;
}

async function fetchPublishedJobs(): Promise<PublishJob[]> {
  return (await fetchAllJobs()).filter((j) => j.status === "published");
}

const normId = (id: string) => id.replace(/-/g, "").toLowerCase();

export interface PublishOwnership {
  /** The publish job for this Notion post, if the publish app owns it. */
  ownerOf(notionPostId: string): { jobId: string; status: string } | null;
}

/**
 * Double-post guard. Any Notion post with a live job in the publish app's
 * ledger (scheduled, publishing, published or failed — anything but
 * canceled) belongs to the publish app; this app's posting paths must skip
 * it. THROWS when the ledger can't be read: callers fail closed (don't post),
 * because a skipped post is recoverable and a double post isn't.
 */
export async function getPublishOwnership(): Promise<PublishOwnership> {
  const owned = new Map<string, { jobId: string; status: string }>();
  for (const j of await fetchAllJobs()) {
    if (j.notionPostId && j.status !== "canceled") owned.set(normId(j.notionPostId), { jobId: j.jobId, status: j.status });
  }
  return { ownerOf: (id) => owned.get(normId(id)) ?? null };
}

export const ownershipBlocker = (o: { jobId: string; status: string }) =>
  `Owned by the publish app (job ${o.jobId}, ${o.status}) — it posts this one, not Strategy`;

export const LEDGER_UNREACHABLE =
  "Can't read the publish app's job list, so can't rule out a double post — not publishing";

const sameLink = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

async function setNotionRow(config: NotionConfig, postId: string, status: PostStatus, igPostLink: string | null) {
  await updatePostStatus(config, postId, status);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (getNotionClient().pages as any).update({
    page_id: postId,
    properties: { "IG post link": { url: igPostLink } },
  });
}

export async function syncPublishedToNotion(opts: { dryRun?: boolean } = {}): Promise<WritebackResult> {
  const dryRun = Boolean(opts.dryRun);
  const result: WritebackResult = {
    dryRun,
    checked: 0,
    changes: [],
    alreadyPosted: 0,
    conflicts: [],
    skipped: [],
    errors: [],
  };

  const jobs = await fetchPublishedJobs();
  result.checked = jobs.length;
  const configs = new Map<string, NotionConfig | null>();

  for (const job of jobs) {
    const permalink = job.result?.permalink;
    if (!job.notionPostId) {
      result.skipped.push({ jobId: job.jobId, reason: "no notionPostId" });
      continue;
    }
    if (!permalink) {
      result.skipped.push({ jobId: job.jobId, reason: "published but no permalink" });
      continue;
    }

    try {
      if (!configs.has(job.accountId)) {
        const account = await getAccountById(job.accountId);
        const ds = account?.notion?.postsDataSourceId;
        configs.set(
          job.accountId,
          ds ? { postsDataSourceId: ds, topicsDataSourceId: account?.notion?.topicsDataSourceId || "" } : null
        );
      }
      const config = configs.get(job.accountId);
      if (!config) {
        result.skipped.push({ jobId: job.jobId, reason: `account "${job.accountId}" has no Notion config` });
        continue;
      }

      const post = await getPostById(config, job.notionPostId);
      if (!post) {
        result.skipped.push({ jobId: job.jobId, reason: "Notion post not found in this account's posts" });
        continue;
      }

      const link = post.igPostLink ?? null;
      if (link && !sameLink(link, permalink)) {
        result.conflicts.push({ notionPostId: post.id, jobId: job.jobId, notionLink: link, publishLink: permalink });
        continue;
      }
      if (post.status === "Posted" && link) {
        result.alreadyPosted++;
        continue;
      }

      const change: WritebackChange = {
        accountId: job.accountId,
        notionPostId: post.id,
        jobId: job.jobId,
        title: post.title,
        before: { status: post.status, igPostLink: link },
        after: { status: "Posted", igPostLink: permalink },
      };

      if (!dryRun) {
        await setNotionRow(config, post.id, "Posted", permalink);
        console.log(`[writeback] ${job.accountId} "${post.title}" ${JSON.stringify(change.before)} -> Posted ${permalink}`);
      }
      result.changes.push(change);
    } catch (err) {
      result.errors.push({ jobId: job.jobId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return result;
}

/**
 * Undo: put rows back to the `before` values a previous run returned.
 * Pass the `changes` array from that run's response unchanged.
 */
export async function revertWriteback(
  changes: Pick<WritebackChange, "accountId" | "notionPostId" | "before">[]
): Promise<{ reverted: string[]; errors: { notionPostId: string; error: string }[] }> {
  const reverted: string[] = [];
  const errors: { notionPostId: string; error: string }[] = [];

  for (const c of changes) {
    try {
      const account = await getAccountById(c.accountId);
      const ds = account?.notion?.postsDataSourceId;
      if (!ds) throw new Error(`account "${c.accountId}" has no Notion config`);
      const config: NotionConfig = { postsDataSourceId: ds, topicsDataSourceId: account?.notion?.topicsDataSourceId || "" };
      // Ownership check before writing anything.
      if (!(await getPostById(config, c.notionPostId))) throw new Error("Notion post not found in this account's posts");
      await setNotionRow(config, c.notionPostId, c.before.status, c.before.igPostLink);
      reverted.push(c.notionPostId);
    } catch (err) {
      errors.push({ notionPostId: c.notionPostId, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { reverted, errors };
}
