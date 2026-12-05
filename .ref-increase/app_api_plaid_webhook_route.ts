import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { syncAllItems } from '@/lib/plaid';

// Plaid calls this when new transactions are ready. We only use it as a "go sync now" signal;
// the payload itself is not trusted for data.
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  if (body.webhook_type === 'TRANSACTIONS' && body.webhook_code === 'SYNC_UPDATES_AVAILABLE') {
    await syncAllItems(supabaseAdmin()).catch(() => null);
  }
  return NextResponse.json({ ok: true });
}
