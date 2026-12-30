/**
 * Parse + clean request bodies for the strategy-lists API. Pure (no I/O) so it
 * can be unit-tested. Unknown fields are dropped; bad values return an error.
 */
import type { EntropyLevel } from "@/lib/entropy/constants";
import type { ItemInput } from "./store";
import { ITEM_STATUSES, LINK_FIELD, LIST_KINDS, type ItemStatus, type ListLinks } from "./types";

const LEVELS: EntropyLevel[] = ["L1", "L2", "L3", "L4", "L5", "L6", "L7"];
const MAX_TEXT = 500;
const MAX_LONG = 2000;

type Result = { ok: true; input: ItemInput } | { ok: false; error: string };

function str(v: unknown, max: number): string | undefined {
  return typeof v === "string" ? v.trim().slice(0, max) : undefined;
}

/** A list of texts: trimmed, blanks and repeats dropped. */
function strList(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return undefined;
  return [...new Set((v as string[]).map((x) => x.trim().slice(0, MAX_TEXT)).filter(Boolean))];
}

export function parseItemInput(body: unknown, { requireText }: { requireText: boolean }): Result {
  if (!body || typeof body !== "object") return { ok: false, error: "Body must be a JSON object" };
  const b = body as Record<string, unknown>;
  const input: ItemInput = {};

  if (b.text !== undefined) {
    const t = str(b.text, MAX_TEXT);
    if (t === undefined) return { ok: false, error: "text must be a string" };
    input.text = t;
  }
  if (requireText && !input.text) return { ok: false, error: "text is required" };
  if (b.text !== undefined && !input.text) return { ok: false, error: "text can't be empty" };

  if (b.code !== undefined) input.code = str(b.code, 20);
  if (b.description !== undefined) input.description = str(b.description, MAX_LONG);
  if (b.note !== undefined) input.note = str(b.note, MAX_LONG);

  if (b.status !== undefined) {
    if (!ITEM_STATUSES.includes(b.status as ItemStatus)) return { ok: false, error: "status must be draft or active" };
    input.status = b.status as ItemStatus;
  }
  if (b.order !== undefined) {
    if (typeof b.order !== "number" || !Number.isFinite(b.order)) return { ok: false, error: "order must be a number" };
    input.order = b.order;
  }
  if (b.levels !== undefined) {
    if (!Array.isArray(b.levels) || !b.levels.every((l) => LEVELS.includes(l as EntropyLevel))) {
      return { ok: false, error: "levels must be a list of L1–L7" };
    }
    input.levels = [...new Set(b.levels as EntropyLevel[])];
  }
  if (b.owner !== undefined) {
    if (typeof b.owner !== "boolean") return { ok: false, error: "owner must be true or false" };
    input.owner = b.owner;
  }
  for (const field of ["contentIds", "alsoAsked"] as const) {
    if (b[field] === undefined) continue;
    const list = strList(b[field]);
    if (!list) return { ok: false, error: `${field} must be a list of text` };
    input[field] = list;
  }
  if (b.publicText !== undefined) {
    if (b.publicText !== null && typeof b.publicText !== "string") {
      return { ok: false, error: "publicText must be a string or null" };
    }
    input.publicText = str(b.publicText, MAX_TEXT) || null;
  }
  if (b.level !== undefined) {
    if (b.level !== "Branch" && b.level !== "Situation") return { ok: false, error: "level must be Branch or Situation" };
    input.level = b.level;
  }
  if (b.parentId !== undefined) {
    if (b.parentId !== null && typeof b.parentId !== "string") return { ok: false, error: "parentId must be a string or null" };
    input.parentId = b.parentId as string | null;
  }
  if (b.links !== undefined) {
    if (!b.links || typeof b.links !== "object") return { ok: false, error: "links must be an object" };
    const raw = b.links as Record<string, unknown>;
    const links: Partial<ListLinks> = {};
    for (const kind of LIST_KINDS) {
      const field = LINK_FIELD[kind];
      const v = raw[field];
      if (v === undefined) continue;
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
        return { ok: false, error: `links.${field} must be a list of ids` };
      }
      links[field] = v as string[];
    }
    input.links = links;
  }
  return { ok: true, input };
}
