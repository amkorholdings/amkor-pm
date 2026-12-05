import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { date } from "@/lib/format";
import { Badge, Field, Flash } from "@/components/ui";

export const dynamic = "force-dynamic";
const STATUSES = ["new", "assigned", "in_progress", "waiting_parts", "done", "cancelled"];
const PRIOS = ["emergency", "high", "normal", "low"];
const RANK: Record<string, number> = { emergency: 0, high: 1, normal: 2, low: 3 };

type Row = {
  id: string; title: string; priority: string; status: string; reported_at: string; scheduled_for: string | null; tenant_id: string | null;
  units: { unit_number: string } | null; properties: { name: string } | null; vendors: { name: string } | null;
};

export default async function Maintenance({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const status = sp.status ?? "", priority = sp.priority ?? "", property = sp.property ?? "";
  let q = sb.from("maintenance_requests")
    .select("id, title, priority, status, reported_at, scheduled_for, tenant_id, units(unit_number), properties(name), vendors(name)")
    .order("reported_at", { ascending: false }).limit(300);
  if (status === "") q = q.in("status", ["new", "assigned", "in_progress", "waiting_parts"]);
  else if (status !== "all") q = q.eq("status", status);
  if (priority) q = q.eq("priority", priority);
  if (property) q = q.eq("property_id", property);
  const [{ data }, { data: props }] = await Promise.all([q, sb.from("properties").select("id, name").order("name")]);
  const rows = ((data ?? []) as unknown as Row[]).sort((a, b) => (RANK[a.priority] ?? 9) - (RANK[b.priority] ?? 9));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="h1">Maintenance requests</h1>
        <Link className="btn" href="/maintenance/new">New request</Link>
      </div>
      <Flash error={sp.error} message={sp.message} />
      <div className="card">
        <form className="flex flex-wrap items-end gap-2">
          <Field label="Status"><select name="status" defaultValue={status} className="input">
            <option value="">Open (not done)</option><option value="all">All</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}</select></Field>
          <Field label="Priority"><select name="priority" defaultValue={priority} className="input"><option value="">Any</option>{PRIOS.map((p) => <option key={p}>{p}</option>)}</select></Field>
          <Field label="Property"><select name="property" defaultValue={property} className="input"><option value="">All</option>{(props ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <button className="btn">Filter</button>
          {(status || priority || property) && <Link className="btn-ghost" href="/maintenance">Clear</Link>}
        </form>
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Unit</th><th>Request</th><th>Priority</th><th>Status</th><th>Vendor</th><th>Scheduled</th><th>Reported</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{r.properties?.name}{r.units ? ` #${r.units.unit_number}` : ""}</td>
                <td><Link className="link" href={`/maintenance/${r.id}`}>{r.title}</Link></td>
                <td><Badge value={r.priority} /></td>
                <td><Badge value={r.status} /></td>
                <td>{r.vendors?.name ?? <span className="text-slate-400">—</span>}</td>
                <td>{date(r.scheduled_for)}</td>
                <td>{date(r.reported_at)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7} className="text-slate-500">No requests match.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
