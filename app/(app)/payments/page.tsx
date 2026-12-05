import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money, date, fullName } from "@/lib/format";
import { Stat } from "@/components/ui";

type Lease = { units: { unit_number: string; properties: { name: string } } } | null;
type Tenant = { id: string; first_name: string; last_name: string } | null;
type Checkout = { id: string; created_at: string; method: string; base_cents: number; fee_cents: number; status: string; stripe_payment_intent_id: string | null; stripe_session_id: string | null; failure_reason: string | null; tenants: Tenant; leases: Lease };
type Run = { id: string; run_date: string; created_at: string; base_cents: number; fee_cents: number; status: string; stripe_payment_intent_id: string | null; error: string | null; leases: Lease; autopay_enrollments: { tenant_id: string; tenants: Tenant; payment_methods: { type: string } | null } | null };

type Inbound = { id: string; object_type: string; amount: number; description: string | null; status: string; error: string | null; received_at: string; payment_id: string | null; payments: { lease_id: string; tenants: Tenant; leases: Lease } | null };
const inboundTone: Record<string, string> = {
  posted: "bg-emerald-100 text-emerald-800", pending: "bg-sky-100 text-sky-800", returned: "bg-red-100 text-red-800",
  unlinked: "bg-amber-100 text-amber-800", payout: "bg-slate-100 text-slate-600", error: "bg-red-100 text-red-800",
};

type Row = { key: string; at: string; source: "Portal" | "Autopay"; tenant: Tenant; lease: string; base: number; fee: number; method: string; status: string; stripe: string | null; note: string | null };

const STATUSES = ["paid", "processing", "failed", "disputed", "started", "expired", "skipped"] as const;
const tone: Record<string, string> = {
  paid: "bg-emerald-100 text-emerald-800", processing: "bg-sky-100 text-sky-800", failed: "bg-red-100 text-red-800",
  disputed: "bg-red-100 text-red-800", started: "bg-slate-100 text-slate-700", expired: "bg-slate-100 text-slate-500", skipped: "bg-amber-100 text-amber-800",
};
const label = (l: Lease) => (l ? `${l.units.properties.name} #${l.units.unit_number}` : "");

export default async function OnlinePayments({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const { sb } = await requireStaff();
  const since = new Date(Date.now() - 90 * 86400_000).toISOString();
  const [{ data: cos }, { data: runs }, { data: inbound }] = await Promise.all([
    sb.from("portal_checkouts").select("id, created_at, method, base_cents, fee_cents, status, stripe_payment_intent_id, stripe_session_id, failure_reason, tenants(id, first_name, last_name), leases(units(unit_number, properties(name)))")
      .gte("created_at", since).order("created_at", { ascending: false }).limit(1000).returns<Checkout[]>(),
    sb.from("autopay_runs").select("id, run_date, created_at, base_cents, fee_cents, status, stripe_payment_intent_id, error, leases(units(unit_number, properties(name))), autopay_enrollments(tenant_id, tenants(id, first_name, last_name), payment_methods(type))")
      .gte("created_at", since).order("created_at", { ascending: false }).limit(1000).returns<Run[]>(),
    sb.from("increase_inbound").select("id, object_type, amount, description, status, error, received_at, payment_id, payments(lease_id, tenants(id, first_name, last_name), leases(units(unit_number, properties(name))))")
      .gte("received_at", new Date(Date.now() - 30 * 86400_000).toISOString()).order("received_at", { ascending: false }).limit(300).returns<Inbound[]>(),
  ]);

  const all: Row[] = [
    ...(cos ?? []).map((c): Row => ({ key: `c${c.id}`, at: c.created_at, source: "Portal", tenant: c.tenants, lease: label(c.leases), base: c.base_cents, fee: c.fee_cents, method: c.method === "ach" ? "Bank (ACH)" : "Card", status: c.status, stripe: c.stripe_payment_intent_id ?? c.stripe_session_id, note: c.failure_reason })),
    ...(runs ?? []).map((r): Row => ({ key: `r${r.id}`, at: r.created_at, source: "Autopay", tenant: r.autopay_enrollments?.tenants ?? null, lease: label(r.leases), base: r.base_cents, fee: r.fee_cents, method: r.autopay_enrollments?.payment_methods?.type === "card" ? "Card" : "Bank (ACH)", status: r.status === "succeeded" ? "paid" : r.status === "created" ? "started" : r.status, stripe: r.stripe_payment_intent_id, note: r.error })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const rows = status && (STATUSES as readonly string[]).includes(status) ? all.filter((r) => r.status === status) : all;
  const sum = (s: string, f: "base" | "fee") => all.filter((r) => r.status === s).reduce((n, r) => n + r[f], 0);

  return (
    <div className="space-y-4">
      <h1 className="h1">Online payments</h1>
      <div className="flex flex-wrap items-center gap-4 text-sm text-slate-500">
        <span>Resident-portal checkouts and autopay charges from the last 90 days.</span>
        <Link href="/payments/receipts" className="link">Deposit receipts →</Link>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Collected" value={money(sum("paid", "base") / 100)} sub={`${all.filter((r) => r.status === "paid").length} payments · fees ${money(sum("paid", "fee") / 100)}`} />
        <Stat label="Processing" value={money(sum("processing", "base") / 100)} sub={`${all.filter((r) => r.status === "processing").length} in flight`} />
        <Stat label="Failed" value={String(all.filter((r) => r.status === "failed").length)} sub={money(sum("failed", "base") / 100)} />
        <Stat label="Disputed" value={String(all.filter((r) => r.status === "disputed").length)} sub={money(sum("disputed", "base") / 100)} />
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        <Link href="/payments" className={`badge ${!status ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-700"}`}>all ({all.length})</Link>
        {STATUSES.map((s) => (
          <Link key={s} href={`/payments?status=${s}`} className={`badge ${status === s ? "bg-emerald-700 text-white" : tone[s]}`}>{s} ({all.filter((r) => r.status === s).length})</Link>
        ))}
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Date</th><th>Source</th><th>Tenant</th><th>Unit</th><th>Method</th><th className="text-right">Amount</th><th className="text-right">Fee</th><th>Status</th><th>Stripe</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="whitespace-nowrap">{date(r.at)}</td>
                <td>{r.source}</td>
                <td>{r.tenant ? <Link className="link" href={`/tenants/${r.tenant.id}`}>{fullName(r.tenant)}</Link> : "—"}</td>
                <td className="whitespace-nowrap">{r.lease}</td>
                <td>{r.method}</td>
                <td className="text-right">{money(r.base / 100)}</td>
                <td className="text-right">{r.fee ? money(r.fee / 100) : ""}</td>
                <td><span className={`badge ${tone[r.status] ?? "bg-slate-100 text-slate-700"}`}>{r.status}</span>{r.note && <div className="max-w-[14rem] truncate text-xs text-slate-500" title={r.note}>{r.note}</div>}</td>
                <td className="max-w-[9rem] truncate font-mono text-xs">
                  {r.stripe?.startsWith("pi_") ? <a className="link" href={`https://dashboard.stripe.com/payments/${r.stripe}`} target="_blank" rel="noreferrer">{r.stripe}</a> : r.stripe}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="text-slate-500">Nothing in this view.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 pt-4">
        <h2 className="h2">Cash &amp; bank transfers (Increase)</h2>
        <div className="text-sm text-slate-500">Money received on the units&apos; bank account numbers (Western Union, ACH, wire) in the last 30 days.</div>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead><tr><th>Date</th><th>Unit</th><th>Tenant</th><th className="text-right">Amount</th><th>Status</th><th>Description</th></tr></thead>
            <tbody>
              {(inbound ?? []).map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{date(r.received_at)}</td>
                  <td className="whitespace-nowrap">{r.payments?.leases ? <Link className="link" href={`/leases/${r.payments.lease_id}`}>{label(r.payments.leases)}</Link> : "—"}</td>
                  <td>{r.payments?.tenants ? <Link className="link" href={`/tenants/${r.payments.tenants.id}`}>{fullName(r.payments.tenants)}</Link> : "—"}</td>
                  <td className="text-right">{money(r.amount)}</td>
                  <td><span className={`badge ${inboundTone[r.status] ?? "bg-slate-100 text-slate-700"}`}>{r.status}</span>{r.error && <div className="max-w-[14rem] truncate text-xs text-slate-500" title={r.error}>{r.error}</div>}</td>
                  <td className="max-w-[20rem] truncate text-xs text-slate-600" title={r.description ?? ""}>{r.description}</td>
                </tr>
              ))}
              {(inbound ?? []).length === 0 && <tr><td colSpan={6} className="text-slate-500">No bank transfers in the last 30 days.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
