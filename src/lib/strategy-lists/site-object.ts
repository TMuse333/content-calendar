/**
 * The site object: every doubt a visitor to a client's site may have, seen as
 * one object. The part about the owner comes first, then one part per situation.
 * Pure (no database, no clock). Spec: visitorJourney() §6A.1 and rules 57 to 61.
 */
export type Level = "L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7";
export type AnswerKind = "facts" | "proof" | "agent";
export interface SituationRef { id: string; text: string; parentId: string | null }
export interface QuestionRef {
  id: string;
  text: string;
  levels: Level[];
  owner: boolean;
  situationIds: string[];
  contentIds: string[];
  alsoAsked: string[];
  publicText: string | null;
}
export interface SiteLine {
  questionId: string;
  text: string;
  publicText: string;
  kind: AnswerKind;
  /** free to read */
  itemIds: string[];
  /** only behind the email */
  gatedItemIds: string[];
  alsoAsked: string[];
}
export interface SitePart {
  situationId: string | null;
  title: string;
  parentId: string | null;
  lines: SiteLine[];
  gaps: { noContent: string[]; onlyBehindEmail: string[]; missing: "proof" | "agent" | null };
}
export interface SiteObject { owner: SitePart; situations: SitePart[] }

const KIND_ORDER: AnswerKind[] = ["facts", "proof", "agent"];

function kindOf(levels: Level[]): AnswerKind {
  if (levels.includes("L1") || levels.includes("L7")) return "agent";
  return levels.includes("L4") ? "proof" : "facts";
}

export function siteObject(input: {
  situations: SituationRef[];
  questions: QuestionRef[];
  items: { id: string; gated: boolean }[];
}): SiteObject {
  const gatedById = new Map(input.items.map((i) => [i.id, i.gated]));

  const toLine = (q: QuestionRef): SiteLine => ({
    questionId: q.id,
    text: q.text,
    publicText: q.publicText?.trim() ? q.publicText : q.text,
    kind: kindOf(q.levels),
    itemIds: q.contentIds.filter((id) => gatedById.get(id) === false),
    gatedItemIds: q.contentIds.filter((id) => gatedById.get(id) === true),
    alsoAsked: [...q.alsoAsked],
  });

  const linesFor = (questions: QuestionRef[]): SiteLine[] => {
    const lines = questions.map(toLine);
    return KIND_ORDER.flatMap((kind) => lines.filter((l) => l.kind === kind));
  };

  const contentGaps = (lines: SiteLine[]) => ({
    noContent: lines.filter((l) => !l.itemIds.length && !l.gatedItemIds.length).map((l) => l.questionId),
    onlyBehindEmail: lines.filter((l) => !l.itemIds.length && l.gatedItemIds.length).map((l) => l.questionId),
  });

  const linesBySituation = new Map(
    input.situations.map((s) => [
      s.id,
      linesFor(input.questions.filter((q) => !q.owner && q.situationIds.includes(s.id))),
    ])
  );
  const parentOf = new Map(input.situations.map((s) => [s.id, s.parentId]));

  /** Proof in the situation itself or in any parent. A loop in the parents ends. */
  const hasProof = (situationId: string): boolean => {
    const seen = new Set<string>();
    let id: string | null = situationId;
    while (id !== null && !seen.has(id)) {
      seen.add(id);
      if (linesBySituation.get(id)?.some((l) => l.kind === "proof")) return true;
      id = parentOf.get(id) ?? null;
    }
    return false;
  };

  const ownerLines = linesFor(input.questions.filter((q) => q.owner));

  return {
    owner: {
      situationId: null,
      title: "About the owner",
      parentId: null,
      lines: ownerLines,
      gaps: { ...contentGaps(ownerLines), missing: ownerLines.some((l) => l.kind === "agent") ? null : "agent" },
    },
    situations: input.situations.map((s) => {
      const lines = linesBySituation.get(s.id) ?? [];
      return {
        situationId: s.id,
        title: s.text,
        parentId: s.parentId,
        lines,
        gaps: { ...contentGaps(lines), missing: hasProof(s.id) ? null : "proof" },
      };
    }),
  };
}
