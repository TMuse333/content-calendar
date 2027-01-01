"use client";

/**
 * Video batches — every batch for the account, newest first, and "New batch"
 * (which starts a cycle). Only one batch is open (draft/approved) at a time.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight, Clapperboard, Loader2, Plus } from "lucide-react";
import type { Batch } from "@/lib/batches/types";

const PILL: Record<Batch["status"], string> = {
  draft: "bg-amber-500/15 text-amber-300",
  approved: "bg-emerald-500/15 text-emerald-300",
  sent: "bg-cyan-500/15 text-cyan-300",
};

function parts(b: Batch) {
  if (!b.videos.length) return "No videos yet";
  const ps = b.videos.map((v) => v.part);
  const lo = Math.min(...ps);
  const hi = Math.max(...ps);
  return lo === hi ? `Part ${lo}` : `Parts ${lo}–${hi}`;
}

const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

export default function BatchesPage() {
  const { id } = useParams() as { id: string };
  const router = useRouter();
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/accounts/${id}/batches`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Failed to load");
        if (live) setBatches(j.data);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load"));
    return () => {
      live = false;
    };
  }, [id]);

  const open = batches?.find((b) => b.status !== "sent" && !b.historical);

  const newBatch = async () => {
    setCreating(true);
    setError(null);
    try {
      const r = await fetch(`/api/accounts/${id}/batches`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not start a batch");
      router.push(`/account/${id}/strategy/batches/${j.data.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start a batch");
      setCreating(false);
    }
  };

  return (
    <div className="min-h-full bg-slate-950 text-white">
      <div className="max-w-3xl mx-auto px-4 pt-5 pb-16 md:px-6">
        <header className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Link
              href={`/account/${id}/strategy`}
              className="inline-flex items-center gap-1 text-[11px] tracking-widest text-cyan-400 uppercase hover:text-cyan-300"
            >
              <ArrowLeft className="w-3 h-3" /> Strategy lists
            </Link>
            <h1 className="text-xl md:text-2xl font-bold">Video batches</h1>
            <p className="text-sm text-slate-400 mt-1">Pick questions, adjust the drafts, approve, send to Studio.</p>
          </div>
          {open ? (
            <Link
              href={`/account/${id}/strategy/batches/${open.id}`}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm"
            >
              <Clapperboard className="w-4 h-4" /> Continue {open.title}
            </Link>
          ) : (
            <button
              onClick={newBatch}
              disabled={creating || !batches}
              className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-500 text-sm font-medium disabled:opacity-50"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              New batch
            </button>
          )}
        </header>

        {error && <p className="mb-3 text-sm text-red-400">{error}</p>}

        {!batches ? (
          <div className="flex justify-center p-10">
            <Loader2 className="w-6 h-6 text-cyan-400 animate-spin" />
          </div>
        ) : batches.length === 0 ? (
          <p className="text-sm text-slate-500 text-center px-4 py-12 border border-dashed border-slate-800 rounded-xl">
            No batches yet. &ldquo;New batch&rdquo; starts one from your lists.
          </p>
        ) : (
          <ul className="space-y-2">
            {batches.map((b) => (
              <li key={b.id}>
                <Link
                  href={`/account/${id}/strategy/batches/${b.id}`}
                  className={`flex items-center gap-3 rounded-xl border bg-slate-900 p-3 md:p-4 hover:border-cyan-500/40 ${
                    b.status === "draft" ? "border-dashed border-amber-500/40" : "border-slate-800"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {b.title}
                      <span className={`ml-2 align-middle text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded ${PILL[b.status]}`}>
                        {b.historical ? "posted" : b.status === "sent" ? "In Studio" : b.status}
                      </span>
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {parts(b)} · {b.videos.length} video{b.videos.length === 1 ? "" : "s"}
                      {b.sentAt ? ` · sent ${day(b.sentAt)}` : b.approvedAt ? ` · approved ${day(b.approvedAt)}` : ""}
                      {b.note ? ` · ${b.note}` : ""}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-500 flex-shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
