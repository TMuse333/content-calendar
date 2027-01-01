"use client";

/**
 * Batch proposal — pick questions → the app drafts one video each → adjust →
 * Approve → Send to Studio. Approve and Send happen only here.
 *
 * Desktop (lg): lists picker left, drafted cards right. Phone: picker on top
 * (scrolls inside itself), cards below, actions in a sticky bottom bar.
 *
 * Data: GET/PATCH /api/accounts/[id]/batches/[batchId], POST …/approve|unapprove|send,
 * GET /api/accounts/[id]/strategy-lists (the four lists).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Check, ChevronDown, Clapperboard, Loader2, Lightbulb, Send, Undo2, X } from "lucide-react";
import { LEVEL_COLORS } from "@/lib/entropy/constants";
import type { ListKind, StrategyItem } from "@/lib/strategy-lists/types";
import {
  ARCHETYPES,
  CTA_TYPES,
  HOOK_TYPES,
  type Batch,
  type BatchVideo,
  type EditableField,
} from "@/lib/batches/types";
import type { PartScore, SwapSuggestion } from "@/lib/batches/suggest";

type Lists = Record<ListKind, StrategyItem[]>;
const EMPTY: Lists = { situation: [], question: [], feature: [], action: [] };
const TABS: { kind: ListKind; label: string }[] = [
  { kind: "question", label: "Questions" },
  { kind: "situation", label: "Tree" },
  { kind: "feature", label: "Features" },
  { kind: "action", label: "Action steps" },
];

interface View {
  batch: Batch;
  suggestion: SwapSuggestion | null;
  priorParts: PartScore[];
}

const words = (s: string) => s.replace(/_/g, " ");
const nf = (n: number) => n.toLocaleString("en-US");

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j.data as T;
}

export default function BatchPage() {
  const { id, batchId } = useParams() as { id: string; batchId: string };
  const router = useRouter();
  const base = `/api/accounts/${id}/batches/${batchId}`;
  const [view, setView] = useState<View | null>(null);
  const [lists, setLists] = useState<Lists>(EMPTY);
  const [tab, setTab] = useState<ListKind>("question");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [swapTarget, setSwapTarget] = useState<string>("");
  /** phone only: the lists fold away once videos exist (null = follow that default) */
  const [pickerOpen, setPickerOpen] = useState<boolean | null>(null);

  const reload = useCallback(async () => {
    const v = await api<View>(base);
    setView(v);
    return v;
  }, [base]);

  useEffect(() => {
    let live = true;
    Promise.all([api<View>(base), api<Lists>(`/api/accounts/${id}/strategy-lists`)])
      .then(([v, l]) => {
        if (!live) return;
        setView(v);
        setLists({ ...EMPTY, ...l });
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load"));
    return () => {
      live = false;
    };
  }, [base, id]);

  const byId = useMemo(() => {
    const m = new Map<string, StrategyItem>();
    for (const k of Object.keys(lists) as ListKind[]) for (const i of lists[k]) m.set(i.id, i);
    return m;
  }, [lists]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      await reload().catch(() => {});
    } finally {
      setBusy(null);
    }
  };

  const patch = (body: Record<string, unknown>, label = "save") =>
    run(label, () =>
      api<Batch>(base, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    );
  const move = (action: "approve" | "unapprove" | "send") => run(action, () => api<Batch>(`${base}/${action}`, { method: "POST" }));

  if (!view) {
    return (
      <div className="min-h-full flex flex-col items-center justify-center gap-3 p-10 bg-slate-950">
        {error ? <p className="text-sm text-red-400">{error}</p> : <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />}
      </div>
    );
  }

  const { batch, suggestion } = view;
  const picked = batch.videos.map((v) => v.questionId);
  const locked = batch.status !== "draft";
  const showPicker = pickerOpen ?? batch.videos.length === 0;
  const step = batch.status !== "draft" ? 3 : batch.videos.length ? 2 : 1;
  const parts = batch.videos.length
    ? batch.videos.length === 1
      ? `Part ${batch.videos[0].part}`
      : `Parts ${batch.videos[0].part}–${batch.videos[batch.videos.length - 1].part}`
    : "No videos yet";

  const togglePick = (qid: string) => {
    if (pickerOpen === null) setPickerOpen(true); // keep the list open while picking
    return patch({ questionIds: picked.includes(qid) ? picked.filter((x) => x !== qid) : [...picked, qid] }, "pick");
  };

  const doSwap = () => {
    if (!suggestion) return;
    const target = swapTarget && picked.includes(swapTarget) ? swapTarget : picked[picked.length - 1];
    patch({ questionIds: picked.map((q) => (q === target ? suggestion.questionId : q)) }, "swap");
  };

  const newBatch = () =>
    run("new", async () => {
      const b = await api<Batch>(`/api/accounts/${id}/batches`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      router.push(`/account/${id}/strategy/batches/${b.id}`);
    });

  const q = (qid: string) => byId.get(qid);
  const label = (i?: StrategyItem) => (i ? (i.code ? `${i.code} · ${i.text}` : i.text) : "—");

  return (
    <div className="min-h-full bg-slate-950 text-white">
      <div className="max-w-[1400px] mx-auto px-4 pt-5 pb-28 lg:pb-10 md:px-6">
        {/* Header */}
        <header className="mb-4 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <Link
              href={`/account/${id}/strategy/batches`}
              className="inline-flex items-center gap-1 text-[11px] tracking-widest text-cyan-400 uppercase hover:text-cyan-300"
            >
              <ArrowLeft className="w-3 h-3" /> Video batches
            </Link>
            <h1 className="text-xl md:text-2xl font-bold">
              {batch.title}
              <StatusPill status={batch.status} />
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              {parts} · {batch.videos.length} video{batch.videos.length === 1 ? "" : "s"}
            </p>
          </div>
          <ol className="flex flex-wrap gap-1.5" aria-label="Steps">
            {[["Pick", " questions"], ["Adjust", " drafts"], ["Approve", " & send"]].map(([a, b], i) => (
              <li
                key={a}
                aria-current={step === i + 1 ? "step" : undefined}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                  step === i + 1
                    ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                    : step > i + 1
                      ? "border-slate-700 text-slate-300"
                      : "border-slate-800 text-slate-500"
                }`}
              >
                {i + 1} · {a}
                <span className="hidden sm:inline">{b}</span>
              </li>
            ))}
          </ol>
        </header>

        {error && (
          <p className="mb-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-4 items-start">
          {/* Picker */}
          <aside className="rounded-xl border border-slate-800 bg-slate-900 p-3 min-w-0 lg:sticky lg:top-4">
            <button
              type="button"
              onClick={() => setPickerOpen(!showPicker)}
              aria-expanded={showPicker}
              className="w-full flex items-center justify-between px-1 mb-2 lg:cursor-default"
            >
              <h2 className="font-semibold">Your lists</h2>
              <span className="flex items-center gap-1 text-xs text-slate-500">
                {picked.length} picked
                <ChevronDown className={`w-4 h-4 lg:hidden transition-transform ${showPicker ? "rotate-180" : ""}`} />
              </span>
            </button>
            <div className={showPicker ? "block" : "hidden lg:block"}>
            <div role="tablist" className="grid grid-cols-4 gap-1 mb-2">
              {TABS.map((t) => (
                <button
                  key={t.kind}
                  role="tab"
                  aria-selected={tab === t.kind}
                  onClick={() => setTab(t.kind)}
                  className={`rounded-lg px-1 py-2 text-xs font-medium leading-tight border ${
                    tab === t.kind ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40" : "text-slate-400 border-transparent"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="max-h-[42vh] lg:max-h-[calc(100vh-220px)] overflow-y-auto -mx-1 px-1 space-y-1">
              {tab === "question" &&
                lists.question.map((item) => {
                  const on = picked.includes(item.id);
                  const gap = item.links.featureIds.length === 0;
                  return (
                    <label
                      key={item.id}
                      className={`flex items-start gap-2.5 rounded-lg border px-2.5 py-2 text-sm ${
                        locked ? "cursor-default" : "cursor-pointer hover:bg-slate-800/60"
                      } ${on ? "border-cyan-500/50 bg-cyan-500/10" : "border-transparent"}`}
                    >
                      <input
                        type="checkbox"
                        className="mt-1 accent-cyan-500"
                        checked={on}
                        disabled={locked || busy !== null}
                        onChange={() => togglePick(item.id)}
                      />
                      <span className="min-w-0">
                        <span className="font-mono text-[11px] text-slate-400 mr-1.5">{item.code}</span>
                        <span className="text-slate-200">{item.text}</span>
                        <span className="ml-1 inline-flex gap-1 align-middle">
                          {item.levels?.map((l) => (
                            <span
                              key={l}
                              className={`text-[10px] font-mono px-1 rounded border ${LEVEL_COLORS[l].bg} ${LEVEL_COLORS[l].text} ${LEVEL_COLORS[l].border}`}
                            >
                              {l}
                            </span>
                          ))}
                        </span>
                        {gap && <span className="block text-[11px] text-amber-400/90">gap · no feature linked yet</span>}
                      </span>
                    </label>
                  );
                })}
              {tab === "situation" &&
                lists.situation.map((item) =>
                  item.level === "Branch" ? (
                    <p key={item.id} className="px-2 pt-2 text-[10px] uppercase tracking-wider text-slate-500">
                      {item.text}
                    </p>
                  ) : (
                    <ReadRow key={item.id} item={item} />
                  )
                )}
              {(tab === "feature" || tab === "action") && lists[tab].map((item) => <ReadRow key={item.id} item={item} />)}
              {lists[tab].length === 0 && <p className="text-sm text-slate-500 px-2 py-6 text-center">Nothing here yet.</p>}
            </div>
            <p className="text-xs text-slate-500 mt-2 px-1">
              Tick the questions you want videos about. The app fills in the feature, action step, format and CTA from their
              links.
            </p>
            </div>
          </aside>

          {/* Drafts */}
          <section className="min-w-0 space-y-3" aria-label="Drafted videos">
            {suggestion && (
              <SwapBanner
                suggestion={suggestion}
                videos={batch.videos}
                byId={byId}
                target={swapTarget}
                setTarget={setSwapTarget}
                busy={busy !== null}
                onSwap={doSwap}
                onDismiss={() => patch({ swapDismissed: true }, "dismiss")}
              />
            )}

            {batch.status === "sent" && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
                <p className="font-semibold">
                  Sent{batch.sentAt ? ` ${new Date(batch.sentAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}` : ""}.{" "}
                  {batch.videos.length} episode{batch.videos.length === 1 ? "" : "s"} recorded for Studio with hook, feature,
                  action step, format and CTA.
                </p>
                {batch.handoff?.mode === "stub" && (
                  <p className="text-xs text-emerald-300/80 mt-1">
                    Studio can&apos;t receive batches yet, so nothing left this app. The exact payload is saved below.
                  </p>
                )}
              </div>
            )}

            {batch.videos.length === 0 ? (
              <p className="text-sm text-slate-500 text-center px-4 py-12 border border-dashed border-slate-800 rounded-xl">
                Tick questions in your lists. Each one becomes a drafted video here.
              </p>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {batch.videos.map((v) => (
                  <VideoCard
                    key={`${v.id}|${v.hook}|${v.cta}`}
                    video={v}
                    status={batch.status}
                    question={q(v.questionId)}
                    situation={v.situationId ? byId.get(v.situationId) : undefined}
                    lists={lists}
                    label={label}
                    busy={busy !== null}
                    onEdit={(fields) => patch({ videos: [{ id: v.id, ...fields }] })}
                    onRemove={() => patch({ questionIds: picked.filter((x) => x !== v.questionId) }, "pick")}
                  />
                ))}
              </div>
            )}

            {batch.handoff && (
              <details className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm">
                <summary className="cursor-pointer text-slate-300">
                  What Studio gets ({batch.handoff.contract}, {batch.handoff.mode === "stub" ? "not delivered: stub" : "live"})
                </summary>
                <pre className="mt-2 max-h-96 overflow-auto text-[11px] leading-relaxed text-slate-400 whitespace-pre-wrap break-words">
                  {JSON.stringify(batch.handoff.payload, null, 2)}
                </pre>
              </details>
            )}

            {/* Actions: sticky bar on phone, inline on desktop */}
            <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-800 bg-slate-950/95 backdrop-blur px-4 py-3 lg:static lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
              <div className="max-w-[1400px] mx-auto flex flex-wrap items-center justify-end gap-2">
                {batch.status === "draft" && (
                  <>
                    <span className="hidden sm:inline text-xs text-slate-500 mr-auto lg:mr-0">
                      Nothing goes to Studio until you approve.
                    </span>
                    <button
                      onClick={() => move("approve")}
                      disabled={!batch.videos.length || busy !== null}
                      className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-500 text-sm font-medium disabled:opacity-40 w-full sm:w-auto justify-center"
                    >
                      {busy === "approve" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                      Approve batch ({batch.videos.length})
                    </button>
                  </>
                )}
                {batch.status === "approved" && (
                  <>
                    <button
                      onClick={() => move("unapprove")}
                      disabled={busy !== null}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200 flex-1 sm:flex-none justify-center"
                    >
                      <Undo2 className="w-4 h-4" /> Back to editing
                    </button>
                    <button
                      onClick={() => move("send")}
                      disabled={busy !== null}
                      className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-sm font-medium text-slate-950 flex-1 sm:flex-none justify-center"
                    >
                      {busy === "send" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      Send to Studio
                    </button>
                  </>
                )}
                {batch.status === "sent" && (
                  <button
                    onClick={newBatch}
                    disabled={busy !== null}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200 w-full sm:w-auto justify-center"
                  >
                    {busy === "new" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clapperboard className="w-4 h-4" />}
                    Start a new batch
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: Batch["status"] }) {
  const s = {
    draft: "bg-amber-500/15 text-amber-300",
    approved: "bg-emerald-500/15 text-emerald-300",
    sent: "bg-cyan-500/15 text-cyan-300",
  }[status];
  return (
    <span className={`ml-2 align-middle text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded ${s}`}>
      {status === "sent" ? "In Studio" : status}
    </span>
  );
}

function ReadRow({ item }: { item: StrategyItem }) {
  return (
    <div className="flex items-start gap-2 rounded-lg px-2.5 py-2 text-sm">
      {item.code && <span className="font-mono text-[11px] text-slate-400 mt-0.5">{item.code}</span>}
      <span className="min-w-0 text-slate-300">
        {item.text}
        {item.note && <span className="block text-[11px] text-amber-400/90">{item.note}</span>}
      </span>
    </div>
  );
}

// ─── Swap suggestion ───────────────────────────────────────────────────────
function SwapBanner({
  suggestion,
  videos,
  byId,
  target,
  setTarget,
  busy,
  onSwap,
  onDismiss,
}: {
  suggestion: SwapSuggestion;
  videos: BatchVideo[];
  byId: Map<string, StrategyItem>;
  target: string;
  setTarget: (v: string) => void;
  busy: boolean;
  onSwap: () => void;
  onDismiss: () => void;
}) {
  const { winner, loser } = suggestion;
  const wq = byId.get(winner.questionId);
  const lq = byId.get(loser.questionId);
  const fallback = videos[videos.length - 1]?.questionId ?? "";
  const stat = (p: PartScore) => `${nf(p.views)} views · ${nf(p.reach)} reach · ${nf(p.interactions)} likes + comments`;
  return (
    <section className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 p-3 md:p-4 space-y-2 text-sm">
      <p className="flex items-start gap-2">
        <Lightbulb className="w-4 h-4 text-cyan-300 mt-0.5 flex-shrink-0" />
        <span>
          <b className="text-cyan-200">Suggestion from results:</b> Part {winner.part} ({wq?.code ?? "?"} &ldquo;{wq?.text ?? "question"}&rdquo;) is
          beating Part {loser.part} ({lq?.code ?? "?"} &ldquo;{lq?.text ?? "question"}&rdquo;).
        </span>
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs tabular-nums">
        <p className="rounded-lg bg-slate-950/40 px-2.5 py-1.5 text-slate-200">
          <span className="text-emerald-300 font-semibold">Part {winner.part}</span> · {stat(winner)}
        </p>
        <p className="rounded-lg bg-slate-950/40 px-2.5 py-1.5 text-slate-400">
          <span className="font-semibold">Part {loser.part}</span> · {stat(loser)}
        </p>
      </div>
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
        <span className="text-slate-300">Swap in another {wq?.code ?? "winner"} video in place of</span>
        <select
          aria-label="Video to replace"
          value={target || fallback}
          onChange={(e) => setTarget(e.target.value)}
          className="min-w-0 sm:max-w-xs bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white"
        >
          {videos.map((v) => (
            <option key={v.id} value={v.questionId}>
              Part {v.part} · {byId.get(v.questionId)?.code} {byId.get(v.questionId)?.text}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <button
            onClick={onSwap}
            disabled={busy}
            className="flex-1 sm:flex-none px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-medium disabled:opacity-50"
          >
            Swap
          </button>
          <button onClick={onDismiss} disabled={busy} className="px-3 py-2 text-slate-400 hover:text-white inline-flex items-center gap-1">
            <X className="w-3.5 h-3.5" /> Dismiss
          </button>
        </div>
      </div>
    </section>
  );
}

/** Label + "edited" marker. Top-level so inputs inside keep focus across renders. */
function FieldBox({ text, edited, children }: { text: string; edited: boolean; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-500 mb-1">
        {text}
        {edited && <span className="normal-case tracking-normal text-cyan-400">· edited</span>}
      </span>
      {children}
    </label>
  );
}

// ─── One drafted video ─────────────────────────────────────────────────────
function VideoCard({
  video,
  status,
  question,
  situation,
  lists,
  label,
  busy,
  onEdit,
  onRemove,
}: {
  video: BatchVideo;
  status: Batch["status"];
  question?: StrategyItem;
  situation?: StrategyItem;
  lists: Lists;
  label: (i?: StrategyItem) => string;
  busy: boolean;
  onEdit: (fields: Partial<Record<EditableField, string>>) => void;
  onRemove: () => void;
}) {
  const locked = status !== "draft";
  const [hook, setHook] = useState(video.hook);
  const [cta, setCta] = useState(video.cta);
  const edited = new Set(video.edited ?? []);

  const input =
    "w-full min-w-0 bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 disabled:opacity-70 disabled:bg-slate-800/50";
  const feature = video.featureId ? lists.feature.find((f) => f.id === video.featureId) : undefined;
  const action = video.actionId ? lists.action.find((a) => a.id === video.actionId) : undefined;

  return (
    <article
      className={`rounded-xl border p-3 md:p-4 space-y-3 bg-slate-900 min-w-0 ${
        status === "draft" ? "border-dashed border-amber-500/40" : status === "approved" ? "border-emerald-500/50" : "border-cyan-500/40"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[11px] text-slate-400">
            Part {video.part} · {question?.code ?? "?"} · {situation?.code ?? "no situation"}
          </p>
          <p className="font-semibold leading-snug break-words">{question?.text ?? "(question deleted)"}</p>
        </div>
        <span
          className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded flex-shrink-0 ${
            status === "draft" ? "bg-amber-500/15 text-amber-300" : status === "approved" ? "bg-emerald-500/15 text-emerald-300" : "bg-cyan-500/15 text-cyan-300"
          }`}
        >
          {status === "sent" ? "In Studio" : status}
        </span>
      </div>

      <FieldBox text="Hook (exact words)" edited={edited.has("hook")}>
        <textarea
          rows={2}
          value={hook}
          disabled={locked}
          onChange={(e) => setHook(e.target.value)}
          onBlur={() => hook !== video.hook && onEdit({ hook })}
          className={`${input} resize-y`}
        />
      </FieldBox>

      <FieldBox text="Feature shown" edited={edited.has("featureId")}>
        <select
          value={video.featureId ?? ""}
          disabled={locked || busy}
          onChange={(e) => onEdit({ featureId: e.target.value })}
          className={input}
        >
          <option value="">None (gap)</option>
          {lists.feature.map((f) => (
            <option key={f.id} value={f.id}>
              {label(f)}
            </option>
          ))}
        </select>
      </FieldBox>

      <FieldBox text="Action step for the viewer" edited={edited.has("actionId")}>
        <select
          value={video.actionId ?? ""}
          disabled={locked || busy}
          onChange={(e) => onEdit({ actionId: e.target.value })}
          className={input}
        >
          <option value="">None yet</option>
          {lists.action.map((a) => (
            <option key={a.id} value={a.id}>
              {label(a)}
            </option>
          ))}
        </select>
      </FieldBox>

      <div className="grid grid-cols-1 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3 gap-2">
        <FieldBox text="Archetype" edited={edited.has("archetype")}>
          <select value={video.archetype} disabled={locked || busy} onChange={(e) => onEdit({ archetype: e.target.value })} className={input}>
            {ARCHETYPES.map((x) => (
              <option key={x} value={x}>
                {words(x)}
              </option>
            ))}
          </select>
        </FieldBox>
        <FieldBox text="Hook type" edited={edited.has("hookType")}>
          <select value={video.hookType} disabled={locked || busy} onChange={(e) => onEdit({ hookType: e.target.value })} className={input}>
            {HOOK_TYPES.map((x) => (
              <option key={x} value={x}>
                {words(x)}
              </option>
            ))}
          </select>
        </FieldBox>
        <FieldBox text="CTA type" edited={edited.has("ctaType")}>
          <select value={video.ctaType} disabled={locked || busy} onChange={(e) => onEdit({ ctaType: e.target.value })} className={input}>
            {CTA_TYPES.map((x) => (
              <option key={x} value={x}>
                {words(x)}
              </option>
            ))}
          </select>
        </FieldBox>
      </div>

      <FieldBox text="CTA" edited={edited.has("cta")}>
        <input
          value={cta}
          disabled={locked}
          onChange={(e) => setCta(e.target.value)}
          onBlur={() => cta !== video.cta && onEdit({ cta })}
          className={input}
        />
      </FieldBox>

      <p className="text-xs text-slate-400 bg-slate-800/60 rounded-lg px-2.5 py-2">
        <span className="text-slate-500">Why this draft:</span> {video.why}
      </p>
      <p className="text-[11px] text-slate-500 border-t border-slate-800 pt-2">
        Results at 48h: {video.results?.length ? `${video.results.length} in` : status === "sent" ? "after it goes live" : "none yet"} · will
        attach to {[question?.code, feature?.code, action?.code].filter(Boolean).join(", ") || "its list items"}
      </p>
      {!locked && (
        <button onClick={onRemove} disabled={busy} className="text-xs text-slate-500 hover:text-red-400 underline">
          Remove from batch
        </button>
      )}
    </article>
  );
}
