/**
 * STRATEGY INIT — the operator writes the client's situation tree (Activation cycle A7).
 *
 * Decided 2026-12-14: Thomas writes the tree himself, with templates for inspiration.
 * No model drafts it. This module:
 *  - reads TEMPLATES (the global Seed Tree, plus any example trees listed in
 *    TREE_TEMPLATE_SOURCES) — read-only;
 *  - writes one node at a time into the client's Notion Tree (strategy is the single
 *    Notion writer), either typed by the operator or copied from a template node;
 *  - marks the tree READY: saves the init brief and records activation.initializedAt.
 * Notion and Mongo are injected so the rules are testable without either.
 */
import type { TreeNode } from "@/lib/notion/tree";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NotionLike = any;

export const SEED_TREE_DS = "97500f45-a27b-45a2-bba9-2eda9e980d07"; // "Seed Tree" (Waterline system page)
export const LEVELS = ["Structure", "Situation", "Sub-branch"] as const;
export type Level = (typeof LEVELS)[number];

export interface TemplateNode {
  id: string;
  name: string;
  level: string;
  parentId?: string;
  notes?: string;
}
export interface TemplateSource {
  key: string;
  label: string;
  relationship: string; // who → whom the template was written for
  isSeed: boolean; // only Seed Tree nodes set the client's "From seed" relation
  dataSourceId: string;
}

/** Seed Tree always; extra examples via TREE_TEMPLATE_SOURCES="Label:collection://id,Label 2:id". */
export function templateSources(raw = process.env.TREE_TEMPLATE_SOURCES): TemplateSource[] {
  const extra = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s, i) => {
      const plain = s.replace("collection://", "");
      const at = plain.indexOf(":");
      const rawLabel = at > 0 ? plain.slice(0, at).trim() : `Example ${i + 1}`;
      // optional relationship in brackets: "Greg's tree [agent → home buyers & sellers]"
      const rel = rawLabel.match(/\[(.+)\]\s*$/);
      const label = rel ? rawLabel.slice(0, rel.index).trim() : rawLabel;
      const id = (at > 0 ? plain.slice(at + 1) : plain).trim();
      return { key: `ex${i + 1}`, label, relationship: rel?.[1].trim() ?? "", isSeed: false, dataSourceId: id };
    });
  return [{ key: "seed", label: "Seed Tree (general)", relationship: "agent → home buyers & sellers", isSeed: true, dataSourceId: SEED_TREE_DS }, ...extra];
}

const title = (p: unknown) => ((p as { title?: { plain_text?: string }[] })?.title ?? []).map((t) => t.plain_text ?? "").join("");
const text = (p: unknown) => ((p as { rich_text?: { plain_text?: string }[] })?.rich_text ?? []).map((t) => t.plain_text ?? "").join("") || undefined;
const select = (p: unknown) => (p as { select?: { name?: string } })?.select?.name ?? "";
const rel = (p: unknown) => ((p as { relation?: { id: string }[] })?.relation ?? []).map((r) => r.id);

export async function readTemplate(notion: NotionLike, src: TemplateSource): Promise<TemplateNode[]> {
  let results: unknown[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion.dataSources.query({ data_source_id: src.dataSourceId, page_size: 100, start_cursor: cursor });
    results = results.concat(res.results ?? []);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return results.map((r) => {
    const p = r as { id: string; properties: Record<string, unknown> };
    return {
      id: p.id,
      name: title(p.properties["Name"]),
      level: select(p.properties["Level"]),
      parentId: rel(p.properties["Parent"])[0],
      notes: text(p.properties["Notes"]),
    };
  });
}

/** Template nodes as an indented outline (parents before children), for display. */
export function outline<T extends { id: string; parentId?: string; name: string }>(nodes: T[]): Array<T & { depth: number }> {
  const byParent = new Map<string | undefined, T[]>();
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    const k = n.parentId && ids.has(n.parentId) ? n.parentId : undefined;
    byParent.set(k, [...(byParent.get(k) ?? []), n]);
  }
  const out: Array<T & { depth: number }> = [];
  const walk = (k: string | undefined, depth: number) => {
    for (const n of (byParent.get(k) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
      out.push({ ...n, depth });
      if (depth < 12) walk(n.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

// ── writing the client's tree ────────────────────────────────────────────────

export interface NewNode {
  name: string;
  level: string;
  parentId?: string;   // a node already on the client's tree
  why?: string;
  notes?: string;
  fromSeedId?: string; // set only when copied from the Seed Tree
}

export type WriteResult = { ok: true; id: string } | { ok: false; error: string };

export function validateNode(n: NewNode, tree: TreeNode[]): string | null {
  const name = n.name?.trim();
  if (!name) return "Give the node a name";
  if (name.length > 200) return "Name is too long (200 characters max)";
  if (!LEVELS.includes(n.level as Level)) return `Level must be one of ${LEVELS.join(", ")}`;
  if (n.parentId && !tree.some((t) => t.id === n.parentId)) return "That parent isn't on this client's tree";
  if (tree.some((t) => t.name.trim().toLowerCase() === name.toLowerCase() && t.parentId === n.parentId)) return `“${name}” already exists there`;
  return null;
}

const rt = (s?: string) => (s?.trim() ? [{ text: { content: s.trim().slice(0, 1900) } }] : []);

export async function addNode(notion: NotionLike, treeDataSourceId: string, n: NewNode, tree: TreeNode[]): Promise<WriteResult> {
  const why = validateNode(n, tree);
  if (why) return { ok: false, error: why };
  const page = await notion.pages.create({
    parent: { type: "data_source_id", data_source_id: treeDataSourceId.replace("collection://", "") },
    properties: {
      Name: { title: [{ text: { content: n.name.trim() } }] },
      Level: { select: { name: n.level } },
      ...(n.level === "Structure" ? {} : { Status: { select: { name: "Untested" } } }),
      ...(n.parentId ? { Parent: { relation: [{ id: n.parentId }] } } : {}),
      ...(n.fromSeedId ? { "From seed": { relation: [{ id: n.fromSeedId }] } } : {}),
      ...(n.why?.trim() ? { Why: { rich_text: rt(n.why) } } : {}),
      ...(n.notes?.trim() ? { Notes: { rich_text: rt(n.notes) } } : {}),
    },
  });
  return { ok: true, id: page.id };
}

/**
 * Copy one template node into the client's tree as a starting point. The parent is the
 * client node already copied from this node's template parent (matched by From seed for
 * the Seed Tree, by name otherwise); if there isn't one, it lands at the top level.
 */
export function copyPlan(t: TemplateNode, src: TemplateSource, template: TemplateNode[], tree: TreeNode[]): NewNode {
  const tParent = template.find((x) => x.id === t.parentId);
  const parent = tParent
    ? tree.find((c) => (src.isSeed ? c.fromSeedId === tParent.id : false) || c.name.trim().toLowerCase() === tParent.name.trim().toLowerCase())
    : undefined;
  return {
    name: t.name,
    level: LEVELS.includes(t.level as Level) ? t.level : "Situation",
    parentId: parent?.id,
    notes: t.notes,
    fromSeedId: src.isSeed ? t.id : undefined,
  };
}

// ── Tree ready → init brief (A7) ─────────────────────────────────────────────

export interface BriefsCol {
  findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}
export interface AccountsLike {
  findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<unknown>;
}

export type ReadyResult = { ok: true; action: "ready" | "already_ready"; situations: number } | { ok: false; error: string };

export async function markTreeReady(
  accounts: AccountsLike,
  briefs: BriefsCol,
  id: string,
  tree: TreeNode[],
  intakeCallId: string | undefined,
  now = new Date()
): Promise<ReadyResult> {
  const a = await accounts.findOne({ id });
  if (!a) return { ok: false, error: "no such account" };
  const act = (a.activation ?? {}) as { initializedAt?: Date; baselineId?: string; reviewId?: string };
  const situations = tree.filter((n) => n.level === "Situation" && n.status !== "Dropped");
  if (act.initializedAt) return { ok: true, action: "already_ready", situations: situations.length };
  if (situations.length === 0) return { ok: false, error: "Write at least one situation first" };
  await briefs.updateOne(
    { id },
    {
      $set: {
        id,
        accountId: id,
        baselineId: act.baselineId ?? null,
        reviewId: act.reviewId ?? null,
        intakeCallId: intakeCallId ?? null,
        treeNodeIds: tree.filter((n) => n.status !== "Dropped").map((n) => n.id),
        situations: situations.map((n) => ({ id: n.id, name: n.name, parentId: n.parentId ?? null, why: n.why ?? null })),
        readyAt: now,
      },
    },
    { upsert: true }
  );
  await accounts.updateOne({ id }, { $set: { "activation.initializedAt": now, "activation.intakeCallId": intakeCallId ?? null, updatedAt: now } });
  return { ok: true, action: "ready", situations: situations.length };
}

// ── the relationship (rev 4 B1) ──────────────────────────────────────────────

export interface Relationship {
  speaker: string;
  audience: string;
}

export function validateRelationship(r: Partial<Relationship> | null | undefined): string | null {
  const sp = r?.speaker?.trim() ?? "";
  const au = r?.audience?.trim() ?? "";
  if (!sp || !au) return "Say who speaks and to whom";
  if (sp.length > 160 || au.length > 160) return "Keep each side under 160 characters";
  return null;
}

export const relationshipLine = (r?: Relationship | null) => (r ? `${r.speaker.trim()} → ${r.audience.trim()}` : "");
