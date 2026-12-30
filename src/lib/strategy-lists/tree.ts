/**
 * One tree reader for every account: Mongo when the account has Mongo tree
 * items (syntellic, from Dec 25 2026), else the Notion Tree as before (Greg).
 * Mongo situations are mapped onto the existing TreeNode shape so the tree page,
 * tree API and MCP get_tree keep working unchanged.
 */
import { getTree, markPrimaryNiche, type TreeNode } from "@/lib/notion/tree";
import type { NotionConfig } from "@/lib/notion/types";
import { hasMongoTree, listItems } from "./store";
import type { StrategyItem } from "./types";

export function situationsToTreeNodes(items: StrategyItem[]): TreeNode[] {
  const situations = items.filter((i) => i.kind === "situation");
  const childIds = new Map<string, string[]>();
  for (const s of situations) {
    if (!s.parentId) continue;
    childIds.set(s.parentId, [...(childIds.get(s.parentId) ?? []), s.id]);
  }
  return situations.map((s) => ({
    id: s.id,
    name: s.text,
    // "Structure" is the existing name for grouping nodes (no status of their own)
    level: s.level === "Branch" ? "Structure" : "Situation",
    status: s.level === "Branch" ? undefined : "Untested",
    parentId: s.parentId,
    childIds: childIds.get(s.id) ?? [],
    storyIds: [],
    postIds: [],
    callIds: [],
    askIds: [],
    changeIds: [],
    why: s.description,
    notes: [s.status === "draft" ? "Draft" : "", s.note ?? ""].filter(Boolean).join(" · ") || undefined,
  }));
}

export type TreeSource = "mongo" | "notion" | "none";

export async function getAccountTree(account: {
  id: string;
  notion?: NotionConfig;
  primaryNiche?: string;
}): Promise<{ source: TreeSource; nodes: TreeNode[] }> {
  if (await hasMongoTree(account.id)) {
    const nodes = situationsToTreeNodes(await listItems(account.id, "situation"));
    return { source: "mongo", nodes: markPrimaryNiche(nodes, account.primaryNiche) };
  }
  const notion = account.notion;
  if (!notion?.treeDataSourceId && !notion?.postsDataSourceId) return { source: "none", nodes: [] };
  return { source: "notion", nodes: markPrimaryNiche(await getTree(notion), account.primaryNiche) };
}
