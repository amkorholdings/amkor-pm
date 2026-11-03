import type { SupabaseClient } from '@supabase/supabase-js';
import { increaseList, increaseRequest, type IncreaseEvent } from './increase';
import { getSettings, type Settings } from './settings';
import { todayInCharlotte } from './payments';
import { reconcileTrust } from './trust';
import { sendAlert } from './alerts';
import { money } from './fees';

// Money sent to a unit's Increase account number (Western Union direct to bank, online banking, wire) posts to
// the unit's active lease by itself. The account number tells us the unit, so no memo is needed.

export const INCREASE_EVENT_CATEGORIES = [
  'inbound_ach_transfer.created',
  'inbound_ach_transfer.updated',
  'inbound_real_time_payments_transfer.created',
  'inbound_real_time_payments_transfer.updated',
  'inbound_wire_transfer.created',
  'inbound_wire_transfer.updated',
];

const SOURCES: Record<string, { path: string; method: 'bank_transfer' | 'wire'; label: string }> = {
  inbound_ach_transfer: { path: '/inbound_ach_transfers', method: 'bank_transfer', label: 'Bank transfer' },
  inbound_real_time_payments_transfer: { path: '/inbound_real_time_payments_transfers', method: 'bank_transfer', label: 'Instant bank transfer' },
  inbound_wire_transfer: { path: '/inbound_wire_transfers', method: 'wire', label: 'Wire' },
};

export type Inbound = {
  id: string;
  type: string;
  account_id: string | null;
  account_number_id: string | null;
  amount: number; // dollars
  credit: boolean;
  state: 'pending' | 'settled' | 'failed';
  sender: string;
  description: string;
};

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// Turns any of the three Increase objects into one shape.
export function normalize(type: string, o: Obj): Inbound {
  const status = String(o.status);
  let state: Inbound['state'] = 'pending';
  let credit = true;
  let sender = '';
  let memo: string | null = null;
  if (type === 'inbound_ach_transfer') {
    credit = o.direction === 'credit';
    state = status === 'accepted' ? 'settled' : status === 'declined' || status === 'returned' ? 'failed' : 'pending';
    sender = str(o.originator_company_name) ?? '';
    memo = [str(o.originator_company_entry_description), str((o.addenda as { freeform?: { entries?: { payment_related_information?: string }[] } } | null)?.freeform?.entries?.[0]?.payment_related_information)]
      .filter(Boolean)
      .join(' · ');
  } else if (type === 'inbound_real_time_payments_transfer') {
    state = status === 'confirmed' ? 'settled' : status === 'declined' || status === 'timed_out' ? 'failed' : 'pending';
    sender = str(o.debtor_name) ?? '';
    memo = str(o.unstructured_remittance_information);
  } else if (type === 'inbound_wire_transfer') {
    state = status === 'accepted' ? 'settled' : status === 'declined' || status === 'reversed' ? 'failed' : 'pending';
    sender = str(o.debtor_name) ?? '';
    memo = str(o.unstructured_remittance_information) ?? str(o.description);
  }
  return {
    id: String(o.id),
    type,
    account_id: str(o.account_id),
    account_number_id: str(o.account_number_id),
    amount: Number(o.amount) / 100,
    credit,
    state,
    sender,
    description: [sender, memo].filter(Boolean).join(' · ').slice(0, 300),
  };
}

// Stripe payouts and other business transfers land in Operating too. They aren't tenant payments.
const NOT_TENANT = /stripe|increase|transfer from|payout/i;

async function upsertRow(admin: SupabaseClient, t: Inbound, status: string, extra: { payment_id?: string | null; error?: string | null } = {}) {
  await admin.from('increase_inbound').upsert(
    {
      increase_object_id: t.id,
      object_type: t.type,
      account_id: t.account_id,
      account_number_id: t.account_number_id,
      amount: t.credit ? t.amount : -t.amount,
      description: t.description,
      status,
      payment_id: extra.payment_id ?? null,
      error: extra.error ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'increase_object_id' },
  );
}

async function postInbound(admin: SupabaseClient, t: Inbound, paymentId: string, unitKind: string, settings: Settings) {
  const source = SOURCES[t.type];
  const what = unitKind === 'deposit' ? 'to security deposit account' : 'to rent account';
  const { error } = await admin.rpc('post_payment', {
    p_payment_id: paymentId,
    p_entry_date: todayInCharlotte(),
    p_description: [`${source.label} ${what}`, t.sender && `from ${t.sender}`].filter(Boolean).join(' '),
  });
  if (error) throw new Error(error.message);
  await upsertRow(admin, t, 'posted', { payment_id: paymentId });

  // Money sent to the deposit number when no deposit is owed is rent, and is moved back to Operating.
  const { data: p } = await admin.from('payments').select('lease_id, amount, deposit_portion, landed_account').eq('id', paymentId).single();
  if (p && p.landed_account === 'trust' && Number(p.deposit_portion) < Number(p.amount)) {
    await sendAlert(admin, {
      type: 'deposit_excess',
      message: `${money(Number(p.amount))} was sent to the deposit account but only ${money(Number(p.deposit_portion))} of deposit was owed. The rest is being moved to Operating. If this tenant's deposit was not already collected, fix it on the lease page.`,
      lease_id: p.lease_id,
      amount: Number(p.amount),
    });
  }
  await reconcileTrust(admin, paymentId, settings).catch(() => undefined); // the daily job retries
}

// Records one incoming transfer and posts it (or takes it back off the ledger) as needed. Safe to run twice and
// safe to run for two events of the same transfer at once.
export async function processInbound(admin: SupabaseClient, t: Inbound, settings: Settings): Promise<string> {
  const { data: existing } = await admin
    .from('payments')
    .select('id, lease_id, amount, status, deposit_account_id')
    .eq('increase_object_id', t.id)
    .maybeSingle();

  if (existing) {
    if (t.state === 'failed') {
      if (existing.status === 'succeeded') {
        const { error } = await admin.rpc('return_payment', {
          p_payment_id: existing.id,
          p_entry_date: todayInCharlotte(),
          p_description: 'Bank transfer returned',
        });
        if (error) throw new Error(error.message);
        await reconcileTrust(admin, existing.id, settings).catch(() => undefined);
        await sendAlert(admin, { type: 'payment_returned', message: `Bank transfer of ${money(t.amount)} was returned`, lease_id: existing.lease_id, amount: t.amount });
      } else if (existing.status === 'pending') {
        await admin.from('payments').update({ status: 'failed', failure_reason: 'Returned by the bank' }).eq('id', existing.id).eq('status', 'pending');
      }
      await upsertRow(admin, t, 'returned', { payment_id: existing.id });
      return 'returned';
    }
    // A payment row with no ledger entry yet: an earlier run stopped part way. Finish it.
    if (existing.status === 'pending' && t.state === 'settled') {
      const { data: acct } = await admin.from('deposit_accounts').select('kind').eq('id', existing.deposit_account_id).maybeSingle();
      await postInbound(admin, t, existing.id, acct?.kind ?? 'rent', settings);
      return 'posted';
    }
    const status = existing.status === 'succeeded' ? 'posted' : existing.status === 'pending' ? 'pending' : 'returned';
    await upsertRow(admin, t, status, { payment_id: existing.id });
    return status;
  }

  if (t.state === 'failed') {
    await upsertRow(admin, t, 'returned');
    return 'returned';
  }
  if (!t.credit) {
    await upsertRow(admin, t, 'payout', { error: 'Money out; not a tenant payment' });
    return 'payout';
  }

  const { data: unitAccount } = t.account_number_id
    ? await admin
        .from('deposit_accounts')
        .select('id, unit_id, kind')
        .eq('increase_account_number_id', t.account_number_id)
        .eq('active', true)
        .maybeSingle()
    : { data: null };
  if (!unitAccount) {
    const kind = NOT_TENANT.test(t.sender) ? 'payout' : 'unlinked';
    await upsertRow(admin, t, kind, { error: kind === 'unlinked' ? 'This account number is not linked to a unit' : null });
    return kind;
  }
  if (t.state === 'pending') {
    await upsertRow(admin, t, 'pending');
    return 'pending';
  }

  const { data: leases } = await admin.from('leases').select('id').eq('unit_id', unitAccount.unit_id).eq('status', 'active');
  if (!leases || leases.length !== 1) {
    const error = leases?.length ? 'The unit has more than one active lease' : 'The unit has no active lease';
    // Alert once, not on every daily retry.
    const { data: seen } = await admin.from('increase_inbound').select('error').eq('increase_object_id', t.id).maybeSingle();
    await upsertRow(admin, t, 'unlinked', { error });
    if (seen?.error !== error) {
      await sendAlert(admin, { type: 'unlinked_deposit', message: `${money(t.amount)} arrived for a unit that ${error.toLowerCase().replace('the unit ', '')}` });
    }
    return 'unlinked';
  }

  const landed = t.account_id && t.account_id === settings.increase_trust_account_id ? 'trust' : 'operating';
  const { data: payment, error: insertError } = await admin
    .from('payments')
    .insert({
      lease_id: leases[0].id,
      method: SOURCES[t.type].method,
      amount: t.amount,
      landed_account: landed,
      increase_object_id: t.id,
      deposit_account_id: unitAccount.id,
      deposit_reference: t.description || null,
      deposit_location: 'Increase',
      received_date: todayInCharlotte(),
    })
    .select('id')
    .single();
  if (insertError) {
    if (insertError.code === '23505') return processInbound(admin, t, settings); // another delivery got there first
    throw new Error(insertError.message);
  }
  await postInbound(admin, t, payment.id, unitAccount.kind, settings);
  return 'posted';
}

export async function fetchInbound(type: string, id: string, settings: Settings): Promise<Inbound | null> {
  const source = SOURCES[type];
  if (!source) return null;
  const o = await increaseRequest<Obj>('GET', `${source.path}/${id}`, null, { settings });
  return normalize(type, o);
}

export async function handleIncreaseEvent(admin: SupabaseClient, event: IncreaseEvent) {
  const settings = await getSettings(admin);
  const t = await fetchInbound(event.associated_object_type, event.associated_object_id, settings);
  if (!t) return 'ignored';
  return processInbound(admin, t, settings);
}

// Tries again on transfers that couldn't be placed (account number not linked yet, no active lease) or are still
// settling. Run by the daily job and after linking account numbers.
export async function retryInbound(admin: SupabaseClient) {
  const settings = await getSettings(admin);
  const { data: rows } = await admin
    .from('increase_inbound')
    .select('increase_object_id, object_type')
    .in('status', ['unlinked', 'pending', 'error'])
    .limit(500);
  const counts: Record<string, number> = {};
  for (const r of rows ?? []) {
    try {
      const t = await fetchInbound(r.object_type, r.increase_object_id, settings);
      if (!t) continue;
      const outcome = await processInbound(admin, t, settings);
      counts[outcome] = (counts[outcome] ?? 0) + 1;
    } catch (e) {
      counts.error = (counts.error ?? 0) + 1;
      await admin
        .from('increase_inbound')
        .update({ status: 'error', error: (e as Error).message, updated_at: new Date().toISOString() })
        .eq('increase_object_id', r.increase_object_id);
    }
  }
  return counts;
}

// Catches transfers whose webhook never arrived (for example while Connect Increase was swapping secrets): every
// incoming transfer from the last week is processed again. Already-posted ones are left as they are.
export async function syncRecentInbound(admin: SupabaseClient, days = 7) {
  const settings = await getSettings(admin);
  if (!settings.increase_api_key) return { skipped: 'Increase not connected' };
  const after = new Date(Date.now() - days * 86400000).toISOString();
  const counts: Record<string, number> = {};
  for (const [type, source] of Object.entries(SOURCES)) {
    const items = await increaseList<Obj>(source.path, { 'created_at.after': after }, settings);
    for (const o of items) {
      try {
        const outcome = await processInbound(admin, normalize(type, o), settings);
        counts[outcome] = (counts[outcome] ?? 0) + 1;
      } catch {
        counts.error = (counts.error ?? 0) + 1;
      }
    }
  }
  return counts;
}
