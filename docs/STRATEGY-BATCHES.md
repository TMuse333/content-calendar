# Strategy-led video batches (step 2)

Page: `/account/[id]/strategy/batches` (list, "New batch") and `/account/[id]/strategy/batches/[batchId]`
(pick → drafts → adjust → Approve → Send to Studio). Linked from the Strategy lists page.

## Storage

Mongo db `strategy`, collection `strategy_batches`, one doc per batch, videos embedded.

- `accountId`, `number` (1, 2, …; 0 = Parts 1–2 recorded after the fact), `title`
- `status`: `draft` → `approved` → `sent` ("Back to editing" takes approved to draft; sent is final)
- `videos[]`: `id, part, order, questionId, situationId?, featureId?, actionId?, archetype, hookType,
  ctaType, hook, cta, why, edited?[], results?[]`
- `swapDismissed?`, `historical?`, `note?`, `handoff?` (what Send to Studio produced), timestamps

Only one batch is open (draft or approved) per account at a time. Part numbers continue from earlier batches.

## API (behind the operator login in `src/proxy.ts`)

| Route | What |
| --- | --- |
| `GET /api/accounts/[id]/batches` | all batches |
| `POST /api/accounts/[id]/batches` | New batch `{ questionIds?, title? }` (emits `batch_started`) |
| `GET …/batches/[batchId]` | `{ batch, suggestion, priorParts }` |
| `PATCH …/batches/[batchId]` | draft only: `{ questionIds?, videos?: [{ id, …fields }], title?, swapDismissed? }` |
| `DELETE …/batches/[batchId]` | draft only |
| `POST …/batches/[batchId]/approve` | draft → approved (emits `batch_approved`) |
| `POST …/batches/[batchId]/unapprove` | approved → draft |
| `POST …/batches/[batchId]/send` | approved → sent, Studio handoff STUB (emits `batch_sent`) |

MCP: `get_batches` (read only). There is no MCP write tool: approving and sending happen only on the page.

## Drafting rules (deterministic, `src/lib/batches/draft.ts`)

- Feature = the question's first linked feature (in the Features list order). Action = the question's first linked
  action step, else the feature's first. Situation = the question's first linked situation.
- Format from the question's entropy level: L1 story · curiosity_gap · follow, L2 qa · callout · dm,
  L3 tutorial · question · save, L4 results_proof · result_first · dm, L5 problem_solution · bold_claim ·
  comment_keyword, L6 myth_bust · callout · comment_keyword, L7 behind_scenes · pattern_interrupt · follow.
  No level: qa · question · comment_keyword. Vocabulary copied from Analyze (`analyze/src/lib/types.ts`).
- Hook and CTA are starter lines from the types. The CTA keyword is the feature's first real word.
- Changing feature, action, hook type or CTA type re-drafts the hook/CTA unless Thomas typed over them.

## Swap suggestion (`src/lib/batches/suggest.ts`)

Posted parts are videos in sent batches with a result (`results[].instagramId`). Numbers are read live from the
synced posts (`strategy.posts`). A part beats another when it wins on 2 of 3: views, reach, likes + comments.
If the winner's question isn't in the draft, the page offers to swap it in for a video Thomas picks.

## Cycle events (`src/lib/batches/cycle.ts`)

`batch_started`, `batch_approved`, `batch_sent`, fire-and-forget (2 s timeout, never throws, never awaited).
Body: `{ event, app: "strategy", accountId, batchId, lineage: { projectId: "batch:<id>" }, at, data }`.
POSTed to `NOTIFY_CYCLE_URL` (Bearer `NOTIFY_APP_KEY`) when set. Unset today, so it only logs.
It doesn't use notify's `/api/send` because unknown event names get a 422 there.

## Studio handoff: contract `strategy.batch.v1`

Send to Studio builds this payload and stores it on the batch (`handoff.payload`). Today it's a stub
(`handoff.mode = "stub"`, `delivered = false`), so nothing leaves Strategy.

```jsonc
{
  "contract": "strategy.batch.v1",
  "accountId": "syntellic",
  "batch": { "id": "…", "number": 1, "title": "Batch 1", "approvedAt": "ISO", "sentAt": "ISO" },
  "series": { "strategy": { "accountId": "syntellic", "campaignId": null, "batchId": "…" } },
  "episodes": [{
    "part": 3,
    "title": "How do I keep posting without losing my week?",
    "answers": [{ "question": "…", "level": "L3", "nodeId": "<situationId>", "uncertaintyId": "<questionId>", "source": "strategy" }],
    "practicalQuestions": ["Record 3 videos back to back"],
    "hook": "exact opening words",
    "talkingPoints": [],
    "mustCommunicate": ["Show: <feature>", "Viewer's step: <action>", "CTA: <cta>"],
    "format": { "archetype": "tutorial", "hookType": "question", "ctaType": "save" },
    "cta": "Save this, then: …",
    "why": "L3 Process: …",
    "strategyRefs": { "batchId": "…", "videoId": "…", "questionId": "…", "situationId": "…", "featureId": "…", "actionId": "…" }
  }]
}
```

The fields `part, title, answers, practicalQuestions, hook, talkingPoints, mustCommunicate` already exist on
Studio's `VideoSeries` Episode. `talkingPoints` is left empty on purpose: talking points are notes Studio's own step writes.

### What Studio has to add to receive it

1. A route, e.g. `POST /api/strategy/batches`, that checks a Bearer key (new env `STRATEGY_HANDOFF_KEY`) and
   accepts `strategy.batch.v1`.
2. Which series to use: find a `VideoSeries` with `strategy.accountId` = `accountId` (and the same campaign), or
   create one. Set `strategy.batchId`.
3. Upsert episodes by `strategyRefs.videoId`, so a resend doesn't duplicate them. Don't overwrite an episode that
   already has footage.
4. Three new optional Episode fields: `format { archetype, hookType, ctaType }`, `cta`, `strategyRefs`
   (`why` is optional too).
5. Reply `{ ok, seriesSlug, episodes: [{ videoId, part }] }`. Strategy will store it as `handoff.response`.
6. Later: when an episode is posted, send its Instagram id back so it lands on `videos[].results` (the 48h results).

### What Strategy changes to go live

Set `STUDIO_URL` + `STUDIO_HANDOFF_KEY`, then make `sendToStudio()` in `src/lib/batches/handoff.ts` POST the payload and
set `mode: "live"` and `delivered` from the reply. Nothing else changes.

## Parts 1–2

`scripts/seed-batch-history-syntellic.ts` records syntellic's Parts 1–2 as batch 0 (historical) with their
Instagram ids. That lets the page compare them, and it's why batch 1 starts at Part 3.
It runs locally; in production it needs `--write --production`, and only with Thomas's go.
