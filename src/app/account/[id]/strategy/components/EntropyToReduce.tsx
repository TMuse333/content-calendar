"use client";

/**
 * "Entropy to reduce": the questions list seen as the site object. The part about
 * the owner first, then each situation nested like the tree, with what is missing.
 * It is worked out by the same code the chatbot app's read uses (siteObjectFromLists).
 */
import { useMemo } from "react";
import { Pencil } from "lucide-react";
import { nestSituations, siteObjectFromLists, type SiteNode } from "@/lib/strategy-lists/site-input";
import type { AnswerKind, SiteLine, SitePart } from "@/lib/strategy-lists/site-object";
import type { LibraryItem, StrategyItem } from "@/lib/strategy-lists/types";

const KIND: Record<AnswerKind, { label: string; hint: string; style: string }> = {
  facts: { label: "Facts", hint: "how it works, what it costs", style: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  proof: {
    label: "Proof",
    hint: "has it worked for someone like me",
    style: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  },
  agent: { label: "Agent", hint: "what this person is like", style: "bg-rose-500/15 text-rose-300 border-rose-500/30" },
};

type Status = "content" | "email" | "none";
const STATUS: Record<Status, { label: string; style: string }> = {
  content: { label: "Has content", style: "bg-emerald-500/15 text-emerald-300" },
  email: { label: "Only behind an email", style: "bg-amber-500/15 text-amber-300" },
  none: { label: "No content yet", style: "bg-slate-800 text-slate-400" },
};

function statusOf(line: SiteLine): Status {
  if (line.itemIds.length) return "content";
  return line.gatedItemIds.length ? "email" : "none";
}

const questions = (n: number) => (n === 1 ? "1 question" : `${n} questions`);

/** What a part is missing, in plain words. */
function gapTexts(part: SitePart, checked: boolean): string[] {
  const out: string[] = [];
  if (part.gaps.missing === "agent") {
    out.push("Nothing here says what the owner is like to deal with. Add a question about that (L1 or L7).");
  }
  if (part.gaps.missing === "proof") {
    out.push("Nothing here, or in a situation above it, asks if this has worked for someone like them. Add a question about that (L4).");
  }
  if (checked && part.gaps.noContent.length) out.push(`${questions(part.gaps.noContent.length)} with no content yet.`);
  if (checked && part.gaps.onlyBehindEmail.length) {
    out.push(`${questions(part.gaps.onlyBehindEmail.length)} answered only behind an email.`);
  }
  return out;
}

export function EntropyToReduce({
  items,
  library,
  libraryFailed,
  onEdit,
}: {
  /** situations and questions, in list order */
  items: StrategyItem[];
  /** null while it loads, or when it couldn't be read */
  library: LibraryItem[] | null;
  libraryFailed: boolean;
  onEdit: (question: StrategyItem) => void;
}) {
  const site = useMemo(() => siteObjectFromLists(items, library ?? []), [items, library]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const libraryIds = useMemo(() => new Set(library?.map((l) => l.id)), [library]);
  const checked = library !== null;

  // A question can sit in two situations, so count each one once.
  const lines = new Map([site.owner, ...site.situations].flatMap((p) => p.lines).map((l) => [l.questionId, l]));
  const count = (s: Status) => [...lines.values()].filter((l) => statusOf(l) === s).length;
  const unplaced = items.filter((i) => i.kind === "question" && !lines.has(i.id));

  const renderPart = (part: SitePart) => {
    const isBranch = part.situationId !== null && byId.get(part.situationId)?.level === "Branch";
    // A branch with no questions of its own is only a heading, so nothing is missing there.
    const gaps = isBranch && !part.lines.length ? [] : gapTexts(part, checked);
    return (
      <section className={`rounded-xl border border-slate-800 p-3 ${isBranch ? "bg-slate-900/40" : "bg-slate-900"}`}>
        <h3 className={`${isBranch ? "text-base" : "text-sm"} font-semibold leading-snug break-words`}>{part.title}</h3>
        {part.lines.length > 0 ? (
          <ul className="mt-2 divide-y divide-slate-800">
            {part.lines.map((line) => (
              <QuestionRow
                key={line.questionId}
                line={line}
                item={byId.get(line.questionId)}
                libraryIds={checked ? libraryIds : null}
                onEdit={onEdit}
              />
            ))}
          </ul>
        ) : (
          !isBranch && <p className="mt-1 text-xs text-slate-500">No questions here yet.</p>
        )}
        {gaps.length > 0 && (
          <ul className="mt-2 space-y-1 rounded-lg border border-dashed border-amber-500/40 px-3 py-2 text-xs text-amber-200/90">
            {gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        )}
      </section>
    );
  };

  const renderNode = (node: SiteNode) => (
    <div key={node.part.situationId} className="space-y-2">
      {renderPart(node.part)}
      {node.children.length > 0 && (
        <div className="pl-3 border-l border-slate-800 space-y-2">{node.children.map(renderNode)}</div>
      )}
    </div>
  );

  return (
    <div className="max-w-3xl space-y-5">
      <div className="space-y-1 text-sm text-slate-400">
        <p>What a visitor to the site may wonder, and what answers it.</p>
        {checked ? (
          <p>
            {questions(lines.size)}: {count("content")} with content, {count("email")} only behind an email, {count("none")}{" "}
            with no content yet.
          </p>
        ) : (
          <p className={libraryFailed ? "text-red-400" : undefined}>
            {libraryFailed
              ? "The library couldn't be read, so this can't show which questions have content. Reload to try again."
              : "Checking which questions have content…"}
          </p>
        )}
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
          {(Object.keys(KIND) as AnswerKind[]).map((k) => (
            <span key={k}>
              <span className="text-slate-300">{KIND[k].label}</span>: {KIND[k].hint}
            </span>
          ))}
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-xs text-slate-500 px-1">For every visitor</p>
        {renderPart(site.owner)}
      </div>

      <div className="space-y-2">
        <p className="text-xs text-slate-500 px-1">By situation</p>
        {site.situations.length ? (
          nestSituations(site.situations).map(renderNode)
        ) : (
          <p className="text-sm text-slate-500 px-1 py-6 text-center border border-dashed border-slate-800 rounded-xl">
            No situations yet.
          </p>
        )}
      </div>

      {unplaced.length > 0 && (
        <section className="rounded-xl border border-dashed border-amber-500/40 bg-slate-900 p-3">
          <h3 className="text-sm font-semibold">Not in any part yet</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            No visitor gets these. Mark each one as about the owner, or link it to a situation.
          </p>
          <ul className="mt-2 divide-y divide-slate-800">
            {unplaced.map((q) => (
              <li key={q.id} className="flex items-start gap-2 py-2">
                <p className="min-w-0 flex-1 text-sm break-words">{q.text}</p>
                <EditButton item={q} onEdit={onEdit} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function QuestionRow({
  line,
  item,
  libraryIds,
  onEdit,
}: {
  line: SiteLine;
  item: StrategyItem | undefined;
  /** null when the library isn't known */
  libraryIds: Set<string> | null;
  onEdit: (question: StrategyItem) => void;
}) {
  const status = STATUS[statusOf(line)];
  const notFound = libraryIds ? (item?.contentIds ?? []).filter((id) => !libraryIds.has(id)).length : 0;
  return (
    <li className="flex items-start gap-2 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-snug break-words">{line.text}</p>
        {line.publicText !== line.text && (
          <p className="text-xs text-slate-400 mt-0.5 break-words">Visitors see: {line.publicText}</p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className={`px-1.5 py-0.5 rounded border ${KIND[line.kind].style}`}>{KIND[line.kind].label}</span>
          {libraryIds && <span className={`px-1.5 py-0.5 rounded ${status.style}`}>{status.label}</span>}
          {item?.status === "draft" && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">Draft</span>
          )}
        </div>
        {notFound > 0 && (
          <p className="text-xs text-slate-500 mt-1">
            {notFound === 1 ? "1 linked item isn't" : `${notFound} linked items aren't`} among the posted posts, so{" "}
            {notFound === 1 ? "it doesn't" : "they don't"} count.
          </p>
        )}
      </div>
      {item && <EditButton item={item} onEdit={onEdit} />}
    </li>
  );
}

function EditButton({ item, onEdit }: { item: StrategyItem; onEdit: (question: StrategyItem) => void }) {
  return (
    <button
      onClick={() => onEdit(item)}
      aria-label={`Edit ${item.text}`}
      className="p-2 -m-1 rounded-lg text-slate-500 hover:text-white hover:bg-slate-800 flex-shrink-0"
    >
      <Pencil className="w-4 h-4" />
    </button>
  );
}
