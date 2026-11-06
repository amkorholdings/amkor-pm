import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SCHEDULE_E_LINES } from './accounting';

// Year-end and CPA reports. Every report is for one owner (one land trust's books) or all of them.
export const REPORTS = {
  'schedule-e': 'Schedule E by property',
  pnl: 'Profit & loss by property',
  'trial-balance': 'Trial balance',
  '1099': '1099-NEC vendors',
  deposits: 'Security deposits held',
  'gl-detail': 'General ledger detail',
} as const;
export type ReportName = keyof typeof REPORTS;

type Row = Record<string, unknown>;

async function all(q: () => PromiseLike<{ data: Row[] | null; error: { message: string } | null }>) {
  const { data, error } = await q();
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function runReport(db: SupabaseClient, name: ReportName, ownerId: string | null, year: number): Promise<Row[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const byEntity = (q: any) => (ownerId ? q.eq('owner_id', ownerId) : q);
  switch (name) {
    case 'schedule-e': {
      const rows = await all(() => byEntity(db.from('schedule_e').select('owner_name, property_name, schedule_e_line, amount').eq('tax_year', year)));
      return rows
        .sort((a, b) => String(a.property_name).localeCompare(String(b.property_name)) || Number(a.schedule_e_line) - Number(b.schedule_e_line))
        .map((r) => ({ ...r, line_label: SCHEDULE_E_LINES[String(r.schedule_e_line)] ?? '' }));
    }
    case 'pnl':
      return all(() =>
        byEntity(db.from('pnl_by_property').select('owner_name, property_name, account_code, account_name, account_type, amount').eq('tax_year', year)).order('account_code'),
      );
    case 'trial-balance': {
      // Balances through Dec 31 of the year.
      const rows = await all(() =>
        byEntity(db.from('gl_detail').select('owner_name, account_code, account_name, account_type, debit, credit, natural_amount').lte('tax_year', year)),
      );
      const m = new Map<string, Row & { debits: number; credits: number; balance: number }>();
      for (const r of rows) {
        const k = `${r.owner_name}|${r.account_code}`;
        const cur = m.get(k) ?? { owner_name: r.owner_name, account_code: r.account_code, account_name: r.account_name, account_type: r.account_type, debits: 0, credits: 0, balance: 0 };
        cur.debits += Number(r.debit);
        cur.credits += Number(r.credit);
        cur.balance += Number(r.natural_amount);
        m.set(k, cur);
      }
      return [...m.values()].sort((a, b) => String(a.account_code).localeCompare(String(b.account_code)));
    }
    case '1099':
      return all(() => byEntity(db.from('vendor_1099').select('owner_name, vendor_name, legal_name, tin_last4, w9_on_file, total_paid, needs_1099').eq('tax_year', year)).order('total_paid', { ascending: false }));
    case 'deposits':
      return all(() => byEntity(db.from('deposits_by_lease').select('owner_id, property_name, unit_number, status, deposit_held')).order('property_name'));
    case 'gl-detail':
      return all(() =>
        byEntity(
          db.from('gl_detail')
            .select('owner_name, entry_date, account_code, account_name, property_name, vendor_name, entry_memo, line_memo, debit, credit, source')
            .eq('tax_year', year),
        ).order('entry_date').limit(50000),
      );
  }
}
