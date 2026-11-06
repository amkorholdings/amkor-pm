import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { suggestCategory, type VendorRule } from './accounting';
import { getSecrets } from './secrets';

// Minimal Plaid client over fetch. Keys are entered on Accounting → Connections (or PLAID_* env vars).
export async function plaid<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<T> {
  const s = await getSecrets();
  const clientId = s.plaid_client_id;
  const secret = s.plaid_secret;
  if (!clientId || !secret) throw new Error('Plaid keys are not set. Add them on Accounting → Connections.');
  const base = (s.plaid_env ?? 'sandbox') === 'production' ? 'https://production.plaid.com' : 'https://sandbox.plaid.com';
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, secret, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Plaid ${path}: ${json.error_message ?? res.statusText}`);
  return json as T;
}

export async function createLinkToken(userId: string) {
  const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://amkor-pm.vercel.app';
  return plaid<{ link_token: string }>('/link/token/create', {
    user: { client_user_id: userId },
    client_name: 'Amkor Holdings',
    products: ['transactions'],
    country_codes: ['US'],
    language: 'en',
    transactions: { days_requested: 730 },
    ...(site ? { webhook: `${site}/api/plaid/webhook` } : {}),
  });
}

// Pulls new, changed, and removed transactions for every linked item since the last cursor,
// stores them, and attaches a categorization suggestion. Nothing posts to the books here;
// posting happens when a person or the bookkeeping agent approves the suggestion.
export async function syncAllItems(admin: SupabaseClient) {
  const { data: items, error } = await admin.from('plaid_items').select('id, access_token, sync_cursor').eq('status', 'active');
  if (error) throw new Error(error.message);

  const { data: accounts } = await admin.from('bank_accounts').select('id, plaid_account_id');
  const byPlaid = new Map((accounts ?? []).map((a) => [a.plaid_account_id as string, a.id as string]));

  const { data: vendorRows } = await admin.from('vendors').select('id, name, match_patterns, default_gl_account_id');
  const vendors = (vendorRows ?? []) as VendorRule[];
  const { data: codes } = await admin.from('gl_accounts').select('id, code');
  const codeToId = new Map((codes ?? []).map((c) => [c.code as string, c.id as string]));

  let added = 0;
  let removed = 0;
  for (const item of items ?? []) {
    let cursor: string | null = item.sync_cursor;
    for (;;) {
      type Tx = {
        transaction_id: string; account_id: string; date: string; amount: number; name: string;
        merchant_name: string | null; pending: boolean; personal_finance_category?: { primary?: string };
      };
      const page = await plaid<{ added: Tx[]; modified: Tx[]; removed: { transaction_id: string }[]; next_cursor: string; has_more: boolean }>(
        '/transactions/sync',
        { access_token: item.access_token, ...(cursor ? { cursor } : {}), count: 500 },
      );
      const rows = [...page.added, ...page.modified]
        .filter((t) => byPlaid.has(t.account_id))
        .map((t) => {
          // Plaid: positive amount = money out. We store positive = money in.
          const amount = -t.amount;
          const s = suggestCategory(`${t.merchant_name ?? ''} ${t.name}`, amount, vendors);
          return {
            bank_account_id: byPlaid.get(t.account_id),
            plaid_transaction_id: t.transaction_id,
            posted_date: t.date,
            amount,
            description: t.name,
            merchant_name: t.merchant_name,
            plaid_category: t.personal_finance_category?.primary ?? null,
            pending: t.pending,
            status: s.status,
            suggested_gl_account_id: s.gl_account_id ?? (s.account_code ? codeToId.get(s.account_code) : null) ?? null,
            suggested_vendor_id: s.vendor_id ?? null,
            suggestion_reason: s.reason,
          };
        });
      if (rows.length) {
        // Never overwrite a transaction that has already been posted to the books.
        const { data: posted } = await admin
          .from('bank_transactions')
          .select('plaid_transaction_id')
          .in('plaid_transaction_id', rows.map((r) => r.plaid_transaction_id))
          .not('journal_entry_id', 'is', null);
        const skip = new Set((posted ?? []).map((p) => p.plaid_transaction_id));
        const fresh = rows.filter((r) => !skip.has(r.plaid_transaction_id));
        if (fresh.length) {
          const { error: upErr } = await admin.from('bank_transactions').upsert(fresh, { onConflict: 'plaid_transaction_id' });
          if (upErr) throw new Error(upErr.message);
          added += fresh.length;
        }
      }
      if (page.removed.length) {
        await admin
          .from('bank_transactions')
          .update({ status: 'excluded', suggestion_reason: 'Removed by bank' })
          .in('plaid_transaction_id', page.removed.map((r) => r.transaction_id))
          .is('journal_entry_id', null);
        removed += page.removed.length;
      }
      cursor = page.next_cursor;
      if (!page.has_more) break;
    }
    await admin.from('plaid_items').update({ sync_cursor: cursor, last_synced_at: new Date().toISOString() }).eq('id', item.id);
  }
  return { items: (items ?? []).length, added, removed };
}
