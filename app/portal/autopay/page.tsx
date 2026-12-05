import Link from "next/link";
import { requireTenant } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { stripeConfigured } from "@/lib/stripe";
import { finishSetup, methodLabel, type SavedMethod } from "@/lib/autopay";
import { Badge, Flash } from "@/components/ui";
import { t, tenantLang, ordinal } from "@/lib/portal-i18n";
import { addMethod, deleteMethod, makeDefault, enroll, turnOff } from "./actions";

type Enr = {
  id: string; lease_id: string; mode: "balance" | "fixed"; fixed_amount: number | null; run_day: number; max_amount: number;
  next_run_on: string | null; payment_methods: Pick<SavedMethod, "type" | "brand" | "bank_name" | "last4"> | null;
};
type Run = { id: string; lease_id: string; run_date: string; base_cents: number; fee_cents: number; status: string; error: string | null };

export default async function PortalAutopay({ searchParams }: { searchParams: Promise<{ setup?: string; session_id?: string; cancelled?: string; error?: string; message?: string }> }) {
  const sp = await searchParams;
  const { sb, tenantId } = await requireTenant();
  const lang = await tenantLang(sb, tenantId);
  const online = stripeConfigured();

  let error = sp.error, message = sp.message;
  if (online && sp.setup === "done" && sp.session_id) {
    try {
      const m = await finishSetup(sp.session_id, tenantId);
      if (m) message = `${methodLabel(m)} was saved.`;
      else error = "We couldn't confirm that payment method yet. If you finished the steps, refresh in a minute.";
    } catch { error = "We couldn't save that payment method. Please try again."; }
  }
  if (sp.cancelled) message = "Nothing was saved.";

  if (!online) {
    return (
      <div className="space-y-4">
        <h1 className="h1">{t(lang, "title.autopay")}</h1>
        <div className="card text-sm text-amber-800">{t(lang, "pay.setup")}</div>
      </div>
    );
  }

  const { data: leases } = await sb.from("leases").select("id, status, rent_due_day, rent_amount, units(unit_number, properties(name))").neq("status", "ended")
    .returns<{ id: string; status: string; rent_due_day: number; rent_amount: number; units: { unit_number: string; properties: { name: string } } }[]>();
  const ids = (leases ?? []).map((l) => l.id);
  const [{ data: methods }, { data: enrs }, { data: runs }] = await Promise.all([
    sb.from("payment_methods").select("*").eq("tenant_id", tenantId).eq("status", "active").order("created_at").returns<SavedMethod[]>(),
    ids.length ? sb.from("autopay_enrollments").select("id, lease_id, mode, fixed_amount, run_day, max_amount, next_run_on, payment_methods(type, brand, bank_name, last4)").in("lease_id", ids).eq("active", true) : Promise.resolve({ data: [] }),
    ids.length ? sb.from("autopay_runs").select("id, lease_id, run_date, base_cents, fee_cents, status, error").in("lease_id", ids).order("run_date", { ascending: false }).limit(60) : Promise.resolve({ data: [] }),
  ]);
  const enrollByLease = new Map(((enrs ?? []) as unknown as Enr[]).map((e) => [e.lease_id, e]));
  const runList = (runs ?? []) as Run[];

  return (
    <div className="space-y-6">
      <h1 className="h1">{t(lang, "title.autopay")}</h1>
      <Flash error={error} message={message} />
      <div className="card space-y-1 text-sm text-slate-600">
        <p>We charge the balance due on the day you pick. Card payments add the card convenience fee; bank payments add the bank fee (see the <Link href="/portal/pay" className="link">Pay page</Link> for current fees).</p>
        <p>You can turn autopay off at any time. If two automatic payments in a row fail, autopay turns itself off and the office is notified.</p>
      </div>

      <div className="card space-y-3">
        <div className="h2">Saved payment methods</div>
        {(methods ?? []).length === 0 && <p className="text-sm text-slate-500">No saved payment methods yet.</p>}
        <ul className="divide-y divide-slate-100">
          {(methods ?? []).map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div>
                <span className="font-medium">{methodLabel(m)}</span>{" "}
                <span className="text-slate-500">{m.type === "card" ? `card${m.exp_month ? ` · exp ${String(m.exp_month).padStart(2, "0")}/${m.exp_year}` : ""}` : "bank account"}</span>
                {m.is_default && <span className="badge ml-2 bg-emerald-100 text-emerald-800">default</span>}
              </div>
              <div className="flex gap-2">
                {!m.is_default && <form action={makeDefault}><input type="hidden" name="id" value={m.id} /><button className="btn-ghost">Make default</button></form>}
                <form action={deleteMethod}><input type="hidden" name="id" value={m.id} /><button className="btn-danger">Remove</button></form>
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <form action={addMethod}><input type="hidden" name="type" value="card" /><button className="btn-ghost">Add a card</button></form>
          <form action={addMethod}><input type="hidden" name="type" value="us_bank_account" /><button className="btn-ghost">Add a bank account</button></form>
        </div>
      </div>

      {(leases ?? []).map((l) => {
        const e = enrollByLease.get(l.id);
        const history = runList.filter((r) => r.lease_id === l.id).slice(0, 6);
        return (
          <div key={l.id} className="card space-y-3">
            <div className="h2">{l.units.properties.name} #{l.units.unit_number} <Badge value={l.status} /></div>
            {e ? (
              <div className="space-y-2 text-sm">
                <div className="rounded-lg bg-emerald-50 p-3 text-emerald-900">
                  Autopay is on — {e.mode === "fixed" ? money(e.fixed_amount) : "the balance due"} on the {ordinal(e.run_day)}
                  {e.payment_methods ? ` via ${methodLabel(e.payment_methods)}` : ""}. Never more than {money(e.max_amount)} per charge.
                  {e.next_run_on && <> Next charge: {date(e.next_run_on)}.</>}
                </div>
                <form action={turnOff}><input type="hidden" name="id" value={e.id} /><button className="btn-danger">Turn off autopay</button></form>
              </div>
            ) : (methods ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">Add a card or bank account above to set up autopay.</p>
            ) : null}
            {(methods ?? []).length > 0 && (
              <form action={enroll} className="space-y-3 border-t border-slate-100 pt-3">
                <div className="text-sm font-medium">{e ? "Change autopay" : t(lang, "btn.autopay")}</div>
                <input type="hidden" name="lease_id" value={l.id} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <div><label className="label">Pay with</label>
                    <select name="method_id" className="input" defaultValue={(methods ?? []).find((m) => m.is_default)?.id}>
                      {(methods ?? []).map((m) => <option key={m.id} value={m.id}>{methodLabel(m)}</option>)}
                    </select></div>
                  <div><label className="label">Day of the month (1–28)</label>
                    <input name="run_day" type="number" min={1} max={28} defaultValue={e?.run_day ?? l.rent_due_day} className="input" required /></div>
                  <div><label className="label">How much</label>
                    <select name="mode" className="input" defaultValue={e?.mode ?? "balance"}>
                      <option value="balance">The balance due that day</option>
                      <option value="fixed">A fixed amount</option>
                    </select></div>
                  <div><label className="label">Fixed amount (if chosen)</label>
                    <input name="fixed_amount" type="number" step="0.01" min="1" defaultValue={e?.fixed_amount ?? ""} placeholder={String(l.rent_amount)} className="input" /></div>
                  <div><label className="label">Never charge more than</label>
                    <input name="max_amount" type="number" step="0.01" min="1" defaultValue={e?.max_amount ?? 5000} className="input" required /></div>
                </div>
                <button className="btn">{e ? t(lang, "btn.save") : t(lang, "btn.autopay")}</button>
              </form>
            )}
            {history.length > 0 && (
              <div className="overflow-x-auto border-t border-slate-100 pt-3">
                <div className="label">Recent autopay charges</div>
                <table className="table">
                  <thead><tr><th>Date</th><th className="text-right">Payment</th><th className="text-right">Fee</th><th>Status</th></tr></thead>
                  <tbody>
                    {history.map((r) => (
                      <tr key={r.id}>
                        <td>{date(r.run_date)}</td>
                        <td className="text-right">{r.base_cents ? money(r.base_cents / 100) : "—"}</td>
                        <td className="text-right">{r.fee_cents ? money(r.fee_cents / 100) : "—"}</td>
                        <td><span className={`badge ${r.status === "succeeded" ? "bg-emerald-100 text-emerald-800" : r.status === "failed" ? "bg-red-100 text-red-800" : r.status === "processing" ? "bg-sky-100 text-sky-800" : "bg-slate-100 text-slate-700"}`}>{r.status}</span>
                          {r.status === "failed" && r.error ? <span className="ml-2 text-xs text-slate-500">{r.error}</span> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
      {(leases ?? []).length === 0 && <div className="card text-sm text-slate-600">No open lease is linked to your account.</div>}
    </div>
  );
}
