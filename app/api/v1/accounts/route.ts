import { NextResponse, type NextRequest } from 'next/server';
import { authAgent, isResponse } from '@/lib/api';
import { supabaseAdmin } from '@/lib/supabase/admin';

// GET  /api/v1/accounts                 chart of accounts (Brook reads this before categorizing)
// POST /api/v1/accounts                 Brook creates a new category when none fits
//   { name, account_type: "expense"|"income"|..., schedule_e_line?: "5".."19", is_1099_reportable?, code? }
export async function GET(request: NextRequest) {
  const agent = await authAgent(request, 'read');
  if (isResponse(agent)) return agent;
  const { data, error } = await supabaseAdmin()
    .from('gl_accounts')
    .select('id, code, name, account_type, subtype, schedule_e_line, is_1099_reportable, is_active')
    .order('code');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ accounts: data });
}

export async function POST(request: NextRequest) {
  const agent = await authAgent(request, 'write');
  if (isResponse(agent)) return agent;
  const b = await request.json().catch(() => null);
  if (!b?.name || !b?.account_type) return NextResponse.json({ error: 'name and account_type are required' }, { status: 400 });
  const db = supabaseAdmin();
  let code = b.code as string | undefined;
  if (!code) {
    const base: Record<string, number> = { asset: 1600, liability: 2400, equity: 3400, income: 4500, expense: 5500 };
    const { data: used } = await db.from('gl_accounts').select('code');
    const taken = new Set((used ?? []).map((u) => u.code));
    let n = base[b.account_type] ?? 5500;
    while (taken.has(String(n))) n++;
    code = String(n);
  }
  const { data, error } = await db
    .from('gl_accounts')
    .insert({
      code,
      name: b.name,
      account_type: b.account_type,
      schedule_e_line: b.schedule_e_line ?? (b.account_type === 'expense' ? '19' : b.account_type === 'income' ? '3' : null),
      is_1099_reportable: !!b.is_1099_reportable,
    })
    .select('id, code, name')
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ account: data }, { status: 201 });
}
