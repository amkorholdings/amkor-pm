import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSettings } from '@/lib/settings';
import { expireStalePayments, runAutopay, todayInCharlotte } from '@/lib/payments';
import { retryInbound } from '@/lib/increase-inbound';
import { reconcileRecent } from '@/lib/trust';

export const maxDuration = 300;

// Daily payments job. Vercel runs it every morning (see vercel.json) with Authorization: Bearer <CRON_SECRET>.
//   1. On the 1st, charge the month's rent to every active lease (only if "Post rent charges" is on).
//   2. Cancel online payments a tenant never finished, so they stop counting against the balance.
//   3. Charge every autopay due today.
//   4. Retry bank transfers that couldn't be placed, and finish any security deposit moves to trust.
async function run(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();
  const today = todayInCharlotte();
  const settings = await getSettings(admin);
  const out: Record<string, unknown> = { today };

  if (today.endsWith('-01') && settings.post_rent_charges === 'on') {
    const { data, error } = await admin.rpc('post_monthly_rent', { p_period: today });
    out.rent_charges = error ? `error: ${error.message}` : data;
  }
  for (const [name, step] of [
    ['stale_payments', () => expireStalePayments(admin)],
    ['autopay', () => runAutopay(admin, today)],
    ['bank_transfers', () => retryInbound(admin)],
    ['trust', () => reconcileRecent(admin)],
  ] as const) {
    try {
      out[name] = await step();
    } catch (e) {
      out[name] = `error: ${(e as Error).message}`;
    }
  }
  return NextResponse.json(out);
}

export const GET = run;
export const POST = run;
