import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSettings } from '@/lib/settings';
import { expireStalePayments, runAutopay, todayInCharlotte } from '@/lib/payments';
import { retryInbound, syncRecentInbound } from '@/lib/increase-inbound';
import { reconcileRecent } from '@/lib/trust';
import { matchRecentPayouts } from '@/lib/stripe-webhook';

export const maxDuration = 60;

// Daily payments jobs. Vercel runs them every morning (see vercel.json) with Authorization: Bearer <CRON_SECRET>.
// ?part=billing (11:00 UTC):
//   1. On the 1st, charge the month's rent to every active lease (only if "Post rent charges" is on).
//   2. Cancel online payments a tenant never finished, so they stop counting against the balance.
//   3. Charge every autopay due today.
// ?part=billing again at 11:30 UTC finishes any autopay a cut-off run didn't reach (each one is claimed for the
// day, so nobody is charged twice).
// ?part=bank (12:00 UTC): catch up on bank transfers and Stripe payouts, and finish security deposit moves.
async function run(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();
  const today = todayInCharlotte();
  const part = request.nextUrl.searchParams.get('part') ?? 'billing';
  const out: Record<string, unknown> = { today, part };

  const steps: [string, () => Promise<unknown>][] = [];
  if (part === 'billing') {
    const settings = await getSettings(admin);
    if (today.endsWith('-01') && settings.post_rent_charges === 'on') {
      steps.push(['rent_charges', async () => {
        const { data, error } = await admin.rpc('post_monthly_rent', { p_period: today });
        if (error) throw new Error(error.message);
        return data;
      }]);
    }
    steps.push(['stale_payments', () => expireStalePayments(admin)], ['autopay', () => runAutopay(admin, today)]);
  } else if (part === 'bank') {
    steps.push(
      ['bank_transfers', () => syncRecentInbound(admin)],
      ['bank_transfer_retries', () => retryInbound(admin)],
      ['payouts', () => matchRecentPayouts(admin)],
      ['trust', () => reconcileRecent(admin)],
    );
  }
  for (const [name, step] of steps) {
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
