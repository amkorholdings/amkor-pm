import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { postJournalEntry } from './accounting';

export type PostBankTxInput = {
  bank_transaction_id: string;
  account_code?: string;   // category, e.g. "5090" Repairs; or another bank's code for a transfer
  gl_account_id?: string;
  property_id?: string | null;
  unit_id?: string | null;
  lease_id?: string | null;
  vendor_id?: string | null;
  receipt_id?: string | null;
  memo?: string | null;
  posted_by: string;
};

// Turns one bank/card transaction into a balanced journal entry:
//   money out: debit category, credit bank (or credit the card liability)
//   money in:  debit bank, credit category
export async function postBankTransaction(db: SupabaseClient, input: PostBankTxInput) {
  const { data: tx, error } = await db
    .from('bank_transactions')
    .select('id, posted_date, amount, description, merchant_name, journal_entry_id, suggested_gl_account_id, suggested_vendor_id, bank_accounts(owner_id, gl_account_id)')
    .eq('id', input.bank_transaction_id)
    .single();
  if (error) throw new Error(error.message);
  if (tx.journal_entry_id) return tx.journal_entry_id as string;

  const bank = tx.bank_accounts as unknown as { owner_id: string; gl_account_id: string };
  const category = input.gl_account_id || input.account_code
    ? { gl_account_id: input.gl_account_id, account_code: input.account_code }
    : tx.suggested_gl_account_id
      ? { gl_account_id: tx.suggested_gl_account_id as string }
      : null;
  if (!category) throw new Error('Choose a category account before posting');

  const amt = Math.abs(Number(tx.amount));
  const moneyIn = Number(tx.amount) > 0;
  const vendor_id = input.vendor_id ?? (tx.suggested_vendor_id as string | null) ?? null;
  const tags = { property_id: input.property_id ?? null, unit_id: input.unit_id ?? null, lease_id: input.lease_id ?? null, vendor_id };
  const memo = input.memo ?? (tx.merchant_name || tx.description);

  const entryId = await postJournalEntry(db, {
    owner_id: bank.owner_id,
    entry_date: tx.posted_date as string,
    memo,
    source: 'bank_feed',
    source_ref: tx.id as string,
    created_by: input.posted_by,
    lines: moneyIn
      ? [
          { gl_account_id: bank.gl_account_id, debit: amt, vendor_id },
          { ...category, credit: amt, ...tags },
        ]
      : [
          { ...category, debit: amt, ...tags },
          { gl_account_id: bank.gl_account_id, credit: amt, vendor_id },
        ],
  });

  await db.from('bank_transactions').update({ status: 'posted', journal_entry_id: entryId }).eq('id', tx.id);
  if (input.receipt_id) {
    await db
      .from('receipts')
      .update({ status: 'posted', bank_transaction_id: tx.id, property_id: input.property_id ?? null })
      .eq('id', input.receipt_id);
  }
  return entryId;
}

// Finds unmatched receipts that look like this transaction: same amount, within 5 days.
export async function matchReceipts(db: SupabaseClient, txId: string) {
  const { data: tx } = await db.from('bank_transactions').select('posted_date, amount').eq('id', txId).single();
  if (!tx) return [];
  const d = new Date(tx.posted_date as string);
  const from = new Date(d.getTime() - 5 * 864e5).toISOString().slice(0, 10);
  const to = new Date(d.getTime() + 5 * 864e5).toISOString().slice(0, 10);
  const { data } = await db
    .from('receipts')
    .select('id, vendor_name, receipt_date, total, file_path, subject')
    .eq('status', 'unmatched')
    .eq('total', Math.abs(Number(tx.amount)))
    .gte('receipt_date', from)
    .lte('receipt_date', to);
  return data ?? [];
}
