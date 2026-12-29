"use client";

/**
 * Strategy lists — the account's four linked lists in one place:
 * Tree (situations) · Questions (L1–L7) · Features · Action steps.
 *
 * Phone: one list at a time behind a sticky tab bar; tap a link chip to jump to
 * the linked item. Desktop (xl): all four lists side by side.
 * Add / edit / link editing happen in one bottom sheet. Drafts are marked.
 * A second view, "Entropy to reduce", shows the questions as a visitor's doubts.
 *
 * Data: GET/POST /api/accounts/[id]/strategy-lists, PATCH/DELETE …/[itemId],
 *       GET …/library (the posted posts a question can point to).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2, Plus, Pencil, Trash2, X, Network, HelpCircle, Sparkles, Footprints } from "lucide-react";
import { LEVEL_COLORS, type EntropyLevel } from "@/lib/entropy/constants";
import type { ItemStatus, LibraryItem, ListKind, ListLinks, StrategyItem } from "@/lib/strategy-lists/types";
import { EntropyToReduce } from "./components/EntropyToReduce";

const KINDS: ListKind[] = ["situation", "question", "feature", "action"];
const LEVELS: EntropyLevel[] = ["L1", "L2", "L3", "L4", "L5", "L6", "L7"];
const LINK_FIELD: Record<ListKind, keyof ListLinks> = {
  situation: "situationIds",
  question: "questionIds",
  feature: "featureIds",
  action: "actionIds",
};
const META: Record<ListKind, { label: string; one: string; hint: string; icon: typeof Network }> = {
  situation: { label: "Tree", one: "situation", hint: "Where viewers are stuck", icon: Network },
  question: { label: "Questions", one: "question", hint: "What viewers ask · L1–L7", icon: HelpCircle },
  feature: { label: "Features", one: "feature", hint: "Shown working in a video", icon: Sparkles },
  action: { label: "Action steps", one: "action step", hint: "Viewer does today, alone", icon: Footprints },
};
/** How a link reads from the item's side, e.g. a feature "answers" questions. */
const LINK_LABEL: Record<ListKind, Record<ListKind, string>> = {
  situation: { situation: "", question: "Questions", feature: "Features", action: "Action steps" },
  question: { situation: "Comes up in", question: "", feature: "Answered by", action: "Action steps" },
  feature: { situation: "Situations", question: "Answers", feature: "", action: "Action steps" },
  action: { situation: "Situations", question: "Questions", feature: "Features", action: "" },
};

type View = "lists" | "entropy";
const VIEWS: { id: View; label: string }[] = [
  { id: "lists", label: "Four lists" },
  { id: "entropy", label: "Entropy to reduce" },
];

type Lists = Record<ListKind, StrategyItem[]>;
const EMPTY_LISTS: Lists = { situation: [], question: [], feature: [], action: [] };

function shortRef(i: StrategyItem): string {
  const t = i.text.length > 34 ? `${i.text.slice(0, 32)}…` : i.text;
  return i.code && !i.code.startsWith("S") && !i.code.startsWith("B") ? `${i.code} · ${t}` : t;
}

async function fetchLists(accountId: string): Promise<Lists> {
  const r = await fetch(`/api/accounts/${accountId}/strategy-lists`);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || "Failed to load");
  return { ...EMPTY_LISTS, ...j.data };
}

async function fetchLibrary(accountId: string): Promise<LibraryItem[]> {
  const r = await fetch(`/api/accounts/${accountId}/strategy-lists/library`);
  if (!r.ok) throw new Error("Failed to load the library");
  return (await r.json()).data;
}

export default function StrategyListsPage() {
  const { id } = useParams() as { id: string };
  const [lists, setLists] = useState<Lists>(EMPTY_LISTS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("lists");
  const [library, setLibrary] = useState<LibraryItem[] | null>(null);
  const [libraryFailed, setLibraryFailed] = useState(false);
  const [tab, setTab] = useState<ListKind>("situation");
  const [flash, setFlash] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ kind: ListKind; item?: StrategyItem } | null>(null);

  const load = useCallback(
    () =>
      fetchLists(id)
        .then((data) => {
          setLists(data);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"))
        .finally(() => setLoading(false)),
    [id]
  );

  useEffect(() => {
    let live = true;
    fetchLists(id)
      .then((data) => live && (setLists(data), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load"))
      .finally(() => live && setLoading(false));
    fetchLibrary(id)
      .then((data) => live && (setLibrary(data), setLibraryFailed(false)))
      .catch(() => live && setLibraryFailed(true));
    return () => {
      live = false;
    };
  }, [id]);

  const byId = useMemo(() => {
    const m = new Map<string, StrategyItem>();
    for (const k of KINDS) for (const i of lists[k]) m.set(i.id, i);
    return m;
  }, [lists]);

  const siteItems = useMemo(() => [...lists.situation, ...lists.question], [lists]);

  const jumpTo = (target: StrategyItem) => {
    setTab(target.kind);
    setFlash(target.id);
    requestAnimationFrame(() => {
      document.querySelectorAll(`[data-item="${target.id}"]`).forEach((el) => {
        if ((el as HTMLElement).offsetParent) el.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
    setTimeout(() => setFlash(null), 1600);
  };

  const drafts = KINDS.reduce((n, k) => n + lists[k].filter((i) => i.status === "draft").length, 0);
  const total = KINDS.reduce((n, k) => n + lists[k].length, 0);

  if (loading) {
    return (
      <div className="min-h-full flex items-center justify-center p-10">
        <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-full bg-slate-950 text-white">
      <div className="max-w-[1600px] mx-auto px-4 pt-5 pb-24 md:px-6">
        <header className="mb-4">
          <p className="text-[11px] tracking-widest text-cyan-400 uppercase">Strategy</p>
          <h1 className="text-xl md:text-2xl font-bold">Four lists, linked</h1>
          <p className="text-sm text-slate-400 mt-1">
            {total} items{drafts ? ` · ${drafts} draft` : ""}. Each video takes one item from each list.
          </p>
          {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
          <div className="mt-3 flex gap-1">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                onClick={() => setView(v.id)}
                aria-pressed={view === v.id}
                className={`rounded-lg px-3 py-2 text-sm font-medium ${
                  view === v.id
                    ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                    : "text-slate-400 border border-slate-800"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </header>

        {view === "entropy" ? (
          <EntropyToReduce
            items={siteItems}
            library={library}
            libraryFailed={libraryFailed}
            onEdit={(item) => setEditing({ kind: "question", item })}
          />
        ) : (
          <>
            {/* Phone/tablet: tab bar */}
            <nav className="xl:hidden sticky top-0 z-10 -mx-4 px-4 py-2 bg-slate-950/95 backdrop-blur border-b border-slate-800 mb-3">
              <div className="grid grid-cols-4 gap-1">
                {KINDS.map((k) => (
                  <button
                    key={k}
                    onClick={() => setTab(k)}
                    className={`rounded-lg px-1 py-2 text-xs font-medium leading-tight ${
                      tab === k ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40" : "text-slate-400 border border-transparent"
                    }`}
                  >
                    {META[k].label}
                    <span className="block text-[10px] opacity-70">{lists[k].length}</span>
                  </button>
                ))}
              </div>
            </nav>

            <div className="grid grid-cols-1 xl:grid-cols-4 gap-4">
              {KINDS.map((k) => (
                <section key={k} className={`${tab === k ? "block" : "hidden"} xl:block min-w-0`}>
                  <ListColumn
                    kind={k}
                    items={lists[k]}
                    byId={byId}
                    flash={flash}
                    onAdd={() => setEditing({ kind: k })}
                    onEdit={(item) => setEditing({ kind: k, item })}
                    onJump={jumpTo}
                  />
                </section>
              ))}
            </div>
          </>
        )}
      </div>

      {editing && (
        <EditSheet
          accountId={id}
          kind={editing.kind}
          item={editing.item}
          lists={lists}
          library={library}
          libraryFailed={libraryFailed}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

// ─── One list ──────────────────────────────────────────────────────────────
function ListColumn({
  kind,
  items,
  byId,
  flash,
  onAdd,
  onEdit,
  onJump,
}: {
  kind: ListKind;
  items: StrategyItem[];
  byId: Map<string, StrategyItem>;
  flash: string | null;
  onAdd: () => void;
  onEdit: (i: StrategyItem) => void;
  onJump: (i: StrategyItem) => void;
}) {
  const Icon = META[kind].icon;
  const card = (i: StrategyItem, nested = false) => (
    <ItemCard key={i.id} item={i} byId={byId} flash={flash === i.id} nested={nested} onEdit={() => onEdit(i)} onJump={onJump} />
  );

  let body: React.ReactNode;
  if (kind === "situation") {
    const branches = items.filter((i) => i.level === "Branch");
    const branchIds = new Set(branches.map((b) => b.id));
    const loose = items.filter((i) => i.level !== "Branch" && (!i.parentId || !branchIds.has(i.parentId)));
    body = (
      <>
        {branches.map((b) => (
          <div key={b.id} className="space-y-2">
            {card(b)}
            <div className="pl-3 border-l border-slate-800 space-y-2">
              {items.filter((i) => i.parentId === b.id).map((i) => card(i, true))}
            </div>
          </div>
        ))}
        {loose.map((i) => card(i))}
      </>
    );
  } else {
    body = items.map((i) => card(i));
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-semibold">
            <Icon className="w-4 h-4 text-cyan-400 flex-shrink-0" />
            {META[kind].label}
            <span className="text-xs text-slate-500 font-normal">{items.length}</span>
          </h2>
          <p className="text-xs text-slate-500">{META[kind].hint}</p>
        </div>
        <button
          onClick={onAdd}
          className="flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200 flex-shrink-0"
        >
          <Plus className="w-4 h-4" /> Add
        </button>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-slate-500 px-1 py-6 text-center border border-dashed border-slate-800 rounded-xl">
          Nothing here yet.
        </p>
      ) : (
        <div className="space-y-2">{body}</div>
      )}
    </div>
  );
}

// ─── One item card ─────────────────────────────────────────────────────────
function ItemCard({
  item,
  byId,
  flash,
  nested,
  onEdit,
  onJump,
}: {
  item: StrategyItem;
  byId: Map<string, StrategyItem>;
  flash: boolean;
  nested: boolean;
  onEdit: () => void;
  onJump: (i: StrategyItem) => void;
}) {
  const isDraft = item.status === "draft";
  const isBranch = item.kind === "situation" && item.level === "Branch";
  const groups = KINDS.filter((k) => k !== item.kind)
    .map((k) => ({
      kind: k,
      label: LINK_LABEL[item.kind][k],
      targets: item.links[LINK_FIELD[k]].map((lid) => byId.get(lid)).filter((x): x is StrategyItem => Boolean(x)),
    }))
    .filter((g) => g.targets.length);

  return (
    <article
      data-item={item.id}
      className={`rounded-xl border p-3 transition-colors ${
        isBranch ? "bg-slate-900/40" : "bg-slate-900"
      } ${isDraft ? "border-dashed border-amber-500/40" : "border-slate-800"} ${
        flash ? "ring-2 ring-cyan-400" : ""
      } ${nested ? "" : ""}`}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 mb-1">
            {item.code && !isBranch && item.kind !== "situation" && (
              <span className="font-mono text-[11px] text-slate-400">{item.code}</span>
            )}
            {isBranch && <span className="text-[10px] uppercase tracking-wider text-slate-500">Branch</span>}
            {isDraft && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                Draft
              </span>
            )}
            {item.levels?.map((l) => (
              <span
                key={l}
                className={`text-[11px] font-mono px-1.5 py-0.5 rounded border ${LEVEL_COLORS[l].bg} ${LEVEL_COLORS[l].text} ${LEVEL_COLORS[l].border}`}
              >
                {l}
              </span>
            ))}
          </div>
          <p className={`${isBranch ? "font-semibold text-base" : "text-sm font-medium"} leading-snug break-words`}>
            {item.text}
          </p>
          {item.description && <p className="text-xs text-slate-400 mt-0.5">{item.description}</p>}
          {item.note && <p className="text-xs text-slate-500 italic mt-0.5">{item.note}</p>}
        </div>
        <button
          onClick={onEdit}
          aria-label={`Edit ${item.text}`}
          className="p-2 -m-1 rounded-lg text-slate-500 hover:text-white hover:bg-slate-800 flex-shrink-0"
        >
          <Pencil className="w-4 h-4" />
        </button>
      </div>

      {groups.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {groups.map((g) => (
            <div key={g.kind}>
              <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">{g.label}</p>
              <div className="flex flex-wrap gap-1">
                {g.targets.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => onJump(t)}
                    className={`text-[11px] px-2 py-1 rounded-full border text-left max-w-full truncate ${
                      t.status === "draft" ? "border-dashed" : ""
                    } border-slate-700 bg-slate-800/60 text-slate-300 hover:border-cyan-500/50`}
                  >
                    {shortRef(t)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

// ─── Add / edit sheet ──────────────────────────────────────────────────────
function EditSheet({
  accountId,
  kind,
  item,
  lists,
  library,
  libraryFailed,
  onClose,
  onSaved,
}: {
  accountId: string;
  kind: ListKind;
  item?: StrategyItem;
  lists: Lists;
  library: LibraryItem[] | null;
  libraryFailed: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [text, setText] = useState(item?.text ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [note, setNote] = useState(item?.note ?? "");
  const [status, setStatus] = useState<ItemStatus>(item?.status ?? "draft");
  const [levels, setLevels] = useState<EntropyLevel[]>(item?.levels ?? []);
  const [owner, setOwner] = useState(item?.owner ?? false);
  const [contentIds, setContentIds] = useState<string[]>(item?.contentIds ?? []);
  const [alsoAsked, setAlsoAsked] = useState((item?.alsoAsked ?? []).join("\n"));
  const [publicText, setPublicText] = useState(item?.publicText ?? "");
  const [isBranch, setIsBranch] = useState(item?.level === "Branch");
  const [parentId, setParentId] = useState(item?.parentId ?? "");
  const [links, setLinks] = useState<ListLinks>(
    item?.links ?? { situationIds: [], questionIds: [], featureIds: [], actionIds: [] }
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const branches = lists.situation.filter((s) => s.level === "Branch" && s.id !== item?.id);

  const toggleLink = (k: ListKind, lid: string) => {
    const f = LINK_FIELD[k];
    setLinks((l) => ({ ...l, [f]: l[f].includes(lid) ? l[f].filter((x) => x !== lid) : [...l[f], lid] }));
  };

  // Linked items that aren't in the library stay listed, so they can be unticked.
  const contentOptions = [
    ...(library ?? []),
    ...(item?.contentIds ?? [])
      .filter((cid) => !library?.some((l) => l.id === cid))
      .map((cid) => ({ id: cid, title: library ? `Not among the posted posts (${cid})` : cid })),
  ];
  const toggleContent = (cid: string) =>
    setContentIds((ids) => (ids.includes(cid) ? ids.filter((x) => x !== cid) : [...ids, cid]));

  const save = async () => {
    if (!text.trim()) {
      setErr("Text is required");
      return;
    }
    setSaving(true);
    setErr(null);
    const body: Record<string, unknown> = {
      text,
      code: code || undefined,
      note,
      status,
      links: Object.fromEntries(KINDS.filter((k) => k !== kind).map((k) => [LINK_FIELD[k], links[LINK_FIELD[k]]])),
    };
    if (kind === "feature") body.description = description;
    if (kind === "question") {
      body.levels = levels;
      body.owner = owner;
      body.contentIds = contentIds;
      body.alsoAsked = alsoAsked.split("\n");
      body.publicText = publicText;
    }
    if (kind === "situation") {
      body.level = isBranch ? "Branch" : "Situation";
      body.parentId = isBranch ? null : parentId || null;
    }
    try {
      const r = await fetch(
        item ? `/api/accounts/${accountId}/strategy-lists/${item.id}` : `/api/accounts/${accountId}/strategy-lists`,
        {
          method: item ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(item ? body : { ...body, kind }),
        }
      );
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Save failed");
      await onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!item) return;
    setSaving(true);
    try {
      const r = await fetch(`/api/accounts/${accountId}/strategy-lists/${item.id}`, { method: "DELETE" });
      if (!r.ok) throw new Error("Delete failed");
      await onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
      setSaving(false);
    }
  };

  const input =
    "w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-base text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500";

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
      <button aria-label="Close" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full md:max-w-lg max-h-[92vh] flex flex-col bg-slate-900 border border-slate-700 rounded-t-2xl md:rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <h2 className="font-semibold">
            {item ? "Edit" : "Add"} {META[kind].one}
          </h2>
          <button onClick={onClose} aria-label="Close" className="p-2 -m-2 text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 py-4 space-y-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              {kind === "feature" ? "Name" : kind === "question" ? "Question" : kind === "action" ? "Step" : "Situation"}
            </label>
            <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} className={input} />
          </div>

          {kind === "feature" && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">One-line description</label>
              <input value={description} onChange={(e) => setDescription(e.target.value)} className={input} />
            </div>
          )}

          {kind === "question" && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Entropy level</label>
              <div className="flex flex-wrap gap-1.5">
                {LEVELS.map((l) => {
                  const on = levels.includes(l);
                  return (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setLevels(on ? levels.filter((x) => x !== l) : [...levels, l].sort())}
                      className={`px-3 py-1.5 rounded-lg border font-mono text-sm ${
                        on ? `${LEVEL_COLORS[l].bg} ${LEVEL_COLORS[l].text} ${LEVEL_COLORS[l].border}` : "border-slate-700 text-slate-500"
                      }`}
                    >
                      {l}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {kind === "question" && (
            <>
              <label className="flex items-start gap-2 text-sm text-slate-300">
                <input type="checkbox" className="mt-1" checked={owner} onChange={(e) => setOwner(e.target.checked)} />
                <span>
                  This is about the owner
                  <span className="block text-xs text-slate-500">
                    Every visitor gets it. It then sits in the owner part only, not under a situation.
                  </span>
                </span>
              </label>
              <div>
                <label className="block text-xs text-slate-400 mb-1">What visitors see (optional)</label>
                <input
                  value={publicText}
                  onChange={(e) => setPublicText(e.target.value)}
                  className={input}
                  placeholder="Leave empty to use the question as written"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Other ways people ask it, one per line</label>
                <textarea rows={3} value={alsoAsked} onChange={(e) => setAlsoAsked(e.target.value)} className={input} />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Content that answers it <span className="text-slate-600">· {contentIds.length} linked</span>
                </label>
                {!library && (
                  <p className={`text-xs mb-1 ${libraryFailed ? "text-red-400" : "text-slate-600"}`}>
                    {libraryFailed ? "The posted posts couldn't be loaded. Reload to try again." : "Loading posted posts…"}
                  </p>
                )}
                {library && contentOptions.length === 0 && <p className="text-xs text-slate-600">No posted posts yet.</p>}
                {contentOptions.length > 0 && (
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800">
                    {contentOptions.map((o) => (
                      <label key={o.id} className="flex items-start gap-2 px-3 py-2 text-sm text-slate-300">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={contentIds.includes(o.id)}
                          onChange={() => toggleContent(o.id)}
                        />
                        <span className="min-w-0 break-words">{o.title || "Untitled post"}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {kind === "situation" && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <input type="checkbox" checked={isBranch} onChange={(e) => setIsBranch(e.target.checked)} />
                This is a branch (groups situations)
              </label>
              {!isBranch && (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Branch</label>
                  <select value={parentId} onChange={(e) => setParentId(e.target.value)} className={input}>
                    <option value="">No branch</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.text}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Status</label>
              <div className="grid grid-cols-2 gap-1">
                {(["draft", "active"] as ItemStatus[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStatus(s)}
                    className={`py-2 rounded-lg border text-sm capitalize ${
                      status === s
                        ? s === "draft"
                          ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                          : "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                        : "border-slate-700 text-slate-500"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Code (optional)</label>
              <input value={code} onChange={(e) => setCode(e.target.value)} className={input} placeholder="Q11" />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Note</label>
            <input value={note} onChange={(e) => setNote(e.target.value)} className={input} placeholder="e.g. gap · no video yet" />
          </div>

          {KINDS.filter((k) => k !== kind).map((k) => {
            const options = lists[k].filter((o) => !(k === "situation" && o.level === "Branch"));
            const selected = links[LINK_FIELD[k]];
            return (
              <div key={k}>
                <label className="block text-xs text-slate-400 mb-1">
                  {LINK_LABEL[kind][k]} <span className="text-slate-600">· {selected.length} linked</span>
                </label>
                {options.length === 0 ? (
                  <p className="text-xs text-slate-600">No {META[k].label.toLowerCase()} yet.</p>
                ) : (
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800">
                    {options.map((o) => (
                      <label key={o.id} className="flex items-start gap-2 px-3 py-2 text-sm text-slate-300">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={selected.includes(o.id)}
                          onChange={() => toggleLink(k, o.id)}
                        />
                        <span className="min-w-0">{shortRef(o)}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          <div className="text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg px-3 py-2">
            Results: {item?.results?.length ? `${item.results.length} video result(s)` : "none yet"} · video results will
            attach here later.
          </div>

          {err && <p className="text-sm text-red-400">{err}</p>}
        </div>

        <div className="flex items-center gap-2 px-4 py-3 border-t border-slate-800">
          {item &&
            (confirmDelete ? (
              <button onClick={remove} disabled={saving} className="px-3 py-2.5 rounded-lg bg-red-500/20 text-red-300 text-sm">
                Really delete?
              </button>
            ) : (
              <button
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete"
                className="p-2.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-slate-800"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            ))}
          <div className="flex-1" />
          <button onClick={onClose} className="px-4 py-2.5 text-sm text-slate-400">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-500 text-sm font-medium disabled:opacity-50"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
