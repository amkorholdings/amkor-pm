import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { fullName } from "@/lib/format";
import { Flash } from "@/components/ui";
import { TenantForm } from "@/components/forms";
import { searchAll } from "@/lib/search";
import { SearchResultsView } from "@/components/search-results";

export default async function Tenants({ searchParams }: { searchParams: Promise<{ q?: string; error?: string; message?: string; archived?: string }> }) {
  const { q, error, message, archived } = await searchParams;
  const past = archived === "1";
  const { sb } = await requireStaff();
  let query = sb.from("tenants").select("id, first_name, last_name, phone, email, preferred_language").order("last_name").limit(500);
  query = past ? query.not("archived_at", "is", null) : query.is("archived_at", null);
  if (q) {
    const like = `%${q.replace(/[%,()]/g, "")}%`;
    query = query.or(`first_name.ilike.${like},last_name.ilike.${like},phone.ilike.${like},email.ilike.${like}`);
  }
  const { data } = await query;
  // Numbers (a unit number, phone digits, an amount) also search units and transactions.
  const wide = q && /\d/.test(q) && !past ? await searchAll(sb, q) : null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="h1">{past ? "Past tenants" : "Tenants"}</h1>
        <Link className="link text-sm" href={past ? "/tenants" : "/tenants?archived=1"}>{past ? "← Current tenants" : "View past tenants →"}</Link>
      </div>
      <Flash error={error} message={message} />
      <form className="flex gap-2">{past && <input type="hidden" name="archived" value="1" />}<input name="q" defaultValue={q} placeholder="Search name, phone, email or unit number" className="input max-w-sm" /><button className="btn-ghost">Search</button></form>
      {wide && (wide.units.length > 0 || wide.transactions.length > 0) && <SearchResultsView r={{ ...wide, tenants: [] }} />}
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Language</th></tr></thead>
          <tbody>
            {(data ?? []).map((t) => (
              <tr key={t.id}>
                <td><Link className="link" href={`/tenants/${t.id}`}>{fullName(t)}</Link></td>
                <td>{t.phone}</td><td>{t.email}</td><td>{t.preferred_language}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!past && <details className="card">
        <summary className="cursor-pointer font-medium">Add a tenant</summary>
        <div className="mt-4"><TenantForm /></div>
      </details>}
    </div>
  );
}
