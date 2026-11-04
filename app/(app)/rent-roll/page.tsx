import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { Badge } from "@/components/ui";

export default async function RentRoll() {
  const { sb } = await requireStaff();
  const { data } = await sb.from("rent_roll").select("*").order("property_name").order("unit_number");
  const rows = data ?? [];
  return (
    <div className="space-y-4">
      <h1 className="h1">Rent roll</h1>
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
          </tbody>
        </table>
      </div>
    </div>
  );
}
