import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { addLedgerEntry, ENTRY_TYPES, type EntryType } from '@/lib/ledger';
import { Shell } from '@/components/Shell';

export default async function LeasePage({ params }: { params: { id: string } }) {
  const { supabase } = await requireStaff();
  const { data: lease } = await supabase
    .from('leases')
    .select(
      'id, start_date, end_date, monthly_rent, security_deposit, deposit_received_offline, status, units(unit_number, properties(name)), lease_people(role, people(first_name, last_name))',
    )
    .eq('id', params.id)
    .maybeSingle();
  if (!lease) notFound();

  const { data: entries } = await supabase
    .from('ledger_entries')
    .select('id, entry_date, entry_type, description, amount')
    .eq('lease_id', params.id)
    .order('entry_date')
    .order('created_at');

  const balance = (entries ?? []).reduce((sum, e) => sum + Number(e.amount), 0);
  const { data: owed } = await supabase.rpc('deposit_owed', { p_lease_id: params.id });
  const { data: autopay } = await supabase
    .from('autopay_enrollments')
    .select('label, day_of_month, last_run_on, last_error')
    .eq('lease_id', params.id)
    .eq('active', true)
    .maybeSingle();
  const unit = lease.units as unknown as { unit_number: string; properties: { name: string } };
  const tenants = (lease.lease_people ?? []).map(
    (lp) => {
      const p = lp.people as unknown as { first_name: string; last_name: string };
      return `${p.first_name} ${p.last_name}`;
    },
  );

  async function addEntry(formData: FormData) {
    'use server';
    const { supabase } = await requireStaff();
    await addLedgerEntry(supabase, {
      lease_id: params.id,
      entry_date: String(formData.get('entry_date')),
      entry_type: String(formData.get('entry_type')) as EntryType,
      description: String(formData.get('description') ?? '') || null,
      amount: Number(formData.get('amount')),
    });
    revalidatePath(`/leases/${params.id}`);
  }

  // Security deposit already collected outside this app (in Buildium, or by hand). Payments only count toward
  // the deposit until it's fully collected.
  async function setDepositReceived(formData: FormData) {
    'use server';
    const { supabase } = await requireStaff();
    const amount = Number(formData.get('deposit_received_offline'));
    if (!Number.isFinite(amount) || amount < 0) return;
    const { error } = await supabase.from('leases').update({ deposit_received_offline: amount }).eq('id', params.id);
    if (error) throw new Error(error.message);
    revalidatePath(`/leases/${params.id}`);
  }

  return (
    <Shell title={`${unit.properties.name} · Unit ${unit.unit_number}`}>
      <p>
        Tenant{tenants.length > 1 ? 's' : ''}: {tenants.join(', ')} · Rent ${lease.monthly_rent} ·{' '}
        {lease.start_date} to {lease.end_date ?? 'month to month'} · {lease.status}
      </p>
      <h2>Balance: ${balance.toFixed(2)} {balance > 0 ? '(owed)' : balance < 0 ? '(credit)' : ''}</h2>
      <p className="muted">
        Autopay: {autopay ? `${autopay.label}, day ${autopay.day_of_month}${autopay.last_error ? `. Last run failed: ${autopay.last_error}` : ''}` : 'off'}
      </p>

      <div className="card" style={{ maxWidth: 640 }}>
        <strong>Security deposit</strong> ${Number(lease.security_deposit).toFixed(2)} · still owed ${Number(owed ?? 0).toFixed(2)}
        <p className="muted" style={{ margin: '6px 0' }}>
          Payments cover any deposit still owed first, and that part is moved to the Deposit Trust account. Enter what was collected
          before this system (in Buildium or by hand).
        </p>
        <form action={setDepositReceived} style={{ display: 'flex', gap: 8, maxWidth: 420 }}>
          <input name="deposit_received_offline" inputMode="decimal" defaultValue={Number(lease.deposit_received_offline).toFixed(2)} />
          <button type="submit">Save</button>
        </form>
      </div>

      <table cellPadding={8} style={{ borderCollapse: 'collapse', width: '100%' }}>
        <thead>
          <tr style={{ textAlign: 'left' }}>
            <th>Date</th>
            <th>Type</th>
            <th>Description</th>
            <th style={{ textAlign: 'right' }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {(entries ?? []).map((e) => (
            <tr key={e.id} style={{ borderTop: '1px solid #eee' }}>
              <td>{e.entry_date}</td>
              <td>{e.entry_type}</td>
              <td>{e.description}</td>
              <td style={{ textAlign: 'right' }}>{Number(e.amount).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Add ledger entry</h2>
      <p style={{ fontSize: '0.9em' }}>
        Enter charges, payments, and credits as positive amounts. The system applies the sign. Use
        adjustment to correct a mistake. Ledger rows can't be edited or deleted.
      </p>
      <form action={addEntry} style={{ display: 'grid', gap: '0.75rem', maxWidth: 420 }}>
        <input name="entry_date" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
        <select name="entry_type" defaultValue="charge">
          {ENTRY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <input name="description" placeholder="Description" />
        <input name="amount" placeholder="Amount" inputMode="decimal" required />
        <button type="submit">Post entry</button>
      </form>
    </Shell>
  );
}
