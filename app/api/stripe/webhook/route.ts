import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { getSecrets } from "@/lib/secrets";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { markFailed, recordPaid, saveEnrollment } from "@/lib/payments";
import { reconcileLease } from "@/lib/trust";
import { paymentAlert } from "@/lib/payment-alerts";
import { money } from "@/lib/format";
import { matchPayout } from "@/lib/stripe-payouts";

export const runtime = "nodejs";

/**
 * Stripe → ledger. "Connect Stripe" on the Settings page registers this endpoint with the events in lib/stripe-payouts.
 * Every branch is safe to run twice, because Stripe retries.
 */
export async function POST(req: Request) {
  const sig = req.headers.get("stripe-signature");
  const { stripe_webhook_secret } = await getSecrets();
  if (!sig || !stripe_webhook_secret) return NextResponse.json({ error: "No signature" }, { status: 400 });
  let event: Stripe.Event;
  try {
    event = (await stripe()).webhooks.constructEvent(await req.text(), sig, stripe_webhook_secret);
  } catch (e) {
    return NextResponse.json({ error: `Bad signature: ${(e as Error).message}` }, { status: 400 });
  }
  try {
    await handle(event);
  } catch (e) {
    // A 500 makes Stripe retry, which is what we want for transient errors.
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}

type Db = ReturnType<typeof supabaseAdmin>;
const now = () => new Date().toISOString();

async function handle(event: Stripe.Event) {
  const db = supabaseAdmin();
  switch (event.type) {
    case "payment_intent.succeeded": {
      const pi = event.data.object;
      if (pi.metadata?.checkout_id) await recordPaid(pi.metadata.checkout_id, pi.id);
      break;
    }
    case "payment_intent.processing": {
      const pi = event.data.object;
      if (pi.metadata?.checkout_id) {
        await db.from("portal_checkouts").update({ status: "processing", stripe_payment_intent_id: pi.id, stripe_status: pi.status, updated_at: now() })
          .eq("id", pi.metadata.checkout_id).in("status", ["started", "checking"]);
      }
      break;
    }
    case "payment_intent.payment_failed":
    case "payment_intent.canceled": {
      const pi = event.data.object;
      if (pi.metadata?.checkout_id) {
        await db.from("portal_checkouts").update({ stripe_payment_intent_id: pi.id, stripe_status: pi.status }).eq("id", pi.metadata.checkout_id);
        await markFailed(pi.metadata.checkout_id, pi.last_payment_error?.message ?? (event.type === "payment_intent.canceled" ? "Canceled" : "The payment failed"));
      }
      break;
    }
    case "setup_intent.succeeded": {
      const si = event.data.object;
      if (si.metadata?.purpose === "autopay") await saveEnrollment(si.id);
      break;
    }
    case "charge.refunded": {
      // A refund of at least the payment amount (with or without the surcharge) takes it off the ledger.
      const ch = event.data.object;
      const p = await paymentByIntent(db, ch.payment_intent);
      if (!p) break;
      if (ch.amount_refunded >= Math.round(Number(p.amount) * 100)) {
        await takeBack(db, p, "Refunded in Stripe", "refunded");
      } else {
        await paymentAlert({ key: `partial-refund-${ch.id}`, tenantId: p.tenant_id, link: `/leases/${p.lease_id}`,
          headline: `Partial refund of ${money(ch.amount_refunded / 100)} on a ${money(p.amount)} payment`, detail: "Adjust the ledger by hand." });
      }
      break;
    }
    case "charge.dispute.created": {
      const d = event.data.object;
      const p = await paymentByIntent(db, d.payment_intent);
      if (p) await takeBack(db, p, "Disputed / charged back in Stripe", "disputed");
      break;
    }
    case "charge.dispute.closed": {
      // A won dispute puts the payment back.
      const d = event.data.object;
      if (d.status !== "won") break;
      const p = await paymentByIntent(db, d.payment_intent);
      if (!p || !p.returned_at) break;
      await db.from("payments").update({ returned_at: null, notes: "Dispute won; payment reinstated" }).eq("id", p.id);
      await db.from("portal_checkouts").update({ status: "paid", updated_at: now() }).eq("payment_id", p.id);
      await audit("stripe", "payment.reinstated", "payments", p.id, { dispute: d.id });
      await reconcileLease(p.lease_id).catch(() => undefined);
      break;
    }
    case "payout.paid":
      await matchPayout(event.data.object.id);
      break;

    // Payments started on the older hosted Stripe checkout page.
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const s = event.data.object;
      const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id ?? null;
      const { data: co } = await db.from("portal_checkouts").select("id").eq("stripe_session_id", s.id).maybeSingle();
      if (!co || !pi) break;
      if (s.payment_status === "paid") await recordPaid(co.id, pi);
      else await db.from("portal_checkouts").update({ status: "processing", stripe_payment_intent_id: pi, updated_at: now() }).eq("id", co.id).in("status", ["started", "processing", "checking"]);
      break;
    }
    case "checkout.session.async_payment_failed": {
      const { data: co } = await db.from("portal_checkouts").select("id").eq("stripe_session_id", event.data.object.id).maybeSingle();
      if (co) await markFailed(co.id, "Bank payment failed");
      break;
    }
    case "checkout.session.expired":
      await db.from("portal_checkouts").update({ status: "expired", updated_at: now() }).eq("stripe_session_id", event.data.object.id).in("status", ["started"]);
      break;
  }
}

type Pay = { id: string; lease_id: string; tenant_id: string | null; amount: number; returned_at: string | null };

async function paymentByIntent(db: Db, intent: string | Stripe.PaymentIntent | null): Promise<Pay | null> {
  const id = typeof intent === "string" ? intent : intent?.id;
  if (!id) return null;
  const { data } = await db.from("payments").select("id, lease_id, tenant_id, amount, returned_at").eq("stripe_payment_intent_id", id).maybeSingle();
  return data as Pay | null;
}

async function takeBack(db: Db, p: Pay, note: string, status: "refunded" | "disputed") {
  if (!p.returned_at) {
    await db.from("payments").update({ returned_at: now(), notes: note }).eq("id", p.id);
    await audit("stripe", `payment.${status}`, "payments", p.id, null);
    await paymentAlert({ key: `${status}-${p.id}`, priority: "high", tenantId: p.tenant_id, link: `/leases/${p.lease_id}`, headline: `A ${money(p.amount)} payment was ${status} in Stripe` });
  }
  await db.from("portal_checkouts").update({ status, updated_at: now() }).eq("payment_id", p.id);
  await reconcileLease(p.lease_id).catch(() => undefined); // the daily job retries
}

