import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyStripeEvent } from '@/lib/stripe';
import { getSettings } from '@/lib/settings';
import { handleStripeEvent } from '@/lib/stripe-webhook';

// POST /api/stripe/webhook. Registered by "Connect Stripe" on the Settings page.
export async function POST(request: NextRequest) {
  const admin = createAdminClient();
  let event;
  try {
    const { stripe_webhook_secret } = await getSettings(admin);
    event = verifyStripeEvent(await request.text(), request.headers.get('stripe-signature'), stripe_webhook_secret);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  try {
    await handleStripeEvent(admin, event);
  } catch (e) {
    // A 500 makes Stripe retry. Every handler is safe to run twice.
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
