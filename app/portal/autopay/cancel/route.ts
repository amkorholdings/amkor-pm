import { NextResponse, type NextRequest } from 'next/server';
import { getTenant } from '@/lib/tenant';
import { cancelAutopay } from '@/lib/payments';
import { createAdminClient } from '@/lib/supabase/admin';

// POST /portal/autopay/cancel (form). Turns autopay off for the tenant's lease.
export async function POST(request: NextRequest) {
  const tenant = await getTenant();
  if ('error' in tenant) return NextResponse.redirect(new URL('/login', request.url), 303);
  await cancelAutopay(createAdminClient(), tenant.lease.id);
  return NextResponse.redirect(new URL('/portal?autopay=off', request.url), 303);
}
