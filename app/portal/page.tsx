import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getTenant } from '@/lib/tenant';
import { amountDue } from '@/lib/payments';
import { cardFeePercent, getSettings } from '@/lib/settings';
import { money } from '@/lib/fees';
import { PayPanel } from '@/components/PayPanel';

const MESSAGES: Record<string, string> = {
  paid: 'Thanks. Your payment was received. Bank payments take 3 to 5 business days to show as paid.',
  autopay: 'Your autopay setup was received.',
  off: 'Autopay is off.',
};

const STATUS: Record<string, string> = { pending: 'Clearing', failed: 'Failed', returned: 'Returned' };

// Tenant view. RLS limits every query to the signed-in tenant's own lease.
export default async function PortalPage({ searchParams }: { searchParams: { paid?: string; autopay?: string } }) {
  const tenant = await getTenant();
  if ('error' in tenant) {
    return (
      <main style={{ padding: '2rem', maxWidth: 640 }}>
        <p>
          {tenant.error === 'signed-out'
            ? 'Sign in to see your account.'
            : "We couldn't find one active lease on your account. Please call or text (704) 228-2540."}
        </p>
      </main>
    );
  }

  const supabase = await createClient();
  const [{ data: entries }, { data: accounts }, { data: autopay }, { data: recent }] = await Promise.all([
    supabase
      .from('ledger_entries')
      .select('id, entry_date, entry_type, description, amount')
      .eq('lease_id', tenant.lease.id)
      .order('entry_date')
      .order('created_at'),
    supabase
      .from('deposit_accounts')
      .select('kind, account_number, routing_number, institution')
      .eq('unit_id', tenant.lease.unit_id)
      .eq('active', true)
      .in('kind', ['rent', 'deposit']),
    supabase
      .from('autopay_enrollments')
      .select('label, day_of_month, last_error')
      .eq('lease_id', tenant.lease.id)
      .eq('active', true)
      .maybeSingle(),
    supabase
      .from('payments')
      .select('id, created_at, amount, fee_amount, method, status, failure_reason')
      .eq('lease_id', tenant.lease.id)
      .in('status', ['pending', 'failed'])
      .order('created_at', { ascending: false })
      .limit(5),
  ]);

  const balance = (entries ?? []).reduce((sum, e) => sum + Number(e.amount), 0);
  // Read with the service role: the balance-due math needs every pending payment on the lease, not only the
  // ones this tenant started.
  const due = await amountDue(createAdminClient(), tenant.lease.id);
  const settings = await getSettings();
  const rent = accounts?.find((a) => a.kind === 'rent');
  const deposit = accounts?.find((a) => a.kind === 'deposit');

  const message = searchParams.paid
    ? MESSAGES.paid
    : searchParams.autopay === 'off'
      ? MESSAGES.off
      : searchParams.autopay
        ? MESSAGES.autopay
        : null;

  return (
    <main style={{ padding: '2rem 1rem', maxWidth: 640, margin: '0 auto' }}>
      <h1>Your account</h1>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Balance: {money(balance)}</h2>
        {due !== Math.max(0, balance) && <p className="muted">After payments that are still clearing: {money(due)}</p>}
        {message && <p className="muted">{message}</p>}
        {(recent ?? []).map((p) => (
          <p key={p.id} className={p.status === 'failed' ? 'error' : 'muted'} style={{ margin: '4px 0' }}>
            {STATUS[p.status]}: {money(Number(p.amount) + Number(p.fee_amount))} on {p.created_at.slice(0, 10)}
            {p.failure_reason ? ` (${p.failure_reason})` : ''}
          </p>
        ))}
      </div>

      <PayPanel
        publishableKey={settings.stripe_publishable_key}
        amountDue={due}
        monthlyRent={tenant.lease.monthly_rent}
        feePercent={cardFeePercent(settings)}
        autopay={autopay ? { label: autopay.label, day: autopay.day_of_month, lastError: autopay.last_error } : null}
      />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Pay with cash or from your bank</h2>
        {rent ? (
          <>
            <p>
              At Western Union, choose <strong>bank account</strong> as the delivery method. From your own bank, send a transfer. Use
              these details:
            </p>
            <table>
              <tbody>
                <tr>
                  <td>Receiver name</td>
                  <td>Amkor Holdings, LLC</td>
                </tr>
                <tr>
                  <td>Bank</td>
                  <td>{rent.institution ?? 'Increase Bank'}</td>
                </tr>
                <tr>
                  <td>Routing number</td>
                  <td>{rent.routing_number ?? '123308582'}</td>
                </tr>
                <tr>
                  <td>Account number for rent</td>
                  <td>
                    <strong>{rent.account_number}</strong>
                  </td>
                </tr>
                {deposit && (
                  <tr>
                    <td>Account number for your security deposit</td>
                    <td>{deposit.account_number}</td>
                  </tr>
                )}
              </tbody>
            </table>
            <p className="muted" style={{ marginTop: 10 }}>
              These numbers belong to your home, so your payment is credited to you automatically. Keep your receipt. Western Union
              charges its own fee, and payments usually arrive in 2 to 5 business days.
            </p>
          </>
        ) : (
          <p className="muted">Your account numbers aren't set up yet. Call or text (704) 228-2540.</p>
        )}
      </div>

      <h2>History</h2>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Description</th>
            <th style={{ textAlign: 'right' }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {(entries ?? []).map((e) => (
            <tr key={e.id}>
              <td>{e.entry_date}</td>
              <td>{e.description ?? e.entry_type}</td>
              <td style={{ textAlign: 'right' }}>{money(Number(e.amount))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
