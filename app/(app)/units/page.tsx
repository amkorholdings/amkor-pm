import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money } from "@/lib/format";
import { Badge, Flash } from "@/components/ui";

type Unit = {
  id: string; unit_number: string; kind: string | null; beds: number | null; baths: number | null; status: string;
  market_rent: number | null; listed: boolean; properties: { name: string } | null;
};
type RR = { unit_id: string; tenant_names: string | null; lease_id: string | null; balance: number | null };

export default async function Units({ searchParams }: { searchParams: Promise<{ listed?: string; error?: string }> }) {
  const { listed, error } = await searchParams;
  const { sb } = await requireStaff();
  let q = sb.from("units").select("id, unit_number, kind, beds, baths, status, market_rent, listed, properties(name)").order("unit_number").limit(1000);
  if (listed === "1") q = q.eq("listed", true);
  if (listed === "0") q = q.eq("listed", false);
  const [{ data }, { data: rr }] = await Promise.all([q, sb.from("rent_roll").select("unit_id, tenant_names, lease_id, balance")]);
  const tenants = new Map(((rr ?? []) as RR[]).map((r) => [r.unit_id, r]));
  const rows = ((data ?? []) as unknown as Unit[]).sort((a, b) =>
    (a.properties?.name ?? "").localeCompare(b.properties?.name ?? "") || a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true }));
  const tab = (href: string, label: string, on: boolean) => (
    <Link href={href} className={`rounded-lg px-3 py-1.5 text-sm ${on ? "bg-emerald-700 font-medium text-white" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{label}</Link>
  );
  return (
    <div className="space-y-6">
      <h1 className="h1">Units</h1>
      <Flash error={error} />
      <div className="flex gap-2">
        {tab("/units", "All", !listed)}
        {tab("/units?listed=1", "Listed", listed === "1")}
        {tab("/units?listed=0", "Unlisted", listed === "0")}
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Property</th><th>Unit</th><th>Kind</th><th>Bd / Ba</th><th>Status</th><th className="text-right">Market rent</th><th>Listed</th><th>Tenant</th><th className="text-right">Balance</th></tr></thead>
          <tbody>
            {rows.map((u) => {
              const r = tenants.get(u.id);
              return (
                <tr key={u.id}>
                  <td>{u.properties?.name}</td>
                  <td><Link className="link" href={`/units/${u.id}`}>#{u.unit_number}</Link></td>
                  <td className="text-xs">{u.kind?.replaceAll("_", " ")}</td>
                  <td>{u.beds ?? "?"} / {u.baths ?? "?"}</td>
                  <td><Badge value={u.status} /></td>
                  <td className="text-right">{u.market_rent ? money(u.market_rent) : "—"}</td>
                  <td>{u.listed ? "Yes" : "No"}</td>
                  <td>{r?.lease_id ? <Link className="link" href={`/leases/${r.lease_id}`}>{r.tenant_names}</Link> : <span className="text-slate-400">—</span>}</td>
                  <td className="text-right">{r?.lease_id ? money(r.balance) : ""}</td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={9} className="text-slate-500">No units match.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
