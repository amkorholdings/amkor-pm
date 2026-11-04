import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { Badge } from "@/components/ui";

export default async function Leases({ searchParams }: { searchParams: Promise<{ status?: string; renewal?: string }> }) {
  const { status = "live", renewal } = await searchParams;
  const { sb } = await requireStaff();
  let q = sb.from("leases").select("id, status, start_date, end_date, rent_amount, units(unit_number, properties(name)), renewal_flag, lease_tenants(tenants(first_name, last_name))").order("start_date", { ascending: false });
  if (renewal === "1") q = q.eq("renewal_flag", "renew_needed");
  else if (status === "live") q = q.in("status", ["active", "eviction"]);
  else if (status !== "all") q = q.eq("status", status);
  const [{ data }, { count: renewals }] = await Promise.all([
    q, sb.from("leases").select("id", { count: "exact", head: true }).eq("renewal_flag", "renew_needed"),
  ]);
  const tabs = [["live", "Current"], ["eviction", "Eviction"], ["ended", "Ended"], ["all", "All"]];
  return (
    <div className="space-y-4">
      <h1 className="h1">Leases</h1>
      <div className="flex gap-2">
        {tabs.map(([v, lbl]) => <Link key={v} href={`/leases?status=${v}`} className={v === status && renewal !== "1" ? "btn" : "btn-ghost"}>{lbl}</Link>)}
        <Link href="/leases?renewal=1" className={renewal === "1" ? "btn" : "btn-ghost"}>Renewals needed{renewals ? ` (${renewals})` : ""}</Link>
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Tenants</th><th>Unit</th><th>Status</th><th>Term</th><th className="text-right">Rent</th></tr></thead>
          <tbody>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {(data ?? []).map((l: any) => (
              <tr key={l.id}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <td><Link className="link" href={`/leases/${l.id}`}>{l.lease_tenants.map((x: any) => `${x.tenants.first_name} ${x.tenants.last_name}`).join(", ")}</Link></td>
                <td>{l.units.properties.name} #{l.units.unit_number}</td>
                <td><Badge value={l.status} />{l.renewal_flag === "renew_needed" && <span className="badge ml-1 bg-red-100 text-red-800">renewal needed</span>}</td>
                <td>{date(l.start_date)} – {l.end_date ? date(l.end_date) : "MTM"}</td>
                <td className="text-right">{money(l.rent_amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
