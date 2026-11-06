import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/auth';
import { money } from '@/lib/format';
import { deleteJournalEntry, updateJournalEntry } from '@/lib/accounting';
import { AccountingTabs } from '../tabs';

export const dynamic = 'force-dynamic';

// Browse and fix entries by month. Any month can be edited or deleted until its tax year is
// marked filed (Reports page). Every change is kept in the audit log.
export default async function JournalPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const { sb: supabase } = await requireStaff();
  const month = sp.month ?? new Date().toISOString().slice(0, 7);
  const start = `${month}-01`;
  const end = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1).toISOString().slice(0, 10);

  const [{ data: entries }, { data: accounts }, { data: properties }] = await Promise.all([
    supabase
      .from('journal_entries')
      .select('id, entry_date, memo, source, owners(name), journal_lines(id, debit, credit, memo, gl_account_id, property_id, gl_accounts(code, name, account_type, subtype))')
      .gte('entry_date', start)
      .lt('entry_date', end)
      .order('entry_date')
      .limit(500),
    supabase.from('gl_accounts').select('id, code, name').eq('is_active', true).order('code'),
    supabase.from('properties').select('id, name').order('name'),
  ]);

  async function save(formData: FormData) {
    'use server';
    const { sb: supabase, user } = await requireStaff();
    const id = String(formData.get('id'));
    const by = user.email ?? 'eric';
    if (formData.get('action') === 'delete') {
      await deleteJournalEntry(supabase, id, by);
    } else {
      // Two-line entries (the usual case): change date, memo, amount, category, property.
      const { data: lines } = await supabase.from('journal_lines').select('*').eq('journal_entry_id', id);
      const amount = Number(formData.get('amount'));
      const catLineId = String(formData.get('category_line_id'));
      const newLines = (lines ?? []).map((l) => {
        const isCat = l.id === catLineId;
        const side = Number(l.debit) > 0 ? 'debit' : 'credit';
        return {
          gl_account_id: isCat ? String(formData.get('gl_account_id')) : l.gl_account_id,
          [side]: lines!.length === 2 ? amount : Number(l[side]),
          property_id: isCat ? String(formData.get('property_id') || '') || null : l.property_id,
          unit_id: l.unit_id, lease_id: l.lease_id, tenant_id: l.tenant_id, vendor_id: l.vendor_id, memo: l.memo,
        };
      });
      await updateJournalEntry(supabase, id, { entry_date: String(formData.get('entry_date')), memo: String(formData.get('memo')), lines: newLines }, by);
    }
    revalidatePath('/accounting/journal');
  }

  return (
    <div className="space-y-4">
      <h1 className="h1">Accounting</h1>
      <AccountingTabs current="/accounting/journal" />
      <p className="text-sm text-slate-600">Any month can be changed or deleted until its tax year is marked filed. Every change is kept in the history.</p>
      <form className="flex gap-2">
        <input type="month" name="month" defaultValue={month} className="input max-w-xs" /> <button className="btn">Show</button>
      </form>
      {(entries ?? []).map((e) => {
        type L = { id: string; debit: number; credit: number; gl_account_id: string; property_id: string | null; gl_accounts: { code: string; name: string; account_type: string; subtype: string | null } };
        const lines = (e.journal_lines ?? []) as unknown as L[];
        const cat = lines.find((l) => !['bank', 'credit_card', 'undeposited'].includes(l.gl_accounts?.subtype ?? '')) ?? lines[0];
        const amount = lines.reduce((s, l) => s + Number(l.debit), 0);
        return (
          <form key={e.id} action={save} className="flex flex-wrap items-center gap-1 border-t border-slate-100 py-2 text-sm">
            <input type="hidden" name="id" value={e.id} />
            <input type="hidden" name="category_line_id" value={cat?.id} />
            <input type="date" name="entry_date" defaultValue={e.entry_date} className="input max-w-[10rem]" />
            <input name="memo" defaultValue={e.memo ?? ''} className="input max-w-xs" />
            <input name="amount" type="number" step="0.01" defaultValue={amount} disabled={lines.length !== 2} className="input max-w-[8rem]" title={lines.length !== 2 ? 'Split entry: edit through the API' : ''} />
            <select name="gl_account_id" defaultValue={cat?.gl_account_id} className="input max-w-[14rem]">
              {(accounts ?? []).map((a) => (
                <option key={a.id} value={a.id}>{a.code} {a.name}</option>
              ))}
            </select>
            <select name="property_id" defaultValue={cat?.property_id ?? ''} className="input max-w-[12rem]">
              <option value="">No property</option>
              {(properties ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <span className="text-xs text-slate-500">{(e.owners as unknown as { name: string } | null)?.name} · {e.source} · {money(amount)}</span>
            <button name="action" value="save" className="btn">Save</button>
            <button name="action" value="delete" className="btn-ghost text-red-700">Delete</button>
          </form>
        );
      })}
      {(entries ?? []).length === 0 && <p className="text-sm text-slate-500">No entries in {month}.</p>}
    </div>
  );
}
