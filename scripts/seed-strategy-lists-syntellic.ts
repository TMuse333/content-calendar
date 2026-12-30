/**
 * Seed syntellic's four strategy lists (draft) — tree, questions, features,
 * action steps — and their links. From the Dec 24 "Strategy batch loop"
 * proposal; audience = realtors, with Thomas as their marketer.
 *
 *   npx tsx scripts/seed-strategy-lists-syntellic.ts            # dry run: prints the plan
 *   npx tsx scripts/seed-strategy-lists-syntellic.ts --write    # writes (local Mongo only)
 *   ... --write --production                                     # also allows a remote MONGODB_URI
 *
 * Safety:
 *   - Writes ONLY to accountId "syntellic" (hardcoded; no flag changes it).
 *   - Every item is status "draft".
 *   - Idempotent: items are matched by code (B1, S1, Q1, F1, A1…) and only
 *     created when missing; existing items are never modified or deleted.
 *   - Refuses a non-localhost MONGODB_URI unless --production is passed.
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

type Lvl = "L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7";

// ── Tree: 4 branches, 9 situations ──────────────────────────────────────────
const BRANCHES = [
  { code: "B1", text: "Attention" },
  { code: "B2", text: "Capacity" },
  { code: "B3", text: "Belief" },
  { code: "B4", text: "Decision" },
];
const SITUATIONS: { code: string; branch: string; text: string; note?: string }[] = [
  { code: "S1", branch: "B1", text: "Posts, but doesn't know which posts bring clients" },
  { code: "S2", branch: "B1", text: "Good listing content, but people scroll past" },
  { code: "S3", branch: "B1", text: "Hates being on camera", note: "gap · no video yet" },
  { code: "S4", branch: "B2", text: "No time to post between showings" },
  { code: "S5", branch: "B2", text: "Started posting, stopped after a month", note: "gap · no video yet" },
  { code: "S6", branch: "B3", text: "Doubts social video brings deals" },
  { code: "S7", branch: "B3", text: "Thinks a website or listing page is enough" },
  { code: "S8", branch: "B4", text: "Interested, but unsure it fits their business" },
  { code: "S9", branch: "B4", text: "Wants to see what they'd do each month" },
];

// ── Questions (with entropy levels) → their situation ──────────────────────
const QUESTIONS: { code: string; text: string; levels: Lvl[]; situation?: string; note?: string }[] = [
  { code: "Q1", text: "How do I know they want what I post?", levels: ["L5"], situation: "S1" },
  { code: "Q2", text: "How do I make a video people keep watching?", levels: ["L3"], situation: "S2" },
  { code: "Q3", text: "How do I keep posting without losing my week?", levels: ["L3"], situation: "S4" },
  { code: "Q4", text: "Has it worked for a realtor like me?", levels: ["L4"], situation: "S6" },
  { code: "Q5", text: "Is it for me, how do I start?", levels: ["L2"], situation: "S8" },
  { code: "Q6", text: "What do I do each month, what do I get?", levels: ["L3"], situation: "S9" },
  { code: "Q7", text: "Why video, not my website?", levels: ["L5"], situation: "S7" },
  { code: "Q8", text: "Do I have to be good on camera?", levels: ["L6"], situation: "S3", note: "gap · no video yet" },
  { code: "Q9", text: "What does it cost?", levels: ["L3"], note: "gap · no video yet" },
  { code: "Q10", text: "Who's Thomas, why him?", levels: ["L1", "L7"], note: "gap · no video yet" },
];

// ── Features: parts of the Waterline system ─────────────────────────────────
const FEATURES: { code: string; text: string; description: string; note?: string }[] = [
  { code: "F1", text: "Strategy call → your tree", description: "Your clients' situations, mapped" },
  { code: "F2", text: "Results per topic", description: "Which posts bring clients" },
  { code: "F3", text: "Animations from your transcript", description: "You talk, the visuals are made" },
  { code: "F4", text: "Batch recording, hands-off editing", description: "One sitting, several videos" },
  { code: "F5", text: "Client results report", description: "Greg's numbers, month by month" },
  { code: "F6", text: "Scheduled posting", description: "Posts go out on their own", note: "never shown in a video" },
  { code: "F7", text: "What works in your market", description: "Scans top realtors", note: "never shown in a video" },
];

// ── Action steps: what a viewer can do today, alone ─────────────────────────
const ACTIONS: { code: string; text: string; note?: string }[] = [
  { code: "A1", text: "Post 3 topics this week, keep the winner" },
  { code: "A2", text: "Give each step of your point its own visual" },
  { code: "A3", text: "Record 3 videos back to back" },
  { code: "A4", text: "Note which post each new lead mentions" },
  { code: "A5", text: "Film one 30s answer to a client question" },
  { code: "A6", text: "List the 5 questions clients ask most" },
  { code: "A7", text: "Turn your best FAQ page into a 30s video" },
  { code: "A8", text: "Start on the answer, not the setup", note: "not used in a video yet" },
];

// ── Links: question – features – action step (each pair linked) ────────────
const CHAINS: { q: string; f: string[]; a: string }[] = [
  { q: "Q1", f: ["F1", "F2"], a: "A1" },
  { q: "Q2", f: ["F3"], a: "A2" },
  { q: "Q3", f: ["F4"], a: "A3" },
  { q: "Q4", f: ["F5", "F2"], a: "A4" },
  { q: "Q5", f: ["F4"], a: "A5" },
  { q: "Q6", f: ["F1", "F6"], a: "A6" },
  { q: "Q7", f: ["F3"], a: "A7" },
];

async function main() {
  loadEnv();
  const write = process.argv.includes("--write");
  const allowRemote = process.argv.includes("--production");
  const uri = process.env.MONGODB_URI ?? "";
  const isLocal = /^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(uri);

  const linkCount =
    QUESTIONS.filter((q) => q.situation).length +
    CHAINS.reduce((n, c) => n + c.f.length * 2 + 1, 0);
  console.log(
    `Plan for "${ACCOUNT_ID}" (all draft): ${BRANCHES.length} branches + ${SITUATIONS.length} situations, ` +
      `${QUESTIONS.length} questions, ${FEATURES.length} features, ${ACTIONS.length} action steps, ~${linkCount} links.`
  );
  console.log(`Target Mongo: ${isLocal ? "local" : "REMOTE (not localhost)"}`);
  if (!write) {
    console.log("Dry run. Pass --write to seed.");
    return;
  }
  if (!isLocal && !allowRemote) {
    console.error("Refusing: MONGODB_URI is not localhost. Pass --production only with Thomas's go.");
    process.exit(1);
  }

  const { getAccountById } = await import("../src/lib/mongodb/accounts");
  const store = await import("../src/lib/strategy-lists/store");
  const { getClientPromise } = await import("../src/lib/mongodb/clientPromise");

  const account = await getAccountById(ACCOUNT_ID);
  if (!account) {
    console.error(`Account "${ACCOUNT_ID}" not found — nothing written.`);
    process.exit(1);
  }

  const ids = new Map<string, string>();
  let created = 0;
  async function ensure(kind: "situation" | "question" | "feature" | "action", code: string, input: Parameters<typeof store.createItem>[2]) {
    const found = await store.findByCode(ACCOUNT_ID, kind, code);
    if (found) {
      ids.set(code, found);
      return;
    }
    const item = await store.createItem(ACCOUNT_ID, kind, { ...input, code, status: "draft" });
    ids.set(code, item.id);
    created++;
  }

  let order = 1;
  for (const b of BRANCHES) await ensure("situation", b.code, { text: b.text, level: "Branch", order: order++ });
  for (const s of SITUATIONS) {
    await ensure("situation", s.code, { text: s.text, level: "Situation", parentId: ids.get(s.branch), note: s.note, order: order++ });
  }
  order = 1;
  for (const q of QUESTIONS) await ensure("question", q.code, { text: q.text, levels: q.levels, note: q.note, order: order++ });
  order = 1;
  for (const f of FEATURES) await ensure("feature", f.code, { text: f.text, description: f.description, note: f.note, order: order++ });
  order = 1;
  for (const a of ACTIONS) await ensure("action", a.code, { text: a.text, note: a.note, order: order++ });

  const ref = (kind: "situation" | "question" | "feature" | "action", code: string) => ({ kind, id: ids.get(code)! });
  for (const q of QUESTIONS) {
    if (q.situation) await store.addLink(ACCOUNT_ID, ref("question", q.code), ref("situation", q.situation));
  }
  for (const c of CHAINS) {
    await store.addLink(ACCOUNT_ID, ref("question", c.q), ref("action", c.a));
    for (const f of c.f) {
      await store.addLink(ACCOUNT_ID, ref("question", c.q), ref("feature", f));
      await store.addLink(ACCOUNT_ID, ref("feature", f), ref("action", c.a));
    }
  }

  const all = await store.listItems(ACCOUNT_ID);
  console.log(`Done. Created ${created} new item(s); "${ACCOUNT_ID}" now has ${all.length} list items.`);
  (await getClientPromise()).close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
