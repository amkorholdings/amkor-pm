import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { today } from "@/lib/format";
import { buildDigest, sendDigest } from "@/lib/digest";

/** Called once a day by Vercel Cron (see vercel.json). Posts due recurring charges, then late fees. */
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = supabaseAdmin();
  const asOf = today();
  const ahead = Number(process.env.POST_CHARGES_DAYS_AHEAD ?? 0);
  const { data: posted, error: e1 } = await db.rpc("post_recurring_charges", { p_as_of: asOf, p_days_ahead: ahead });
  const { data: lateFees, error: e2 } = await db.rpc("assess_late_fees", { p_as_of: asOf });
  if (e1 || e2) return NextResponse.json({ error: (e1 ?? e2)!.message }, { status: 500 });
  const { data: rollover, error: e3 } = await db.rpc("rollover_leases", { p_as_of: asOf });
  if (e3) return NextResponse.json({ error: e3.message, asOf, posted, lateFees }, { status: 500 });

  let digest: string = "skipped";
  const { data: st } = await db.from("settings").select("notify_mode, digest_webhook").eq("id", 1).single();
  const hook = (st?.digest_webhook ?? "").trim();
  if (st?.notify_mode === "digest" && hook) {
    try { digest = await sendDigest(hook, await buildDigest(db, asOf)); } catch (e) { digest = e instanceof Error ? e.message : "failed"; }
  }
  await audit("system", "daily.run", undefined, null, { asOf, posted, lateFees, rollover, digest });
  return NextResponse.json({ asOf, posted, lateFees, rollover, digest });
}
