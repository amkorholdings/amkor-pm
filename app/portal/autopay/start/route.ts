import { NextResponse, type NextRequest } from 'next/server';
import { getTenant } from '@/lib/tenant';
import { startAutopay } from '@/lib/payments';
import { createAdminClient } from '@/lib/supabase/admin';
import { siteUrlFrom } from '@/lib/site';

// POST /portal/autopay/start {token, day}. Saves the tenant's card or bank account for autopay.
export async function POST(request: NextRequest) {
  const tenant = await getTenant();
  if ('error' in tenant) return NextResponse.json({ status: 'failed', message: 'Please sign in again.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  try {
    const result = await startAutopay(createAdminClient(), {
      personId: tenant.person.id,
      leaseId: tenant.lease.id,
      tokenId: String(body.token ?? ''),
      dayOfMonth: Number(body.day),
      siteUrl: siteUrlFrom(request),
    });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ status: 'failed', message: (e as Error).message }, { status: 400 });
  }
}
