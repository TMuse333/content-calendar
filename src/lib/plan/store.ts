/** strategy.plans: one doc per account+month, previous versions kept in `history`. */
import type { Db } from "mongodb";
import type { PlanDoc } from "./plan";

export const plansCol = (db: Db) => db.collection<PlanDoc & { history?: PlanDoc[] }>("plans");

export async function getPlan(db: Db, accountId: string, month: string): Promise<PlanDoc | null> {
  return (await plansCol(db).findOne({ id: `${accountId}:${month}` }, { projection: { _id: 0, history: 0 } })) as PlanDoc | null;
}

/** Save; when the version moved forward, the previous version is pushed onto history. */
export async function savePlan(db: Db, plan: PlanDoc, prev: PlanDoc | null) {
  const pushPrev = prev && prev.version !== plan.version ? { $push: { history: prev } } : {};
  await plansCol(db).updateOne({ id: plan.id }, { $set: plan, ...pushPrev } as never, { upsert: true });
}

/** Shared or approved plans for the client's home, newest month first. */
export async function clientPlans(db: Db, accountId: string): Promise<PlanDoc[]> {
  return (await plansCol(db)
    .find({ accountId, status: { $in: ["shared", "approved"] } }, { projection: { _id: 0, history: 0 } })
    .sort({ month: -1 })
    .toArray()) as PlanDoc[];
}

/** Mirror plan progress onto the account (the activation status reads it). */
export async function mirrorProgress(db: Db, plan: PlanDoc) {
  const approved = plan.posts.filter((p) => p.reaction?.value === "up").length;
  await db.collection("accounts").updateOne(
    { id: plan.accountId },
    {
      $set: {
        "activation.plan": {
          id: plan.id,
          sharedAt: plan.sharedAt ? new Date(plan.sharedAt) : undefined,
          approvedAt: plan.approvedAt ? new Date(plan.approvedAt) : undefined,
          approved,
          total: plan.posts.length,
        },
      },
    }
  );
}
