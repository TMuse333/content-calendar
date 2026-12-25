/**
 * A4 · NOTION, AUTOMATIC — build "<Client> — Waterline" from the Client Template
 * (approved by Thomas 2026-12-25; replaces "duplicate by hand, paste the link").
 *
 * The Notion API can't duplicate a page, so this rebuilds it:
 *   1. the page, under NOTION_CLIENT_PAGES_PARENT_ID, with the template's text blocks
 *   2. every inline database, in template order, with its plain columns
 *   3. relations between those databases (two-way pairs and self-relations kept),
 *      relations to global databases (Seed Tree, Questions, Patterns) as ONE-way,
 *      so the global databases never gain a column
 *   4. rollups and formulas
 * then saves notion.* on the account, only if the account has none.
 *
 * Rules:
 *  - never overwrite: an account that already points at Notion is "kept", nothing is created
 *  - one at a time: a claim on the account stops a second run from making a second page;
 *    a half-built page from a failed attempt is moved to Notion's trash before retrying
 *  - fails loudly: any error → { ok:false } and activation.notionPage.status = "failed"
 * Saved views don't carry over (the API can't create them).
 */
import type { AccountsCol, DoorError } from "./activation";
import { classifyDbTitle, isErr, linkedAccount } from "./activation";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NotionLike = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Prop = Record<string, any>;

export const DEFAULT_TEMPLATE_ID = "40f08d8fd60281618141d97cfa0d32b3"; // Waterline — Client Template
const CLAIM_STALE_MS = 10 * 60 * 1000;

/** Text block types copied from the template page (shallow; children are not copied). */
const TEXT_BLOCKS = new Set([
  "paragraph", "heading_1", "heading_2", "heading_3", "bulleted_list_item", "numbered_list_item",
  "to_do", "quote", "callout", "divider", "toggle",
]);
/** Column types the API can't create: skipped and listed as warnings. */
const UNCREATABLE = new Set(["button", "verification", "location", "place", "last_visited_time"]);

export interface TemplateDb {
  oldDataSourceId: string;
  title: string;
  description: unknown[];
  icon: unknown;
  properties: Record<string, Prop>;
}

export interface CloneResult {
  pageId: string;
  url: string;
  databases: Record<string, { title: string; dataSourceId: string }>;
  warnings: string[];
}

export type NotionCreateResult =
  | { ok: true; action: "created" | "kept"; pageId?: string; url?: string; found: string[]; missing: string[]; warnings: string[] }
  | DoorError;

// ── pure helpers ─────────────────────────────────────────────────────────────

const strip = (id: string) => id.replace(/-/g, "").toLowerCase();

/** Rich text safe to send back: text only (mentions become their plain text, links kept). */
export function cleanRichText(rt: Prop[] | undefined): Prop[] {
  return (rt ?? []).map((t) => ({
    type: "text",
    text: { content: String(t.plain_text ?? t.text?.content ?? "").slice(0, 2000), ...(t.href ? { link: { url: t.href } } : {}) },
    ...(t.annotations ? { annotations: t.annotations } : {}),
  }));
}

/** One template block → the block to append (null = skip). */
export function copyBlock(b: Prop): Prop | null {
  if (!TEXT_BLOCKS.has(b.type)) return null;
  const body = b[b.type] ?? {};
  const text = (body.rich_text ?? []).map((t: Prop) => t.plain_text ?? "").join("");
  if (b.type === "paragraph" && /^\s*Template\s*—\s*do not fill in here/i.test(text)) return null;
  if (b.type === "divider") return { object: "block", type: "divider", divider: {} };
  const out: Prop = { rich_text: cleanRichText(body.rich_text) };
  if (b.type === "to_do") out.checked = false;
  if (b.type === "callout" && body.icon?.type === "emoji") out.icon = body.icon;
  if (body.color) out.color = body.color;
  return { object: "block", type: b.type, [b.type]: out };
}

/** Pass-1 config for a column (null = later pass or skipped). */
export function plainColumn(p: Prop): Prop | null {
  const base = p.description ? { description: p.description } : {};
  switch (p.type) {
    case "relation":
    case "rollup":
    case "formula":
      return null;
    case "select":
    case "multi_select":
    case "status":
      return { ...base, [p.type]: { options: (p[p.type]?.options ?? []).map((o: Prop) => ({ name: o.name, ...(o.color ? { color: o.color } : {}) })) } };
    case "number":
      return { ...base, number: { format: p.number?.format ?? "number" } };
    case "unique_id":
      return { ...base, unique_id: { prefix: p.unique_id?.prefix ?? null } };
    default:
      if (UNCREATABLE.has(p.type)) return null;
      return { ...base, [p.type]: {} };
  }
}

/**
 * Relations to add after every database exists, in order. A two-way pair inside the
 * template is created once (from its first side); the other side appears by itself.
 */
export function relationPlan(dbs: TemplateDb[], idMap: Record<string, string>): { db: string; name: string; config: Prop; external: boolean }[] {
  const plan: { db: string; name: string; config: Prop; external: boolean }[] = [];
  const covered = new Set<string>(); // `${oldDs}:${name}` already produced as the far side of a pair
  for (const db of dbs) {
    for (const [name, p] of Object.entries(db.properties)) {
      if (p.type !== "relation") continue;
      const key = `${strip(db.oldDataSourceId)}:${name}`;
      if (covered.has(key)) continue;
      const target = strip(p.relation?.data_source_id ?? p.relation?.database_id ?? "");
      const newTarget = idMap[target];
      const synced: string | undefined = p.relation?.dual_property?.synced_property_name;
      if (!newTarget) {
        // a global database: one-way, so it never gains a column
        plan.push({ db: db.oldDataSourceId, name, external: true, config: { relation: { data_source_id: p.relation.data_source_id, type: "single_property", single_property: {} } } });
        continue;
      }
      if (p.relation?.type === "dual_property" && synced) {
        covered.add(`${target}:${synced}`);
        plan.push({ db: db.oldDataSourceId, name, external: false, config: { relation: { data_source_id: newTarget, type: "dual_property", dual_property: { synced_property_name: synced } } } });
      } else {
        plan.push({ db: db.oldDataSourceId, name, external: false, config: { relation: { data_source_id: newTarget, type: "single_property", single_property: {} } } });
      }
    }
  }
  return plan;
}

/** Strategy's notion.* config from the new databases (same keys linkNotion writes). */
export function notionConfigFrom(databases: CloneResult["databases"]) {
  const by = (k: string) => Object.values(databases).find((d) => classifyDbTitle(d.title) === k)?.dataSourceId;
  const ds = (x?: string) => (x ? `collection://${x}` : undefined);
  const posts = ds(by("posts"));
  return {
    config: posts
      ? {
          postsDataSourceId: posts,
          topicsDataSourceId: "",
          ...(by("tree") ? { treeDataSourceId: ds(by("tree")) } : {}),
          ...(by("stories") ? { storiesDataSourceId: ds(by("stories")) } : {}),
          ...(by("calls") ? { callsDataSourceId: ds(by("calls")) } : {}),
        }
      : null,
    found: ["posts", "tree", "treeChanges", "calls", "stories", "asks", "analytics"].filter((k) => by(k)),
    missing: ["posts", "tree", "treeChanges", "calls", "stories", "asks", "analytics"].filter((k) => !by(k)),
  };
}

// ── Notion calls ─────────────────────────────────────────────────────────────

async function listChildren(notion: NotionLike, blockId: string): Promise<Prop[]> {
  const out: Prop[] = [];
  let cursor: string | undefined;
  do {
    const r = await notion.blocks.children.list({ block_id: blockId, start_cursor: cursor, page_size: 100 });
    out.push(...(r.results ?? []));
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

export async function readTemplate(notion: NotionLike, templateId: string): Promise<{ icon: unknown; blocks: Prop[]; dbs: Record<string, TemplateDb> }> {
  const page = await notion.pages.retrieve({ page_id: templateId });
  const blocks = await listChildren(notion, templateId);
  const dbs: Record<string, TemplateDb> = {};
  for (const b of blocks) {
    if (b.type !== "child_database") continue;
    const db = await notion.databases.retrieve({ database_id: b.id });
    const dsId: string | undefined = db?.data_sources?.[0]?.id;
    if (!dsId) throw new Error(`template database "${b.child_database?.title}" has no data source`);
    const ds = await notion.dataSources.retrieve({ data_source_id: dsId });
    dbs[b.id] = { oldDataSourceId: dsId, title: b.child_database?.title ?? db.title?.[0]?.plain_text ?? "Untitled", description: db.description ?? [], icon: db.icon ?? null, properties: ds.properties ?? {} };
  }
  return { icon: page.icon ?? null, blocks, dbs };
}

export async function cloneTemplate(notion: NotionLike, opts: { templateId: string; parentId: string; title: string; onPage?: (pageId: string, url: string) => Promise<void> }): Promise<CloneResult> {
  const t = await readTemplate(notion, opts.templateId);
  const warnings: string[] = [];
  const page = await notion.pages.create({
    parent: { type: "page_id", page_id: opts.parentId },
    ...(t.icon ? { icon: t.icon } : {}),
    properties: { title: { title: [{ type: "text", text: { content: opts.title } }] } },
  });
  await opts.onPage?.(page.id, page.url);

  // 1 + 2: blocks and databases, in template order
  const idMap: Record<string, string> = {}; // old data source id (stripped) → new data source id
  const newByOld: Record<string, string> = {}; // old ds id → new ds id (raw)
  const databases: CloneResult["databases"] = {};
  let pending: Prop[] = [{ object: "block", type: "callout", callout: { rich_text: [{ type: "text", text: { content: `Made automatically by client setup on ${new Date().toISOString().slice(0, 10)}, from the Client Template.` } }], icon: { type: "emoji", emoji: "🤖" } } }];
  const flush = async () => {
    for (let i = 0; i < pending.length; i += 100) await notion.blocks.children.append({ block_id: page.id, children: pending.slice(i, i + 100) });
    pending = [];
  };
  const ordered: TemplateDb[] = [];
  for (const b of t.blocks) {
    if (b.type === "child_database") {
      await flush();
      const tdb = t.dbs[b.id];
      const props: Record<string, Prop> = {};
      for (const [name, p] of Object.entries(tdb.properties)) {
        const c = plainColumn(p);
        if (c) props[name] = c;
        else if (UNCREATABLE.has(p.type)) warnings.push(`${tdb.title}: column "${name}" (${p.type}) can't be made by the API`);
      }
      const make = (properties: Record<string, Prop>) =>
        notion.databases.create({
          parent: { type: "page_id", page_id: page.id },
          title: [{ type: "text", text: { content: tdb.title } }],
          ...(Array.isArray(tdb.description) && tdb.description.length ? { description: cleanRichText(tdb.description as Prop[]) } : {}),
          is_inline: true,
          ...(tdb.icon ? { icon: tdb.icon } : {}),
          initial_data_source: { properties },
        });
      const statusCols = Object.keys(props).filter((k) => props[k].status);
      let created;
      try {
        created = await make(props);
      } catch (err) {
        if (!statusCols.length) throw err;
        // Notion may refuse status options on create: make it plain, then add the options
        created = await make(Object.fromEntries(Object.entries(props).map(([k, v]) => [k, statusCols.includes(k) ? { status: {} } : v])));
        for (const k of statusCols) {
          try {
            await notion.dataSources.update({ data_source_id: created.data_sources[0].id, properties: { [k]: props[k] } });
          } catch (e) {
            warnings.push(`${tdb.title}: status options for "${k}" not copied (${e instanceof Error ? e.message : String(e)}): add them by hand`);
          }
        }
      }
      const newDs: string | undefined = created?.data_sources?.[0]?.id;
      if (!newDs) throw new Error(`Notion made "${tdb.title}" without a data source`);
      idMap[strip(tdb.oldDataSourceId)] = newDs;
      newByOld[tdb.oldDataSourceId] = newDs;
      databases[tdb.title] = { title: tdb.title, dataSourceId: newDs };
      ordered.push(tdb);
    } else {
      const c = copyBlock(b);
      if (c) pending.push(c);
    }
  }
  await flush();

  // 3: relations
  for (const r of relationPlan(ordered, idMap)) {
    try {
      await notion.dataSources.update({ data_source_id: newByOld[r.db], properties: { [r.name]: r.config } });
    } catch (err) {
      const db = ordered.find((d) => d.oldDataSourceId === r.db)!;
      if (!r.external) throw new Error(`${db.title}: relation "${r.name}": ${err instanceof Error ? err.message : String(err)}`);
      warnings.push(`${db.title}: "${r.name}" links to a global database strategy's integration can't see; left out`);
    }
  }

  // 4: rollups and formulas
  for (const db of ordered) {
    for (const [name, p] of Object.entries(db.properties)) {
      let config: Prop | null = null;
      if (p.type === "rollup" && p.rollup?.relation_property_name && p.rollup?.rollup_property_name) {
        config = { rollup: { relation_property_name: p.rollup.relation_property_name, rollup_property_name: p.rollup.rollup_property_name, function: p.rollup.function } };
      } else if (p.type === "formula") {
        config = { formula: { expression: p.formula?.expression ?? "" } };
      } else continue;
      try {
        await notion.dataSources.update({ data_source_id: newByOld[db.oldDataSourceId], properties: { [name]: config } });
      } catch (err) {
        warnings.push(`${db.title}: ${p.type} "${name}" not copied (${err instanceof Error ? err.message : String(err)})`);
      }
    }
  }

  // check: every template column is there
  for (const db of ordered) {
    const ds = await notion.dataSources.retrieve({ data_source_id: newByOld[db.oldDataSourceId] });
    const have = new Set(Object.keys(ds.properties ?? {}));
    for (const [name, p] of Object.entries(db.properties)) {
      if (!have.has(name) && !warnings.some((w) => w.includes(`"${name}"`))) warnings.push(`${db.title}: column "${name}" (${p.type}) missing after copy`);
    }
  }
  return { pageId: page.id, url: page.url, databases, warnings };
}

// ── the door step ────────────────────────────────────────────────────────────

export async function createClientNotion(
  col: AccountsCol,
  notion: NotionLike,
  id: string,
  cfg: { templateId?: string; parentId?: string },
  now = new Date()
): Promise<NotionCreateResult> {
  const a = await linkedAccount(col, id);
  if (isErr(a)) return a;
  const current = a.notion as { postsDataSourceId?: string } | undefined;
  const act = (a.activation ?? {}) as { notionPage?: { status?: string; pageId?: string; url?: string; at?: Date | string } };
  if (current?.postsDataSourceId) {
    // never overwrite: strategy already points at a Notion page
    return { ok: true, action: "kept", pageId: act.notionPage?.pageId, url: act.notionPage?.url, found: [], missing: [], warnings: [] };
  }
  if (!cfg.parentId) return { ok: false, status: 422, error: "NOTION_CLIENT_PAGES_PARENT_ID is not set on strategy: where should client pages go?" };

  // claim: one build at a time
  const stale = new Date(now.getTime() - CLAIM_STALE_MS);
  const prev = act.notionPage;
  const claim = (await col.updateOne(
    {
      id,
      "notion.postsDataSourceId": { $exists: false },
      $or: [{ "activation.notionPage.status": { $ne: "creating" } }, { "activation.notionPage.at": { $lt: stale } }],
    },
    { $set: { "activation.notionPage": { status: "creating", at: now } } }
  )) as { modifiedCount?: number; matchedCount?: number };
  if (!claim?.matchedCount) return { ok: false, status: 409, error: "the Notion page is already being made (another run started it); try again in a few minutes" };

  // a half-built page from a failed attempt goes to Notion's trash first
  if (prev?.pageId && prev.status !== "done") {
    try {
      await notion.pages.update({ page_id: prev.pageId, in_trash: true });
    } catch {
      /* already gone */
    }
  }

  const name = String(a.name ?? id);
  const title = `${a.isDemo ? "TEST — " : ""}${name} — Waterline`;
  try {
    const r = await cloneTemplate(notion, {
      templateId: cfg.templateId || DEFAULT_TEMPLATE_ID,
      parentId: cfg.parentId,
      title,
      onPage: async (pageId, url) => {
        await col.updateOne({ id }, { $set: { "activation.notionPage": { status: "creating", at: now, pageId, url } } });
      },
    });
    const { config, found, missing } = notionConfigFrom(r.databases);
    if (!config || missing.length) throw new Error(`the copy is missing ${missing.join(", ") || "Posts"}`);
    const done = { status: "done", at: new Date(), pageId: r.pageId, url: r.url, warnings: r.warnings };
    await col.updateOne({ id, "notion.postsDataSourceId": { $exists: false } }, { $set: { notion: config, "activation.notionAt": new Date(), "activation.notionPage": done, updatedAt: new Date() } });
    return { ok: true, action: "created", pageId: r.pageId, url: r.url, found, missing, warnings: r.warnings };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    const msg =
      code === "object_not_found" || code === "restricted_resource" || code === "unauthorized"
        ? "strategy's Notion integration can't see the Client Template or the parent page: share both with “syntellic strategy app” (••• → Connections)"
        : `Notion: ${err instanceof Error ? err.message : String(err)}`;
    const fresh = await col.findOne({ id });
    const page = ((fresh?.activation as typeof act | undefined)?.notionPage ?? {}) as Record<string, unknown>;
    await col.updateOne({ id }, { $set: { "activation.notionPage": { ...page, status: "failed", error: msg, at: new Date() } } });
    return { ok: false, status: code === "object_not_found" || code === "restricted_resource" ? 422 : 502, error: msg };
  }
}
