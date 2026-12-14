/**
 * Instagram → Mongo metrics sync for one account.
 *
 * Shared by POST /api/accounts/[id]/posts/sync (UI button, nightly orchestrator)
 * and the MCP sync_metrics tool, so both run the exact same path.
 */
import { getAccountById } from "@/lib/mongodb/accounts";
import { loadIgCredentials, unavailableStatus } from "@/lib/platforms/credentials";
import { upsertPosts } from "@/lib/mongodb/posts";
import { fetchPostInsights } from "@/lib/platforms/instagram";
import type { Post } from "@/lib/types/post";

export class SyncError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function syncAccountPosts(
  accountId: string,
  opts: { limit?: number; postIds?: string[] } = {}
): Promise<{ synced: number; new: number }> {
  const account = await getAccountById(accountId);
  if (!account) throw new SyncError(`Account "${accountId}" not found`, 404);

  // MIGRATION FLAG (Strategy→Publish split, Step 2): when METRICS_SOURCE_URL is
  // set, metrics come from the publish service's read API instead of Strategy
  // calling the Instagram Graph API itself. Unset = legacy path, unchanged.
  if (process.env.METRICS_SOURCE_URL) {
    return syncFromPublish(accountId, opts);
  }

  const instagram = account.platforms?.instagram;
  if (!instagram?.connected) {
    throw new SyncError("Instagram not connected for this account", 400);
  }
  const ig = await loadIgCredentials(accountId);
  if (!ig.ok) throw new SyncError(ig.error, unavailableStatus(ig, 400));

  const result = await fetchPostInsights({
    credentials: ig.creds,
    limit: opts.limit,
  });
  if (result.error) throw new SyncError(result.error, 500);

  let postsToSync = result.data;
  if (opts.postIds && opts.postIds.length > 0) {
    const selected = new Set(opts.postIds);
    postsToSync = result.data.filter((p) => selected.has(p.id));
  }

  const posts: Omit<Post, "_id">[] = postsToSync.map((p) => ({
    accountId,
    instagramId: p.id,
    mediaType: p.mediaType as "VIDEO" | "IMAGE" | "CAROUSEL_ALBUM",
    mediaUrl: p.thumbnailUrl,
    thumbnailUrl: p.thumbnailUrl,
    caption: p.caption || undefined,
    permalink: `https://www.instagram.com/p/${p.id}/`,
    postedAt: new Date(p.timestamp),
    metrics: {
      likes: p.likes,
      comments: p.comments,
      reach: p.reach,
      impressions: p.impressions,
      engagement: p.engagement,
      videoViews: p.videoViews || undefined,
      saves: p.saves,
      shares: p.shares,
    },
    syncedAt: new Date(),
    updatedAt: new Date(),
  }));

  return upsertPosts(posts);
}

interface PublishSnapshot {
  platformPostId: string;
  permalink: string;
  mediaType: "carousel" | "reel" | "image" | "story";
  caption?: string;
  postedAt: string;
  metrics: {
    reach: number;
    views?: number;
    likes: number;
    comments: number;
    saves?: number;
    shares?: number;
  };
}

/** Step-2 path: publish owns the platform fetch; Strategy consumes raw snapshots. */
async function syncFromPublish(
  accountId: string,
  opts: { limit?: number; postIds?: string[] }
): Promise<{ synced: number; new: number }> {
  const base = process.env.METRICS_SOURCE_URL!.replace(/\/$/, "");
  const res = await fetch(`${base}/api/accounts/${accountId}/metrics`, {
    headers: { authorization: `Bearer ${process.env.PUBLISH_API_KEY ?? ""}` },
  });
  if (!res.ok) throw new SyncError(`publish metrics source responded ${res.status}`, 502);

  let snaps = ((await res.json()) as { posts: PublishSnapshot[] }).posts;
  if (opts.postIds && opts.postIds.length > 0) {
    const selected = new Set(opts.postIds);
    snaps = snaps.filter((s) => selected.has(s.platformPostId));
  }
  if (opts.limit) snaps = snaps.slice(0, opts.limit);

  // Map to the Post read model. Keys publish doesn't carry (thumbnailUrl,
  // mediaUrl) are omitted entirely so upsertPosts' $set never clobbers them.
  const now = new Date();
  const posts = snaps.map((s) => ({
    accountId,
    instagramId: s.platformPostId,
    mediaType: (s.mediaType === "reel"
      ? "VIDEO"
      : s.mediaType === "carousel"
        ? "CAROUSEL_ALBUM"
        : "IMAGE") as Post["mediaType"],
    permalink: s.permalink,
    ...(s.caption ? { caption: s.caption } : {}),
    postedAt: new Date(s.postedAt),
    metrics: {
      likes: s.metrics.likes,
      comments: s.metrics.comments,
      reach: s.metrics.reach,
      impressions: s.metrics.views, // legacy field; views-backed since IG retired impressions
      engagement: s.metrics.likes + s.metrics.comments + (s.metrics.shares ?? 0),
      videoViews: s.metrics.views,
      saves: s.metrics.saves ?? 0, // match legacy path (writes 0, not null/absent)
      shares: s.metrics.shares ?? 0,
    },
    syncedAt: now,
    updatedAt: now,
  })) as Omit<Post, "_id">[];

  return upsertPosts(posts);
}
