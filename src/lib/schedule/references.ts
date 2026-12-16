/**
 * "Who has done this?" (rev 4 B4), strategy's side: ask analyze, per idea.
 * analyze runs locally (127.0.0.1); ANALYZE_URL unset → no references, said plainly.
 * Never throws: references are evidence, not a gate.
 */
import type { Reference, ScheduleItem } from "./rules";

export async function fetchReferences(items: ScheduleItem[], limit = 3): Promise<{ byKey: Record<string, Reference[]>; error: string | null }> {
  const base = process.env.ANALYZE_URL;
  if (!base) return { byKey: {}, error: "ANALYZE_URL not set: references are off" };
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/api/references`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(process.env.ANALYZE_PASSWORD ? { authorization: `Bearer ${process.env.ANALYZE_PASSWORD}` } : {}) },
      body: JSON.stringify({ limit, ideas: items.map((i) => ({ key: i.key, title: i.title, uncertainty: i.uncertainty, format: i.format, level: i.level })) }),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return { byKey: {}, error: `analyze HTTP ${res.status}` };
    const json = (await res.json()) as { results?: Record<string, Reference[]> };
    return { byKey: json.results ?? {}, error: null };
  } catch (err) {
    return { byKey: {}, error: `analyze unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export function attachReferences(items: ScheduleItem[], byKey: Record<string, Reference[]>): ScheduleItem[] {
  return items.map((i) => ({ ...i, references: byKey[i.key] ?? [] }));
}
