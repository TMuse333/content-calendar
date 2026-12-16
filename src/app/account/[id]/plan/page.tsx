"use client";

/**
 * The plan — operator side. Draft (facts from the month's Notion posts + Claude's words),
 * edit every line, then Share onto the client's Waterline home. Client reactions show here.
 */
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2, Sparkles, Send, ExternalLink } from "lucide-react";
import type { PlanDoc } from "@/lib/plan/plan";

const SECRET_KEY = "publish-secret";
const nextMonth = () => {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 7);
};

export default function PlanPage() {
  const { id } = useParams<{ id: string }>();
  const [secret, setSecret] = useState("");
  const [month, setMonth] = useState(nextMonth());
  const [plan, setPlan] = useState<PlanDoc | null>(null);
  const [homePath, setHomePath] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    try { setSecret(localStorage.getItem(SECRET_KEY) ?? ""); } catch {}
  }, []);

  const load = useCallback(async () => {
    if (!secret) return;
    const res = await fetch(`/api/accounts/${id}/plan?month=${month}`, { headers: { "x-publish-secret": secret }, cache: "no-store" });
    const json = await res.json();
    if (!res.ok) { setMsg(`✗ ${json.error}`); return; }
    setPlan(json.plan);
    setHomePath(json.homePath);
  }, [id, month, secret]);
  useEffect(() => { load(); }, [load]);

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    setMsg(null);
    const res = await fetch(`/api/accounts/${id}/plan`, { method: "POST", headers: { "content-type": "application/json", "x-publish-secret": secret }, body: JSON.stringify({ action, month, ...extra }) });
    const json = await res.json();
    setBusy(null);
    if (!res.ok) { setMsg(`✗ ${json.error}`); return; }
    setPlan(json.plan);
    setMsg(action === "share" ? "✓ shared on the client's Waterline home (nothing emailed)" : action === "draft" ? "✓ drafted: read and edit every line before sharing" : "✓ saved");
  }

  if (!secret) return <div className="min-h-screen bg-zinc-950 text-zinc-300 p-8">Open the Calls or Init tab once to enter the publish secret, then come back.</div>;

  const draft = plan?.status === "draft";
  const field = (k: keyof PlanDoc["strategy"], label: string) => (
    <label className="block space-y-1" htmlFor={`s-${k}`}>
      <span className="text-xs uppercase tracking-widest text-zinc-500">{label}</span>
      <textarea id={`s-${k}`} disabled={!draft} defaultValue={plan?.strategy[k]} rows={2}
        onBlur={(e) => draft && e.target.value !== plan?.strategy[k] && act("edit", { edit: { strategy: { [k]: e.target.value } } })}
        className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm disabled:opacity-70" />
    </label>
  );

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="border-b border-zinc-800 px-6 py-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">Your content strategy and why · {id}</h1>
        <input id="month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-sm" />
        {plan && <span className="text-xs text-zinc-400">v{plan.version} · {plan.status}{plan.status !== "draft" ? ` · ${plan.posts.filter((p) => p.reaction?.value === "up").length}/${plan.posts.length} approved` : ""}</span>}
        <div className="ml-auto flex items-center gap-2 text-sm">
          {msg && <span className={msg.startsWith("✓") ? "text-emerald-400" : "text-red-400"}>{msg}</span>}
          {homePath && <a href={homePath} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-cyan-400 hover:underline">client home <ExternalLink className="w-3.5 h-3.5" /></a>}
          <button disabled={busy !== null || (plan !== null && !draft)} onClick={() => act("draft")} className="px-3 py-1.5 rounded border border-zinc-700 hover:border-cyan-500 flex items-center gap-1 disabled:opacity-40">
            {busy === "draft" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {plan ? "Draft again" : "Draft the plan"}
          </button>
          <button disabled={busy !== null || !draft} onClick={() => act("share")} className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 flex items-center gap-1 disabled:opacity-40"><Send className="w-4 h-4" /> Share</button>
        </div>
      </div>
      {!plan ? (
        <p className="p-6 text-sm text-zinc-400">No plan for {month}. Put the month&apos;s posts in the client&apos;s Notion Posts (date, type, Node, question answered, success metric), then Draft.</p>
      ) : (
        <div className="p-6 grid gap-6 lg:grid-cols-[1fr_1.4fr]">
          <section className="space-y-3">
            <h2 className="text-sm font-medium">The strategy</h2>
            {field("who", "Who we're talking to")}
            {field("starting", "Where they're starting")}
            {field("heard", "What we heard")}
            {field("judged", "How we'll judge it")}
          </section>
          <section className="space-y-3">
            <h2 className="text-sm font-medium">The calendar · {plan.posts.length} posts</h2>
            {plan.posts.map((p) => (
              <div key={p.id} className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 space-y-1.5">
                <div className="text-sm"><span className="text-cyan-400">{p.date}</span> · {p.format ?? p.type} · <b>{p.title}</b> <span className="text-xs text-zinc-500">job: {p.job}</span></div>
                <div className="text-xs text-zinc-400">for: {p.forNode?.name ?? "— (no tree node on this post)"}{p.question ? ` · answers: ${p.question}` : ""}{p.levelLabel ? ` · ${p.levelLabel}` : ""}</div>
                {(p.references?.length ?? 0) > 0 && <div className="text-xs text-cyan-400">who has done this: {p.references!.map((r) => `@${r.creator}${r.outlierScore != null ? ` ×${r.outlierScore}` : ""}`).join(" · ")}</div>}
                <textarea id={`why-${p.id}`} disabled={!draft} defaultValue={p.why} rows={2}
                  onBlur={(e) => draft && e.target.value !== p.why && act("edit", { edit: { posts: [{ id: p.id, why: e.target.value }] } })}
                  className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm disabled:opacity-70" placeholder="Why this post is in the plan" />
                {p.sources.length > 0 && <div className="text-[11px] text-zinc-500">sources: {p.sources.join(" · ")}</div>}
                {p.reaction && <div className="text-xs">{p.reaction.value === "up" ? <span className="text-emerald-400">client 👍</span> : <span className="text-amber-300">client asked: {p.reaction.comment}</span>}</div>}
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
