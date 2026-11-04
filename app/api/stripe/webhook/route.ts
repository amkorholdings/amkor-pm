import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { today } from "@/lib/format";

export const runtime = "nodejs";

/**
 * Stripe → ledger. Set the endpoint in Stripe to POST /api/stripe/webhook with events:
 *   checkout.session.completed, checkout.session.async_payment_succeeded,
 *   checkout.session.async_payment_failed, checkout.session.expired, charge.dispute.created
 */
export async function POST(req: Request) {
  const sig = req.headers.get("stripe-signature");
  if (!sig || !process.env.STRIPE_WEBHOOK_SECRET) return NextResponse.json({ error: "No signature" }, { status: 400 });
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(await req.text(), sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (e) {
    return NextResponse.json({ error: `Bad signature: ${(e as Error).message}` }, { status: 400 });
  }

  const db = supabaseAdmin();
  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const s = event.data.object as Stripe.Checkout.Session;
        if (s.payment_status === "paid") await recordPaid(db, s);
        else await markProcessing(db, s);
        break;
      }
      case "checkout.session.async_payment_failed": {
        const s = event.data.object as Stripe.Checkout.Session;
        await db.from("portal_checkouts").update({ status: "failed", failure_reason: "Bank payment failed", updated_at: new Date().toISOString() }).eq("stripe_session_id", s.id);
        break;
      }
      case "checkout.session.expired": {
        const s = event.data.object as Stripe.Checkout.Session;
        await db.from("portal_checkouts").update({ status: "expired", updated_at: new Date().toISOString() }).eq("stripe_session_id", s.id).in("status", ["started"]);
        break;
      }
      case "charge.dispute.created": {
        const d = event.data.object as Stripe.Dispute;
        const pi = typeof d.payment_intent === "string" ? d.payment_intent : d.payment_intent?.id;
        if (pi) {
          const { data: co } = await db.from("portal_checkouts").select("id, payment_id, lease_id").eq("stripe_payment_intent_id", pi).maybeSingle();
          if (co?.payment_id) {
            await db.from("payments").update({ returned_at: new Date().toISOString(), notes: "Disputed / charged back in Stripe" }).eq("id", co.payment_id);
            await db.from("portal_checkouts").update({ status: "disputed", updated_at: new Date().toISOString() }).eq("id", co.id);
            await audit("stripe", "payment.disputed", "payments", co.payment_id, { dispute: d.id });
          }
        }
        break;
      }
    }
  } catch (e) {
    // Returning 500 makes Stripe retry, which is what we want for transient DB errors.
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}

type Db = ReturnType<typeof supabaseAdmin>;

async function markProcessing(db: Db, s: Stripe.Checkout.Session) {
  const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id ?? null;
  await db.from("portal_checkouts")
    .update({ status: "processing", stripe_payment_intent_id: pi, updated_at: new Date().toISOString() })
    .eq("stripe_session_id", s.id).in("status", ["started", "processing"]);
}

async function recordPaid(db: Db, s: Stripe.Checkout.Session) {
  const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id ?? null;
  const { data: co } = await db.from("portal_checkouts").select("*").eq("stripe_session_id", s.id).maybeSingle();
  if (!co) {
    // Not one of ours (e.g. the website pay page) — ignore.
    return;
  }
  if (co.status === "paid" && co.payment_id) return; // idempotent: Stripe may deliver twice

  const { data: payment, error } = await db.from("payments").insert({
    lease_id: co.lease_id, tenant_id: co.tenant_id,
    amount: co.base_cents / 100, payment_date: today(), method: co.method === "ach" ? "ach" : "card",
    reference: pi, stripe_payment_intent_id: pi, processor_fee: co.fee_cents / 100,
    notes: "Paid online through the resident portal", source: "portal", portal_checkout_id: co.id,
  }).select("id").single();
  if (error) {
    // A duplicate payment_intent means the payment was already recorded — treat as done.
    if (!/duplicate|unique/i.test(error.message)) throw error;
  }
  await db.from("portal_checkouts").update({
    status: "paid", stripe_payment_intent_id: pi, payment_id: payment?.id ?? co.payment_id, updated_at: new Date().toISOString(),
  }).eq("id", co.id);
  await audit("stripe", "payment.create", "payments", payment?.id ?? null, { checkout: co.id, amount: co.base_cents / 100, fee: co.fee_cents / 100, method: co.method });
}
