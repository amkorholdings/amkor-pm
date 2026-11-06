import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseCsv } from './csv';

// Imports Buildium's "Transaction Detail by Account" report (CSV) into the double-entry journal.
// Each Buildium journal (column "id") becomes one journal entry; each row becomes one line.
// Buildium amounts are signed: positive = debit, negative = credit. Every journal balances.
// Re-running is safe: entries are keyed on source = 'buildium_import', source_ref = Buildium id.
//
// Accounts are matched on Buildium name + type. Unknown accounts are created (income → Schedule E
// line 3, expenses → line 19 "Other") so nothing is dropped; recategorize them later on the
// chart of accounts.
//
// Books: the property's owner (land trust). Journals with no property, or whose property has no
// owner yet, go to Amkor Holdings, LLC.

type Row = Record<string, string>;
const TYPE: Record<string, string> = { Asset: 'asset', Liability: 'liability', Equity: 'equity', Income: 'income', Expense: 'expense' };
const RANGE: Record<string, number> = { asset: 1900, liability: 2900, equity: 3900, income: 4900, expense: 5900 };

function isoDate(v: string): string | null {
  const m = (v ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
const stripZeros = (s: string) => (s ?? '').replace(/^0+/, '');

async function loadAll<T>(db: SupabaseClient, table: string, cols: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function importBuildiumGl(db: SupabaseClient, csvText: string) {
  const rows = parseCsv(csvText.replace(/^﻿/, '')) as Row[];
  const errors: string[] = [];
  if (!rows.length || !('GLAccountName' in rows[0]) || !('amount' in rows[0])) {
    return { imported: 0, errors: ['This is not the Buildium "Transaction Detail by Account" export (needs id, entryDate, amount, GLAccountName columns).'] };
  }

  // Default books when a property has no owner yet.
  let { data: def } = await db.from('owners').select('id').ilike('name', 'Amkor Holdings%').limit(1).maybeSingle();
  if (!def) {
    const ins = await db.from('owners').insert({ name: 'Amkor Holdings, LLC', entity_kind: 'llc' }).select('id').single();
    if (ins.error) throw new Error(ins.error.message);
    def = ins.data;
  }

  // Accounts.
  const accounts = await loadAll<{ id: string; code: string; name: string; account_type: string; buildium_name: string | null }>(
    db, 'gl_accounts', 'id, code, name, account_type, buildium_name');
  const byKey = new Map<string, string>();
  for (const a of accounts) {
    byKey.set(`${(a.buildium_name ?? a.name).toLowerCase()}|${a.account_type}`, a.id);
    byKey.set(`${a.name.toLowerCase()}|${a.account_type}`, a.id);
  }
  const codes = new Set(accounts.map((a) => a.code));
  const needed = new Map<string, { name: string; type: string }>();
  for (const r of rows) {
    const type = TYPE[r.GLAccountTypeName];
    if (!type) continue;
    const key = `${r.GLAccountName.toLowerCase()}|${type}`;
    if (!byKey.has(key)) needed.set(key, { name: r.GLAccountName, type });
  }
  for (const [key, a] of needed) {
    let n = RANGE[a.type];
    while (codes.has(String(n))) n++;
    codes.add(String(n));
    const isBank = a.type === 'asset' && /account|deposits/i.test(a.name);
    const { data, error } = await db
      .from('gl_accounts')
      .insert({
        code: String(n), name: a.name, account_type: a.type, buildium_name: a.name,
        subtype: isBank ? 'bank' : null,
        schedule_e_line: a.type === 'income' ? '3' : a.type === 'expense' ? '19' : null,
      })
      .select('id')
      .single();
    if (error) throw new Error(`creating account ${a.name}: ${error.message}`);
    byKey.set(key, data.id);
  }

  // Properties, units, leases.
  const props = await loadAll<{ id: string; name: string; owner_id: string | null }>(db, 'properties', 'id, name, owner_id');
  const propByName = new Map(props.map((p) => [p.name.toLowerCase(), p]));
  const units = await loadAll<{ id: string; property_id: string; unit_number: string }>(db, 'units', 'id, property_id, unit_number');
  const unitByKey = new Map(units.map((u) => [`${u.property_id}|${u.unit_number}`, u.id]));
  const leases = await loadAll<{ id: string; buildium_id: string | null }>(db, 'leases', 'id, buildium_id');
  const leaseByB = new Map(leases.filter((l) => l.buildium_id).map((l) => [stripZeros(l.buildium_id!), l.id]));

  // Group rows into journals.
  const journals = new Map<string, Row[]>();
  for (const r of rows) {
    if (!r.id) continue;
    (journals.get(r.id) ?? journals.set(r.id, []).get(r.id)!).push(r);
  }

  const entries: Record<string, unknown>[] = [];
  for (const [jid, jr] of journals) {
    const date = isoDate(jr[0].entryDate);
    if (!date) { errors.push(`journal ${jid}: bad date "${jr[0].entryDate}"`); continue; }
    let entity = def!.id as string;
    const lines = jr.map((r) => {
      const prop = propByName.get((r.buildingName ?? '').toLowerCase());
      if (prop?.owner_id) entity = prop.owner_id;
      const amt = Math.round(Number(r.amount) * 100) / 100;
      return {
        gl_account_id: byKey.get(`${r.GLAccountName.toLowerCase()}|${TYPE[r.GLAccountTypeName]}`),
        debit: amt > 0 ? amt : 0,
        credit: amt < 0 ? -amt : 0,
        property_id: prop?.id ?? null,
        unit_id: prop && r.unitNumber ? unitByKey.get(`${prop.id}|${r.unitNumber}`) ?? null : null,
        lease_id: r.leaseId && r.leaseId !== '0' ? leaseByB.get(stripZeros(r.leaseId)) ?? null : null,
        memo: [r.payeeNames || r.payeeName, r.postingMemo].filter(Boolean).join(' — ') || null,
      };
    }).filter((l) => l.debit > 0 || l.credit > 0);
    if (lines.length < 2) continue; // zero-amount journals
    entries.push({
      owner_id: entity,
      entry_date: date,
      memo: `${jr[0].journalCodeDescription ?? ''} ${jr[0].journalMemo ?? ''}`.trim() || null,
      source: 'buildium_import',
      source_ref: jid,
      created_by: 'buildium-import',
      lines,
    });
  }

  let imported = 0;
  for (let i = 0; i < entries.length; i += 200) {
    const chunk = entries.slice(i, i + 200);
    const { data, error } = await db.rpc('post_journal_entries', { p: chunk });
    if (error) { errors.push(`entries ${i + 1}-${i + chunk.length}: ${error.message}`); continue; }
    imported += Number(data);
  }
  return { imported, errors: errors.slice(0, 50) };
}
