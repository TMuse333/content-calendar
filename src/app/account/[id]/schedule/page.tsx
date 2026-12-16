"use client";

/**
 * The schedule — create-package v1 (rev 4 B2–B4). Pick a window, Draft: strategy plans the
 * videos from who → whom, your tree, the intake and the baseline; your rules check every
 * draft; analyze says who has done each idea. Edit, then Approve → Notion Posts (Idea).
 */
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2, Sparkles, Check, Trash2, RotateCw, AlertTriangle } from "lucide-react";
import type { ScheduleDoc } from "@/lib/schedule/store";
import type { ScheduleItem } from "@/lib/schedule/rules";

const SECRET_KEY = "publish-secret";
const LEVELS = ["L1", "L2", "L3", "L4", "L5", "L6", "L7"];
const LEVEL_NAME: Record<string, string> = { L1: "Identity", L2: "Offer", L3: "Process", L4: "Proof", L5: "Expertise", L6: "Situations", L7: "Personality" };
const iso = (d: Date) => d.toISOString().slice(0, 10);

export default function SchedulePage() {
  const { id } = useParams<{ id: string }>();
  const [secret, setSecret] = useState("");
  const [doc, setDoc] = useState<ScheduleDoc | null>(null);
  const [rel, setRel] = useState<{ speaker: string; audience: string } | null>(null);
  const [vpm, setVpm] = useState<number | null>(null);
  const [tree, setTree] = useState<{ id: string; name: string; level: string }[]>([]);
  const [studies, setStudies] = useState<{ kind: string; target: string; stage: string; done: boolean }[]>([]);
  const [studyText, setStudyText] = useState("");
  const [topN, setTopN] = useState(3);
  const [preview, setPreview] = useState<{ urls: string[]; handles: string[]; topN: number; teardowns: number; low: number; high: number } | null>(null);
  const [start, setStart] = useState(iso(new Date(Date.now() + 2 * 86400000)));
  const [end, setEnd] = useState(iso(new Date(Date.now() + 11 * 86400000)));
  const [count, setCount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => { try { setSecret(localStorage.getItem(SECRET_KEY) ?? ""); } catch {} }, []);
  const load = useCallback(async () => {
    if (!secret) return;
    const res = await fetch(`/api/accounts/${id}/schedule`, { headers: { "x-publish-secret": secret }, cache: "no-store" });
    const json = await res.json();
    if (!res.ok) { setMsg(`✗ ${json.error}`); return; }
    setDoc(json.schedule); setRel(json.relationship); setVpm(json.videosPerMonth); setTree(json.tree ?? []); setStudies(json.studies ?? []);
    if (json.schedule) { setStart(json.schedule.window.start); setEnd(json.schedule.window.end); }
  }, [id, secret]);
  useEffect(() => { load(); }, [load]);

  async function act(action: string, extra: Record<string, unknown> = {}, label = action) {
    setBusy(label); setMsg(null);
    const res = await fetch(`/api/accounts/${id}/schedule`, { method: "POST", headers: { "content-type": "application/json", "x-publish-secret": secret }, body: JSON.stringify({ action, ...extra }) });
    const json = await res.json();
    setBusy(null);
    if (!res.ok) { setMsg(`✗ ${json.error}`); return; }
    setDoc(json.schedule);
    setMsg(action === "approve" ? "✓ approved: the videos are in the client's Notion Posts as Ideas" : action === "draft" ? `✓ drafted${json.schedule.attempts === 2 ? " (redrafted once to fix rule errors)" : ""}` : "✓ saved");
  }

  async function study(confirm: boolean) {
    setBusy("study"); setMsg(null);
    const res = await fetch(`/api/accounts/${id}/schedule`, { method: "POST", headers: { "content-type": "application/json", "x-publish-secret": secret }, body: JSON.stringify({ action: "study", text: studyText, topN, confirm }) });
    const json = await res.json();
    setBusy(null);
    if (!res.ok) { setMsg(`✗ ${json.error}`); return; }
    if (!confirm) { setPreview(json.preview); return; }
    setPreview(null); setStudyText(""); setStudies(json.studies ?? []);
    setMsg(`✓ started ${json.started} stud${json.started === 1 ? "y" : "ies"}${json.errors?.length ? ` · ${json.errors.join("; ")}` : ""}. Press References when they're done.`);
  }

  if (!secret) return <div className="min-h-screen bg-zinc-950 text-zinc-300 p-8">Open the Calls or Init tab once to enter the publish secret, then come back.</div>;
  const draft = doc?.status === "draft";
  const errors = doc?.check.violations.filter((v) => v.severity === "error") ?? [];
  const warnings = doc?.check.violations.filter((v) => v.severity === "warning") ?? [];
  const flagsFor = (k: string) => errors.filter((v) => v.key === k);

  function StudyPanel() {
    return (
      <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-sm space-y-2">
        <b>Study first (optional)</b>
        <p className="text-xs text-zinc-400">Anything new you want as a reference? Paste post links (each gets a teardown) and/or @creators (scanned free, then their top outliers torn down). References search the library after these finish.</p>
        <textarea id="study-text" value={studyText} onChange={(e) => { setStudyText(e.target.value); setPreview(null); }} rows={3} placeholder={"https://www.instagram.com/reel/…\n@somecreator"} className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs" />
        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="topn" className="text-zinc-400">top outliers per creator</label>
          <select id="topn" value={topN} onChange={(e) => { setTopN(Number(e.target.value)); setPreview(null); }} className="bg-zinc-950 border border-zinc-700 rounded px-1 py-0.5">{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select>
          {!preview ? (
            <button disabled={busy !== null || !studyText.trim()} onClick={() => study(false)} className="ml-auto px-2 py-1 rounded border border-zinc-700 disabled:opacity-40">Estimate</button>
          ) : (
            <button disabled={busy !== null} onClick={() => study(true)} className="ml-auto px-2 py-1 rounded bg-cyan-700 hover:bg-cyan-600">Start · ${preview.low}–{preview.high}</button>
          )}
        </div>
        {preview && <p className="text-xs text-zinc-300">{preview.urls.length} post{preview.urls.length === 1 ? "" : "s"} + {preview.handles.length} creator{preview.handles.length === 1 ? "" : "s"} × {preview.topN} = {preview.teardowns} teardowns, about ${preview.low}–{preview.high}.</p>}
        {studies.length > 0 && (
          <ul className="text-xs space-y-0.5">{studies.slice(-8).map((s, i) => <li key={i} className={s.done ? "text-emerald-400" : "text-zinc-300"}>{s.kind === "creator" ? s.target : s.target.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)} · {s.stage}</li>)}</ul>
        )}
      </div>
    );
  }

  function Item({ it }: { it: ScheduleItem }) {
    const flags = flagsFor(it.key);
    const patch = (p: Partial<ScheduleItem>) => act("edit", { key: it.key, patch: p }, "edit");
    return (
      <div className={`rounded-lg border p-3 space-y-2 ${flags.length ? "border-red-700 bg-red-950/20" : "border-zinc-800 bg-zinc-900"}`}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <input id={`d-${it.key}`} type="date" disabled={!draft} defaultValue={it.date} onBlur={(e) => e.target.value !== it.date && patch({ date: e.target.value })} className="bg-zinc-950 border border-zinc-700 rounded px-1.5 py-0.5" />
          <select id={`l-${it.key}`} disabled={!draft} defaultValue={it.level} onChange={(e) => patch({ level: e.target.value as ScheduleItem["level"] })} className="bg-zinc-950 border border-zinc-700 rounded px-1.5 py-0.5">
            {LEVELS.map((l) => <option key={l} value={l}>{l} {LEVEL_NAME[l]}</option>)}
          </select>
          <select id={`j-${it.key}`} disabled={!draft} defaultValue={it.job} onChange={(e) => patch({ job: e.target.value as ScheduleItem["job"] })} className="bg-zinc-950 border border-zinc-700 rounded px-1.5 py-0.5">
            <option value="reach">reach</option><option value="convert">convert</option>
          </select>
          <select id={`f-${it.key}`} disabled={!draft} defaultValue={it.format} onChange={(e) => patch({ format: e.target.value as ScheduleItem["format"] })} className="bg-zinc-950 border border-zinc-700 rounded px-1.5 py-0.5">
            <option>Video</option><option>Carousel</option>
          </select>
          {it.notionPageId && <span className="text-xs text-emerald-400">in Notion ✓</span>}
          {draft && <button onClick={() => act("edit", { key: it.key, remove: true }, "remove")} title="remove" className="ml-auto text-zinc-500 hover:text-red-400"><Trash2 className="w-4 h-4" /></button>}
        </div>
        <input id={`t-${it.key}`} disabled={!draft} defaultValue={it.title} onBlur={(e) => e.target.value !== it.title && patch({ title: e.target.value })} className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1 font-medium" />
        <input id={`u-${it.key}`} disabled={!draft} defaultValue={it.uncertainty} onBlur={(e) => e.target.value !== it.uncertainty && patch({ uncertainty: e.target.value })} className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-sm" placeholder="The audience's question this answers" />
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <span>situation:</span>
          <select id={`n-${it.key}`} disabled={!draft} defaultValue={it.nodeId ?? ""} onChange={(e) => patch({ nodeId: (e.target.value || null) as ScheduleItem["nodeId"] })} className="max-w-[60%] bg-zinc-950 border border-zinc-700 rounded px-1.5 py-0.5 text-zinc-200">
            <option value="">(none: reach only)</option>
            {tree.filter((n) => n.level !== "Structure").map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>
        </div>
        <div className="text-xs text-zinc-400">why: {it.why} · basis: {it.basis.join(", ") || "—"}</div>
        <div className="text-xs">
          <span className="text-zinc-500">Who has done this: </span>
          {it.references?.length ? it.references.map((r) => (
            <a key={r.analysisId} href={r.url} target="_blank" rel="noreferrer" className={`mr-3 hover:underline ${r.strength === "strong" ? "text-cyan-400" : "text-zinc-500"}`}>@{r.creator}{r.outlierScore != null ? ` ×${r.outlierScore}` : ""} <span className="text-zinc-500">({r.strength === "strong" ? "" : "weak · "}{r.matched.slice(0, 3).join(", ")})</span></a>
          )) : <span className="text-zinc-500">no reference in the library yet</span>}
        </div>
        {flags.map((f, i) => <div key={i} className="text-xs text-red-300 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> {f.rule}: {f.message}</div>)}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="border-b border-zinc-800 px-6 py-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">The schedule · {id}</h1>
        <span className="text-xs text-zinc-500">{rel ? `${rel.speaker} → ${rel.audience}` : "set who → whom on the init page first"}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
          {msg && <span className={msg.startsWith("✓") ? "text-emerald-400" : "text-red-400"}>{msg}</span>}
          <input id="start" type="date" value={start} onChange={(e) => setStart(e.target.value)} className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1" />
          <span className="text-zinc-500">→</span>
          <input id="end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1" />
          <input id="count" type="number" min={1} max={60} value={count} onChange={(e) => setCount(e.target.value)} placeholder={vpm ? `auto (${vpm}/mo)` : "auto"} className="w-28 bg-zinc-900 border border-zinc-700 rounded px-2 py-1" />
          <button disabled={busy !== null || !rel || doc?.status === "approved" && doc.window.start === start && doc.window.end === end} onClick={() => act("draft", { start, end, ...(count ? { count: Number(count) } : {}) }, "draft")} className="px-3 py-1.5 rounded border border-zinc-700 hover:border-cyan-500 flex items-center gap-1 disabled:opacity-40">
            {busy === "draft" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} Draft
          </button>
          <button disabled={busy !== null || !doc} onClick={() => act("references", {}, "references")} className="px-3 py-1.5 rounded border border-zinc-700 hover:border-cyan-500 flex items-center gap-1 disabled:opacity-40"><RotateCw className="w-4 h-4" /> References</button>
          <button disabled={busy !== null || !draft || errors.length > 0} onClick={() => act("approve", {}, "approve")} className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 flex items-center gap-1 disabled:opacity-40"><Check className="w-4 h-4" /> Approve</button>
        </div>
      </div>
      {!doc ? (
        <div className="p-6 grid gap-4 lg:grid-cols-[1fr_300px]"><p className="text-sm text-zinc-400">No schedule yet. Pick a window (and a count, or leave it on auto from the deal) and press Draft. It costs one Claude call, plus a second if the first draft breaks a rule.</p><StudyPanel /></div>
      ) : (
        <div className="p-6 grid gap-6 lg:grid-cols-[1fr_300px]">
          <section className="space-y-3">
            <div className="text-sm text-zinc-400">{doc.window.start} → {doc.window.end} · {doc.items.length} of {doc.count} videos · {doc.status}{doc.attempts === 2 ? " · redrafted once" : ""}</div>
            {doc.items.map((it) => <Item key={it.key + it.date + it.title} it={it} />)}
          </section>
          <aside className="space-y-3">
            <StudyPanel />
            <div className={`rounded-lg border p-3 text-sm ${errors.length ? "border-red-700" : "border-emerald-800"}`}>
              <b>{errors.length ? `${errors.length} rule error${errors.length === 1 ? "" : "s"}: approval blocked` : "Your rules: all pass"}</b>
              {errors.filter((e) => !e.key).map((e, i) => <div key={i} className="text-xs text-red-300 mt-1">{e.rule}: {e.message}</div>)}
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-sm space-y-1">
              <b>Level mix</b>
              {LEVELS.map((l) => (
                <div key={l} className="flex justify-between text-xs"><span>{l} {LEVEL_NAME[l]}</span><span className="text-zinc-400">{doc.check.mix[l as keyof typeof doc.check.mix].actual} / target ≈{doc.check.mix[l as keyof typeof doc.check.mix].expected}</span></div>
              ))}
              {warnings.map((w, i) => <div key={i} className="text-xs text-amber-300">{w.message}</div>)}
            </div>
            {doc.referencesError && <div className="text-xs text-amber-300">References: {doc.referencesError}</div>}
          </aside>
        </div>
      )}
    </div>
  );
}
