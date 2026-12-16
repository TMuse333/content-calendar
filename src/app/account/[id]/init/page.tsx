"use client";

/**
 * Strategy init — you write the client's situation tree (Activation cycle A7).
 *
 * Three columns: INPUTS (baseline, intake review, calls) · TEMPLATES (Seed Tree + examples,
 * read-only, "Copy" puts a node on the client's tree as a starting point) · THE TREE (yours;
 * add nodes here or straight in Notion). "Tree ready" saves the init brief.
 * Nothing on this page is generated: no model writes the tree (decided 2026-12-14).
 */
import { useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Loader2, Copy, Check, Plus, RotateCw } from "lucide-react";

const SECRET_KEY = "publish-secret";

interface OutlineNode { id: string; name: string; level: string; parentId?: string; depth: number; status?: string; why?: string; fromSeedId?: string; notes?: string }
interface TemplateBlock { source: { key: string; label: string; relationship: string; isSeed: boolean }; nodes: OutlineNode[]; error: string | null }
interface InitData {
  relationship: { speaker: string; audience: string } | null;
  account: { id: string; name: string; isDemo: boolean; hasNotion: boolean; instagram: { connected?: boolean; username?: string } | null };
  activation: { initializedAt: string | null; intakeCallId: string | null; baselineId: string | null; reviewId: string | null };
  baseline: { days: number; widened?: { from: number; postsInFrom: number }; account: { followers: number; reach: number }; summary: { posts: number; medianReach: number; byType: Record<string, number> }; posts: { permalink: string; mediaType: string; postedAt: string; caption: string; metrics: { reach: number } }[] } | null;
  baselineError: string | null;
  review: { review: { summary: string; review?: { ownFeed: { working: string[]; notWorking: string[] }; gaps: string[]; situationsHeard: { situation: string; source: string }[] } }; receivedAt: string } | null;
  calls: { id: string; name: string; date?: string; type?: string }[];
  tree: OutlineNode[];
  templates: TemplateBlock[];
}

const LEVELS = ["Situation", "Sub-branch", "Structure"];
const statusColor: Record<string, string> = { Untested: "text-zinc-400", Testing: "text-amber-400", Working: "text-emerald-400", Dropped: "text-red-400" };

export default function InitPage() {
  const { id } = useParams<{ id: string }>();
  const fromOnboard = useSearchParams().get("from") === "onboard";
  const [secret, setSecret] = useState("");
  const [data, setData] = useState<InitData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [tpl, setTpl] = useState("seed");
  const [form, setForm] = useState({ name: "", level: "Situation", parentId: "", why: "" });
  const [callId, setCallId] = useState("");
  const [rel, setRel] = useState({ speaker: "", audience: "" });

  useEffect(() => {
    try {
      setSecret(localStorage.getItem(SECRET_KEY) ?? "");
    } catch {}
  }, []);

  const load = useCallback(async () => {
    if (!secret) return;
    setErr(null);
    const res = await fetch(`/api/accounts/${id}/init`, { headers: { "x-publish-secret": secret }, cache: "no-store" });
    const json = await res.json();
    if (!res.ok) {
      setErr(json.error ?? `HTTP ${res.status}`);
      if (res.status === 401) {
        try { localStorage.removeItem(SECRET_KEY); } catch {}
      }
      return;
    }
    setData(json);
    if (json.activation?.intakeCallId) setCallId(json.activation.intakeCallId);
    if (json.relationship) setRel({ speaker: json.relationship.speaker, audience: json.relationship.audience });
  }, [id, secret]);
  useEffect(() => { load(); }, [load]);

  async function post(path: string, body: unknown, label: string) {
    setBusy(label);
    setMsg(null);
    try {
      const res = await fetch(`/api/accounts/${id}/init/${path}`, { method: "POST", headers: { "content-type": "application/json", "x-publish-secret": secret }, body: JSON.stringify(body) });
      const json = await res.json();
      setMsg(json.ok ? `✓ ${label}` : `✗ ${json.error ?? `HTTP ${res.status}`}`);
      if (json.ok) await load();
      return json.ok as boolean;
    } finally {
      setBusy(null);
    }
  }

  if (!secret) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 p-8">
        <div className="max-w-md mx-auto space-y-3">
          <h1 className="text-xl font-semibold">Strategy init · {id}</h1>
          <p className="text-sm text-zinc-400">Operator only. Paste the publish secret (the same one the Calls tab asks for).</p>
          <form onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem("s") as HTMLInputElement).value.trim(); try { localStorage.setItem(SECRET_KEY, v); } catch {} setSecret(v); }}>
            <input id="s" name="s" type="password" className="w-full bg-zinc-900 border border-zinc-700 rounded px-3 py-2 text-sm" />
          </form>
        </div>
      </div>
    );
  }
  if (err) return <div className="min-h-screen bg-zinc-950 text-red-400 p-8">Init: {err}</div>;
  if (!data) return <div className="min-h-screen bg-zinc-950 text-zinc-400 p-8 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> loading…</div>;

  const situations = data.tree.filter((n) => n.level === "Situation" && n.status !== "Dropped").length;
  const tplBlock = data.templates.find((t) => t.source.key === tpl) ?? data.templates[0];
  const copiedSeed = new Set(data.tree.map((n) => n.fromSeedId).filter(Boolean));
  const ready = Boolean(data.activation.initializedAt);
  const review = data.review?.review;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="border-b border-zinc-800 px-6 py-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">Strategy init · {data.account.name}</h1>
        <span className="text-xs text-zinc-500">you write the tree · templates for inspiration · nothing generated</span>
        <div className="ml-auto flex items-center gap-2 text-sm">
          {msg && <span className={msg.startsWith("✓") ? "text-emerald-400" : "text-red-400"}>{msg}</span>}
          <button onClick={load} className="px-2 py-1 rounded border border-zinc-700 hover:border-zinc-500 flex items-center gap-1"><RotateCw className="w-3.5 h-3.5" /> Refresh</button>
        </div>
      </div>
      {fromOnboard && (
        <div className="mx-6 mt-4 rounded-lg border border-cyan-800 bg-cyan-950/30 p-3 text-sm">
          Activation is done in onboard. Start here: say who speaks to whom, then write the tree. Baseline and the intake review appear on the left as they arrive. Next after the tree: <a className="text-cyan-400 hover:underline" href={`/account/${id}/schedule`}>the videos</a>.
        </div>
      )}
      <form
        className="mx-6 mt-4 rounded-lg border border-zinc-800 bg-zinc-900 p-3 flex flex-wrap items-center gap-2 text-sm"
        onSubmit={(e) => { e.preventDefault(); post("relationship", rel, "relationship saved"); }}
      >
        <span className="text-xs uppercase tracking-widest text-zinc-500">Who → whom</span>
        <input id="rel-speaker" value={rel.speaker} onChange={(e) => setRel({ ...rel, speaker: e.target.value })} placeholder="Syntellic, a marketing agency" className="flex-1 min-w-[180px] bg-zinc-950 border border-zinc-700 rounded px-2 py-1" />
        <span className="text-zinc-500">→</span>
        <input id="rel-audience" value={rel.audience} onChange={(e) => setRel({ ...rel, audience: e.target.value })} placeholder="real estate agents" className="flex-1 min-w-[180px] bg-zinc-950 border border-zinc-700 rounded px-2 py-1" />
        <button disabled={busy !== null || !rel.speaker.trim() || !rel.audience.trim()} className="px-3 py-1 rounded bg-cyan-700 hover:bg-cyan-600 disabled:opacity-40">{data.relationship ? "Update" : "Save"}</button>
        <span className="text-xs text-zinc-500 w-full">The tree&apos;s rules stay the same for every client; this is what changes. The schedule and the plan speak from it.</span>
      </form>
      {!data.account.hasNotion && <div className="mx-6 mt-4 p-3 rounded border border-amber-700 bg-amber-950/40 text-amber-200 text-sm">No Notion workspace on this account yet: finish Activation step 4 in onboard first.</div>}

      <div className="grid gap-4 p-6 lg:grid-cols-3">
        {/* INPUTS */}
        <section className="space-y-4 min-w-0">
          <h2 className="text-xs uppercase tracking-widest text-zinc-500">Inputs</h2>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4 space-y-2">
            <h3 className="font-medium">Baseline (publish)</h3>
            {data.baseline ? (
              <>
                <p className="text-sm text-zinc-400">
                  {data.baseline.summary.posts} posts in {data.baseline.days} days{data.baseline.widened ? ` (widened: ${data.baseline.widened.postsInFrom} in ${data.baseline.widened.from})` : ""} · {data.baseline.account.followers} followers · median reach {data.baseline.summary.medianReach}
                </p>
                <ul className="text-sm space-y-1">
                  {[...data.baseline.posts].sort((a, b) => b.metrics.reach - a.metrics.reach).map((p) => (
                    <li key={p.permalink} className="truncate"><a className="text-cyan-400 hover:underline" href={p.permalink} target="_blank" rel="noreferrer">{p.mediaType} · {p.postedAt.slice(0, 10)}</a> <span className="text-zinc-500">reach {p.metrics.reach} · {p.caption.slice(0, 60)}</span></li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-sm text-zinc-500">{data.baselineError ?? "No baseline yet (Activation: Pull baseline)."}</p>
            )}
          </div>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4 space-y-2">
            <h3 className="font-medium">Intake review (analyze)</h3>
            {review ? (
              <div className="text-sm space-y-2">
                <p className="text-zinc-300">{review.summary}</p>
                {review.review && (
                  <>
                    <div><span className="text-zinc-500">Working:</span><ul className="list-disc ml-5">{review.review.ownFeed.working.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
                    <div><span className="text-zinc-500">Gaps:</span><ul className="list-disc ml-5">{review.review.gaps.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
                    <div><span className="text-zinc-500">Situations heard (notes, not nodes):</span><ul className="list-disc ml-5">{review.review.situationsHeard.map((s, i) => <li key={i}>{s.situation} <span className="text-zinc-500">· {s.source}</span></li>)}</ul></div>
                  </>
                )}
              </div>
            ) : (
              <p className="text-sm text-zinc-500">Not received yet (analyze → /intake/{id} → Send to strategy).</p>
            )}
          </div>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4 space-y-2">
            <h3 className="font-medium">Intake call</h3>
            <select value={callId} onChange={(e) => setCallId(e.target.value)} className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm">
              <option value="">(none chosen)</option>
              {data.calls.map((c) => <option key={c.id} value={c.id}>{c.date?.slice(0, 10) ?? "?"} · {c.name}</option>)}
            </select>
            <p className="text-xs text-zinc-500">Transcripts stay in Notion; open the call there to read it.</p>
          </div>
        </section>

        {/* TEMPLATES */}
        <section className="space-y-3 min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-xs uppercase tracking-widest text-zinc-500">Templates</h2>
            <select value={tpl} onChange={(e) => setTpl(e.target.value)} className="ml-auto bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs">
              {data.templates.map((t) => <option key={t.source.key} value={t.source.key}>{t.source.label}{t.source.relationship ? ` · ${t.source.relationship}` : ""} ({t.nodes.length})</option>)}
            </select>
          </div>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 max-h-[75vh] overflow-y-auto">
            {tplBlock?.nodes.length ? tplBlock.nodes.map((n) => {
              const done = tplBlock.source.isSeed && copiedSeed.has(n.id);
              return (
                <div key={n.id} className="flex items-start gap-2 py-1 pr-1 text-sm hover:bg-zinc-800/60 rounded" style={{ paddingLeft: 8 + n.depth * 14 }}>
                  <span className="flex-1 min-w-0">
                    <span className={n.level === "Structure" ? "text-zinc-500" : ""}>{n.name}</span>
                    <span className="text-[10px] text-zinc-600 ml-1">{n.level}</span>
                    {n.notes && <span className="block text-xs text-zinc-500 truncate">{n.notes}</span>}
                  </span>
                  <button
                    disabled={done || busy !== null || !data.account.hasNotion}
                    onClick={() => post("node", { copy: { sourceKey: tplBlock.source.key, nodeId: n.id } }, `copied “${n.name}”`)}
                    title={done ? "already on the tree" : "copy to the client's tree as a starting point"}
                    className="shrink-0 px-1.5 py-0.5 rounded border border-zinc-700 text-xs disabled:opacity-40 hover:border-cyan-500"
                  >
                    {done ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              );
            }) : <p className="text-sm text-zinc-500 p-2">{tplBlock?.error ?? "This template has no nodes yet."}</p>}
          </div>
        </section>

        {/* THE TREE */}
        <section className="space-y-3 min-w-0">
          <h2 className="text-xs uppercase tracking-widest text-zinc-500">{data.account.name}&apos;s tree · {situations} situation{situations === 1 ? "" : "s"}</h2>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 max-h-[45vh] overflow-y-auto">
            {data.tree.length ? data.tree.map((n) => (
              <div key={n.id} className="py-1 text-sm" style={{ paddingLeft: 8 + n.depth * 14 }}>
                {n.name} <span className="text-[10px] text-zinc-600">{n.level}</span> {n.status && <span className={`text-[10px] ${statusColor[n.status] ?? ""}`}>{n.status}</span>}
                {n.why && <span className="block text-xs text-zinc-500">{n.why}</span>}
              </div>
            )) : <p className="text-sm text-zinc-500 p-2">Empty: a brand-new client. Copy from a template or write your first situation below.</p>}
          </div>
          <form
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await post("node", { ...form, parentId: form.parentId || undefined }, `added “${form.name}”`);
              if (ok) setForm({ ...form, name: "", why: "" });
            }}
          >
            <input id="node-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Situation, e.g. “Agents whose videos get views but no calls”" className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm" />
            <div className="flex gap-2">
              <select id="node-level" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })} className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-sm">
                {LEVELS.map((l) => <option key={l}>{l}</option>)}
              </select>
              <select id="node-parent" value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })} className="flex-1 min-w-0 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-sm">
                <option value="">(top level)</option>
                {data.tree.map((n) => <option key={n.id} value={n.id}>{"· ".repeat(n.depth)}{n.name}</option>)}
              </select>
            </div>
            <textarea id="node-why" value={form.why} onChange={(e) => setForm({ ...form, why: e.target.value })} rows={2} placeholder="Why (optional): what you heard or saw" className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm" />
            <button disabled={busy !== null || !form.name.trim() || !data.account.hasNotion} className="px-3 py-1.5 rounded bg-cyan-700 hover:bg-cyan-600 text-sm flex items-center gap-1 disabled:opacity-40"><Plus className="w-4 h-4" /> Add to the tree</button>
          </form>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 space-y-2">
            <button
              disabled={busy !== null || ready || situations === 0}
              onClick={() => post("ready", { intakeCallId: callId || undefined }, "tree ready, strategy initialized")}
              className="w-full px-3 py-2 rounded bg-emerald-700 hover:bg-emerald-600 text-sm font-medium disabled:opacity-40"
            >
              {ready ? `Tree ready ✓ ${String(data.activation.initializedAt).slice(0, 10)}` : situations === 0 ? "Tree ready (write a situation first)" : "Tree ready"}
            </button>
            <p className="text-xs text-zinc-500">Saves the init brief (baseline, review, call, your tree) for planning month 1. Edit the tree any time after, here or in Notion.</p>
          </div>
        </section>
      </div>
    </div>
  );
}
