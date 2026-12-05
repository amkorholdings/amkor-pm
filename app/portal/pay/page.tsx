import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth";
import { money, today } from "@/lib/format";
import { fromCents, quote } from "@/lib/fees";
import { stripeConfigured } from "@/lib/stripe";
import { Flash } from "@/components/ui";
import { t, tenantLang } from "@/lib/portal-i18n";
import DirectUpload from "../direct-upload";
import CopyButton from "./copy-button";
import { startCheckout, submitDepositReceipt } from "./actions";
import type { LeaseRef } from "@/lib/types";

export default async function Pay({ searchParams }: { searchParams: Promise<{ lease?: string; error?: string; message?: string; cancelled?: string; amount?: string }> }) {
  const { lease: leaseId, error, message, cancelled, amount } = await searchParams;
  const { sb, tenantId } = await requireTenant();
  const lang = await tenantLang(sb, tenantId);
  if (!leaseId) {
    // Reached from the portal menu: go straight to the tenant's only open lease, or let them choose.
    const { data: open } = await sb.from("leases").select("id, status, units(id, unit_number, properties(name))").neq("status", "ended").returns<LeaseRef[]>();
    if ((open ?? []).length === 1) redirect(`/portal/pay?lease=${open![0].id}`);
    return (
      <div className="space-y-4">
        <h1 className="h1">Make a payment</h1>
        {(open ?? []).length === 0 && <div className="card text-sm text-slate-600">No open lease to pay on.</div>}
        {(open ?? []).map((l) => (
          <Link key={l.id} href={`/portal/pay?lease=${l.id}`} className="card block hover:border-emerald-600">{l.units.properties.name} #{l.units.unit_number}</Link>
        ))}
      </div>
    );
  }
  const { data: lease } = await sb.from("leases").select("id, status, rent_amount, units(id, unit_number, properties(name))").eq("id", leaseId).returns<LeaseRef[]>().maybeSingle();
  if (!lease || lease.status === "ended") notFound();
  const [{ data: bal }, { data: settings }, { data: acct }, { data: bankNums }, { data: openDeposit }] = await Promise.all([
    sb.from("lease_balances").select("balance").eq("lease_id", leaseId).single(),
    sb.from("settings").select("company_name, contact_phone, increase_bank_name, western_union_note, shared_branch_note, cash_receipt_instructions").eq("id", 1).single(),
    sb.from("unit_payment_accounts").select("institution, account_name, account_number, notes").eq("unit_id", lease.units.id).maybeSingle(),
    // RLS: only the signed-in tenant's own unit numbers come back.
    sb.from("unit_bank_numbers").select("kind, account_number, routing_number").eq("unit_id", lease.units.id),
    sb.from("open_charges").select("id").eq("lease_id", leaseId).eq("category", "DEPOSIT").limit(1),
  ]);
  const rentNum = (bankNums ?? []).find((n) => n.kind === "rent");
  const depositNum = (bankNums ?? []).find((n) => n.kind === "deposit");
  const showDeposit = !!depositNum && (lease.status === "draft" || (openDeposit ?? []).length > 0);
  const routing = rentNum?.routing_number ?? depositNum?.routing_number ?? null;
  const balanceCents = Math.max(0, Math.round(Number(bal?.balance ?? 0) * 100));
  // Prefill: the balance due; when nothing is due (paying ahead), the monthly rent.
  const rentCents = Math.round(Number((lease as unknown as { rent_amount?: number }).rent_amount ?? 0) * 100);
  const defaultCents = amount ? Math.round(Number(amount) * 100) : balanceCents >= 100 ? balanceCents : rentCents;
  const preview = defaultCents >= 100 ? { card: quote(defaultCents, "card"), ach: quote(defaultCents, "ach") } : null;
  const online = stripeConfigured();

  return (
    <div className="space-y-6">
      <Link href="/portal" className="link text-sm">← Back</Link>
      <h1 className="h1">Make a payment — {lease.units.properties.name} #{lease.units.unit_number}</h1>
      <Flash error={error ?? (cancelled ? "Payment cancelled — nothing was charged." : undefined)} message={message} />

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

      <div className="card space-y-3">
        <div className="h2">{t(lang, "pay.wu.title")}</div>
        {rentNum && routing ? (
          <>
            <p className="text-sm text-slate-600">{settings?.western_union_note}</p>
            <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
              <dt className="text-slate-500">{t(lang, "pay.wu.receiver")}</dt>
              <dd className="flex items-center gap-2"><span>{settings?.company_name || "Amkor Holdings, LLC"}</span><CopyButton value={settings?.company_name || "Amkor Holdings, LLC"} label={t(lang, "pay.copy")} doneLabel={t(lang, "pay.copied")} /></dd>
              <dt className="text-slate-500">{t(lang, "pay.wu.bank")}</dt>
              <dd className="flex items-center gap-2"><span>{settings?.increase_bank_name}</span><CopyButton value={settings?.increase_bank_name ?? ""} label={t(lang, "pay.copy")} doneLabel={t(lang, "pay.copied")} /></dd>
              <dt className="text-slate-500">{t(lang, "pay.wu.routing")}</dt>
              <dd className="flex items-center gap-2"><span className="font-mono">{routing}</span><CopyButton value={routing} label={t(lang, "pay.copy")} doneLabel={t(lang, "pay.copied")} /></dd>
              <dt className="text-slate-500">{t(lang, "pay.wu.rent")}</dt>
              <dd className="flex items-center gap-2"><span className="font-mono text-base font-bold">{rentNum.account_number}</span><CopyButton value={rentNum.account_number} label={t(lang, "pay.copy")} doneLabel={t(lang, "pay.copied")} /></dd>
              {showDeposit && depositNum && (
                <>
                  <dt className="text-slate-500">{t(lang, "pay.wu.deposit")}</dt>
                  <dd className="flex flex-wrap items-center gap-2"><span className="font-mono text-base font-bold">{depositNum.account_number}</span><CopyButton value={depositNum.account_number} label={t(lang, "pay.copy")} doneLabel={t(lang, "pay.copied")} />
                    {depositNum.routing_number !== routing && <span className="text-xs text-slate-500">{t(lang, "pay.wu.routing")}: <span className="font-mono">{depositNum.routing_number}</span></span>}</dd>
                </>
              )}
            </dl>
            <div>
              <div className="label">{t(lang, "pay.wu.steps")}</div>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
                <li><a className="link" href="https://location.westernunion.com/search" target="_blank" rel="noreferrer">{t(lang, "pay.wu.step1")}</a></li>
                <li>{t(lang, "pay.wu.step2")}</li>
                <li>{t(lang, "pay.wu.step3")}</li>
                <li>{t(lang, "pay.wu.step4")}</li>
                <li>{t(lang, "pay.wu.step5")}</li>
              </ol>
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-500">{t(lang, "pay.wu.setup")}{settings?.contact_phone ? ` ${settings.contact_phone}` : ""}.</p>
        )}
      </div>

      {acct && (
        <div className="card space-y-3">
          <div className="h2">{t(lang, "pay.branch.title")}</div>
          <p className="text-sm text-slate-600">{settings?.shared_branch_note}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-500">Institution</dt><dd>{acct.institution}</dd>
            <dt className="text-slate-500">Account holder</dt><dd>{acct.account_name}</dd>
            <dt className="text-slate-500">Your unit&apos;s account #</dt><dd className="font-mono font-semibold">{acct.account_number}</dd>
            {acct.notes && <><dt className="text-slate-500">Note</dt><dd>{acct.notes}</dd></>}
          </dl>
          <form action={submitDepositReceipt} className="space-y-3 border-t border-slate-100 pt-3">
            <input type="hidden" name="lease_id" value={lease.id} />
            <div className="font-medium">{t(lang, "pay.receipt.title")}</div>
            <p className="text-sm text-slate-600">{settings?.cash_receipt_instructions}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">Amount deposited</label>
                <div className="flex items-center gap-2"><span className="text-slate-500">$</span><input name="amount" type="number" step="0.01" min="1" className="input max-w-[12rem]" required /></div>
              </div>
              <div><label className="label">Deposit date</label><input name="deposit_date" type="date" max={today()} className="input max-w-[12rem]" required /></div>
            </div>
            <div>
              <label className="label">Receipt (photo or PDF, up to 10 MB)</label>
              <DirectUpload bucket="lease-documents" folder={`${tenantId}/receipts`} accept="image/*,application/pdf" maxFiles={1} maxMB={10} shrinkImages label="Choose file" />
            </div>
            <button className="btn">{t(lang, "btn.upload")}</button>
          </form>
        </div>
      )}
    </div>
  );
}
