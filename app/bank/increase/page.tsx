import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSettings } from '@/lib/settings';
import { increaseList, type IncreaseAccount, type IncreaseAccountNumber } from '@/lib/increase';
import { retryInbound } from '@/lib/increase-inbound';
import { parseName, suggestUnit, type UnitOption } from '@/lib/unit-match';
import { money } from '@/lib/fees';
import { Shell } from '@/components/Shell';

const unitLabel = (u: UnitOption) => `${u.property_name} · Unit ${u.unit_number}`;

const INBOUND_LABELS: Record<string, string> = {
  posted: 'Posted to lease',
  pending: 'Settling',
  returned: 'Returned',
  unlinked: 'Needs a look',
  payout: 'Not a tenant payment',
  error: 'Needs a look',
};

async function loadUnits(supabase: Awaited<ReturnType<typeof requireStaff>>['supabase']): Promise<UnitOption[]> {
  const { data } = await supabase.from('units').select('id, unit_number, properties(name, address_line1)').order('unit_number');
  return (data ?? []).map((u) => {
    const p = u.properties as unknown as { name: string; address_line1: string | null };
    return { id: u.id, unit_number: u.unit_number, property_name: p.name, property_address: p.address_line1 };
  });
}

// Bank accounts: links each Increase account number (two per unit: rent and deposit) to its unit, and shows
// every incoming bank transfer.
export default async function IncreaseAccountsPage({ searchParams }: { searchParams: { ok?: string; error?: string } }) {
  const { supabase } = await requireStaff();
  const settings = await getSettings();

  let numbers: IncreaseAccountNumber[] = [];
  let accounts: IncreaseAccount[] = [];
  let loadError: string | null = null;
  if (!settings.increase_api_key) {
    loadError = 'Add the Increase API key on the Settings page first.';
  } else {
    try {
      [numbers, accounts] = await Promise.all([
        increaseList<IncreaseAccountNumber>('/account_numbers', { 'status.in': 'active' }, settings),
        increaseList<IncreaseAccount>('/accounts', {}, settings),
      ]);
    } catch (e) {
      loadError = (e as Error).message;
    }
  }
  numbers.sort((a, b) => parseName(a.name).address.localeCompare(parseName(b.name).address, undefined, { numeric: true }) || a.name.localeCompare(b.name));

  const units = await loadUnits(supabase);
  const { data: linked } = await supabase
    .from('deposit_accounts')
    .select('unit_id, kind, increase_account_number_id')
    .not('increase_account_number_id', 'is', null);
  const linkByNumber = new Map((linked ?? []).map((l) => [l.increase_account_number_id as string, l.unit_id as string]));
  const unitById = new Map(units.map((u) => [u.id, u]));
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));

  const { data: inbound } = await supabase
    .from('increase_inbound')
    .select('id, received_at, amount, description, status, error, account_number_id, payment_id')
    .order('received_at', { ascending: false })
    .limit(200);
  const numberName = new Map(numbers.map((n) => [n.id, n.name]));

  async function saveLinks(formData: FormData) {
    'use server';
    const { supabase } = await requireStaff();
    const s = await getSettings();
    const all = await increaseList<IncreaseAccountNumber>('/account_numbers', { 'status.in': 'active' }, s);
    const options = await loadUnits(supabase);
    const byLabel = new Map(options.map((u) => [unitLabel(u), u.id]));
    let saved = 0;
    const problems: string[] = [];
    for (const n of all) {
      const label = String(formData.get(`link_${n.id}`) ?? '').trim();
      if (!label) continue;
      const unitId = byLabel.get(label);
      if (!unitId) {
        problems.push(`${n.name}: "${label}" is not a unit`);
        continue;
      }
      const kind = parseName(n.name).kind ?? (n.account_id === s.increase_trust_account_id ? 'deposit' : 'rent');
      const { error } = await supabase.from('deposit_accounts').upsert(
        {
          unit_id: unitId,
          kind,
          account_number: n.account_number,
          routing_number: n.routing_number,
          institution: 'Increase Bank',
          increase_account_number_id: n.id,
          increase_account_id: n.account_id,
          plaid_account_id: null,
          active: true,
        },
        { onConflict: 'unit_id,kind' },
      );
      if (error) problems.push(`${n.name}: ${error.message}`);
      else saved += 1;
    }
    // Transfers that came in before their number was linked post now.
    await retryInbound(createAdminClient()).catch(() => undefined);
    revalidatePath('/bank/increase');
    const params = new URLSearchParams({ ok: `Saved ${saved} account numbers.` });
    if (problems.length) params.set('error', problems.slice(0, 10).join('; '));
    redirect(`/bank/increase?${params}`);
  }

  async function retryNow() {
    'use server';
    await requireStaff();
    await retryInbound(createAdminClient());
    revalidatePath('/bank/increase');
  }

  let suggested = 0;
  const rows = numbers.map((n) => {
    const current = linkByNumber.get(n.id);
    const suggestion = current ? null : suggestUnit(n.name, units);
    if (suggestion) suggested += 1;
    const unit = current ? unitById.get(current) : suggestion;
    return { n, value: unit ? unitLabel(unit) : '', linked: Boolean(current), suggested: Boolean(suggestion) };
  });
  const problems = (inbound ?? []).filter((r) => r.status === 'unlinked' || r.status === 'error');

  return (
    <Shell title="Bank accounts">
      {searchParams.ok && <p className="muted">{searchParams.ok}</p>}
      {searchParams.error && <p className="error">{searchParams.error}</p>}
      {loadError && <p className="error">Couldn't load Increase: {loadError}</p>}

      {problems.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Needs a look ({problems.length})</h2>
          <p className="muted">Money that arrived but couldn't be put on a lease. Fix the cause, then press Retry.</p>
          <ul>
            {problems.map((r) => (
              <li key={r.id}>
                {r.received_at.slice(0, 10)} · {money(Number(r.amount))} to {numberName.get(r.account_number_id ?? '') ?? r.account_number_id ?? 'an unknown number'} ·{' '}
                {r.description} · <span className="error">{r.error}</span>
              </li>
            ))}
          </ul>
          <form action={retryNow}>
            <button type="submit">Retry</button>
          </form>
        </div>
      )}

      <h2>Account numbers</h2>
      <p className="muted">
        Every unit has a rent number (Operating account) and a deposit number (Deposit Trust account). Money sent to a linked number posts to
        that unit&apos;s active lease by itself. {suggested > 0 && `${suggested} links below are suggestions from the account name; check them, then save.`}
      </p>
      <form action={saveLinks}>
        <datalist id="units">
          {units.map((u) => (
            <option key={u.id} value={unitLabel(u)} />
          ))}
        </datalist>
        <table>
          <thead>
            <tr>
              <th>Name in Increase</th>
              <th>Account number</th>
              <th>Account</th>
              <th>Unit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ n, value, linked, suggested }) => (
              <tr key={n.id}>
                <td>{n.name}</td>
                <td>{n.account_number}</td>
                <td>{accountName.get(n.account_id) ?? n.account_id}</td>
                <td>
                  <input name={`link_${n.id}`} list="units" defaultValue={value} placeholder="Pick a unit" style={{ minWidth: 260 }} />
                  {suggested && <span className="muted"> suggested</span>}
                  {linked && <span className="muted"> linked</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          <button type="submit" disabled={rows.length === 0}>
            Save links
          </button>
        </p>
      </form>

      <h2>Incoming transfers</h2>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>To</th>
            <th>From</th>
            <th>Status</th>
            <th style={{ textAlign: 'right' }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {(inbound ?? []).map((r) => (
            <tr key={r.id}>
              <td>{r.received_at.slice(0, 10)}</td>
              <td>{numberName.get(r.account_number_id ?? '') ?? '–'}</td>
              <td>{r.description}</td>
              <td className={r.status === 'unlinked' || r.status === 'error' ? 'error' : undefined}>{INBOUND_LABELS[r.status] ?? r.status}</td>
              <td style={{ textAlign: 'right' }}>{money(Number(r.amount))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Shell>
  );
}
