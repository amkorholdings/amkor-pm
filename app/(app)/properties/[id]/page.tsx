import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { money } from "@/lib/format";
import { Badge, Flash } from "@/components/ui";
import { PropertyForm, UnitForm } from "@/components/forms";

export default async function PropertyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params;
  const { error } = await searchParams;
  const { sb } = await requireStaff();
  const { data: p } = await sb.from("properties").select("*").eq("id", id).single();
  if (!p) notFound();
  const { data: roll } = await sb.from("rent_roll").select("*").eq("property_id", id).order("unit_number");

  return (
    <div className="space-y-6">
      <div>
        <Link href="/properties" className="link text-sm">← Properties</Link>
        <h1 className="h1">{p.name}</h1>
        <div className="text-sm text-slate-500">{[p.address_line1, p.city, p.state, p.zip].filter(Boolean).join(", ")}</div>
      </div>
      <Flash error={error} />
      <div className="card overflow-x-auto">
        <div className="h2">Units</div>
        <table className="table">
          <thead><tr><th>Unit</th><th>Status</th><th>Beds/Baths</th><th>Tenants</th><th className="text-right">Rent</th><th className="text-right">Balance</th></tr></thead>
          <tbody>
            {(roll ?? []).map((u) => (
              <tr key={u.unit_id}>
                <td><Link className="link" href={`/units/${u.unit_id}`}>#{u.unit_number}</Link></td>
                <td><Badge value={u.lease_status ?? u.unit_status} /></td>
                <td>{u.beds ?? "—"} / {u.baths ?? "—"}</td>
                <td>{u.lease_id ? <Link className="link" href={`/leases/${u.lease_id}`}>{u.tenant_names}</Link> : "—"}</td>
                <td className="text-right">{money(u.rent_amount ?? u.market_rent)}</td>
                <td className="text-right">{u.lease_id ? money(u.balance) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="card">
        <summary className="cursor-pointer font-medium">Add a unit</summary>
        <div className="mt-4"><UnitForm propertyId={p.id} /></div>
      </details>
      <details className="card">
        <summary className="cursor-pointer font-medium">Edit property</summary>
        <div className="mt-4"><PropertyForm p={p} /></div>
      </details>
    </div>
  );
}
