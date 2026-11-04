import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTenant } from "@/lib/auth";
import { money } from "@/lib/format";
import { fromCents, quote } from "@/lib/fees";
import { stripeConfigured } from "@/lib/stripe";
import { Flash } from "@/components/ui";
import { startCheckout } from "./actions";
import type { LeaseRef } from "@/lib/types";

export default async function Pay({ searchParams }: { searchParams: Promise<{ lease?: string; error?: string; cancelled?: string; amount?: string }> }) {
  const { lease: leaseId, error, cancelled, amount } = await searchParams;
  const { sb } = await requireTenant();
  if (!leaseId) notFound();
  const { data: lease } = await sb.from("leases").select("id, status, units(id, unit_number, properties(name))").eq("id", leaseId).returns<LeaseRef[]>().maybeSingle();
  if (!lease || lease.status === "ended") notFound();
  const [{ data: bal }, { data: settings }, { data: acct }] = await Promise.all([
    sb.from("lease_balances").select("balance").eq("lease_id", leaseId).single(),
    sb.from("settings").select("cash_payment_note, contact_phone").eq("id", 1).single(),
    sb.from("unit_payment_accounts").select("institution, account_name, account_number, notes").eq("unit_id", lease.units.id).maybeSingle(),
  ]);
  const balanceCents = Math.max(0, Math.round(Number(bal?.balance ?? 0) * 100));
  const defaultCents = amount ? Math.round(Number(amount) * 100) : balanceCents;
  const preview = defaultCents >= 100 ? { card: quote(defaultCents, "card"), ach: quote(defaultCents, "ach") } : null;
  const online = stripeConfigured();

  return (
    <div className="space-y-6">
      <Link href="/portal" className="link text-sm">← Back</Link>
      <h1 className="h1">Make a payment — {lease.units.properties.name} #{lease.units.unit_number}</h1>
      <Flash error={error ?? (cancelled ? "Payment cancelled — nothing was charged." : undefined)} />

      <form action={startCheckout} className="card space-y-4">
        <input type="hidden" name="lease_id" value={lease.id} />
        <div className="text-sm text-slate-600">Balance due: <span className="font-semibold text-slate-900">{money(balanceCents / 100)}</span></div>
        <div>
          <label className="label">Amount to pay</label>
          <div className="flex items-center gap-2">
            <span className="text-slate-500">$</span>
            <input name="amount" type="number" step="0.01" min="1" defaultValue={defaultCents >= 100 ? fromCents(defaultCents) : ""} className="input max-w-[12rem]" required />
            <button formAction="/portal/pay" formMethod="get" className="btn-ghost" name="lease" value={lease.id}>Update fee</button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:border-emerald-600">
            <input type="radio" name="method" value="ach" defaultChecked className="mt-1" />
            <div>
              <div className="font-medium">Bank account (ACH)</div>
              <div className="text-xs text-slate-500">Lowest fee. Clears in 3–5 business days.</div>
              {preview && <div className="mt-1 text-sm">Fee {money(preview.ach.feeCents / 100)} · Total <span className="font-semibold">{money(preview.ach.totalCents / 100)}</span></div>}
            </div>
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:border-emerald-600">
            <input type="radio" name="method" value="card" className="mt-1" />
            <div>
              <div className="font-medium">Debit or credit card</div>
              <div className="text-xs text-slate-500">Posts right away.</div>
              {preview && <div className="mt-1 text-sm">Fee {money(preview.card.feeCents / 100)} · Total <span className="font-semibold">{money(preview.card.totalCents / 100)}</span></div>}
            </div>
          </label>
        </div>
        <p className="text-xs text-slate-500">The convenience fee covers the payment processor's charges so your full payment amount is applied to your account. Your payment is applied to the oldest charges first.</p>
        {online
          ? <button className="btn">Continue to secure checkout</button>
          : <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Online payments aren&apos;t turned on yet. Please use the cash option below or call the office.</div>}
      </form>

      <div className="card space-y-2">
        <div className="h2">Pay by cash, money order or cashier&apos;s check</div>
        <p className="text-sm text-slate-600">{settings?.cash_payment_note}</p>
        {acct ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-500">Institution</dt><dd>{acct.institution}</dd>
            <dt className="text-slate-500">Account holder</dt><dd>{acct.account_name}</dd>
            <dt className="text-slate-500">Your unit&apos;s account #</dt><dd className="font-mono font-semibold">{acct.account_number}</dd>
            {acct.notes && <><dt className="text-slate-500">Note</dt><dd>{acct.notes}</dd></>}
          </dl>
        ) : (
          <p className="text-sm text-slate-500">Your unit&apos;s deposit account number isn&apos;t set up yet — call or text the office{settings?.contact_phone ? ` at ${settings.contact_phone}` : ""} before making a cash deposit.</p>
        )}
        <p className="text-xs text-slate-500">Keep your deposit receipt. Cash deposits are posted to your ledger by the office, usually within one business day.</p>
      </div>
    </div>
  );
}
