import type { SupabaseClient } from '@supabase/supabase-js';
import { describeMethod, stripeGet, stripeRequest, StripeError, type MethodPreview } from './stripe';
import { cardFee, money, toCents } from './fees';
import { cardCost, cardFeePercent, getSettings, type Settings } from './settings';
import { sendAlert } from './alerts';

export const DEPOSIT_METHODS = ['cash', 'money_order', 'cashiers_check'] as const;
export type DepositMethod = (typeof DEPOSIT_METHODS)[number];

export const METHOD_LABELS: Record<string, string> = {
  card: 'Card',
  ach: 'Bank (ACH)',
  cash: 'Cash',
  money_order: 'Money order',
  cashiers_check: "Cashier's check",
  branch_deposit: 'Bank deposit',
  bank_transfer: 'Bank transfer',
  wire: 'Wire',
  check: 'Check',
};

export type NewDeposit = {
  account_number: string;
  amount: number;
  method: DepositMethod;
  received_date: string; // YYYY-MM-DD
  reference?: string | null; // bank transaction id, money order number, or check number
  location?: string | null;
  lease_id?: string | null; // only when the unit has more than one active lease
};

// Records an in-person deposit by the unit's deposit number and posts it to the unit's active lease
// in one transaction.
export async function recordDeposit(supabase: SupabaseClient, d: NewDeposit) {
  if (!(DEPOSIT_METHODS as readonly string[]).includes(d.method)) {
    throw new Error(`method must be one of ${DEPOSIT_METHODS.join(', ')}`);
  }
  if (!Number.isFinite(d.amount) || d.amount <= 0) throw new Error('Amount must be a positive number');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.received_date)) throw new Error('Date must be YYYY-MM-DD');

  // Accounts on a bank feed post their deposits automatically; entering one here too would count it twice.
  const { data: account } = await supabase
    .from('deposit_accounts')
    .select('plaid_account_id, increase_account_number_id')
    .eq('account_number', d.account_number.trim())
    .maybeSingle();
  if (account?.plaid_account_id || account?.increase_account_number_id) {
    throw new Error('This account number is connected to the bank. Its deposits post automatically.');
  }

  const { data, error } = await supabase.rpc('record_deposit', {
    p_account_number: d.account_number.trim(),
    p_amount: d.amount,
    p_method: d.method,
    p_received_date: d.received_date,
    p_reference: d.reference?.trim() || null,
    p_location: d.location?.trim() || null,
    p_lease_id: d.lease_id || null,
  });
  if (error) {
    if (error.code === '23505') throw new Error('That deposit reference was already recorded for this account');
    throw new Error(error.message);
  }
  return { payment_id: data as string };
}

// ---------------------------------------------------------------------------------------------------------------
// Stripe: card and bank (ACH) payments from the tenant portal, and autopay.

export const todayInCharlotte = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d); // YYYY-MM-DD

// What the tenant owes right now: the ledger balance less bank payments still clearing (they take a few days),
// so autopay and the suggested amount don't ask for the same money twice.
export async function amountDue(admin: SupabaseClient, leaseId: string): Promise<number> {
  const { data: entries } = await admin.from('ledger_entries').select('amount').eq('lease_id', leaseId);
  // Only bank (ACH) payments Stripe is processing are really on their way. A card payment waiting on the tenant
  // (3-D Secure) or an unverified bank account doesn't count.
  const { data: pending } = await admin
    .from('payments')
    .select('amount')
    .eq('lease_id', leaseId)
    .eq('status', 'pending')
    .eq('stripe_status', 'processing');
  const balance = (entries ?? []).reduce((s, e) => s + Number(e.amount), 0);
  const clearing = (pending ?? []).reduce((s, p) => s + Number(p.amount), 0);
  return Math.max(0, Math.round((balance - clearing) * 100) / 100);
}

async function ensureCustomer(admin: SupabaseClient, personId: string): Promise<string> {
  const { data: person, error } = await admin
    .from('people')
    .select('id, first_name, last_name, email, phone, stripe_customer_id')
    .eq('id', personId)
    .single();
  if (error) throw new Error(error.message);
  if (person.stripe_customer_id) return person.stripe_customer_id;
  const created = await stripeRequest<{ id: string }>(
    'customers',
    {
      name: `${person.first_name} ${person.last_name}`,
      email: person.email,
      phone: person.phone,
      metadata: { person_id: person.id },
    },
    { idempotencyKey: `customer-${person.id}` },
  );
  await admin.from('people').update({ stripe_customer_id: created.id }).eq('id', person.id);
  return created.id;
}

export type Quote = {
  label: string; // "Visa credit card ending 4242"
  method: 'card' | 'ach';
  base: number;
  fee: number;
  total: number;
  feePercent: number;
};

async function previewToken(tokenId: string): Promise<MethodPreview> {
  if (!/^ctoken_[A-Za-z0-9]+$/.test(tokenId)) throw new Error('Invalid payment details');
  const token = await stripeGet<{ payment_method_preview: MethodPreview | null; payment_intent: string | null }>(
    `confirmation_tokens/${tokenId}`,
  );
  if (!token.payment_method_preview) throw new Error('Payment details are missing. Please enter them again.');
  if (token.payment_intent) throw new Error('These payment details were already used. Please enter them again.');
  return token.payment_method_preview;
}

function methodOf(m: MethodPreview): 'card' | 'ach' {
  if (m.type === 'card') return 'card';
  if (m.type === 'us_bank_account') return 'ach';
  throw new Error('Please pay with a card or a US bank account.');
}

// Works out the fee for the payment details the tenant entered, so it can be shown before they confirm.
export async function quote(tokenId: string, base: number, settings?: Settings): Promise<Quote> {
  const s = settings ?? (await getSettings());
  const m = await previewToken(tokenId);
  const pct = cardFeePercent(s);
  const fee = cardFee(base, m, pct, cardCost(s));
  // The percent actually charged, which is lower than the setting when the card cost cap applies.
  const feePercent = fee > 0 ? Math.round((fee / base) * 10000) / 100 : 0;
  return { label: describeMethod(m), method: methodOf(m), base, fee, total: Math.round((base + fee) * 100) / 100, feePercent };
}

function paymentDescription(base: number, fee: number, autopay = false) {
  const what = autopay ? 'Autopay rent payment' : 'Rent payment';
  return fee > 0 ? `${what} ${money(base)} + credit card surcharge ${money(fee)}` : `${what} ${money(base)}`;
}

export type PayResult =
  | { status: 'succeeded' | 'processing' | 'checking'; payment_id: string }
  | { status: 'requires_action'; payment_id: string; client_secret: string }
  | { status: 'failed'; payment_id?: string; message: string };

// Charges a tenant now with the payment details they entered. The fee is worked out again here from Stripe's
// own record of the card, never taken from the browser.
export async function payNow(
  admin: SupabaseClient,
  opts: { personId: string; leaseId: string; base: number; tokenId: string; quotedTotal: number; siteUrl: string },
): Promise<PayResult> {
  const settings = await getSettings(admin);
  const q = await quote(opts.tokenId, opts.base, settings);
  if (toCents(q.total) !== toCents(opts.quotedTotal)) {
    return { status: 'failed', message: 'The total changed. Please review the amount and try again.' };
  }
  const customer = await ensureCustomer(admin, opts.personId);
  const { data: person } = await admin.from('people').select('email').eq('id', opts.personId).single();

  const { data: payment, error } = await admin
    .from('payments')
    .insert({
      lease_id: opts.leaseId,
      person_id: opts.personId,
      method: q.method,
      amount: q.base,
      fee_amount: q.fee,
      landed_account: 'operating',
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message);

  let pi: StripeIntent;
  try {
    pi = await stripeRequest<StripeIntent>(
      'payment_intents',
      {
        amount: toCents(q.total),
        currency: 'usd',
        customer,
        confirmation_token: opts.tokenId,
        confirm: true,
        payment_method_types: ['card', 'us_bank_account'],
        return_url: `${opts.siteUrl}/portal?paid=1`,
        description: paymentDescription(q.base, q.fee),
        receipt_email: person?.email ?? undefined,
        metadata: { payment_id: payment.id, lease_id: opts.leaseId, base_amount: q.base.toFixed(2), fee_amount: q.fee.toFixed(2) },
      },
      { idempotencyKey: `pi-${payment.id}` },
    );
  } catch (e) {
    return chargeError(admin, payment.id, e, null);
  }
  return settle(admin, payment.id, pi, null);
}

type StripeIntent = { id: string; status: string; client_secret: string; last_payment_error?: { message?: string } };

// A charge request that threw. Only a definite decline is marked failed. Anything else (a timeout, Stripe being
// down) may still have charged the tenant, so the payment stays pending; the webhook or the daily check settles it.
async function chargeError(admin: SupabaseClient, paymentId: string, e: unknown, autopayId: string | null): Promise<PayResult> {
  if (e instanceof StripeError && e.paymentIntent) {
    await admin
      .from('payments')
      .update({ stripe_payment_intent_id: e.paymentIntent.id, stripe_status: e.paymentIntent.status })
      .eq('id', paymentId);
  }
  if (e instanceof StripeError && e.definitelyNotCharged) {
    await markFailed(admin, paymentId, e.message, autopayId);
    return { status: 'failed', payment_id: paymentId, message: e.message };
  }
  return { status: 'checking', payment_id: paymentId };
}

// Acts on a PaymentIntent's status right after it's created. Webhooks cover anything that happens later, and
// posting is safe to repeat, so if anything here fails the payment is reported as checking rather than failed.
async function settle(admin: SupabaseClient, paymentId: string, pi: StripeIntent, autopayId: string | null): Promise<PayResult> {
  try {
    const { error } = await admin
      .from('payments')
      .update({ stripe_payment_intent_id: pi.id, stripe_status: pi.status })
      .eq('id', paymentId);
    if (error) throw new Error(error.message);
    switch (pi.status) {
      case 'succeeded':
        await postStripePayment(admin, paymentId);
        return { status: 'succeeded', payment_id: paymentId };
      case 'processing':
        return { status: 'processing', payment_id: paymentId };
      case 'requires_action':
        return { status: 'requires_action', payment_id: paymentId, client_secret: pi.client_secret };
      case 'requires_payment_method':
      case 'canceled': {
        const message = pi.last_payment_error?.message ?? 'The payment was declined.';
        await markFailed(admin, paymentId, message, autopayId);
        return { status: 'failed', payment_id: paymentId, message };
      }
      default:
        return { status: 'checking', payment_id: paymentId };
    }
  } catch {
    return { status: pi.status === 'succeeded' ? 'succeeded' : 'checking', payment_id: paymentId };
  }
}

export async function postStripePayment(admin: SupabaseClient, paymentId: string) {
  const { data: p } = await admin.from('payments').select('method, autopay_id, fee_amount').eq('id', paymentId).single();
  const description = `${p?.autopay_id ? 'Autopay' : 'Online'} payment, ${p?.method === 'ach' ? 'bank (ACH)' : 'card'}`;
  const { error } = await admin.rpc('post_payment', {
    p_payment_id: paymentId,
    p_entry_date: todayInCharlotte(),
    p_description: description,
  });
  if (error) throw new Error(error.message);
}

export async function markFailed(admin: SupabaseClient, paymentId: string, reason: string, autopayId?: string | null) {
  const { data: updated } = await admin
    .from('payments')
    .update({ status: 'failed', failure_reason: reason })
    .eq('id', paymentId)
    .eq('status', 'pending')
    .select('lease_id, amount, autopay_id')
    .maybeSingle();
  if (!updated) return;
  const auto = autopayId ?? updated.autopay_id;
  if (auto) await admin.from('autopay_enrollments').update({ last_error: reason }).eq('id', auto);
  await sendAlert(admin, {
    type: auto ? 'autopay_failed' : 'payment_failed',
    message: `${auto ? 'Autopay' : 'Online payment'} of ${money(Number(updated.amount))} failed: ${reason}`,
    lease_id: updated.lease_id,
    amount: Number(updated.amount),
    reason,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Autopay

export type AutopayStart =
  | { status: 'saved'; label: string }
  | { status: 'requires_action'; client_secret: string; setup_intent_id: string }
  | { status: 'failed'; message: string };

// Saves the tenant's card or bank account for autopay. The bank or card may ask the tenant to confirm first
// (requires_action); the enrollment is then saved when Stripe reports the setup succeeded.
export async function startAutopay(
  admin: SupabaseClient,
  opts: { personId: string; leaseId: string; tokenId: string; dayOfMonth: number; siteUrl: string },
): Promise<AutopayStart> {
  if (!Number.isInteger(opts.dayOfMonth) || opts.dayOfMonth < 1 || opts.dayOfMonth > 28) {
    return { status: 'failed', message: 'Pick a day from 1 to 28.' };
  }
  const preview = await previewToken(opts.tokenId);
  methodOf(preview);
  const customer = await ensureCustomer(admin, opts.personId);
  try {
    const si = await stripeRequest<{ id: string; status: string; client_secret: string; payment_method: string | null }>(
      'setup_intents',
      {
        customer,
        confirmation_token: opts.tokenId,
        confirm: true,
        usage: 'off_session',
        payment_method_types: ['card', 'us_bank_account'],
        return_url: `${opts.siteUrl}/portal?autopay=1`,
        metadata: {
          purpose: 'autopay',
          lease_id: opts.leaseId,
          person_id: opts.personId,
          day_of_month: String(opts.dayOfMonth),
        },
      },
      { idempotencyKey: `si-${opts.tokenId}` },
    );
    if (si.status === 'succeeded') {
      const label = await saveEnrollment(admin, si.id);
      return { status: 'saved', label };
    }
    if (si.status === 'requires_action') {
      return { status: 'requires_action', client_secret: si.client_secret, setup_intent_id: si.id };
    }
    return { status: 'failed', message: 'That card or bank account could not be saved.' };
  } catch (e) {
    return { status: 'failed', message: e instanceof StripeError ? e.message : 'That card or bank account could not be saved.' };
  }
}

// Creates the autopay enrollment from a succeeded SetupIntent. Replaces any earlier enrollment on the lease.
// Safe to call twice (the portal and the webhook both call it). A SetupIntent only ever creates one enrollment, and
// one started before the tenant last turned autopay off is ignored, so a late or retried webhook can't turn autopay
// back on.
export async function saveEnrollment(admin: SupabaseClient, setupIntentId: string): Promise<string> {
  const si = await stripeGet<{
    id: string;
    status: string;
    created: number;
    customer: string;
    payment_method: string;
    metadata: Record<string, string>;
  }>(`setup_intents/${setupIntentId}`);
  if (si.status !== 'succeeded' || si.metadata?.purpose !== 'autopay') throw new Error('Autopay setup is not complete');

  const { lease_id, person_id } = si.metadata;
  const { data: person } = await admin.from('people').select('stripe_customer_id').eq('id', person_id).single();
  if (!person || person.stripe_customer_id !== si.customer) throw new Error('Autopay setup does not match this tenant');

  const pm = await stripeGet<MethodPreview & { id: string }>(`payment_methods/${si.payment_method}`);
  const label = describeMethod(pm);

  const { data: already } = await admin.from('autopay_enrollments').select('id').eq('setup_intent_id', si.id).maybeSingle();
  if (already) return label;
  const { data: canceledAfter } = await admin
    .from('autopay_enrollments')
    .select('id')
    .eq('lease_id', lease_id)
    .gt('canceled_at', new Date(si.created * 1000).toISOString())
    .limit(1);
  if (canceledAfter && canceledAfter.length) return label;

  const { data: current } = await admin
    .from('autopay_enrollments')
    .select('id')
    .eq('lease_id', lease_id)
    .eq('active', true)
    .maybeSingle();
  if (current) {
    await admin.from('autopay_enrollments').update({ active: false, canceled_at: new Date().toISOString() }).eq('id', current.id);
  }
  const { error } = await admin.from('autopay_enrollments').insert({
    lease_id,
    person_id,
    setup_intent_id: si.id,
    stripe_payment_method_id: pm.id,
    method_type: pm.type === 'card' ? 'card' : 'us_bank_account',
    card_funding: pm.card?.funding ?? null,
    label,
    day_of_month: Math.min(28, Math.max(1, Number(si.metadata.day_of_month) || 1)),
    amount_mode: 'balance',
  });
  if (error && error.code !== '23505') throw new Error(error.message);
  return label;
}

export async function cancelAutopay(admin: SupabaseClient, leaseId: string) {
  await admin
    .from('autopay_enrollments')
    .update({ active: false, canceled_at: new Date().toISOString() })
    .eq('lease_id', leaseId)
    .eq('active', true);
}

// Charges every autopay due today. Each enrollment is claimed for the day before it's charged, so running the
// job twice can't charge anyone twice.
export async function runAutopay(admin: SupabaseClient, today = todayInCharlotte()) {
  const day = Number(today.slice(8, 10));
  const settings = await getSettings(admin);
  const pct = cardFeePercent(settings);
  const cost = cardCost(settings);
  const { data: due } = await admin
    .from('autopay_enrollments')
    .select('id, lease_id, person_id, stripe_payment_method_id, method_type, card_funding, amount_mode, fixed_amount, last_run_on')
    .eq('active', true)
    .eq('day_of_month', day);

  const results = { charged: 0, nothing_due: 0, failed: 0, skipped: 0 };
  for (const e of due ?? []) {
    const { data: claimed } = await admin
      .from('autopay_enrollments')
      .update({ last_run_on: today, last_error: null })
      .eq('id', e.id)
      .or(`last_run_on.is.null,last_run_on.lt.${today}`)
      .select('id')
      .maybeSingle();
    if (!claimed) {
      // Claimed earlier today. If that run was cut off before it recorded a payment, finish it now. Stripe's
      // idempotency key (autopay-<id>-<date>) still stops a second charge if both runs get this far.
      const { data: started } = await admin
        .from('payments')
        .select('id')
        .eq('autopay_id', e.id)
        .gte('created_at', `${today}T00:00:00-05:00`)
        .limit(1);
      if (e.last_run_on !== today || (started && started.length)) {
        results.skipped += 1;
        continue;
      }
    }

    const { data: lease } = await admin.from('leases').select('status').eq('id', e.lease_id).single();
    if (lease?.status !== 'active') {
      await cancelAutopay(admin, e.lease_id);
      results.skipped += 1;
      continue;
    }

    const base = e.amount_mode === 'fixed' ? Number(e.fixed_amount ?? 0) : await amountDue(admin, e.lease_id);
    if (base < 1) {
      results.nothing_due += 1;
      continue;
    }
    const preview: MethodPreview = { type: e.method_type, card: e.method_type === 'card' ? { funding: e.card_funding ?? undefined } : null };
    const fee = cardFee(base, preview, pct, cost);

    const { data: payment, error } = await admin
      .from('payments')
      .insert({
        lease_id: e.lease_id,
        person_id: e.person_id,
        method: e.method_type === 'card' ? 'card' : 'ach',
        amount: base,
        fee_amount: fee,
        landed_account: 'operating',
        autopay_id: e.id,
      })
      .select('id')
      .single();
    if (error) {
      const reason = `Autopay could not start: ${error.message}`;
      await admin.from('autopay_enrollments').update({ last_error: reason, last_run_on: null }).eq('id', e.id);
      await sendAlert(admin, { type: 'autopay_failed', message: reason, lease_id: e.lease_id, amount: base, reason });
      results.failed += 1;
      continue;
    }

    let r: PayResult;
    try {
      const customer = await ensureCustomer(admin, e.person_id);
      const pi = await stripeRequest<StripeIntent>(
        'payment_intents',
        {
          amount: toCents(base + fee),
          currency: 'usd',
          customer,
          payment_method: e.stripe_payment_method_id,
          payment_method_types: ['card', 'us_bank_account'],
          off_session: true,
          confirm: true,
          description: paymentDescription(base, fee, true),
          metadata: { payment_id: payment.id, lease_id: e.lease_id, autopay_id: e.id, base_amount: base.toFixed(2), fee_amount: fee.toFixed(2) },
        },
        { idempotencyKey: `autopay-${e.id}-${today}` },
      );
      r = await settle(admin, payment.id, pi, e.id);
      if (r.status === 'requires_action') {
        // Off-session charges can't wait for the tenant, so cancel it and ask them to pay in the portal.
        await stripeRequest(`payment_intents/${pi.id}/cancel`, {}).catch(() => undefined);
        await markFailed(admin, payment.id, 'Your card issuer asked you to confirm this payment. Please pay in the portal.', e.id);
        r = { status: 'failed', payment_id: payment.id, message: 'needs confirmation' };
      }
    } catch (err) {
      r = await chargeError(admin, payment.id, err, e.id);
    }
    results[r.status === 'failed' ? 'failed' : 'charged'] += 1;
  }
  return results;
}

// Payments a tenant started but never finished (a card check or bank verification they walked away from) stay
// pending at Stripe. After a day for cards, or ten days for bank accounts, cancel them so they stop counting
// against the balance due. Bank payments Stripe is processing are left alone.
export async function expireStalePayments(admin: SupabaseClient) {
  const now = Date.now();
  const { data: pending } = await admin
    .from('payments')
    .select('id, method, created_at, stripe_payment_intent_id')
    .eq('status', 'pending')
    .in('method', ['card', 'ach'])
    .lt('created_at', new Date(now - 86400000).toISOString());
  let expired = 0;
  for (const p of pending ?? []) {
    const ageDays = (now - new Date(p.created_at).getTime()) / 86400000;
    if (!p.stripe_payment_intent_id) {
      await markFailed(admin, p.id, 'The payment was never started');
      expired += 1;
      continue;
    }
    try {
      const pi = await stripeGet<{ status: string }>(`payment_intents/${p.stripe_payment_intent_id}`);
      await admin.from('payments').update({ stripe_status: pi.status }).eq('id', p.id);
      if (pi.status === 'succeeded') {
        await postStripePayment(admin, p.id); // a missed webhook
      } else if (pi.status === 'canceled') {
        await admin.from('payments').update({ status: 'failed', failure_reason: 'Canceled' }).eq('id', p.id).eq('status', 'pending');
        expired += 1;
      } else if (pi.status !== 'processing' && (p.method === 'card' || ageDays > 10)) {
        await stripeRequest(`payment_intents/${p.stripe_payment_intent_id}/cancel`, {});
        await admin.from('payments').update({ status: 'failed', failure_reason: 'Not finished by the tenant' }).eq('id', p.id).eq('status', 'pending');
        expired += 1;
      }
    } catch {
      // Tried again tomorrow.
    }
  }
  return { expired };
}
