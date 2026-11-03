import type { SupabaseClient } from '@supabase/supabase-js';
import { increaseRequest } from './increase';
import { getSettings, type Settings } from './settings';
import { toCents } from './fees';

// Keeps each payment's security deposit part in the Deposit Trust account.
//
// For one payment:  should be in trust = its deposit part (0 once it's returned)
//                   is in trust        = the payment itself if it landed in trust, plus every completed transfer
// The difference is moved with an Increase account transfer (free and instant). Safe to run any number of times:
// each transfer row has its own idempotency key, and resending a row reuses that key, so Increase returns the
// original transfer instead of moving the money again.

const STRIPE_METHODS = ['card', 'ach'];
const INCREASE_METHODS = ['bank_transfer', 'wire', 'check'];
const STALE_MS = 10 * 60 * 1000;

export type TrustResult = 'moved' | 'balanced' | 'waiting' | 'skipped' | 'failed';

type TransferRow = { id: string; amount: number; status: string; idempotency_key: string; created_at: string };

async function send(admin: SupabaseClient, paymentId: string, row: TransferRow, s: Settings): Promise<boolean> {
  const operating = s.increase_operating_account_id;
  const trust = s.increase_trust_account_id;
  if (!operating || !trust) throw new Error('Set the Operating and Deposit Trust accounts on the Settings page');
  const cents = toCents(Number(row.amount));
  const toTrust = cents > 0;
  try {
    const transfer = await increaseRequest<{ id: string; status: string }>(
      'POST',
      '/account_transfers',
      {
        account_id: toTrust ? operating : trust,
        destination_account_id: toTrust ? trust : operating,
        amount: Math.abs(cents),
        description: toTrust
          ? `Security deposit to trust, payment ${paymentId}`
          : `Security deposit back to operating (returned or overpaid), payment ${paymentId}`,
      },
      { idempotencyKey: row.idempotency_key, settings: s },
    );
    await admin
      .from('trust_transfers')
      .update({ status: transfer.status === 'complete' ? 'complete' : 'pending', increase_transfer_id: transfer.id, error: null })
      .eq('id', row.id);
    return transfer.status === 'complete';
  } catch (e) {
    await admin.from('trust_transfers').update({ status: 'failed', error: (e as Error).message }).eq('id', row.id);
    return false;
  }
}

export async function reconcileTrust(admin: SupabaseClient, paymentId: string, settings?: Settings): Promise<TrustResult> {
  const { data: p, error } = await admin
    .from('payments')
    .select('id, amount, status, method, deposit_portion, landed_account, stripe_payout_id')
    .eq('id', paymentId)
    .single();
  if (error) throw new Error(error.message);

  // Truliant-era deposits (cash, money order, branch) aren't on Increase.
  if (![...STRIPE_METHODS, ...INCREASE_METHODS].includes(p.method)) return 'skipped';
  if (p.status === 'pending' || p.status === 'failed') return 'skipped';
  // Stripe money reaches Operating only when Stripe pays it out.
  if (STRIPE_METHODS.includes(p.method) && !p.stripe_payout_id) return 'waiting';

  const s = settings ?? (await getSettings(admin));
  const load = async () =>
    ((await admin.from('trust_transfers').select('id, amount, status, idempotency_key, created_at').eq('payment_id', p.id))
      .data ?? []) as TransferRow[];

  // Finish any earlier transfer that didn't complete before working out a new one. A recent pending row may
  // still be in flight in another run, so leave it.
  let transfers = await load();
  for (const t of transfers) {
    const stale = Date.now() - new Date(t.created_at).getTime() > STALE_MS;
    if (t.status === 'failed' || (t.status === 'pending' && stale)) {
      if (!(await send(admin, p.id, t, s))) return 'failed';
    } else if (t.status === 'pending') {
      return 'waiting';
    }
  }
  transfers = await load();

  const target = p.status === 'succeeded' ? Number(p.deposit_portion) : 0;
  const landed = p.landed_account === 'trust' && p.status === 'succeeded' ? Number(p.amount) : 0;
  const moved = transfers.filter((t) => t.status === 'complete').reduce((sum, t) => sum + Number(t.amount), 0);
  const deltaCents = toCents(target) - toCents(landed + moved);
  if (deltaCents === 0) return 'balanced';

  const { data: row, error: insertError } = await admin
    .from('trust_transfers')
    .insert({
      payment_id: p.id,
      amount: deltaCents / 100,
      idempotency_key: `trust-${p.id}-${transfers.length + 1}`,
    })
    .select('id, amount, status, idempotency_key, created_at')
    .single();
  if (insertError) {
    if (insertError.code === '23505') return 'waiting'; // another run just added the same transfer
    throw new Error(insertError.message);
  }
  return (await send(admin, p.id, row as TransferRow, s)) ? 'moved' : 'failed';
}

// Runs reconcileTrust for every recent payment that has, or had, money owed to trust. Used by the daily job to
// retry anything that failed or was waiting on a payout.
export async function reconcileRecent(admin: SupabaseClient, days = 120) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data: payments } = await admin
    .from('payments')
    .select('id')
    .gte('created_at', since)
    .in('method', [...STRIPE_METHODS, ...INCREASE_METHODS])
    .in('status', ['succeeded', 'returned'])
    .or('deposit_portion.gt.0,landed_account.eq.trust');
  const settings = await getSettings(admin);
  const counts: Record<TrustResult, number> = { moved: 0, balanced: 0, waiting: 0, skipped: 0, failed: 0 };
  for (const p of payments ?? []) {
    try {
      counts[await reconcileTrust(admin, p.id, settings)] += 1;
    } catch {
      counts.failed += 1;
    }
  }
  return counts;
}
