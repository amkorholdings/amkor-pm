import type { SupabaseClient } from '@supabase/supabase-js';
import { getSettings } from './settings';

export type Alert = {
  type: 'autopay_failed' | 'payment_failed' | 'payment_returned' | 'unlinked_deposit' | 'deposit_excess';
  message: string;
  lease_id?: string | null;
  amount?: number;
  reason?: string | null;
};

// Sends an alert to the Make.com webhook on the Settings page (if one is set), with the tenants' names, phones,
// and emails so a scenario can text or email them. Never throws: a failed alert must not stop a payment update.
export async function sendAlert(admin: SupabaseClient, alert: Alert) {
  try {
    const url = (await getSettings(admin)).alert_webhook_url;
    if (!url) return;
    let tenants: { name: string; phone: string | null; email: string | null }[] = [];
    let unit: string | null = null;
    if (alert.lease_id) {
      const { data } = await admin
        .from('leases')
        .select('units(unit_number, properties(name)), lease_people(role, people(first_name, last_name, phone, email))')
        .eq('id', alert.lease_id)
        .maybeSingle();
      const lease = data as unknown as {
        units: { unit_number: string; properties: { name: string } } | null;
        lease_people: { role: string; people: { first_name: string; last_name: string; phone: string | null; email: string | null } }[];
      } | null;
      unit = lease?.units ? `${lease.units.properties.name} · Unit ${lease.units.unit_number}` : null;
      tenants = (lease?.lease_people ?? [])
        .filter((lp) => lp.role === 'tenant')
        .map((lp) => ({ name: `${lp.people.first_name} ${lp.people.last_name}`, phone: lp.people.phone, email: lp.people.email }));
    }
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...alert, unit, tenants, sent_at: new Date().toISOString() }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Alerts are best effort.
  }
}
