/**
 * MCP v0 — read-only tools for the strategy app.
 *
 * Surface for Claude on web/phone: "how are Greg's posts doing?",
 * "what's uncovered on the tree?", "what's coming up?".
 *
 * Hard rules for this file:
 *   - READ ONLY. No tool here writes to Notion, Mongo, Drive, or Instagram.
 *   - No publishing surface: nothing can arm, schedule, or publish a post.
 *   - No credentials in any output: access tokens, recording URLs, and other
 *     secret-shaped fields are stripped before returning.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { getAccounts, getAccountById } from "@/lib/mongodb/accounts";
import { getPosts as getIgPosts, getPostStats } from "@/lib/mongodb/posts";
import { getPosts as getNotionPosts } from "@/lib/notion";
import { getCalls } from "@/lib/notion/calls";
import type { NotionConfig } from "@/lib/notion/types";
import { getAccountTree } from "@/lib/strategy-lists/tree";
import { listItems } from "@/lib/strategy-lists/store";
import { isListKind, LIST_KINDS } from "@/lib/strategy-lists/types";
import { listBatches } from "@/lib/batches/store";
import {
  classifyPostKind,
  findSilentNodes,
  indexNotionByLink,
  storyVsListingRatio,
  summarizeByKind,
} from "./summarize";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAccount = any;

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

/** Account + its Notion config, or a thrown error naming what's missing. */
async function requireAccount(accountId: string): Promise<{ account: AnyAccount; notion: NotionConfig }> {
  const account = (await getAccountById(accountId)) as AnyAccount;
  if (!account) throw new Error(`Account "${accountId}" not found — use list_accounts for valid ids`);
  const notion = account.notion as NotionConfig | undefined;
  if (!notion?.postsDataSourceId && !notion?.treeDataSourceId) {
    throw new Error(`Account "${accountId}" has no Notion config`);
  }
  return { account, notion: notion as NotionConfig };
}

const accountIdArg = z
  .string()
  .describe('Account slug id, e.g. "greg-caseley" (NOT a Mongo _id). See list_accounts.');

export function registerReadTools(server: McpServer) {
  server.registerTool(
    "list_accounts",
    {
      title: "List accounts",
      description:
        "All client accounts: id (slug), name, primary niche, and which platforms are connected. Tokens are never included.",
      inputSchema: z.object({}),
    },
    async () => {
      const accounts = (await getAccounts()) as AnyAccount[];
      return json(
        accounts.map((a) => ({
          id: a.id,
          name: a.name,
          primaryNiche: a.primaryNiche,
          instagram: a.platforms?.instagram?.connected
            ? { connected: true, username: a.platforms.instagram.username }
            : { connected: false },
        }))
      );
    }
  );

  server.registerTool(
    "get_post_metrics",
    {
      title: "Get post metrics",
      description:
        "Published Instagram posts with metrics (reach, likes, comments, saves…) from the nightly sync, most recent first, plus account-level counts. Each post has kind story | listing | other (story = linked to a Story in Notion; listing = Notion Type Listing graphic/video; otherwise from the AI classifier; kindSource says which). byKind averages cover ALL synced posts, not just the returned page; storyVsListing is story avg reach ÷ listing avg reach. Use this for \"how are the posts doing?\".",
      inputSchema: z.object({
        accountId: accountIdArg,
        limit: z.number().int().min(1).max(100).default(25).describe("Max posts to return"),
      }),
    },
    async ({ accountId, limit }) => {
      try {
        const account = (await getAccountById(accountId)) as AnyAccount;
        if (!account) return fail(`Account "${accountId}" not found — use list_accounts for valid ids`);
        const notion = account.notion as NotionConfig | undefined;

        // All synced posts (summary must cover everything, not just the page);
        // Notion posts only to learn which ones are linked to a Story.
        // Notion failing degrades to classifier-only kinds instead of erroring.
        let notionWarning: string | undefined;
        const [all, stats, notionPosts] = await Promise.all([
          getIgPosts(accountId),
          getPostStats(accountId),
          notion?.postsDataSourceId
            ? getNotionPosts(notion).catch((e: unknown) => {
                notionWarning = `Notion posts unavailable (${e instanceof Error ? e.message : "error"}) — kinds from classifier only`;
                return [];
              })
            : Promise.resolve([]),
        ]);
        const byLink = indexNotionByLink(notionPosts);
        const withKind = all.map((p) => ({
          p,
          ...classifyPostKind(
            { permalink: p.permalink, contentType: p.classification?.contentType },
            byLink
          ),
        }));
        const byKind = summarizeByKind(withKind.map((x) => ({ kind: x.kind, metrics: x.p.metrics })));

        return json({
          stats,
          byKind,
          storyVsListing: storyVsListingRatio(byKind),
          ...(notionWarning ? { warning: notionWarning } : {}),
          posts: withKind.slice(0, limit).map(({ p, kind, kindSource }) => ({
            instagramId: p.instagramId,
            postedAt: p.postedAt,
            mediaType: p.mediaType,
            caption: p.caption?.slice(0, 160),
            permalink: p.permalink,
            metrics: p.metrics,
            kind,
            kindSource,
            niche: p.niche,
            contentType: p.classification?.contentType,
          })),
        });
      } catch (err) {
        return fail(err instanceof Error ? err.message : "Failed to read post metrics");
      }
    }
  );

  server.registerTool(
    "get_tree",
    {
      title: "Get situation tree",
      description:
        "The client's situation tree (app-owned Mongo tree when the account has one, else Notion): every node with level, status (Untested/Testing/Working/Dropped), parent/child links, evidence counts, and the primary-niche flag. The tree is a forest — multiple roots. silentNodes lists testable nodes (not Structure, not Dropped) with no posts and no stories, primary-niche branch first. Use this for \"what's covered / what's still silent?\".",
      inputSchema: z.object({ accountId: accountIdArg }),
    },
    async ({ accountId }) => {
      try {
        const account = (await getAccountById(accountId)) as AnyAccount;
        if (!account) throw new Error(`Account "${accountId}" not found — use list_accounts for valid ids`);
        // Mongo tree when the account has one (app-owned), else Notion as before.
        const { source, nodes } = await getAccountTree({
          id: accountId,
          notion: account.notion as NotionConfig | undefined,
          primaryNiche: account.primaryNiche,
        });
        if (source === "none") throw new Error(`Account "${accountId}" has no tree (no Mongo tree items and no Notion config)`);
        return json({
          source,
          count: nodes.length,
          primaryNiche: account.primaryNiche,
          silentNodes: findSilentNodes(nodes),
          nodes: nodes.map((n) => ({
            ...n,
            // counts read better in chat than bare relation-id arrays
            storyIds: undefined,
            postIds: undefined,
            callIds: undefined,
            askIds: undefined,
            changeIds: undefined,
            evidence: {
              stories: n.storyIds.length,
              posts: n.postIds.length,
              calls: n.callIds.length,
              asks: n.askIds.length,
            },
          })),
        });
      } catch (err) {
        return fail(err instanceof Error ? err.message : "Failed to read tree");
      }
    }
  );

  server.registerTool(
    "get_strategy_lists",
    {
      title: "Get strategy lists",
      description:
        "The account's four linked strategy lists (app-owned): tree situations, questions (with entropy levels L1–L7), features (what the account offers, shown working in a video) and action steps (what a viewer can do today alone). Each item has id, code, text, status (draft/active) and links to items on the other lists by id. Optional kind filter: situation | question | feature | action. Read only.",
      inputSchema: z.object({
        accountId: accountIdArg,
        kind: z.enum(["situation", "question", "feature", "action"]).optional(),
      }),
    },
    async ({ accountId, kind }) => {
      try {
        const account = await getAccountById(accountId);
        if (!account) throw new Error(`Account "${accountId}" not found — use list_accounts for valid ids`);
        const items = await listItems(accountId, isListKind(kind) ? kind : undefined);
        const strip = (i: (typeof items)[number]) => ({
          id: i.id,
          code: i.code,
          text: i.text,
          description: i.description,
          status: i.status,
          note: i.note,
          levels: i.levels,
          level: i.level,
          parentId: i.parentId,
          links: i.links,
          results: i.results,
        });
        return json(
          Object.fromEntries(
            LIST_KINDS.filter((k) => !kind || k === kind).map((k) => [k, items.filter((i) => i.kind === k).map(strip)])
          )
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : "Failed to read strategy lists");
      }
    }
  );

  server.registerTool(
    "get_batches",
    {
      title: "Get video batches",
      description:
        "The account's video batches (Strategy-led): status draft | approved | sent, and each video's part number, question/situation/feature/action ids (see get_strategy_lists), format (archetype · hookType · ctaType, Analyze's vocabulary), hook (exact words), CTA, why-this-draft and any results. Sent batches include the Studio handoff status (stub until Studio can receive). Read only: approving and sending happen on the batch page.",
      inputSchema: z.object({
        accountId: accountIdArg,
        status: z.enum(["draft", "approved", "sent"]).optional(),
      }),
    },
    async ({ accountId, status }) => {
      try {
        const account = await getAccountById(accountId);
        if (!account) throw new Error(`Account "${accountId}" not found — use list_accounts for valid ids`);
        const batches = (await listBatches(accountId)).filter((b) => !status || b.status === status);
        return json(
          batches.map((b) => ({
            id: b.id,
            number: b.number,
            title: b.title,
            status: b.status,
            historical: b.historical,
            approvedAt: b.approvedAt,
            sentAt: b.sentAt,
            studio: b.handoff ? { contract: b.handoff.contract, mode: b.handoff.mode, delivered: b.handoff.delivered } : undefined,
            videos: b.videos.map((v) => ({
              part: v.part,
              questionId: v.questionId,
              situationId: v.situationId,
              featureId: v.featureId,
              actionId: v.actionId,
              format: { archetype: v.archetype, hookType: v.hookType, ctaType: v.ctaType },
              hook: v.hook,
              cta: v.cta,
              why: v.why,
              edited: v.edited,
              results: v.results,
            })),
          }))
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : "Failed to read batches");
      }
    }
  );

  server.registerTool(
    "get_calls",
    {
      title: "Get call log",
      description:
        "Story/review calls from Notion: date, type, follow-ups and whether they're done, and how many tree nodes each call touched. Recording URLs and transcripts are never included.",
      inputSchema: z.object({ accountId: accountIdArg }),
    },
    async ({ accountId }) => {
      try {
        const { notion } = await requireAccount(accountId);
        const calls = await getCalls(notion);
        return json(
          calls.map((c) => ({
            id: c.id,
            name: c.name,
            type: c.type,
            date: c.date,
            nextCall: c.nextCall,
            followUps: c.followUps,
            followUpsDone: c.followUpsDone,
            nodesTouched: c.nodesTouchedIds.length,
            stories: c.storyIds.length,
          }))
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : "Failed to read calls");
      }
    }
  );

  server.registerTool(
    "get_upcoming",
    {
      title: "Get upcoming posts",
      description:
        "Content pipeline from Notion: every post not yet Posted or Archived (Idea → Draft → Ready for review → Approved → Scheduled), with status, post date and slide count. Visibility only — nothing here can schedule or publish.",
      inputSchema: z.object({ accountId: accountIdArg }),
    },
    async ({ accountId }) => {
      try {
        const { notion } = await requireAccount(accountId);
        const posts = await getNotionPosts(notion);
        const active = posts.filter((p) => p.status !== "Archived" && p.status !== "Posted");
        return json(
          active.map((p) => ({
            id: p.id,
            title: p.title,
            status: p.status,
            postDate: p.postDate,
            slides: p.previewUrls?.length ?? (p.previewUrl ? 1 : 0),
            hasCaption: Boolean(p.caption),
          }))
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : "Failed to read upcoming posts");
      }
    }
  );
}
