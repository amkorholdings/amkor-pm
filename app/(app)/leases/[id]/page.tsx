import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { money, date, fullName, today } from "@/lib/format";
import { Badge, CATEGORIES, Field, Flash, METHODS, Stat } from "@/components/ui";
import { EsignCard } from "./esign-card";
import {
  addCharge, addCredit, endRecurringCharge, recordPayment, returnPayment, saveLeaseTerm, saveRecurringCharge, updateLeaseStatus, voidEntry,
} from "../../actions";

export default async function LeasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; message?: string; esign?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { error } = sp;
  const message = sp.message ?? (sp.esign === "sent" ? "Lease documents were sent for e-signature." : undefined);
  const esignWarn = sp.esign === "failed" ? "Lease created, but the documents could not be sent for e-signature — see the E-signature card." : undefined;
  const { sb } = await requireStaff();
  const { data: l } = await sb.from("leases")
    .select("*, units(id, unit_number, properties(id, name)), lease_tenants(is_primary, tenants(id, first_name, last_name, phone, email))")
    .eq("id", id).single();
  if (!l) notFound();
  const [{ data: ledger }, { data: bal }, { data: rcs }, { data: returned }] = await Promise.all([
    sb.from("ledger").select("*").eq("lease_id", id).order("entry_date").order("created_at").order("id"),
    sb.from("lease_balances").select("*").eq("lease_id", id).single(),
    sb.from("recurring_charges").select("*").eq("lease_id", id).order("start_date"),
    sb.from("payments").select("id").eq("lease_id", id).not("returned_at", "is", null),
  ]);
  const returnedIds = new Set((returned ?? []).map((r) => r.id));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tenants = l.lease_tenants.map((lt: any) => lt.tenants);
  const live = l.status === "active" || l.status === "eviction";
  const t = today();

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/units/${l.units.id}`} className="link text-sm">← {l.units.properties.name} #{l.units.unit_number}</Link>
        <h1 className="h1">
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          {tenants.map((x: any, i: number) => <span key={x.id}>{i > 0 && ", "}<Link href={`/tenants/${x.id}`} className="hover:underline">{fullName(x)}</Link></span>)}
          {" "}<Badge value={l.status} />
          {l.renewal_flag === "mtm_rolled" && <span className="badge ml-2 bg-slate-100 align-middle text-slate-700">Month-to-month since {date(l.rolled_to_mtm_at)}</span>}
          {l.renewal_flag === "renew_needed" && <span className="badge ml-2 bg-red-100 align-middle text-red-800">Renewal needed (voucher)</span>}
        </h1>
        <div className="text-sm text-slate-500">
          {date(l.start_date)} – {l.end_date ? date(l.end_date) : "month-to-month"} · Rent {money(l.rent_amount)}{l.rent_frequency === "yearly" ? "/year" : l.rent_frequency === "quarterly" ? "/quarter" : "/month"} due day {l.rent_due_day}
          {l.late_fee_type !== "none" && Number(l.late_fee_amount) > 0 &&
            ` · Late fee ${l.late_fee_type === "flat" ? money(l.late_fee_amount) : l.late_fee_amount + "%"} after ${l.grace_days} days`}
        </div>
      </div>
      <Flash error={error ?? esignWarn} message={message} />

      <EsignCard lease={l} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Balance" value={<span className={Number(bal?.balance) > 0 ? "text-red-700" : ""}>{money(bal?.balance)}</span>} />
        <Stat label="Past due" value={money(bal?.past_due)} sub={bal?.oldest_unpaid_due ? `since ${date(bal.oldest_unpaid_due)}` : undefined} />
        <Stat label="Last payment" value={date(bal?.last_payment_date)} />
        <Stat label="Deposit held" value={money(l.deposit_amount)} />
      </div>

      <div className="card overflow-x-auto">
        <div className="h2">Ledger</div>
        <table className="table">
          <thead><tr><th>Date</th><th>Description</th><th className="text-right">Charge</th><th className="text-right">Payment</th><th className="text-right">Balance</th><th /></tr></thead>
          <tbody>
            {(ledger ?? []).map((e) => (
              <tr key={e.kind + e.id}>
                <td className="whitespace-nowrap">{date(e.entry_date)}</td>
                <td>{e.description}</td>
                <td className="text-right">{Number(e.debit) ? money(e.debit) : ""}</td>
                <td className="text-right text-emerald-700">{Number(e.credit) ? money(e.credit) : ""}</td>
                <td className="text-right font-medium">{money(e.balance)}</td>
                <td className="whitespace-nowrap text-right">
                  {e.kind !== "returned_payment" && (
                    <form action={voidEntry} className="inline">
                      <input type="hidden" name="kind" value={e.kind} />
                      <input type="hidden" name="id" value={e.id} />
                      <input type="hidden" name="lease_id" value={id} />
                      <button className="btn-danger" title="Remove this entry (entered in error)">Void</button>
                    </form>
                  )}
                  {e.kind === "payment" && !returnedIds.has(e.id) && (
                    <form action={returnPayment} className="inline">
                      <input type="hidden" name="id" value={e.id} />
                      <input type="hidden" name="lease_id" value={id} />
                      <input type="hidden" name="nsf_fee" value="0" />
                      <button className="btn-danger" title="Payment bounced / charged back">Returned</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {(ledger ?? []).length === 0 && <tr><td colSpan={6} className="text-slate-500">No transactions yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <form action={recordPayment} className="card space-y-3">
          <div className="h2">Record payment</div>
          <input type="hidden" name="lease_id" value={id} />
          <Field label="Amount"><input name="amount" type="number" step="0.01" min="0.01" className="input" required /></Field>
          <Field label="Date"><input name="payment_date" type="date" defaultValue={t} className="input" required /></Field>
          <Field label="Method">
            <select name="method" className="input">{METHODS.map(([v, lbl]) => <option key={v} value={v}>{lbl}</option>)}</select>
          </Field>
          <Field label="Paid by">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <select name="tenant_id" className="input">{tenants.map((x: any) => <option key={x.id} value={x.id}>{fullName(x)}</option>)}</select>
          </Field>
          <Field label="Reference (check / money order #)"><input name="reference" className="input" /></Field>
          <button className="btn">Record payment</button>
        </form>

        <form action={addCharge} className="card space-y-3">
          <div className="h2">Add charge</div>
          <input type="hidden" name="lease_id" value={id} />
          <Field label="Category">
            <select name="category" className="input" defaultValue="OTHER">{CATEGORIES.map(([v, lbl]) => <option key={v} value={v}>{lbl}</option>)}</select>
          </Field>
          <Field label="Description"><input name="description" className="input" required /></Field>
          <Field label="Amount"><input name="amount" type="number" step="0.01" min="0.01" className="input" required /></Field>
          <Field label="Due date"><input name="due_date" type="date" defaultValue={t} className="input" required /></Field>
          <button className="btn">Add charge</button>
        </form>

        <form action={addCredit} className="card space-y-3">
          <div className="h2">Add credit</div>
          <input type="hidden" name="lease_id" value={id} />
          <Field label="Applies to">
            <select name="category" className="input" defaultValue="RENT">{CATEGORIES.map(([v, lbl]) => <option key={v} value={v}>{lbl}</option>)}</select>
          </Field>
          <Field label="Description"><input name="description" className="input" placeholder="e.g. Handyman program — 6 hrs" required /></Field>
          <Field label="Amount"><input name="amount" type="number" step="0.01" min="0.01" className="input" required /></Field>
          <Field label="Date"><input name="credit_date" type="date" defaultValue={t} className="input" required /></Field>
          <button className="btn">Add credit</button>
        </form>
      </div>

      <div className="card overflow-x-auto">
        <div className="h2">Recurring charges</div>
        <table className="table">
          <thead><tr><th>Description</th><th>Category</th><th>Billed</th><th>Day</th><th>From</th><th>To</th><th className="text-right">Amount</th><th /></tr></thead>
          <tbody>
            {(rcs ?? []).map((r) => (
              <tr key={r.id}>
                <td>{r.description}</td><td>{r.category}</td><td>{r.frequency ?? "monthly"}</td><td>{r.day_of_month}</td>
                <td>{date(r.start_date)}</td><td>{r.end_date ? date(r.end_date) : "ongoing"}</td>
                <td className="text-right">{money(r.amount)}</td>
                <td className="text-right">
                  {!r.end_date && (
                    <form action={endRecurringCharge}>
                      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="lease_id" value={id} />
                      <button className="btn-danger">Stop</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {live && (
          <form action={saveRecurringCharge} className="mt-4 grid gap-3 sm:grid-cols-6">
            <input type="hidden" name="lease_id" value={id} />
            <Field label="Category">
              <select name="category" className="input" defaultValue="PET_RENT">{CATEGORIES.map(([v, lbl]) => <option key={v} value={v}>{lbl}</option>)}</select>
            </Field>
            <Field label="Description" className="sm:col-span-2"><input name="description" className="input" placeholder="Pet rent" required /></Field>
            <Field label="Amount"><input name="amount" type="number" step="0.01" min="0.01" className="input" required /></Field>
            <Field label="Billed"><select name="frequency" className="input" defaultValue="monthly"><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option></select></Field>
            <Field label="Day"><input name="day_of_month" type="number" min={1} max={28} defaultValue={l.rent_due_day} className="input" /></Field>
            <Field label="Starting"><input name="start_date" type="date" defaultValue={t} className="input" required /></Field>
            <div><button className="btn-ghost">Add recurring charge</button></div>
          </form>
        )}
      </div>

      <form action={saveLeaseTerm} className="card grid gap-3 sm:grid-cols-4">
        <input type="hidden" name="lease_id" value={id} />
        <div className="h2 sm:col-span-4 mb-0">Term</div>
        <Field label="Term (months)"><input name="term_months" type="number" min={1} className="input" defaultValue={l.term_months ?? ""} /></Field>
        <Field label="End date (blank = month-to-month)"><input name="end_date" type="date" className="input" defaultValue={l.end_date ?? ""} /></Field>
        <label className="flex items-center gap-2 pb-2 text-sm sm:self-end"><input type="checkbox" name="assistance" defaultChecked={!!l.assistance} /> Housing assistance / voucher</label>
        <Field label="Assistance agency"><input name="assistance_agency" className="input" defaultValue={l.assistance_agency ?? ""} /></Field>
        {l.renewal_flag === "renew_needed" && <label className="flex items-center gap-2 text-sm sm:col-span-4"><input type="checkbox" name="renewed" /> Renewed (new lease signed, clear the renewal flag)</label>}
        <div className="sm:col-span-4"><button className="btn-ghost">Save term</button></div>
      </form>

      <div className="card">
        <div className="h2">Lease status</div>
        <div className="flex flex-wrap gap-3">
          {l.status === "active" && (
            <form action={updateLeaseStatus}>
              <input type="hidden" name="lease_id" value={id} /><input type="hidden" name="status" value="eviction" />
              <button className="btn-ghost">Mark in eviction</button>
            </form>
          )}
          {l.status === "eviction" && (
            <form action={updateLeaseStatus}>
              <input type="hidden" name="lease_id" value={id} /><input type="hidden" name="status" value="active" />
              <button className="btn-ghost">Back to active</button>
            </form>
          )}
          {live && (
            <form action={updateLeaseStatus} className="flex items-end gap-2">
              <input type="hidden" name="lease_id" value={id} /><input type="hidden" name="status" value="ended" />
              <Field label="Move-out date"><input name="move_out_date" type="date" defaultValue={t} className="input" /></Field>
              <button className="btn-ghost">End lease</button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
