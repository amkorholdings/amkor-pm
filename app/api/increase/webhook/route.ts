import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyIncreaseEvent } from '@/lib/increase';
import { getSettings } from '@/lib/settings';
import { handleIncreaseEvent } from '@/lib/increase-inbound';

// POST /api/increase/webhook. Registered by "Connect Increase" on the Settings page.
export async function POST(request: NextRequest) {
  const admin = createAdminClient();
  let event;
  try {
    const { increase_webhook_secret } = await getSettings(admin);
    event = verifyIncreaseEvent(
      await request.text(),
      {
        id: request.headers.get('webhook-id'),
        timestamp: request.headers.get('webhook-timestamp'),
        signature: request.headers.get('webhook-signature'),
      },
      increase_webhook_secret,
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  try {
    const outcome = await handleIncreaseEvent(admin, event);
    return NextResponse.json({ received: true, outcome });
  } catch (e) {
    // Increase retries anything but a 2xx. Every step is safe to run twice.
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
