import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { PropertyForm } from "@/components/forms";

export default async function Properties({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { sb } = await requireStaff();
  const { error } = await searchParams;
  const { data } = await sb.from("properties").select("id, name, city, state, property_type, units(id, status)").order("name");
  return (
    <div className="space-y-6">
      <h1 className="h1">Properties</h1>
      <Flash error={error} />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Name</th><th>Location</th><th>Type</th><th className="text-right">Units</th><th className="text-right">Vacant</th></tr></thead>
          <tbody>
            {(data ?? []).map((p) => (
              <tr key={p.id}>
                <td><Link className="link" href={`/properties/${p.id}`}>{p.name}</Link></td>
                <td>{[p.city, p.state].filter(Boolean).join(", ")}</td>
                <td className="text-xs">{p.property_type.replaceAll("_", " ")}</td>
                <td className="text-right">{p.units.length}</td>
                <td className="text-right">{p.units.filter((u: { status: string }) => u.status === "vacant").length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="card">
        <summary className="cursor-pointer font-medium">Add a property</summary>
        <div className="mt-4"><PropertyForm /></div>
      </details>
    </div>
  );
}
