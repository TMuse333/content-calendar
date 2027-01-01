/**
 * "Send to Studio" — the handoff contract (strategy.batch.v1).
 *
 * buildStudioPayload() is pure: an approved batch + the lists → the JSON Studio
 * would receive. sendToStudio() is the STUB: it never calls Studio. It returns
 * the payload marked mode "stub", delivered false, so the batch records "sent"
 * and keeps exactly what would have gone over.
 *
 * To go live later, Studio adds POST /api/strategy/batches (see
 * docs/STRATEGY-BATCHES.md) and Strategy sets STUDIO_URL + STUDIO_HANDOFF_KEY;
 * only sendToStudio() changes.
 */
import type { StrategyItem } from "@/lib/strategy-lists/types";
import type { Batch, BatchHandoff, StudioBatchPayload, StudioEpisodeIn } from "./types";

export const HANDOFF_CONTRACT = "strategy.batch.v1" as const;

export function buildStudioPayload(
  batch: Batch,
  byId: Map<string, StrategyItem>,
  sentAt: string
): StudioBatchPayload {
  const episodes: StudioEpisodeIn[] = [...batch.videos]
    .sort((a, b) => a.order - b.order)
    .map((v) => {
      const q = byId.get(v.questionId);
      const feature = v.featureId ? byId.get(v.featureId) : undefined;
      const action = v.actionId ? byId.get(v.actionId) : undefined;
      const title = q?.text ?? "(question deleted)";
      const must = [
        feature ? `Show: ${feature.text}` : null,
        action ? `Viewer's step: ${action.text}` : null,
        v.cta ? `CTA: ${v.cta}` : null,
      ].filter((x): x is string => Boolean(x));
      return {
        part: v.part,
        title,
        answers: [
          {
            question: title,
            level: q?.levels?.[0] ?? null,
            nodeId: v.situationId ?? null,
            uncertaintyId: v.questionId,
            source: "strategy" as const,
          },
        ],
        practicalQuestions: action ? [action.text] : [],
        hook: v.hook,
        talkingPoints: [],
        mustCommunicate: must,
        format: { archetype: v.archetype, hookType: v.hookType, ctaType: v.ctaType },
        cta: v.cta,
        why: v.why,
        strategyRefs: {
          batchId: batch.id,
          videoId: v.id,
          questionId: v.questionId,
          situationId: v.situationId ?? null,
          featureId: v.featureId ?? null,
          actionId: v.actionId ?? null,
        },
      };
    });

  return {
    contract: HANDOFF_CONTRACT,
    accountId: batch.accountId,
    batch: { id: batch.id, number: batch.number, title: batch.title, approvedAt: batch.approvedAt ?? null, sentAt },
    series: { strategy: { accountId: batch.accountId, campaignId: null, batchId: batch.id } },
    episodes,
  };
}

/** STUB: records what would be sent. Never calls Studio. */
export async function sendToStudio(payload: StudioBatchPayload): Promise<BatchHandoff> {
  console.log(
    `[batches:handoff] STUB — not calling Studio. Would POST ${payload.episodes.length} episode(s) for batch ${payload.batch.id} (${payload.accountId}).`
  );
  return {
    contract: HANDOFF_CONTRACT,
    mode: "stub",
    delivered: false,
    sentAt: payload.batch.sentAt,
    payload,
  };
}
