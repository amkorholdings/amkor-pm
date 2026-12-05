import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { money, date, fullName, today } from "@/lib/format";
import { Badge, Field, Flash } from "@/components/ui";
import { UnitForm } from "@/components/forms";
import { PhotoUploader } from "@/components/photo-uploader";
import { createLease, deletePhoto, movePhoto, savePhotoCaption, saveUnitAccount, createUnitBankNumbers } from "../../actions";
import { increaseConfigured } from "@/lib/increase";

export default async function UnitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params;
  const { error } = await searchParams;
  const { sb } = await requireStaff();
  const { data: u } = await sb.from("units").select("*, properties(id, name)").eq("id", id).single();
  if (!u) notFound();
  const { data: leases } = await sb.from("leases")
    .select("id, status, start_date, end_date, rent_amount, lease_tenants(tenants(first_name, last_name))")
    .eq("unit_id", id).order("start_date", { ascending: false });
  const live = (leases ?? []).find((l) => l.status === "active" || l.status === "eviction");
  const { data: tenants } = live ? { data: [] } : await sb.from("tenants").select("id, first_name, last_name").order("last_name");
  const [{ data: owned }, { data: photos }, { data: acct }, { data: bankNums }] = await Promise.all([
    sb.from("unit_owners").select("id, percent, owners(id, name)").eq("unit_id", id).is("end_date", null).order("percent", { ascending: false }),
    sb.from("unit_photos").select("id, url, caption, sort_order").eq("unit_id", id).order("sort_order"),
    sb.from("unit_payment_accounts").select("*").eq("unit_id", id).maybeSingle(),
    sb.from("unit_bank_numbers").select("kind, account_number, routing_number").eq("unit_id", id),
  ]);
  const rentNum = (bankNums ?? []).find((n) => n.kind === "rent");
  const depositNum = (bankNums ?? []).find((n) => n.kind === "deposit");

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/properties/${u.properties.id}`} className="link text-sm">← {u.properties.name}</Link>
        <h1 className="h1">{u.properties.name} #{u.unit_number} <Badge value={u.status} /></h1>
        <div className="text-sm text-slate-500">
          {u.beds ?? "?"} bd / {u.baths ?? "?"} ba{u.sqft ? ` · ${u.sqft} sq ft` : ""} · Market rent {money(u.market_rent)}
          {u.for_sale_price ? ` · For sale ${money(u.for_sale_price)}` : ""}
        </div>
      </div>
      <Flash error={error} />

      <div className="card overflow-x-auto">
        <div className="h2">Leases</div>
        <table className="table">
          <thead><tr><th>Tenants</th><th>Status</th><th>Term</th><th className="text-right">Rent</th></tr></thead>
          <tbody>
            {(leases ?? []).map((l) => (
              <tr key={l.id}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <td><Link className="link" href={`/leases/${l.id}`}>{l.lease_tenants.map((lt: any) => fullName(lt.tenants)).join(", ")}</Link></td>
                <td><Badge value={l.status} /></td>
                <td>{date(l.start_date)} – {l.end_date ? date(l.end_date) : "MTM"}</td>
                <td className="text-right">{money(l.rent_amount)}</td>
              </tr>
            ))}
            {(leases ?? []).length === 0 && <tr><td colSpan={4} className="text-slate-500">No leases yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="h2">Ownership</div>
        {(owned ?? []).length === 0 ? <p className="text-sm text-slate-500">No owners assigned.</p> : (
          <ul className="text-sm">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {(owned as any[]).map((r) => <li key={r.id}><Link className="link" href={`/owners/${r.owners?.id}`}>{r.owners?.name}</Link> — {Number(r.percent)}%</li>)}
          </ul>
        )}
      </div>

      {!live && (
        <div className="card">
          <div className="h2">Start a lease</div>
          <form action={createLease} className="grid gap-3 sm:grid-cols-4">
            <input type="hidden" name="unit_id" value={u.id} />
            <Field label="Existing tenant" className="sm:col-span-2">
              <select name="tenant_id" className="input" defaultValue="">
                <option value="">— none / add new below —</option>
                {(tenants ?? []).map((t) => <option key={t.id} value={t.id}>{fullName(t)}</option>)}
              </select>
            </Field>
            <Field label="Co-tenant (optional)" className="sm:col-span-2">
              <select name="tenant_id" className="input" defaultValue="">
                <option value="">—</option>
                {(tenants ?? []).map((t) => <option key={t.id} value={t.id}>{fullName(t)}</option>)}
              </select>
            </Field>
            <Field label="Or new tenant: first"><input name="new_first_name" className="input" /></Field>
            <Field label="Last"><input name="new_last_name" className="input" /></Field>
            <Field label="Phone"><input name="new_phone" className="input" /></Field>
            <Field label="Email"><input name="new_email" type="email" className="input" /></Field>
            <Field label="Start date"><input name="start_date" type="date" className="input" defaultValue={today()} required /></Field>
            <Field label="End date (blank = MTM)"><input name="end_date" type="date" className="input" /></Field>
            <Field label="Monthly rent"><input name="rent_amount" type="number" step="0.01" className="input" defaultValue={u.market_rent ?? ""} required /></Field>
            <Field label="Rent due day"><input name="rent_due_day" type="number" min={1} max={28} className="input" defaultValue={1} /></Field>
            <Field label="Billed"><select name="rent_frequency" className="input" defaultValue="monthly"><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option></select></Field>
            <Field label="Deposit"><input name="deposit_amount" type="number" step="0.01" className="input" defaultValue={u.deposit ?? ""} /></Field>
            <Field label="Grace days"><input name="grace_days" type="number" className="input" defaultValue={5} /></Field>
            <Field label="Late fee type">
              <select name="late_fee_type" className="input" defaultValue="flat">
                <option value="flat">Flat $</option><option value="percent">% of rent</option><option value="none">None</option>
              </select>
            </Field>
            <Field label="Late fee"><input name="late_fee_amount" type="number" step="0.01" className="input" defaultValue={0} /></Field>
            <Field label="Prorated 1st month ($)"><input name="prorated_first_month" type="number" step="0.01" className="input" /></Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="charge_deposit" defaultChecked /> Charge the deposit to the ledger</label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="assistance" /> Housing assistance / voucher household</label>
            <div className="sm:col-span-4"><button className="btn">Create lease</button></div>
          </form>
          <p className="mt-3 text-xs text-slate-500">
            Rent posts automatically on the due day each month. If the lease starts mid-month, enter the prorated amount; full rent begins on the next due day.
          </p>
        </div>
      )}

      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="h2 mb-0">Listing photos {u.listed ? <Badge value="listed" /> : <span className="badge bg-slate-100 text-slate-600">not advertised</span>}</div>
          {u.listed && <Link href={`/listings/${u.id}`} className="link text-sm" target="_blank">View public listing ↗</Link>}
        </div>
        <PhotoUploader unitId={u.id} />
        {(photos ?? []).length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {(photos ?? []).map((p, i) => (
              <div key={p.id} className="space-y-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={p.caption ?? ""} className="aspect-[4/3] w-full rounded-lg object-cover" />
                <form action={savePhotoCaption} className="flex gap-1">
                  <input type="hidden" name="id" value={p.id} /><input type="hidden" name="unit_id" value={u.id} />
                  <input name="caption" defaultValue={p.caption ?? ""} placeholder="Caption" className="input py-1 text-xs" maxLength={60} />
                  <button className="btn-ghost px-2 py-1 text-xs">Save</button>
                </form>
                <div className="flex gap-1 text-xs">
                  {i > 0 && <form action={movePhoto}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="unit_id" value={u.id} /><input type="hidden" name="dir" value="up" /><button className="btn-ghost px-2 py-1 text-xs">←</button></form>}
                  {i < (photos ?? []).length - 1 && <form action={movePhoto}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="unit_id" value={u.id} /><input type="hidden" name="dir" value="down" /><button className="btn-ghost px-2 py-1 text-xs">→</button></form>}
                  <form action={deletePhoto} className="ml-auto"><input type="hidden" name="id" value={p.id} /><input type="hidden" name="unit_id" value={u.id} /><button className="btn-danger">Delete</button></form>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card space-y-3">
        <div className="h2">Bank account numbers (Western Union / bank transfer)</div>
        <table className="table">
          <thead><tr><th>For</th><th>Routing</th><th>Account</th></tr></thead>
          <tbody>
            <tr><td>Rent</td><td className="font-mono">{rentNum?.routing_number ?? "—"}</td><td className="font-mono font-semibold">{rentNum?.account_number ?? "—"}</td></tr>
            <tr><td>Security deposit</td><td className="font-mono">{depositNum?.routing_number ?? "—"}</td><td className="font-mono font-semibold">{depositNum?.account_number ?? "—"}</td></tr>
          </tbody>
        </table>
        {(!rentNum || !depositNum) && (
          <form action={createUnitBankNumbers} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="unit_id" value={u.id} />
            <button className="btn-ghost" disabled={!increaseConfigured()}>Create account numbers</button>
            <span className="text-xs text-slate-500">{increaseConfigured() ? "The deposit number is created only when a Deposit Trust account is set in Settings." : "Increase isn't connected yet (INCREASE_API_KEY)."}</span>
          </form>
        )}
        <div className="text-xs text-slate-500">Shown only to this unit&apos;s tenants in their portal. Money sent to these numbers posts to the unit&apos;s lease automatically.</div>
      </div>

      <details className="card">
        <summary className="cursor-pointer font-medium">Edit unit &amp; listing details</summary>
        <div className="mt-4"><UnitForm propertyId={u.property_id} u={u} /></div>
      </details>

      <details className="card">
        <summary className="cursor-pointer font-medium">Truliant shared-branch deposit account {acct ? <span className="text-xs text-slate-500">(set)</span> : <span className="text-xs text-amber-700">(not set)</span>}</summary>
        <form action={saveUnitAccount} className="mt-4 grid gap-3 sm:grid-cols-4">
          <input type="hidden" name="unit_id" value={u.id} />
          <Field label="Institution"><input name="institution" className="input" defaultValue={acct?.institution ?? "Truliant Federal Credit Union"} /></Field>
          <Field label="Account holder"><input name="account_name" className="input" defaultValue={acct?.account_name ?? "Amkor Holdings, LLC"} /></Field>
          <Field label="Account number (blank = remove)"><input name="account_number" className="input font-mono" defaultValue={acct?.account_number ?? ""} /></Field>
          <Field label="Note for tenant"><input name="notes" className="input" defaultValue={acct?.notes ?? ""} /></Field>
          <div className="sm:col-span-4 text-xs text-slate-500">Shown only to this unit&apos;s tenants in their portal, on the payment page. Never appears on listings or feeds.</div>
          <div><button className="btn-ghost">Save account</button></div>
        </form>
      </details>
    </div>
  );
}
