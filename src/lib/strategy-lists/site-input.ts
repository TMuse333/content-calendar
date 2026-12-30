/**
 * From the stored lists to what siteObject() takes. Pure, so the Strategy page
 * and the read endpoint build the same object from the same items.
 */
import { siteObject, type SiteObject, type SitePart } from "./site-object";
import type { LibraryItem, QuestionFields, StrategyItem } from "./types";

/** Questions saved before these fields existed have none of them: fill in the defaults. */
export function questionFields(stored: Partial<QuestionFields>): QuestionFields {
  return {
    owner: stored.owner ?? false,
    contentIds: stored.contentIds ?? [],
    alsoAsked: stored.alsoAsked ?? [],
    publicText: stored.publicText ?? null,
  };
}

export function siteObjectFromLists(items: StrategyItem[], library: Pick<LibraryItem, "id" | "gated">[]): SiteObject {
  return siteObject({
    situations: items
      .filter((i) => i.kind === "situation")
      .map((s) => ({ id: s.id, text: s.text, parentId: s.parentId ?? null })),
    questions: items
      .filter((i) => i.kind === "question")
      .map((q) => ({
        id: q.id,
        text: q.text,
        levels: q.levels ?? [],
        situationIds: q.links.situationIds,
        ...questionFields(q),
      })),
    items: library.map((l) => ({ id: l.id, gated: l.gated })),
  });
}

export interface SiteNode { part: SitePart; children: SiteNode[] }

/**
 * Situations nested like the tree. One whose parent is unknown stands at the top,
 * and situations that are each other's parent are still shown, each once.
 */
export function nestSituations(situations: SitePart[]): SiteNode[] {
  const known = new Set(situations.map((s) => s.situationId));
  const placed = new Set<string | null>();
  const place = (part: SitePart): SiteNode => {
    placed.add(part.situationId);
    const children: SiteNode[] = [];
    for (const s of situations) {
      if (s.parentId === part.situationId && !placed.has(s.situationId)) children.push(place(s));
    }
    return { part, children };
  };
  const top = situations.filter((s) => s.parentId === null || !known.has(s.parentId)).map(place);
  for (const s of situations) if (!placed.has(s.situationId)) top.push(place(s));
  return top;
}
