/**
 * Swap suggestion from results — pure.
 *
 * Looks at parts already posted (videos with a result). A part "beats" another
 * when it wins on at least 2 of 3: views, reach, likes + comments. The part that
 * beats the most others is the winner. If the winner's question isn't in the
 * batch being drafted, suggest swapping it in for one of the batch's videos.
 *
 * Today (Jan 2027): Part 1 ("what to post", Q1) beats Part 2 ("holding
 * attention", Q2), so a batch without Q1 gets the offer.
 */

export interface PartScore {
  part: number;
  questionId: string;
  views: number;
  reach: number;
  interactions: number; // likes + comments
  postUrl?: string;
}

export interface SwapSuggestion {
  winner: PartScore;
  loser: PartScore;
  /** the question to swap in (the winner's) */
  questionId: string;
}

/** How many of the three measures a beats b on. */
export function winsOn(a: PartScore, b: PartScore): number {
  return (a.views > b.views ? 1 : 0) + (a.reach > b.reach ? 1 : 0) + (a.interactions > b.interactions ? 1 : 0);
}

export function beats(a: PartScore, b: PartScore): boolean {
  return winsOn(a, b) >= 2;
}

export function suggestSwap(prior: PartScore[], pickedQuestionIds: string[]): SwapSuggestion | null {
  if (prior.length < 2 || pickedQuestionIds.length === 0) return null;
  const ranked = prior
    .map((p) => ({ p, beaten: prior.filter((o) => o !== p && beats(p, o)) }))
    .filter((r) => r.beaten.length > 0)
    .sort((a, b) => b.beaten.length - a.beaten.length || b.p.views - a.p.views || a.p.part - b.p.part);
  const top = ranked[0];
  if (!top) return null;
  if (pickedQuestionIds.includes(top.p.questionId)) return null;
  const loser = [...top.beaten].sort((a, b) => a.views - b.views || a.part - b.part)[0];
  return { winner: top.p, loser, questionId: top.p.questionId };
}
