#!/usr/bin/env node
/**
 * CHECK — step 7 of docs/PROTOCOL.md, for any benchmark, in any repo that has
 * a copy of this script + scripts/lib/lock.mjs (spec: docs/specs/BUILD-LOOP.md §3).
 *
 *   node scripts/check.mjs --benchmark "tagPost()" [--app publish] [--lock benchmarks/LOCK.json] [--tried "..."] -- <test command...>
 *
 * 1. verify every lock (LOCK / LOCK.json) — a broken lock is a failed check
 * 2. run the test command
 * 3. report build.passed / build.check_failed to notify
 *    (NOTIFY_URL + NOTIFY_APP_KEY; unset = dry run, prints the event)
 * 4. keep a local try count in .check-attempts.json; on the 3rd failure in a
 *    row print STOP and exit 3. notify keeps its own count — that's what pings.
 *
 * Exit: 0 pass · 1 fail (try again: fix the code, never the tests) · 3 stop.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { verifyAll, parseManifest } from "./lib/lock.mjs";

const MAX_TRIES = 3;
const root = process.cwd();
const argv = process.argv.slice(2);
const dash = argv.indexOf("--");
const opts = dash === -1 ? argv : argv.slice(0, dash);
const cmd = dash === -1 ? [] : argv.slice(dash + 1);
const opt = (name) => {
  const i = opts.indexOf(name);
  return i === -1 ? undefined : opts[i + 1];
};
const benchmark = opt("--benchmark");
const app = opt("--app");
const tried = opt("--tried");
const lockOpt = opt("--lock"); // which manifest is this benchmark's (default: all of them)
if (!benchmark || cmd.length === 0) {
  console.error('usage: node scripts/check.mjs --benchmark "tagPost()" [--app publish] [--lock benchmarks/LOCK.json] [--tried "..."] -- <test command...>');
  process.exit(2);
}

// 1 · locks
const locks = verifyAll(root);
const lockProblems = locks.manifests.flatMap((m) => m.problems.map((p) => `${p.kind} ${p.file}`));

// What the Builds page shows for this benchmark's lock: its folders and a short hash of its manifest.
const mine = lockOpt ? locks.manifests.filter((m) => m.path === lockOpt) : locks.manifests;
const lockInfo = (() => {
  if (mine.length === 0) return { lock: "none" };
  const h = createHash("sha256");
  const dirs = [];
  for (const m of mine) {
    const text = readFileSync(join(root, m.path), "utf8");
    h.update(text);
    try {
      const parsed = parseManifest(m.path, text);
      dirs.push(...(parsed.dirs.length ? parsed.dirs : [m.path.replace(/\/?[^/]+$/, "") || "."]));
    } catch {
      dirs.push(m.path);
    }
  }
  const out = { lock: locks.ok ? "intact" : "broken", lockDirs: [...new Set(dirs)].join(", "), lockHash: h.digest("hex").slice(0, 8) };
  if (!locks.ok) out.lockProblem = lockProblems.slice(0, 3).join(", ");
  return out;
})();

// 2 · tests (only if the lock holds — a broken lock is never a pass)
let testsOk = false;
let output = "";
if (locks.ok) {
  const run = spawnSync(cmd[0], cmd.slice(1), { cwd: root, encoding: "utf8", env: process.env });
  output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  process.stdout.write(output);
  testsOk = run.status === 0;
} else {
  console.error(`✗ lock broken: ${lockProblems.join(", ")}`);
}
const pass = locks.ok && testsOk;

const num = (re) => {
  const m = output.match(re);
  return m ? Number(m[1]) : undefined;
};
const passed = num(/^# pass (\d+)/m);
const failedN = num(/^# fail (\d+)/m);
const total = passed !== undefined && failedN !== undefined ? passed + failedN : undefined;
const firstFail = output.match(/^not ok \d+ - (.+)$/m)?.[1];
const failing = !locks.ok
  ? `lock broken: ${lockProblems.slice(0, 3).join(", ")}`
  : firstFail
    ? `${failedN ?? "some"} test(s) failing, first: ${firstFail}`
    : "test command failed";

// 3 · report to notify
const data = { benchmark, ...(app ? { app } : {}), ...lockInfo, ...(passed !== undefined ? { passed } : {}), ...(total !== undefined ? { total } : {}) };
if (!pass) {
  data.failing = failing;
  if (tried) data.tried = tried;
}
const body = { accountId: "syntellic", event: pass ? "build.passed" : "build.check_failed", data };
const base = process.env.NOTIFY_URL;
if (!base) {
  console.log(`[check] NOTIFY_URL unset — dry run, would send: ${JSON.stringify(body)}`);
} else {
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/api/send`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(process.env.NOTIFY_APP_KEY ? { authorization: `Bearer ${process.env.NOTIFY_APP_KEY}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok && res.status !== 502) console.warn(`[check] notify answered ${res.status}: ${await res.text()}`);
  } catch (err) {
    console.warn(`[check] could not reach notify (non-fatal): ${err instanceof Error ? err.message : err}`);
  }
}

// 4 · local try count
const file = join(root, ".check-attempts.json");
let attempts = {};
try {
  if (existsSync(file)) attempts = JSON.parse(readFileSync(file, "utf8"));
} catch {
  attempts = {};
}
const n = pass ? 0 : (attempts[benchmark] ?? 0) + 1;
attempts[benchmark] = n;
writeFileSync(file, JSON.stringify(attempts, null, 2) + "\n");

if (pass) {
  console.log(`✓ CHECK PASS · ${benchmark}`);
  process.exit(0);
}
if (n >= MAX_TRIES) {
  console.error(`✗ STOP · ${benchmark} failed ${n} checks in a row. Do not try again: notify has alerted the operator. Report what fails, what you tried and what you need.`);
  process.exit(3);
}
console.error(`✗ CHECK FAIL · ${benchmark} · try ${n} of ${MAX_TRIES}. Fix the code, never the tests, then rerun.`);
process.exit(1);
