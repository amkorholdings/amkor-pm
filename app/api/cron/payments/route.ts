import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { today } from "@/lib/format";
import { runAutopay, settleStaleCheckouts } from "@/lib/payments";
import { syncRecentInbound } from "@/lib/increase-inbound";
import { matchRecentPayouts } from "@/lib/stripe-payouts";
import { reconcileRecent } from "@/lib/trust";

export const maxDuration = 300;

/**
 * Called by Vercel Cron (see vercel.json), after the daily job has posted the day's charges.
 *  ?part=billing — settles card/ACH payments whose webhook was missed, then charges autopay.
 *  ?part=bank    — picks up Increase transfers whose webhook was missed, matches Stripe payouts, then moves
 *                  security deposits into the Deposit Trust account.
 */
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const part = new URL(req.url).searchParams.get("part") ?? "billing";
  const out: Record<string, unknown> = { part };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn(); } catch (e) { out[name] = { error: e instanceof Error ? e.message : String(e) }; }
  };
  if (part === "billing") {
    await step("stale", settleStaleCheckouts);
    await step("autopay", () => runAutopay(today()));
  } else if (part === "bank") {
    await step("inbound", () => syncRecentInbound());
    await step("payouts", matchRecentPayouts);
    await step("trust", reconcileRecent);
  } else {
    return NextResponse.json({ error: "Unknown part" }, { status: 400 });
  }
  await audit("system", `payments.${part}`, undefined, null, out);
  return NextResponse.json(out);
}
