/**
 * Strategy lists — Mongo storage.
 *
 *   strategy.strategy_items  one doc per list item (any of the four kinds)
 *   strategy.strategy_links  one doc per many-to-many link between two items
 *
 * Links live in their own collection so either side can be edited and deleting
 * an item cleanly removes its links. Every read and write is scoped by accountId.
 */
import { Collection, ObjectId } from "mongodb";
import clientPromise from "@/lib/mongodb/clientPromise";
import type { EntropyLevel } from "@/lib/entropy/constants";
import { questionFields } from "./site-input";
import {
  LINK_FIELD,
  LIST_KINDS,
  type ItemResult,
  type ItemStatus,
  type ListKind,
  type ListLinks,
  type QuestionFields,
  type SituationLevel,
  type StrategyItem,
} from "./types";

const DB_NAME = "strategy";
const ITEMS = "strategy_items";
const LINKS = "strategy_links";

interface ItemDoc extends Partial<QuestionFields> {
  _id?: ObjectId;
  accountId: string;
  kind: ListKind;
  code?: string;
  text: string;
  description?: string;
  status: ItemStatus;
  note?: string;
  order: number;
  levels?: EntropyLevel[];
  level?: SituationLevel;
  parentId?: string;
  results?: ItemResult[];
  createdAt: Date;
  updatedAt: Date;
}

interface LinkDoc {
  _id?: ObjectId;
  accountId: string;
  /** the two ends, stored sorted by id so a pair is unique */
  a: { kind: ListKind; id: string };
  b: { kind: ListKind; id: string };
  createdAt: Date;
}

let indexesEnsured = false;

async function collections(): Promise<{ items: Collection<ItemDoc>; links: Collection<LinkDoc> }> {
  const client = await clientPromise;
  const db = client.db(DB_NAME);
  const items = db.collection<ItemDoc>(ITEMS);
  const links = db.collection<LinkDoc>(LINKS);
  if (!indexesEnsured) {
    await Promise.all([
      items.createIndex({ accountId: 1, kind: 1, order: 1 }),
      items.createIndex({ accountId: 1, kind: 1, code: 1 }, { sparse: true }),
      links.createIndex({ accountId: 1, "a.id": 1, "b.id": 1 }, { unique: true }),
      links.createIndex({ accountId: 1, "b.id": 1 }),
    ]);
    indexesEnsured = true;
  }
  return { items, links };
}

function emptyLinks(): ListLinks {
  return { situationIds: [], questionIds: [], featureIds: [], actionIds: [] };
}

function toItem(doc: ItemDoc, links: ListLinks): StrategyItem {
  return {
    id: doc._id!.toString(),
    accountId: doc.accountId,
    kind: doc.kind,
    code: doc.code,
    text: doc.text,
    description: doc.description,
    status: doc.status,
    note: doc.note,
    order: doc.order,
    levels: doc.levels,
    ...(doc.kind === "question" ? questionFields(doc) : {}),
    level: doc.level,
    parentId: doc.parentId,
    results: doc.results,
    links,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function oid(id: string): ObjectId | null {
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

function pair(x: { kind: ListKind; id: string }, y: { kind: ListKind; id: string }) {
  return x.id < y.id ? { a: x, b: y } : { a: y, b: x };
}

/** All items on an account's lists (optionally one kind), with links resolved. */
export async function listItems(accountId: string, kind?: ListKind): Promise<StrategyItem[]> {
  const { items, links } = await collections();
  const filter: Record<string, unknown> = { accountId };
  if (kind) filter.kind = kind;
  const [docs, linkDocs] = await Promise.all([
    items.find(filter).sort({ kind: 1, order: 1, createdAt: 1 }).toArray(),
    links.find({ accountId }).toArray(),
  ]);
  const byId = new Map<string, ListLinks>();
  const get = (id: string) => {
    let l = byId.get(id);
    if (!l) byId.set(id, (l = emptyLinks()));
    return l;
  };
  for (const l of linkDocs) {
    get(l.a.id)[LINK_FIELD[l.b.kind]].push(l.b.id);
    get(l.b.id)[LINK_FIELD[l.a.kind]].push(l.a.id);
  }
  return docs.map((d) => toItem(d, byId.get(d._id!.toString()) ?? emptyLinks()));
}

export async function getItem(accountId: string, id: string): Promise<StrategyItem | null> {
  const all = await listItems(accountId);
  return all.find((i) => i.id === id) ?? null;
}

/** True when the account has at least one Mongo tree item (situation). */
export async function hasMongoTree(accountId: string): Promise<boolean> {
  const { items } = await collections();
  return (await items.countDocuments({ accountId, kind: "situation" }, { limit: 1 })) > 0;
}

export interface ItemInput extends Partial<QuestionFields> {
  code?: string;
  text?: string;
  description?: string;
  status?: ItemStatus;
  note?: string;
  order?: number;
  levels?: EntropyLevel[];
  level?: SituationLevel;
  parentId?: string | null;
  /** replace this item's links, per kind given (kinds omitted are left alone) */
  links?: Partial<ListLinks>;
}

export async function createItem(accountId: string, kind: ListKind, input: ItemInput): Promise<StrategyItem> {
  const { items } = await collections();
  const now = new Date();
  let order = input.order;
  if (order === undefined) {
    const last = await items.find({ accountId, kind }).sort({ order: -1 }).limit(1).toArray();
    order = (last[0]?.order ?? 0) + 1;
  }
  const doc: ItemDoc = {
    accountId,
    kind,
    text: (input.text ?? "").trim(),
    status: input.status ?? "draft",
    order,
    createdAt: now,
    updatedAt: now,
  };
  if (input.code) doc.code = input.code;
  if (input.description) doc.description = input.description;
  if (input.note) doc.note = input.note;
  if (kind === "question") {
    doc.levels = input.levels ?? [];
    Object.assign(doc, questionFields(input));
  }
  if (kind === "situation") {
    doc.level = input.level ?? "Situation";
    if (input.parentId) doc.parentId = input.parentId;
  }
  const res = await items.insertOne(doc);
  const id = res.insertedId.toString();
  if (input.links) await setLinks(accountId, { kind, id }, input.links);
  return (await getItem(accountId, id))!;
}

export async function updateItem(
  accountId: string,
  id: string,
  input: ItemInput
): Promise<StrategyItem | null> {
  const { items } = await collections();
  const _id = oid(id);
  if (!_id) return null;
  const existing = await items.findOne({ _id, accountId });
  if (!existing) return null;

  const $set: Partial<ItemDoc> = { updatedAt: new Date() };
  const $unset: Record<string, ""> = {};
  if (input.text !== undefined) $set.text = input.text.trim();
  if (input.code !== undefined) $set.code = input.code;
  if (input.description !== undefined) $set.description = input.description;
  if (input.status !== undefined) $set.status = input.status;
  if (input.note !== undefined) $set.note = input.note;
  if (input.order !== undefined) $set.order = input.order;
  if (existing.kind === "question") {
    // A field that wasn't sent is left alone, so an older client can't wipe it.
    if (input.levels !== undefined) $set.levels = input.levels;
    if (input.owner !== undefined) $set.owner = input.owner;
    if (input.contentIds !== undefined) $set.contentIds = input.contentIds;
    if (input.alsoAsked !== undefined) $set.alsoAsked = input.alsoAsked;
    if (input.publicText !== undefined) $set.publicText = input.publicText;
  }
  if (existing.kind === "situation") {
    if (input.level !== undefined) $set.level = input.level;
    if (input.parentId === null || input.parentId === "") $unset.parentId = "";
    else if (input.parentId !== undefined) $set.parentId = input.parentId;
  }
  await items.updateOne({ _id, accountId }, Object.keys($unset).length ? { $set, $unset } : { $set });
  if (input.links) await setLinks(accountId, { kind: existing.kind, id }, input.links);
  return getItem(accountId, id);
}

/** Delete an item and every link touching it. Children of a deleted branch move to the root. */
export async function deleteItem(accountId: string, id: string): Promise<boolean> {
  const { items, links } = await collections();
  const _id = oid(id);
  if (!_id) return false;
  const res = await items.deleteOne({ _id, accountId });
  if (!res.deletedCount) return false;
  await links.deleteMany({ accountId, $or: [{ "a.id": id }, { "b.id": id }] });
  await items.updateMany({ accountId, parentId: id }, { $unset: { parentId: "" } });
  return true;
}

/**
 * Replace an item's links for each kind given in `next`. Only ids that exist on
 * the same account (and are of the stated kind) are kept. Same-kind links are
 * not allowed — the tree's own hierarchy uses parentId.
 */
export async function setLinks(
  accountId: string,
  self: { kind: ListKind; id: string },
  next: Partial<ListLinks>
): Promise<void> {
  const { items, links } = await collections();
  for (const kind of LIST_KINDS) {
    const wanted = next[LINK_FIELD[kind]];
    if (wanted === undefined || kind === self.kind) continue;
    const ids = [...new Set(wanted)].map(oid).filter((x): x is ObjectId => x !== null);
    const valid = (await items.find({ accountId, kind, _id: { $in: ids } }, { projection: { _id: 1 } }).toArray())
      .map((d) => d._id!.toString());

    // drop existing links from self to this kind that aren't wanted
    await links.deleteMany({
      accountId,
      $or: [
        { "a.id": self.id, "b.kind": kind, "b.id": { $nin: valid } },
        { "b.id": self.id, "a.kind": kind, "a.id": { $nin: valid } },
      ],
    });
    for (const otherId of valid) {
      const p = pair(self, { kind, id: otherId });
      await links.updateOne(
        { accountId, "a.id": p.a.id, "b.id": p.b.id },
        { $setOnInsert: { accountId, a: p.a, b: p.b, createdAt: new Date() } },
        { upsert: true }
      );
    }
  }
}

/** Add one link (idempotent). Used by the seed script. */
export async function addLink(
  accountId: string,
  x: { kind: ListKind; id: string },
  y: { kind: ListKind; id: string }
): Promise<void> {
  if (x.kind === y.kind) return;
  const { links } = await collections();
  const p = pair(x, y);
  await links.updateOne(
    { accountId, "a.id": p.a.id, "b.id": p.b.id },
    { $setOnInsert: { accountId, a: p.a, b: p.b, createdAt: new Date() } },
    { upsert: true }
  );
}

/** Find an item by its reading code (Q1, F2…) — seed idempotency. */
export async function findByCode(accountId: string, kind: ListKind, code: string): Promise<string | null> {
  const { items } = await collections();
  const d = await items.findOne({ accountId, kind, code }, { projection: { _id: 1 } });
  return d?._id ? d._id.toString() : null;
}
