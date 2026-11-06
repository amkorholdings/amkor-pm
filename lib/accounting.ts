import "server-only";
import type { SupabaseClient } from '@supabase/supabase-js';

// Double-entry helpers. The database enforces the rules (balanced entries, append-only,
// closed periods); these helpers build entries and give clear errors before a round trip.

export type JournalLine = {
  account_code?: string;
  gl_account_id?: string;
  debit?: number;
  credit?: number;
  property_id?: string | null;
  unit_id?: string | null;
  lease_id?: string | null;
  tenant_id?: string | null;
  vendor_id?: string | null;
  memo?: string | null;
};

export type JournalEntryInput = {
  owner_id: string;
  entry_date: string; // YYYY-MM-DD
  memo?: string | null;
  source?: 'manual' | 'lease_ledger' | 'bank_feed' | 'receipt' | 'buildium_import' | 'opening_balance' | 'depreciation' | 'agent';
  source_ref?: string | null; // makes posting idempotent
  created_by?: string | null;
  lines: JournalLine[];
};

const cents = (n: number | undefined) => Math.round((n ?? 0) * 100);

export function validateEntry(e: JournalEntryInput): string | null {
  if (!e.owner_id) return 'owner_id is required (the land trust or LLC whose books this is)';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.entry_date)) return 'entry_date must be YYYY-MM-DD';
  if (!Array.isArray(e.lines) || e.lines.length < 2) return 'an entry needs at least two lines';
  let d = 0;
  let c = 0;
  for (const [i, l] of e.lines.entries()) {
    if (!l.account_code && !l.gl_account_id) return `line ${i + 1}: account_code or gl_account_id is required`;
    const ld = cents(l.debit);
    const lc = cents(l.credit);
    if (ld < 0 || lc < 0) return `line ${i + 1}: amounts must be positive`;
    if ((ld > 0) === (lc > 0)) return `line ${i + 1}: enter a debit or a credit, not both or neither`;
    d += ld;
    c += lc;
  }
  if (d !== c) return `debits (${(d / 100).toFixed(2)}) must equal credits (${(c / 100).toFixed(2)})`;
  return null;
}

export async function postJournalEntry(supabase: SupabaseClient, e: JournalEntryInput): Promise<string> {
  const problem = validateEntry(e);
  if (problem) throw new Error(problem);
  const { data, error } = await supabase.rpc('post_journal_entry', { p: e });
  if (error) throw new Error(error.message);
  return data as string;
}

// Edit or delete any entry whose tax year hasn't been marked filed. The database keeps the
// previous version in journal_audit.
export async function updateJournalEntry(
  supabase: SupabaseClient,
  id: string,
  changes: { entry_date?: string; memo?: string; lines?: JournalLine[] },
  by: string,
) {
  if (changes.lines) {
    const problem = validateEntry({ owner_id: 'x', entry_date: changes.entry_date ?? '2000-01-01', lines: changes.lines });
    if (problem) throw new Error(problem);
  }
  const { error } = await supabase.rpc('update_journal_entry', { p_entry: id, p: changes, p_by: by });
  if (error) throw new Error(error.message);
}

export async function deleteJournalEntry(supabase: SupabaseClient, id: string, by: string) {
  const { error } = await supabase.rpc('delete_journal_entry', { p_entry: id, p_by: by });
  if (error) throw new Error(error.message);
}

export async function reverseJournalEntry(supabase: SupabaseClient, id: string, date: string, by: string) {
  const { data, error } = await supabase.rpc('reverse_journal_entry', { p_entry: id, p_date: date, p_by: by });
  if (error) throw new Error(error.message);
  return data as string;
}

// Schedule E (Form 1040) line labels, used on reports and CPA exports.
export const SCHEDULE_E_LINES: Record<string, string> = {
  '3': 'Rents received',
  '4': 'Royalties received',
  '5': 'Advertising',
  '6': 'Auto and travel',
  '7': 'Cleaning and maintenance',
  '8': 'Commissions',
  '9': 'Insurance',
  '10': 'Legal and other professional fees',
  '11': 'Management fees',
  '12': 'Mortgage interest paid to banks, etc.',
  '13': 'Other interest',
  '14': 'Repairs',
  '15': 'Supplies',
  '16': 'Taxes',
  '17': 'Utilities',
  '18': 'Depreciation expense or depletion',
  '19': 'Other',
};

// Suggest how to categorize a bank or card transaction. Rules first, cheapest wins:
// 1. a vendor whose match pattern appears in the description, 2. known rent/agency payers,
// 3. transfers between our own accounts. Anything else is left for review.
export type Suggestion = {
  account_code?: string;
  gl_account_id?: string;
  vendor_id?: string;
  property_id?: string;
  status: 'suggested' | 'transfer' | 'new';
  reason: string;
};

export type VendorRule = {
  id: string;
  name: string;
  match_patterns: string[];
  default_gl_account_id: string | null;
};

const TRANSFER_WORDS = /\b(transfer|xfer|online banking transfer|to sav|from chk|payment thank you|autopay)\b/i;
const AGENCY_WORDS = /\b(home forward|housing authority|hap|housing collab|section 8|hud)\b/i;
const RENT_WORDS = /\b(zelle|cash app|venmo|deposit|mobile deposit|rent)\b/i;

export function suggestCategory(
  description: string,
  amount: number,
  vendors: VendorRule[],
): Suggestion {
  const text = description.toUpperCase();
  for (const v of vendors) {
    if (v.match_patterns.some((p) => p && text.includes(p.toUpperCase()))) {
      return {
        vendor_id: v.id,
        gl_account_id: v.default_gl_account_id ?? undefined,
        status: v.default_gl_account_id ? 'suggested' : 'new',
        reason: `Matched vendor ${v.name}`,
      };
    }
  }
  if (TRANSFER_WORDS.test(description)) return { status: 'transfer', reason: 'Looks like a transfer or card payment' };
  if (amount > 0 && AGENCY_WORDS.test(description))
    return { account_code: '4010', status: 'suggested', reason: 'Housing agency deposit (match to tenant ledger)' };
  if (amount > 0 && RENT_WORDS.test(description))
    return { account_code: '4000', status: 'suggested', reason: 'Incoming payment (match to tenant ledger)' };
  return { status: 'new', reason: 'No rule matched' };
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}
