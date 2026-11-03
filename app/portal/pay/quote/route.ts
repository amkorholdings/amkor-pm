import { NextResponse, type NextRequest } from 'next/server';
import { getTenant } from '@/lib/tenant';
import { quote } from '@/lib/payments';
import { parseAmount } from '@/lib/fees';

// POST /portal/pay/quote {token, amount}. Shows the tenant the fee for the card or bank they entered,
// before they confirm.
export async function POST(request: NextRequest) {
  const tenant = await getTenant();
  if ('error' in tenant) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const base = parseAmount(body.amount);
  if (base === null) return NextResponse.json({ error: 'Enter an amount between $1 and $50,000.' }, { status: 400 });
  try {
    return NextResponse.json(await quote(String(body.token ?? ''), base));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
