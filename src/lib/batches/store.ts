/**
 * Batches — Mongo storage: db `strategy`, collection `strategy_batches`.
 * One doc per batch, videos embedded. Every read and write is scoped by accountId.
 * Status changes are conditional on the current status (no double approve/send).
 */
import { Collection, ObjectId } from "mongodb";
import clientPromise from "@/lib/mongodb/clientPromise";
import type { Batch, BatchHandoff, BatchStatus, BatchVideo } from "./types";

const DB_NAME = "strategy";
const BATCHES = "strategy_batches";

interface BatchDoc {
  _id?: ObjectId;
  accountId: string;
  number: number;
  title: string;
  status: BatchStatus;
  videos: BatchVideo[];
  swapDismissed?: boolean;
  historical?: boolean;
  note?: string;
  handoff?: BatchHandoff;
  createdAt: Date;
  updatedAt: Date;
  approvedAt?: Date;
  sentAt?: Date;
}

let indexesEnsured = false;

async function collection(): Promise<Collection<BatchDoc>> {
  const client = await clientPromise;
  const col = client.db(DB_NAME).collection<BatchDoc>(BATCHES);
  if (!indexesEnsured) {
    await col.createIndex({ accountId: 1, number: -1 });
    indexesEnsured = true;
  }
  return col;
}

function oid(id: string): ObjectId | null {
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

function toBatch(d: BatchDoc): Batch {
  return {
    id: d._id!.toString(),
    accountId: d.accountId,
    number: d.number,
    title: d.title,
    status: d.status,
    videos: d.videos ?? [],
    swapDismissed: d.swapDismissed,
    historical: d.historical,
    note: d.note,
    handoff: d.handoff,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    approvedAt: d.approvedAt?.toISOString(),
    sentAt: d.sentAt?.toISOString(),
  };
}

export async function listBatches(accountId: string): Promise<Batch[]> {
  const col = await collection();
  const docs = await col.find({ accountId }).sort({ number: -1, createdAt: -1 }).toArray();
  return docs.map(toBatch);
}

export async function getBatch(accountId: string, id: string): Promise<Batch | null> {
  const _id = oid(id);
  if (!_id) return null;
  const col = await collection();
  const d = await col.findOne({ _id, accountId });
  return d ? toBatch(d) : null;
}

export interface NewBatch {
  number: number;
  title: string;
  status?: BatchStatus;
  videos: BatchVideo[];
  historical?: boolean;
  note?: string;
  sentAt?: Date;
}

export async function insertBatch(accountId: string, input: NewBatch): Promise<Batch> {
  const col = await collection();
  const now = new Date();
  const doc: BatchDoc = {
    accountId,
    number: input.number,
    title: input.title,
    status: input.status ?? "draft",
    videos: input.videos,
    createdAt: now,
    updatedAt: now,
  };
  if (input.historical) doc.historical = true;
  if (input.note) doc.note = input.note;
  if (input.sentAt) doc.sentAt = input.sentAt;
  const res = await col.insertOne(doc);
  return toBatch({ ...doc, _id: res.insertedId });
}

export interface BatchPatch {
  title?: string;
  status?: BatchStatus;
  videos?: BatchVideo[];
  swapDismissed?: boolean;
  handoff?: BatchHandoff;
  approvedAt?: Date | null;
  sentAt?: Date;
}

/**
 * Update a batch only while it has status `expect`. Returns null when the batch
 * is gone or its status moved on (caller answers 409).
 */
export async function updateBatch(
  accountId: string,
  id: string,
  expect: BatchStatus,
  patch: BatchPatch
): Promise<Batch | null> {
  const _id = oid(id);
  if (!_id) return null;
  const col = await collection();
  const $set: Record<string, unknown> = { updatedAt: new Date() };
  const $unset: Record<string, ""> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) $unset[k] = "";
    else $set[k] = v;
  }
  const res = await col.findOneAndUpdate(
    { _id, accountId, status: expect },
    Object.keys($unset).length ? { $set, $unset } : { $set },
    { returnDocument: "after" }
  );
  return res ? toBatch(res) : null;
}

export async function deleteDraftBatch(accountId: string, id: string): Promise<boolean> {
  const _id = oid(id);
  if (!_id) return false;
  const col = await collection();
  const res = await col.deleteOne({ _id, accountId, status: "draft" });
  return res.deletedCount === 1;
}
