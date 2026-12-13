/**
 * Checkpoint 2 unit test — the carousel handover decisions (pure functions,
 * fixtures only: no Notion, no publish, no Blob, no Instagram).
 *
 * Run: npx tsx --tsconfig tsconfig.json scripts/test-handover.ts
 */
import {
  decide,
  desiredScheduledFor,
  nextPostTime,
  slideFingerprint,
  fingerprintOfHosted,
} from "@/lib/publish/handover";
import type { NotionPost } from "@/lib/notion/types";
import type { PublishJob } from "@/lib/publish/writeback";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, got?: unknown) {
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  → got ${JSON.stringify(got)}`}`);
}

const NOW = new Date("2026-12-13T15:00:00Z"); // before today's 20:00
const LATE = new Date("2026-12-13T21:00:00Z"); // after today's 20:00
const src = (n: number) => Array.from({ length: n }, (_, i) => `https://prod-files-secure.s3.amazonaws.com/ws/file${i}/s${i}.png?X-Amz-Signature=abc${i}`);
const resigned = (n: number) => src(n).map((u) => u.replace(/abc/, "zzz")); // same files, new signatures
const fp = slideFingerprint(src(3));
const hosted = (f: string, n = 3) => Array.from({ length: n }, (_, i) => `https://store.public.blob.vercel-storage.com/carousel/greg-caseley/abc123/${f}/slide-${i + 1}.jpg`);

const post = (over: Partial<NotionPost> = {}): NotionPost =>
  ({ id: "post-1", title: "T", status: "Scheduled", caption: "Hello", previewUrls: src(3), postDate: "2026-12-15", ...over }) as NotionPost;
const job = (over: Partial<PublishJob> = {}): PublishJob => ({
  jobId: "job-1",
  accountId: "greg-caseley",
  notionPostId: "post-1",
  kind: "carousel",
  status: "scheduled",
  scheduledFor: "2026-12-15T20:00:00.000Z",
  payload: { caption: "Hello", slides: hosted(fp) },
  ...over,
});

// time rules
check("future post date → that day 20:00 UTC", desiredScheduledFor("2026-12-15", NOW) === "2026-12-15T20:00:00.000Z", desiredScheduledFor("2026-12-15", NOW));
check("today, before 20:00 → today 20:00", desiredScheduledFor("2026-12-13", NOW) === "2026-12-13T20:00:00.000Z", desiredScheduledFor("2026-12-13", NOW));
check("today, after 20:00 → tomorrow 20:00", desiredScheduledFor("2026-12-13", LATE) === "2026-12-14T20:00:00.000Z", desiredScheduledFor("2026-12-13", LATE));
check("past date → next 20:00", desiredScheduledFor("2026-11-15", LATE) === "2026-12-14T20:00:00.000Z");
check("no date → next 20:00", desiredScheduledFor(undefined, NOW) === nextPostTime(NOW).toISOString());

// fingerprints
check("fingerprint ignores Notion re-signing", slideFingerprint(resigned(3)) === fp);
check("fingerprint changes when slides change", slideFingerprint(src(4)) !== fp);
check("fingerprint read back from hosted URLs", fingerprintOfHosted(hosted(fp)) === fp);

// decisions
const d = (p: NotionPost | undefined, j: PublishJob | undefined, now = NOW) => decide(p, j, now);
check("new Scheduled post → create", d(post(), undefined).action === "create");
check("create carries scheduledFor", d(post(), undefined).scheduledFor === "2026-12-15T20:00:00.000Z");
check("same post, resigned URLs → skip (up to date)", d(post({ previewUrls: resigned(3) }), job()).action === "skip", d(post({ previewUrls: resigned(3) }), job()));
const capEdit = d(post({ caption: "Edited" }), job());
check("edited caption → update [caption]", capEdit.action === "update" && capEdit.changes?.join() === "caption", capEdit);
const slideEdit = d(post({ previewUrls: src(4) }), job());
check("changed slides → update [slides]", slideEdit.action === "update" && slideEdit.changes?.join() === "slides", slideEdit);
const dateEdit = d(post({ postDate: "2026-12-16" }), job());
check("moved post date → update [date]", dateEdit.action === "update" && dateEdit.changes?.join() === "date", dateEdit);
check("job already due (past scheduledFor) → date not touched", d(post({ postDate: "2026-12-16" }), job({ scheduledFor: "2026-12-13T14:00:00.000Z" })).action === "skip");
check("job publishing → skip", d(post(), job({ status: "publishing" })).action === "skip");
check("job published → skip", d(post(), job({ status: "published" })).action === "skip");
check("job failed → skip (needs a look)", /needs a look/.test(d(post(), job({ status: "failed" })).reason));
check("job canceled → skip (re-enable by hand)", /canceled/.test(d(post(), job({ status: "canceled" })).reason));
check("post has a reel job → skip", /reel job/.test(d(post(), job({ kind: "reel" })).reason));
check("0 slides → skip", d(post({ previewUrls: [], previewUrl: undefined }), undefined).action === "skip");
check("11 slides → skip", /11 slides/.test(d(post({ previewUrls: src(11) }), undefined).reason));
check("no caption → skip", /no caption/.test(d(post({ caption: "" }), undefined).reason));
check("already has IG link → skip", /already posted/.test(d(post({ igPostLink: "https://instagram.com/p/x" }), undefined).reason));
check("post left Scheduled, carousel job scheduled → cancel", d(undefined, job()).action === "cancel");
check("post left Scheduled, REEL job → never canceled", d(undefined, job({ kind: "reel" })).action === "skip");
check("post left Scheduled, job published → not canceled", d(undefined, job({ status: "published" })).action === "skip");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
