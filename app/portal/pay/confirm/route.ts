import { NextResponse, type NextRequest } from 'next/server';
import { getTenant } from '@/lib/tenant';
import { payNow } from '@/lib/payments';
import { parseAmount } from '@/lib/fees';
import { createAdminClient } from '@/lib/supabase/admin';
import { siteUrlFrom } from '@/lib/site';

// POST /portal/pay/confirm {token, amount, total}. Charges the tenant. total is the amount they were shown;
// if the server's own total differs, nothing is charged.
export async function POST(request: NextRequest) {
  const tenant = await getTenant();
  if ('error' in tenant) return NextResponse.json({ status: 'failed', message: 'Please sign in again.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const base = parseAmount(body.amount);
  const total = Number(body.total);
  if (base === null || !Number.isFinite(total)) {
    return NextResponse.json({ status: 'failed', message: 'Enter an amount between $1 and $50,000.' }, { status: 400 });
  }
  try {
    const result = await payNow(createAdminClient(), {
      personId: tenant.person.id,
      leaseId: tenant.lease.id,
      base,
      tokenId: String(body.token ?? ''),
      quotedTotal: total,
      siteUrl: siteUrlFrom(request),
    });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ status: 'failed', message: (e as Error).message }, { status: 400 });
  }
}
