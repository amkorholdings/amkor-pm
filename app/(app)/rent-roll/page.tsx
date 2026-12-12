import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { Badge } from "@/components/ui";

const VIEWS = [["all", "All units"], ["occupied", "Occupied"], ["vacant", "Vacant"], ["pastdue", "Past due"]] as const;

/** ?show=occupied | vacant | pastdue narrows the list; the dashboard tiles link here so each number can be traced to its rows. */
export default async function RentRoll({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { sb } = await requireStaff();
  const { show: rawShow } = await searchParams;
  const show = VIEWS.some(([k]) => k === rawShow) ? rawShow : "all";
  const { data } = await sb.from("rent_roll").select("*").order("property_name").order("unit_number");
  const all = data ?? [];
  const rows = all.filter((r) =>
    show === "occupied" ? !!r.lease_id
    : show === "vacant" ? !r.lease_id && r.unit_status === "vacant"
    : show === "pastdue" ? Number(r.past_due) > 0
    : true);
  const totalRent = rows.reduce((s, r) => s + Number(r.rent_amount ?? 0), 0);
  const totalBalance = rows.reduce((s, r) => s + (r.lease_id ? Number(r.balance ?? 0) : 0), 0);
  return (
    <div className="space-y-4">
      <h1 className="h1">Rent roll</h1>
      <div className="flex flex-wrap items-center gap-2">
        {VIEWS.map(([k, label]) => (
          <Link key={k} href={k === "all" ? "/rent-roll" : `/rent-roll?show=${k}`} className={show === k ? "btn" : "btn-ghost"}>{label}</Link>
        ))}
        <span className="text-sm text-slate-500">{rows.length} of {all.length} units</span>
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Property</th><th>Unit</th><th>Status</th><th>Tenants</th><th>Lease</th><th className="text-right">Rent</th><th className="text-right">Balance</th><th>Last paid</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.unit_id}>
                <td>{r.property_name}</td>
                <td><Link className="link" href={`/units/${r.unit_id}`}>#{r.unit_number}</Link></td>
                <td><Badge value={r.lease_status ?? r.unit_status} /></td>
                <td>{r.lease_id ? <Link className="link" href={`/leases/${r.lease_id}`}>{r.tenant_names}</Link> : "—"}</td>
                <td className="whitespace-nowrap text-xs">{r.lease_id ? `${date(r.start_date)} – ${r.end_date ? date(r.end_date) : "MTM"}` : ""}</td>
                <td className="text-right">{r.rent_amount != null ? money(r.rent_amount) : r.market_rent ? <span className="text-slate-400">{money(r.market_rent)}</span> : "—"}</td>
                <td className={`text-right ${Number(r.balance) > 0 ? "font-medium text-red-700" : ""}`}>{r.lease_id ? money(r.balance) : ""}</td>
                <td className="text-xs">{date(r.last_payment_date)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="text-slate-500">Nothing in this view.</td></tr>}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td colSpan={5}>Total ({rows.length} units)</td>
              <td className="text-right">{money(totalRent)}</td>
              <td className="text-right">{money(totalBalance)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
