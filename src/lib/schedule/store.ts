/** strategy.schedules: one doc per account + window; the latest draft is the current one. */
import type { Db } from "mongodb";
import type { CheckResult, ScheduleItem } from "./rules";

export interface ScheduleDoc {
  id: string; // `${accountId}:${start}:${end}`
  accountId: string;
  window: { start: string; end: string };
  count: number;
  status: "draft" | "approved";
  items: ScheduleItem[];
  check: CheckResult;
  attempts: number;
  firstProblems?: string[];
  referencesError?: string | null;
  draftedAt: string;
  editedAt?: string;
  approvedAt?: string;
}

const col = (db: Db) => db.collection<ScheduleDoc>("schedules");
export const scheduleId = (accountId: string, start: string, end: string) => `${accountId}:${start}:${end}`;

export async function latestSchedule(db: Db, accountId: string): Promise<ScheduleDoc | null> {
  return (await col(db).find({ accountId }, { projection: { _id: 0 } }).sort({ draftedAt: -1 }).limit(1).toArray())[0] ?? null;
}
export async function getSchedule(db: Db, id: string): Promise<ScheduleDoc | null> {
  return col(db).findOne({ id }, { projection: { _id: 0 } });
}
export async function saveSchedule(db: Db, doc: ScheduleDoc) {
  await col(db).updateOne({ id: doc.id }, { $set: doc }, { upsert: true });
}

/** Thomas's edits: patch allowed fields of one item, or remove it. Pure. */
export const EDITABLE = ["date", "level", "uncertainty", "job", "nodeId", "format", "title", "why"] as const;
export function editItems(items: ScheduleItem[], key: string, patch: Partial<ScheduleItem> | null): ScheduleItem[] {
  if (!items.some((i) => i.key === key)) throw new Error("No such video in this schedule");
  if (patch === null) return items.filter((i) => i.key !== key);
  const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => (EDITABLE as readonly string[]).includes(k)));
  if ("nodeId" in clean && !clean.nodeId) clean.nodeId = null;
  return items
    .map((i) => (i.key === key ? { ...i, ...clean, basis: i.basis.includes("edited by Thomas") ? i.basis : [...i.basis, "edited by Thomas"] } : i))
    .sort((a, b) => a.date.localeCompare(b.date));
}
