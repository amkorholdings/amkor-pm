import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTenant } from "@/lib/auth";
import { money } from "@/lib/format";
import { getSecrets } from "@/lib/secrets";
import { stripeConfigured } from "@/lib/stripe";
import { amountDueCents, feeSettings, leaseState } from "@/lib/payments";
import { feeSummary } from "@/lib/fees";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { Flash } from "@/components/ui";
import { PayPanel } from "@/components/pay-panel";
import type { LeaseRef } from "@/lib/types";

export default async function Pay({ searchParams }: { searchParams: Promise<{ lease?: string; error?: string; message?: string }> }) {
  const { lease: leaseId, error, message } = await searchParams;
  const { sb } = await requireTenant();
  if (!leaseId) notFound();
  // RLS: only the tenant's own lease is found.
  const { data: lease } = await sb.from("leases").select("id, status, rent_amount, rent_due_day, units(id, unit_number, properties(name))").eq("id", leaseId).returns<(LeaseRef & { rent_amount: number; rent_due_day: number })[]>().maybeSingle();
  if (!lease || lease.status === "ended") notFound();
  const open = ["active", "eviction"].includes(lease.status);

  const [{ data: settings }, { data: numbers }, { data: oldAccount }, { data: autopay }] = await Promise.all([
    sb.from("portal_settings").select("cash_payment_note, contact_phone, company_name").maybeSingle(),
    sb.from("unit_bank_numbers").select("kind, account_number, routing_number").eq("unit_id", lease.units.id),
    sb.from("unit_payment_accounts").select("institution, account_name, account_number, notes").eq("unit_id", lease.units.id).maybeSingle(),
    sb.from("autopay_enrollments").select("label, day_of_month, last_error").eq("lease_id", leaseId).eq("active", true).maybeSingle(),
  ]);
  // Lease ownership was checked above; the service role reads clearing payments for the balance-due math.
  const due = await amountDueCents(supabaseAdmin(), leaseId);
  const online = await stripeConfigured();
  const publishableKey = online ? (await getSecrets()).stripe_publishable_key : null;
  const fees = await feeSettings();
  const rent = numbers?.find((n) => n.kind === "rent");
  const deposit = numbers?.find((n) => n.kind === "deposit");

  return (
    <div className="space-y-6">
      <Link href="/portal" className="link text-sm">← Back</Link>
      <h1 className="h1">Make a payment — {lease.units.properties.name} #{lease.units.unit_number}</h1>
      <Flash error={error} message={message} />
      <div className="text-sm text-slate-600">Balance due: <span className="font-semibold text-slate-900">{money(due / 100)}</span>
        <span className="text-xs text-slate-500"> (payments are applied to the oldest charges first)</span></div>

      {open && (
        <PayPanel
          leaseId={lease.id} publishableKey={publishableKey} amountDueCents={due} rentCents={Math.round(Number(lease.rent_amount) * 100)}
          feeNote={feeSummary(fees, await leaseState(supabaseAdmin(), leaseId))} rentDueDay={Number(lease.rent_due_day)}
          autopay={autopay ? { label: autopay.label, day: autopay.day_of_month, lastError: autopay.last_error } : null}
        />
      )}

      <div className="card space-y-2">
        <div className="h2">Pay with cash or from your bank</div>
        {rent ? (
          <>
            <p className="text-sm text-slate-600">{settings?.cash_payment_note}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-slate-500">Receiver name</dt><dd>{settings?.company_name || "Amkor Holdings, LLC"}</dd>
              <dt className="text-slate-500">Bank</dt><dd>Increase Bank</dd>
              <dt className="text-slate-500">Routing number</dt><dd className="font-mono">{rent.routing_number}</dd>
              <dt className="text-slate-500">Account number for rent</dt><dd className="font-mono font-semibold">{rent.account_number}</dd>
              {deposit && <><dt className="text-slate-500">Account number for your security deposit</dt><dd className="font-mono">{deposit.account_number}</dd></>}
            </dl>
            <p className="text-xs text-slate-500">These numbers belong to your home, so your payment is credited to you automatically. Keep your receipt.</p>
          </>
        ) : oldAccount ? (
          <>
            <p className="text-sm text-slate-600">{settings?.cash_payment_note}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-slate-500">Institution</dt><dd>{oldAccount.institution}</dd>
              <dt className="text-slate-500">Account holder</dt><dd>{oldAccount.account_name}</dd>
              <dt className="text-slate-500">Your unit&apos;s account #</dt><dd className="font-mono font-semibold">{oldAccount.account_number}</dd>
              {oldAccount.notes && <><dt className="text-slate-500">Note</dt><dd>{oldAccount.notes}</dd></>}
            </dl>
          </>
        ) : (
          <p className="text-sm text-slate-500">Your home&apos;s account numbers aren&apos;t set up yet. Call or text the office{settings?.contact_phone ? ` at ${settings.contact_phone}` : ""}.</p>
        )}
      </div>
    </div>
  );
}
