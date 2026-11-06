import { NextResponse, type NextRequest } from 'next/server';
import { authAgent, isResponse } from '@/lib/api';
import { supabaseAdmin } from '@/lib/supabase/admin';

// Brook reads receipts labeled $accounting (and $accounting/oregon) in Gmail (Home Depot, Lowe's, Amazon, utilities...) and
// files them here. Matching to a bank/card transaction happens in the review queue.
//
// POST /api/v1/receipts
//   { email_message_id, from_address, subject, vendor_name, receipt_date, total, tax?,
//     property_id?, gl_account_id?, notes?, file_base64?, file_name?, content_type? }
//   Re-sending the same email_message_id is a no-op.
// GET  /api/v1/receipts?status=unmatched
export async function POST(request: NextRequest) {
  const agent = await authAgent(request, 'write');
  if (isResponse(agent)) return agent;
  const b = await request.json().catch(() => null);
  if (!b) return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  const db = supabaseAdmin();

  if (b.email_message_id) {
    const { data: dup } = await db.from('receipts').select('id').eq('email_message_id', b.email_message_id).maybeSingle();
    if (dup) return NextResponse.json({ receipt_id: dup.id, duplicate: true });
  }

  let file_path: string | null = null;
  if (b.file_base64) {
    const year = String(b.receipt_date ?? new Date().toISOString()).slice(0, 4);
    file_path = `${year}/${crypto.randomUUID()}-${String(b.file_name ?? 'receipt.pdf').replace(/[^\w.-]/g, '_')}`;
    const { error: upErr } = await db.storage
      .from('receipts')
      .upload(file_path, Buffer.from(b.file_base64, 'base64'), { contentType: b.content_type ?? 'application/pdf' });
    if (upErr) return NextResponse.json({ error: `upload: ${upErr.message}` }, { status: 500 });
  }

  const { data, error } = await db
    .from('receipts')
    .insert({
      source: b.source ?? 'email',
      sender: b.from_address ?? null,
      unit_id: b.unit_id ?? null,
      email_message_id: b.email_message_id ?? null,
      from_address: b.from_address ?? null,
      subject: b.subject ?? null,
      vendor_name: b.vendor_name ?? null,
      receipt_date: b.receipt_date ?? null,
      total: b.total ?? null,
      tax: b.tax ?? null,
      property_id: b.property_id ?? null,
      gl_account_id: b.gl_account_id ?? null,
      notes: b.notes ?? null,
      file_path,
    })
    .select('id')
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ receipt_id: data.id }, { status: 201 });
}

export async function GET(request: NextRequest) {
  const agent = await authAgent(request, 'read');
  if (isResponse(agent)) return agent;
  const status = request.nextUrl.searchParams.get('status') ?? 'unmatched';
  const { data, error } = await supabaseAdmin()
    .from('receipts')
    .select('id, source, sender, vendor_name, receipt_date, total, subject, notes, status, property_id, unit_id, file_path')
    .eq('status', status)
    .order('receipt_date', { ascending: false })
    .limit(500);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ receipts: data });
}
