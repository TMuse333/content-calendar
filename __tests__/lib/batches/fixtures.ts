/** A slice of syntellic's lists (codes as seeded), for the batch tests. */
import type { StrategyItem, ListLinks } from "@/lib/strategy-lists/types";

const L = (p: Partial<ListLinks> = {}): ListLinks => ({ situationIds: [], questionIds: [], featureIds: [], actionIds: [], ...p });
const base = { accountId: "syntellic", status: "draft" as const, createdAt: "", updatedAt: "" };

export const ITEMS: StrategyItem[] = [
  { ...base, id: "b1", kind: "situation", code: "B1", text: "Attention", level: "Branch", order: 1, links: L() },
  { ...base, id: "b2", kind: "situation", code: "B2", text: "Capacity", level: "Branch", order: 2, links: L() },
  { ...base, id: "s1", kind: "situation", code: "S1", text: "Posts, but doesn't know which posts bring clients", level: "Situation", parentId: "b1", order: 3, links: L({ questionIds: ["q1"] }) },
  { ...base, id: "s2", kind: "situation", code: "S2", text: "Good listing content, but people scroll past", level: "Situation", parentId: "b1", order: 4, links: L({ questionIds: ["q2"] }) },
  { ...base, id: "s3", kind: "situation", code: "S3", text: "Hates being on camera", level: "Situation", parentId: "b1", order: 5, links: L({ questionIds: ["q8"] }) },
  { ...base, id: "s4", kind: "situation", code: "S4", text: "No time to post between showings", level: "Situation", parentId: "b2", order: 6, links: L({ questionIds: ["q3"] }) },
  { ...base, id: "q1", kind: "question", code: "Q1", text: "How do I know they want what I post?", levels: ["L5"], order: 1,
    links: L({ situationIds: ["s1"], featureIds: ["f1", "f2"], actionIds: ["a1"] }) },
  { ...base, id: "q2", kind: "question", code: "Q2", text: "How do I make a video people keep watching?", levels: ["L3"], order: 2,
    links: L({ situationIds: ["s2"], featureIds: ["f3"], actionIds: ["a2"] }) },
  { ...base, id: "q3", kind: "question", code: "Q3", text: "How do I keep posting without losing my week?", levels: ["L3"], order: 3,
    links: L({ situationIds: ["s4"], featureIds: ["f4"] }) },
  { ...base, id: "q4", kind: "question", code: "Q4", text: "Has it worked for a realtor like me?", levels: ["L4"], order: 4,
    links: L({ featureIds: ["f5"], actionIds: ["a4"] }) },
  { ...base, id: "q8", kind: "question", code: "Q8", text: "Do I have to be good on camera?", levels: ["L6"], order: 8, links: L({ situationIds: ["s3"] }) },
  { ...base, id: "q9", kind: "question", code: "Q9", text: "What does it cost?", levels: [], order: 9, links: L() },
  // f2 is order 1 so it's "first" even though q1 lists f1 first
  { ...base, id: "f1", kind: "feature", code: "F1", text: "Strategy call → your tree", order: 2, links: L({ questionIds: ["q1"] }) },
  { ...base, id: "f2", kind: "feature", code: "F2", text: "Results per topic", order: 1, links: L({ questionIds: ["q1"], actionIds: ["a1"] }) },
  { ...base, id: "f3", kind: "feature", code: "F3", text: "Animations from your transcript", order: 3, links: L({ questionIds: ["q2"] }) },
  { ...base, id: "f4", kind: "feature", code: "F4", text: "Batch recording, hands-off editing", order: 4, links: L({ questionIds: ["q3"], actionIds: ["a3"] }) },
  { ...base, id: "f5", kind: "feature", code: "F5", text: "Client results report", order: 5, links: L({ questionIds: ["q4"] }) },
  { ...base, id: "a1", kind: "action", code: "A1", text: "Post 3 topics this week, keep the winner", order: 1, links: L() },
  { ...base, id: "a2", kind: "action", code: "A2", text: "Give each step of your point its own visual", order: 2, links: L() },
  { ...base, id: "a3", kind: "action", code: "A3", text: "Record 3 videos back to back", order: 3, links: L() },
  { ...base, id: "a4", kind: "action", code: "A4", text: "Note which post each new lead mentions", order: 4, links: L() },
];
