"use client";

/**
 * The client's Waterline home (/c/<token>). One link for everything after signing:
 * the onboarding checklist, "videos you like" for the intake meeting, then the plan
 * (what we're posting and why) to approve post by post. Client-safe payload only.
 * Not deployed: local until Thomas's go; the client domain is decided later.
 */
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CheckCircle2, Circle, Loader2, ThumbsUp, PencilLine, Camera } from "lucide-react";

interface PlanPostView { id: string; date: string; type: string; format?: string; title: string; forNode?: { name: string }; question?: string; job: "reach" | "convert" | "unset"; levelLabel?: string; references?: { creator: string; url: string; outlierScore: number | null }[]; why: string; reaction?: { value: "up" | "change"; comment?: string } }
interface PlanView { month: string; status: "shared" | "approved"; strategy: { who: string; starting: string; heard: string; judged: string }; posts: PlanPostView[]; approved: number; total: number }
interface Home {
  name: string;
  plan: { name: string; videosPerMonth: number; storyCalls: number } | null;
  term: { start: string; end: string } | null;
  steps: { signed: boolean; card: boolean; instagram: { done: boolean; username: string | null }; meeting: boolean; planApproved: boolean };
  connectUrl: string;
  connectFacebookUrl?: string;
  references: { url: string }[];
  setupCall: { start: string; minutes: number; joinUrl?: string } | null;
  bookingUrl: string | null;
  instagramOnCall: boolean;
  plans: PlanView[];
}

const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-CA", { month: "long", year: "numeric" });
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
const callWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-CA", { timeZone: "America/Halifax", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) + " (Atlantic time)";
const JOB: Record<string, string> = { reach: "Brings new people in", convert: "Turns viewers into conversations", unset: "" };

function Step({ done, children }: { done: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      {done ? <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" /> : <Circle className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" />}
      <div className={`min-w-0 ${done ? "text-slate-300" : "text-white"}`}>{children}</div>
    </div>
  );
}

export default function WaterlineHome() {
  const { token } = useParams<{ token: string }>();
  const [home, setHome] = useState<Home | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refs, setRefs] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/c/${token}`, { cache: "no-store" });
    const json = await res.json();
    if (!res.ok) setError(json.error ?? "Link expired or invalid");
    else setHome(json);
  }, [token]);
  useEffect(() => { load(); }, [load]);

  async function sendRefs() {
    const urls = refs.split(/\s+/).filter(Boolean);
    setBusy(true);
    const res = await fetch(`/api/c/${token}/references`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls }) });
    const json = await res.json();
    setBusy(false);
    setNote(res.ok ? `Saved ${json.added} link${json.added === 1 ? "" : "s"}. We'll study them before the meeting.` : json.error);
    if (res.ok) { setRefs(""); load(); }
  }

  async function reactTo(month: string, postId: string, value: "up" | "change") {
    setBusy(true);
    const res = await fetch(`/api/c/${token}/react`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ month, postId, value, comment: value === "change" ? comment : undefined }) });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) { setNote(json.error); return; }
    setChanging(null);
    setComment("");
    setNote(json.status === "approved" ? "Plan approved. Thank you! We'll take it from here." : null);
    load();
  }

  if (error) {
    return (
      <main className="min-h-screen bg-[#0b1d2a] text-slate-200 flex items-center justify-center p-6">
        <p>{error}. Ask Syntellic for a fresh link.</p>
      </main>
    );
  }
  if (!home) return <main className="min-h-screen bg-[#0b1d2a] text-slate-400 flex items-center justify-center"><Loader2 className="w-5 h-5 animate-spin" /></main>;

  const s = home.steps;
  const plan = home.plans[0];

  return (
    <main className="min-h-screen bg-[#0b1d2a] text-slate-100">
      <div className="max-w-2xl mx-auto px-4 py-8 space-y-6">
        <header className="flex items-center justify-between">
          <span className="font-semibold tracking-wide text-[#4fb3d9]">Waterline</span>
          <span className="text-sm text-slate-400">by Syntellic</span>
        </header>
        <div>
          <h1 className="text-2xl font-semibold">Welcome, {home.name}</h1>
          {home.plan && (
            <p className="text-slate-400 mt-1">
              Your plan: {home.plan.name} · {home.plan.videosPerMonth} videos a month · {home.plan.storyCalls} story call{home.plan.storyCalls === 1 ? "" : "s"}. The ideas come from our calls together, not from a fixed list.
            </p>
          )}
        </div>

        <section className="rounded-xl border border-[#1f4256] bg-[#102838] p-4">
          <Step done={s.signed}>Agreement signed</Step>
          <Step done={s.card}>Card saved{home.term ? ` · first charge ${day(home.term.start)}` : ""}</Step>
          <Step done={s.instagram.done}>
            {s.instagram.done ? (
              <>Instagram connected as @{s.instagram.username}</>
            ) : home.instagramOnCall ? (
              <div>Connect your Instagram: we&apos;ll do this together on your setup call.</div>
            ) : (
              <div className="space-y-2">
                <div>Connect your Instagram (2 minutes), so we can see where you&apos;re starting from.</div>
                <a href={home.connectUrl} className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#4fb3d9] text-[#06202d] font-medium text-sm"><Camera className="w-4 h-4" /> Connect Instagram</a>
                {home.connectFacebookUrl && (
                  <div className="text-xs text-slate-400">
                    Instagram linked to a Facebook Page? <a href={home.connectFacebookUrl} className="underline">Use Facebook login instead</a>
                  </div>
                )}
              </div>
            )}
          </Step>
          <Step done={s.meeting}>
            <div className="space-y-2">
              {home.setupCall ? (
                <div>
                  Setup call: <b>{callWhen(home.setupCall.start)}</b>
                  {home.setupCall.joinUrl && !s.meeting && (
                    <> · <a href={home.setupCall.joinUrl} className="underline">join link</a></>
                  )}
                  {!s.meeting && <div className="text-sm text-slate-400">Bring a few videos you like.</div>}
                </div>
              ) : home.bookingUrl && !s.meeting ? (
                <div className="space-y-2">
                  <div>Book your setup call: bring a few videos you like.</div>
                  <a href={home.bookingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#4fb3d9] text-[#06202d] font-medium text-sm">Pick a time</a>
                </div>
              ) : (
                <div>Setup call{s.meeting ? "" : ": bring a few videos you like"}</div>
              )}
              {!s.meeting && (
                <div className="space-y-2">
                  {home.references.length > 0 && <ul className="text-sm text-slate-400 list-disc ml-5">{home.references.map((r) => <li key={r.url} className="break-all">{r.url}</li>)}</ul>}
                  <textarea id="refs" value={refs} onChange={(e) => setRefs(e.target.value)} rows={3} placeholder="Paste links to posts you'd love yours to feel like, one per line" className="w-full rounded-lg bg-[#0b1d2a] border border-[#1f4256] p-2 text-sm" />
                  <button disabled={busy || !refs.trim()} onClick={sendRefs} className="px-3 py-1.5 rounded-lg border border-[#1f4256] text-sm disabled:opacity-40">Save links</button>
                </div>
              )}
            </div>
          </Step>
          <Step done={s.planApproved}>{plan ? "Approve your posting plan (below)" : "Approve your first posting plan (coming after the meeting)"}</Step>
          {note && <p className="text-sm text-[#4fb3d9] pt-2">{note}</p>}
        </section>

        {plan && (
          <section className="space-y-4">
            <div>
              <h2 className="text-xl font-semibold">Your content strategy and why · {monthName(plan.month)}</h2>
              <p className="text-sm text-slate-400">{plan.approved} of {plan.total} approved{plan.status === "approved" ? " · approved ✓" : ""}</p>
            </div>
            <div className="rounded-xl border border-[#1f4256] bg-[#102838] p-4 space-y-3 text-sm">
              {plan.strategy.who && <p><span className="text-slate-400">Who we&apos;re talking to: </span>{plan.strategy.who}</p>}
              {plan.strategy.starting && <p><span className="text-slate-400">Where you&apos;re starting: </span>{plan.strategy.starting}</p>}
              {plan.strategy.heard && <p><span className="text-slate-400">What we heard: </span>{plan.strategy.heard}</p>}
              {plan.strategy.judged && <p><span className="text-slate-400">How we&apos;ll judge it: </span>{plan.strategy.judged}</p>}
            </div>
            <ol className="space-y-3">
              {plan.posts.map((p) => (
                <li key={p.id} className="rounded-xl border border-[#1f4256] bg-[#102838] p-4 space-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-[#4fb3d9] font-medium">{day(p.date)}</span>
                    <span className="text-xs text-slate-400">{p.format ?? p.type}</span>
                    {JOB[p.job] && <span className="text-xs text-slate-400">· {JOB[p.job]}</span>}
                    {p.levelLabel && <span className="text-xs text-slate-400">· {p.levelLabel}</span>}
                  </div>
                  <div className="font-medium">{p.title}</div>
                  {p.forNode && <div className="text-sm text-slate-300"><span className="text-slate-400">For: </span>{p.forNode.name}</div>}
                  {p.why && <div className="text-sm text-slate-300"><span className="text-slate-400">Why: </span>{p.why}</div>}
                  {p.question && <div className="text-sm text-slate-300"><span className="text-slate-400">The question it answers: </span>{p.question}</div>}
                  {(p.references?.length ?? 0) > 0 && (
                    <div className="text-sm text-slate-300">
                      <span className="text-slate-400">Who has done this: </span>
                      {p.references!.map((r) => <a key={r.url} href={r.url} target="_blank" rel="noreferrer" className="mr-3 text-[#4fb3d9] hover:underline">@{r.creator}{r.outlierScore != null ? ` (${r.outlierScore}× their usual)` : ""}</a>)}
                    </div>
                  )}
                  {p.reaction ? (
                    <div className="text-sm">{p.reaction.value === "up" ? <span className="text-emerald-400">👍 Approved</span> : <span className="text-amber-300">✏ You asked: {p.reaction.comment}</span>}</div>
                  ) : changing === p.id ? (
                    <div className="space-y-2">
                      <textarea id={`c-${p.id}`} value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="What would you change?" className="w-full rounded-lg bg-[#0b1d2a] border border-[#1f4256] p-2 text-sm" />
                      <div className="flex gap-2">
                        <button disabled={busy || !comment.trim()} onClick={() => reactTo(plan.month, p.id, "change")} className="px-3 py-1.5 rounded-lg bg-amber-500/90 text-slate-950 text-sm disabled:opacity-40">Send</button>
                        <button onClick={() => setChanging(null)} className="px-3 py-1.5 rounded-lg border border-[#1f4256] text-sm">Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <button disabled={busy} onClick={() => reactTo(plan.month, p.id, "up")} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-sm disabled:opacity-40"><ThumbsUp className="w-4 h-4" /> Looks good</button>
                      <button disabled={busy} onClick={() => setChanging(p.id)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#1f4256] text-sm"><PencilLine className="w-4 h-4" /> Change</button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </main>
  );
}
