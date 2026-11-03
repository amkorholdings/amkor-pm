import type { SupabaseClient } from '@supabase/supabase-js';
import { stripeGet, type StripeEvent } from './stripe';
import { markFailed, postStripePayment, saveEnrollment, todayInCharlotte } from './payments';
import { reconcileTrust } from './trust';
import { sendAlert } from './alerts';
import { money } from './fees';

type Obj = Record<string, unknown>;
const meta = (o: Obj) => (o.metadata as Record<string, string> | undefined) ?? {};

async function paymentByIntent(admin: SupabaseClient, intentId: unknown) {
  if (typeof intentId !== 'string') return null;
  const { data } = await admin.from('payments').select('id, lease_id, amount, status').eq('stripe_payment_intent_id', intentId).maybeSingle();
  return data;
}

// Takes a succeeded payment back off the ledger and moves any security deposit back out of trust.
async function returnPayment(admin: SupabaseClient, paymentId: string, description: string) {
  const { data: p } = await admin.from('payments').select('lease_id, amount, status').eq('id', paymentId).single();
  if (p?.status !== 'succeeded') return;
  const { error } = await admin.rpc('return_payment', {
    p_payment_id: paymentId,
    p_entry_date: todayInCharlotte(),
    p_description: description,
  });
  if (error) throw new Error(error.message);
  await reconcileTrust(admin, paymentId).catch(() => undefined); // the daily job retries
  await sendAlert(admin, {
    type: 'payment_returned',
    message: `${description}: ${money(Number(p.amount))}`,
    lease_id: p.lease_id,
    amount: Number(p.amount),
  });
}

// Handles one verified Stripe event. Every branch is safe to run twice, because Stripe retries.
export async function handleStripeEvent(admin: SupabaseClient, event: StripeEvent) {
  const obj = event.data.object;
  switch (event.type) {
    case 'payment_intent.succeeded': {
      const id = meta(obj).payment_id;
      if (id) await postStripePayment(admin, id);
      break;
    }
    case 'payment_intent.payment_failed': {
      const id = meta(obj).payment_id;
      const err = obj.last_payment_error as { message?: string } | null;
      if (id) await markFailed(admin, id, err?.message ?? 'The payment failed', meta(obj).autopay_id ?? null);
      break;
    }
    case 'payment_intent.canceled': {
      const id = meta(obj).payment_id;
      if (id) await admin.from('payments').update({ status: 'failed', failure_reason: 'Canceled' }).eq('id', id).eq('status', 'pending');
      break;
    }
    case 'payment_intent.processing':
      break; // bank payments take a few business days; nothing to do until they succeed or fail

    case 'setup_intent.succeeded':
      if (meta(obj).purpose === 'autopay') await saveEnrollment(admin, String(obj.id));
      break;
    case 'setup_intent.setup_failed':
      break; // the tenant sees the error in the portal; no enrollment is created

    case 'charge.refunded': {
      // Only a full refund takes the payment off the ledger. Partial refunds are handled by hand.
      if (Number(obj.amount_refunded) < Number(obj.amount)) break;
      const p = await paymentByIntent(admin, obj.payment_intent);
      if (p) await returnPayment(admin, p.id, 'Payment refunded');
      break;
    }
    case 'charge.dispute.created': {
      const p = await paymentByIntent(admin, obj.payment_intent);
      if (p) await returnPayment(admin, p.id, `Payment disputed (${obj.reason ?? 'no reason given'})`);
      break;
    }

    // Stripe paid money out to the Operating account. Mark which payments it carried, then move their security
    // deposit parts to trust.
    case 'payout.paid': {
      const intents: string[] = [];
      let startingAfter: string | undefined;
      for (;;) {
        const page = await stripeGet<{ data: { id: string; source: Obj | string | null }[]; has_more: boolean }>(
          'balance_transactions',
          { payout: obj.id, limit: 100, starting_after: startingAfter, expand: ['data.source'] },
        );
        for (const bt of page.data) {
          const src = bt.source;
          if (src && typeof src === 'object' && src.object === 'charge' && typeof src.payment_intent === 'string') {
            intents.push(src.payment_intent);
          }
        }
        if (!page.has_more || page.data.length === 0) break;
        startingAfter = page.data[page.data.length - 1].id;
      }
      if (intents.length === 0) break;
      const { data: payments } = await admin
        .from('payments')
        .update({ stripe_payout_id: String(obj.id) })
        .in('stripe_payment_intent_id', intents)
        .select('id');
      for (const p of payments ?? []) {
        await reconcileTrust(admin, p.id).catch(() => undefined); // the daily job retries
      }
      break;
    }

    // Payments started with the old Stripe Checkout page, before this update.
    case 'checkout.session.completed': {
      const id = meta(obj).payment_id;
      if (!id) break;
      const paid = obj.payment_status === 'paid';
      await admin
        .from('payments')
        .update({ method: paid ? 'card' : 'ach', stripe_payment_intent_id: obj.payment_intent, landed_account: 'operating' })
        .eq('id', id);
      if (paid) await postStripePayment(admin, id);
      break;
    }
    case 'checkout.session.async_payment_succeeded': {
      const id = meta(obj).payment_id;
      if (id) await postStripePayment(admin, id);
      break;
    }
    case 'checkout.session.async_payment_failed':
    case 'checkout.session.expired': {
      const id = meta(obj).payment_id;
      if (id) await admin.from('payments').update({ status: 'failed' }).eq('id', id).eq('status', 'pending');
      break;
    }
  }
}
