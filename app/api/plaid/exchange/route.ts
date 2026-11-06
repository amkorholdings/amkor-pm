import { NextResponse, type NextRequest } from 'next/server';
import { requireStaffApi } from '@/lib/staff-api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { plaid, syncAllItems } from '@/lib/plaid';

type PlaidAccount = { account_id: string; name: string; mask: string | null; type: string; subtype: string | null };

// POST /api/plaid/exchange  (staff)
// Body: { public_token, owner_id, institution_name?, deposit_account_ids?: string[] }
// Stores the bank login, creates a ledger account for each bank/card account, then runs a first sync.
export async function POST(request: NextRequest) {
  const auth = await requireStaffApi();
  if ('denied' in auth) return auth.denied;
  if (auth.profile.role !== 'manager') return NextResponse.json({ error: 'Only the manager can connect bank accounts' }, { status: 403 });
  const body = await request.json();
  if (!body.public_token || !body.owner_id) {
    return NextResponse.json({ error: 'public_token and owner_id are required' }, { status: 400 });
  }
  const admin = supabaseAdmin();
  try {
    const ex = await plaid<{ access_token: string; item_id: string }>('/item/public_token/exchange', {
      public_token: body.public_token,
    });
    const { data: item, error: itemErr } = await admin
      .from('plaid_items')
      .upsert({ plaid_item_id: ex.item_id, access_token: ex.access_token, institution_name: body.institution_name ?? null }, { onConflict: 'plaid_item_id' })
      .select('id')
      .single();
    if (itemErr) throw new Error(itemErr.message);

    const { accounts } = await plaid<{ accounts: PlaidAccount[] }>('/accounts/get', { access_token: ex.access_token });
    const depositIds = new Set<string>(body.deposit_account_ids ?? []);
    const created: string[] = [];
    for (const a of accounts) {
      const isCard = a.type === 'credit';
      const kind = isCard ? 'credit_card' : depositIds.has(a.account_id) ? 'deposit_trust' : a.subtype === 'savings' ? 'savings' : 'checking';
      const { data: existing } = await admin.from('bank_accounts').select('id').eq('plaid_account_id', a.account_id).maybeSingle();
      if (existing) continue;
      const prefix = isCard ? '21' : '10';
      const { data: used } = await admin.from('gl_accounts').select('code').like('code', `${prefix}__`);
      const taken = new Set((used ?? []).map((u) => u.code));
      let n = isCard ? 2101 : 1001;
      while (taken.has(String(n))) n++;
      const label = `${body.institution_name ?? 'Bank'} ${a.name}${a.mask ? ` x${a.mask}` : ''}`;
      const { data: gl, error: glErr } = await admin
        .from('gl_accounts')
        .insert({ code: String(n), name: label, account_type: isCard ? 'liability' : 'asset', subtype: isCard ? 'credit_card' : 'bank' })
        .select('id')
        .single();
      if (glErr) throw new Error(glErr.message);
      const { error: baErr } = await admin.from('bank_accounts').insert({
        owner_id: body.owner_id,
        gl_account_id: gl.id,
        plaid_item_id: item.id,
        plaid_account_id: a.account_id,
        name: label,
        mask: a.mask,
        kind,
        holds_security_deposits: kind === 'deposit_trust',
      });
      if (baErr) throw new Error(baErr.message);
      created.push(label);
    }
    const sync = await syncAllItems(admin);
    return NextResponse.json({ accounts: created, sync });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
