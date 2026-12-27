import { realpathSync } from "node:fs";
import { join } from "node:path";
import { connection } from "next/server";

/**
 * Local only: a pill saying which database this server is using, so a rehearsal (local Mongo on
 * 127.0.0.1) can't be confused with live. Never shown on Vercel. Prints no address.
 */
export async function DbBanner() {
  if (process.env.VERCEL) return null;
  await connection(); // read the env at request time, not build time
  const uri = process.env.MONGODB_URI ?? "";
  let rehearsal = /@?(127\.0\.0\.1|localhost)[:/]/.test(uri);
  try {
    if (realpathSync(join(process.cwd(), "data")).includes("/rehearsal/")) rehearsal = true; // analyze's library copy
  } catch {}
  const label = rehearsal ? "REHEARSAL DB" : uri ? "LIVE DB" : "NO DB";
  const bg = rehearsal ? "#d97706" : uri ? "#b91c1c" : "#52525b";
  return (
    <div
      title={rehearsal ? "This server reads and writes the local rehearsal database" : "This server reads and writes the live database"}
      style={{ position: "fixed", bottom: 10, right: 10, zIndex: 9999, background: bg, color: "#fff", font: "600 11px/1 ui-sans-serif, system-ui, sans-serif", letterSpacing: 0.5, padding: "6px 10px", borderRadius: 999, boxShadow: "0 2px 8px rgba(0,0,0,.25)", pointerEvents: "none" }}
    >
      {label}
    </div>
  );
}
