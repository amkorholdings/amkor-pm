import type { SupabaseClient } from '@supabase/supabase-js';
import { stripeGet, type StripeEvent } from './stripe';
import { markFailed, postStripePayment, saveEnrollment, todayInCharlotte } from './payments';
import { reconcileTrust } from './trust';
import { sendAlert } from './alerts';
import { money, toCents } from './fees';

type Obj = Record<string, unknown>;
const meta = (o: Obj) => (o.metadata as Record<string, string> | undefined) ?? {};

// Records the PaymentIntent on the payment named in its metadata, so refunds, disputes, and payouts can find it even
// if saving it when the payment was made didn't work.
async function linkIntent(admin: SupabaseClient, obj: Obj) {
  const id = meta(obj).payment_id;
  if (!id) return null;
  const { error } = await admin
    .from('payments')
    .update({ stripe_payment_intent_id: String(obj.id), stripe_status: String(obj.status) })
    .eq('id', id);
  if (error) throw new Error(error.message);
  return id;
}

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
      const id = await linkIntent(admin, obj);
      if (!id) break;
      const { data: p } = await admin.from('payments').select('status, lease_id, amount').eq('id', id).single();
      if (p?.status === 'returned') {
        await sendAlert(admin, { type: 'payment_failed', message: `Stripe says a returned payment of ${money(Number(p.amount))} succeeded. Check it in Stripe.`, lease_id: p.lease_id });
        break;
      }
      await postStripePayment(admin, id);
      break;
    }
    case 'payment_intent.payment_failed': {
      const id = await linkIntent(admin, obj);
      const err = obj.last_payment_error as { message?: string } | null;
      if (id) await markFailed(admin, id, err?.message ?? 'The payment failed', meta(obj).autopay_id ?? null);
      break;
    }
    case 'payment_intent.canceled': {
      const id = await linkIntent(admin, obj);
      if (id) await admin.from('payments').update({ status: 'failed', failure_reason: 'Canceled' }).eq('id', id).eq('status', 'pending');
      break;
    }
    case 'payment_intent.processing':
      await linkIntent(admin, obj); // a bank payment on its way; it now counts against the balance due
      break;

    case 'setup_intent.succeeded':
      if (meta(obj).purpose === 'autopay') await saveEnrollment(admin, String(obj.id));
      break;
    case 'setup_intent.setup_failed':
      break; // the tenant sees the error in the portal; no enrollment is created

    case 'charge.refunded': {
      // A refund of at least the payment amount (with or without the card surcharge) takes the payment off the
      // ledger. A smaller refund is left for staff, with an alert.
      const p = await paymentByIntent(admin, obj.payment_intent);
      if (!p) break;
      if (Number(obj.amount_refunded) >= toCents(Number(p.amount))) {
        await returnPayment(admin, p.id, 'Payment refunded');
      } else {
        await sendAlert(admin, {
          type: 'payment_returned',
          message: `A partial refund of ${money(Number(obj.amount_refunded) / 100)} was made on a ${money(Number(p.amount))} payment. Adjust the ledger by hand.`,
          lease_id: p.lease_id,
        });
      }
      break;
    }
    case 'charge.dispute.created': {
      const p = await paymentByIntent(admin, obj.payment_intent);
      if (p) await returnPayment(admin, p.id, `Payment disputed (${obj.reason ?? 'no reason given'})`);
      break;
    }

    case 'charge.dispute.closed': {
      // A won dispute puts the payment back on the ledger and its deposit part back in trust.
      if (obj.status !== 'won') break;
      const p = await paymentByIntent(admin, obj.payment_intent);
      if (!p) break;
      const { error } = await admin.rpc('reinstate_payment', {
        p_payment_id: p.id,
        p_entry_date: todayInCharlotte(),
        p_description: 'Dispute won, payment reinstated',
      });
      if (error) throw new Error(error.message);
      await reconcileTrust(admin, p.id).catch(() => undefined);
      break;
    }

    // Stripe paid money out to the Operating account. Mark which payments it carried, then move their security
    // deposit parts to trust.
    case 'payout.paid':
      await matchPayout(admin, String(obj.id));
      break;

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

// Marks which payments a Stripe payout carried to the Operating account, then moves their security deposit parts
// to trust. Safe to run again for the same payout.
export async function matchPayout(admin: SupabaseClient, payoutId: string) {
  const intents: string[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripeGet<{ data: { id: string; source: Obj | string | null }[]; has_more: boolean }>(
      'balance_transactions',
      { payout: payoutId, limit: 100, starting_after: startingAfter, expand: ['data.source'] },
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
  const ids: string[] = [];
  for (let i = 0; i < intents.length; i += 50) {
    const { data, error } = await admin
      .from('payments')
      .update({ stripe_payout_id: payoutId })
      .in('stripe_payment_intent_id', intents.slice(i, i + 50))
      .select('id');
    if (error) throw new Error(error.message);
    ids.push(...(data ?? []).map((p) => p.id));
  }
  for (const id of ids) await reconcileTrust(admin, id).catch(() => undefined); // the daily job retries
  return ids.length;
}

// Catches payouts whose webhook never arrived: every payout paid in the last two weeks is matched again.
export async function matchRecentPayouts(admin: SupabaseClient) {
  const since = Math.floor(Date.now() / 1000) - 14 * 86400;
  const page = await stripeGet<{ data: { id: string }[] }>('payouts', { status: 'paid', limit: 100, 'created[gte]': since });
  let matched = 0;
  for (const p of page.data) matched += await matchPayout(admin, p.id);
  return { payouts: page.data.length, payments: matched };
}
