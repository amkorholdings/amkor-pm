import { NextResponse, type NextRequest } from 'next/server';
import { getTenant } from '@/lib/tenant';
import { saveEnrollment } from '@/lib/payments';
import { createAdminClient } from '@/lib/supabase/admin';
import { stripeGet } from '@/lib/stripe';

// POST /portal/autopay/finish {setup_intent_id}. Called after the tenant confirmed with their bank or card
// issuer. The webhook does the same thing, so this just makes the portal update right away.
export async function POST(request: NextRequest) {
  const tenant = await getTenant();
  if ('error' in tenant) return NextResponse.json({ status: 'failed', message: 'Please sign in again.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const id = String(body.setup_intent_id ?? '');
  if (!/^seti_[A-Za-z0-9]+$/.test(id)) return NextResponse.json({ status: 'failed', message: 'Unknown setup' }, { status: 400 });
  try {
    const si = await stripeGet<{ status: string; metadata: Record<string, string> }>(`setup_intents/${id}`);
    if (si.metadata?.lease_id !== tenant.lease.id || si.metadata?.person_id !== tenant.person.id) {
      return NextResponse.json({ status: 'failed', message: 'Unknown setup' }, { status: 403 });
    }
    if (si.status !== 'succeeded') {
      return NextResponse.json({ status: 'pending', message: 'Your bank account will be ready once it is verified.' });
    }
    const label = await saveEnrollment(createAdminClient(), id);
    return NextResponse.json({ status: 'saved', label });
  } catch (e) {
    return NextResponse.json({ status: 'failed', message: (e as Error).message }, { status: 400 });
  }
}
