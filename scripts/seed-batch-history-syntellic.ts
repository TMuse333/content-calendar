/**
 * Record syntellic's Parts 1–2 (posted Dec 22 and Dec 24, 2026, before batches
 * existed) as a "historical" batch 0, linked to their Instagram posts. This is
 * what lets the batch page compare Part 1 and Part 2 and offer the swap, and it
 * makes the first real batch start at Part 3.
 *
 *   npx tsx scripts/seed-batch-history-syntellic.ts            # dry run
 *   npx tsx scripts/seed-batch-history-syntellic.ts --write    # writes (local Mongo only)
 *   ... --write --production                                    # remote MONGODB_URI, only with Thomas's go
 *
 * Safety: accountId "syntellic" only; needs the seeded lists (Q1, Q2);
 * idempotent (skips when a historical batch exists); never edits other batches.
 * Numbers are NOT copied: the page reads them live from the synced posts.
 */
import { readFileSync } from "fs";
import { join } from "path";

function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    try {
      const text = readFileSync(join(process.cwd(), file), "utf8");
      for (const line of text.split("\n")) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
        if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
    } catch {
      /* optional */
    }
  }
}

const ACCOUNT_ID = "syntellic";
const PARTS = [
  { part: 1, code: "Q1", instagramId: "18045300086835867", hook: "How do you know your viewers actually want what you're posting?" },
  { part: 2, code: "Q2", instagramId: "17936905152433162", hook: "Are people scrolling past your videos even though the content's valuable?" },
];

async function main() {
  loadEnv();
  const write = process.argv.includes("--write");
  const allowRemote = process.argv.includes("--production");
  const uri = process.env.MONGODB_URI ?? "";
  const isLocal = /^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(uri);
  console.log(`Plan: batch 0 "Parts 1–2" for "${ACCOUNT_ID}" → ${PARTS.map((p) => `Part ${p.part} = ${p.code} (IG ${p.instagramId})`).join(", ")}`);
  console.log(`Target Mongo: ${isLocal ? "local" : "REMOTE (not localhost)"}`);
  if (!write) return console.log("Dry run. Pass --write to seed.");
  if (!isLocal && !allowRemote) {
    console.error("Refusing: MONGODB_URI is not localhost. Pass --production only with Thomas's go.");
    process.exit(1);
  }

  const lists = await import("../src/lib/strategy-lists/store");
  const batches = await import("../src/lib/batches/store");
  const { draftVideo, indexLists } = await import("../src/lib/batches/draft");
  const { getClientPromise } = await import("../src/lib/mongodb/clientPromise");

  const existing = (await batches.listBatches(ACCOUNT_ID)).find((b) => b.historical);
  if (existing) {
    console.log(`Already there: "${existing.title}" (${existing.id}). Nothing written.`);
    return (await getClientPromise()).close();
  }
  const items = await lists.listItems(ACCOUNT_ID);
  const idx = indexLists(items);
  const videos = PARTS.map((p, order) => {
    const q = items.find((i) => i.kind === "question" && i.code === p.code);
    if (!q) throw new Error(`${p.code} not found: seed the strategy lists first`);
    return {
      ...draftVideo(q, idx),
      id: `part-${p.part}`,
      part: p.part,
      order,
      hook: p.hook,
      why: "Posted before batches existed; recorded so results can guide the next batch.",
      results: [{ instagramId: p.instagramId, postUrl: `https://www.instagram.com/p/${p.instagramId}/`, at: new Date().toISOString() }],
    };
  });
  const b = await batches.insertBatch(ACCOUNT_ID, {
    number: 0,
    title: "Parts 1–2",
    status: "sent",
    historical: true,
    note: "posted Dec 22 and Dec 24, before batches",
    videos,
    sentAt: new Date("2026-12-24T22:00:37Z"),
  });
  console.log(`Done. Recorded ${b.title} (${b.id}).`);
  (await getClientPromise()).close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
