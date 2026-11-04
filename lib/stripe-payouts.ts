import "server-only";
import type Stripe from "stripe";
import { stripe } from "./stripe";
import { supabaseAdmin } from "./supabase/admin";
import { reconcileLease } from "./trust";

/** The Stripe events the webhook handles; "Connect Stripe" registers exactly these. */
export const STRIPE_EVENTS: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
  "payment_intent.succeeded", "payment_intent.processing", "payment_intent.payment_failed", "payment_intent.canceled",
  "setup_intent.succeeded", "charge.refunded", "charge.dispute.created", "charge.dispute.closed", "payout.paid",
  "checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired",
];

/** Marks which payments a Stripe payout carried to Operating, then moves their deposit parts to trust. */
export async function matchPayout(payoutId: string) {
  const db = supabaseAdmin();
  const s = await stripe();
  const intents: string[] = [];
  for await (const bt of s.balanceTransactions.list({ payout: payoutId, limit: 100, expand: ["data.source"] })) {
    const src = bt.source as Stripe.Charge | string | null;
    if (src && typeof src === "object" && src.object === "charge" && src.payment_intent) {
      intents.push(typeof src.payment_intent === "string" ? src.payment_intent : src.payment_intent.id);
    }
  }
  const leases = new Set<string>();
  for (let i = 0; i < intents.length; i += 50) {
    const { data, error } = await db.from("payments").update({ stripe_payout_id: payoutId })
      .in("stripe_payment_intent_id", intents.slice(i, i + 50)).select("lease_id");
    if (error) throw new Error(error.message);
    (data ?? []).forEach((p) => leases.add(p.lease_id));
  }
  for (const id of leases) await reconcileLease(id).catch(() => undefined); // the daily job retries
  return leases.size;
}

/** Catches payouts whose webhook never arrived. */
export async function matchRecentPayouts() {
  const s = await stripe();
  const since = Math.floor(Date.now() / 1000) - 14 * 86400;
  let n = 0;
  for await (const p of s.payouts.list({ status: "paid", created: { gte: since }, limit: 100 })) n += await matchPayout(p.id);
  return { leases: n };
}
