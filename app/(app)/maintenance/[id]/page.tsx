import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { date, fullName } from "@/lib/format";
import { Badge, Field, Flash } from "@/components/ui";
import { when } from "@/components/comms";
import { updateMaintenance, addMaintenanceNote } from "../../actions";

export const dynamic = "force-dynamic";
const opt = (a: string[]) => a.map((x) => <option key={x} value={x}>{x.replaceAll("_", " ")}</option>);

export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; message?: string }> }) {
  const { id } = await params;
  const { error, message } = await searchParams;
  const { sb } = await requireStaff();
  const { data: r } = await sb.from("maintenance_requests")
    .select("*, units(id, unit_number), properties(id, name), tenants(id, first_name, last_name, phone)").eq("id", id).maybeSingle();
  if (!r) notFound();
  const [{ data: vendors }, { data: staff }, { data: notes }] = await Promise.all([
    sb.from("vendors").select("id, name, trade, active").order("name"),
    sb.from("profiles").select("id, full_name").in("role", ["manager", "staff"]),
    sb.from("maintenance_notes").select("id, author, body, created_at").eq("request_id", id).order("created_at"),
  ]);
  const vend = (vendors ?? []).filter((v) => v.active || v.id === r.vendor_id);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/maintenance" className="link text-sm">← Maintenance</Link>
        <h1 className="h1">{r.title} <Badge value={r.priority} /> <Badge value={r.status} /></h1>
        <div className="text-sm text-slate-500">
          {r.properties ? <Link className="link" href={`/properties/${r.properties.id}`}>{r.properties.name}</Link> : null}
          {r.units ? <> · <Link className="link" href={`/units/${r.units.id}`}>#{r.units.unit_number}</Link></> : null}
          {r.tenants ? <> · <Link className="link" href={`/tenants/${r.tenants.id}`}>{fullName(r.tenants)}</Link>{r.tenants.phone ? ` ${r.tenants.phone}` : ""}</> : null}
          {" · "}reported {date(r.reported_at)}{r.reported_via ? ` via ${r.reported_via}` : ""}
          {r.completed_at ? ` · completed ${date(r.completed_at)}` : ""}
        </div>
      </div>
      <Flash error={error} message={message} />
      {r.description && <div className="card whitespace-pre-wrap text-sm">{r.description}</div>}

      <form action={updateMaintenance} className="card grid max-w-4xl gap-4 sm:grid-cols-3">
        <input type="hidden" name="id" value={id} />
        <Field label="Status"><select name="status" defaultValue={r.status} className="input">{opt(["new", "assigned", "in_progress", "waiting_parts", "done", "cancelled"])}</select></Field>
        <Field label="Priority"><select name="priority" defaultValue={r.priority} className="input">{opt(["emergency", "high", "normal", "low"])}</select></Field>
        <Field label="Category"><select name="category" defaultValue={r.category} className="input">{opt(["plumbing", "electrical", "hvac", "appliance", "structural", "pest", "yard", "other"])}</select></Field>
        <Field label="Vendor"><select name="vendor_id" defaultValue={r.vendor_id ?? ""} className="input"><option value="">(none)</option>{vend.map((v) => <option key={v.id} value={v.id}>{v.name}{v.trade ? ` — ${v.trade}` : ""}</option>)}</select></Field>
        <Field label="Assigned staff"><select name="assigned_to" defaultValue={r.assigned_to ?? ""} className="input"><option value="">(none)</option>{(staff ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
        <Field label="Scheduled for"><input type="date" name="scheduled_for" defaultValue={r.scheduled_for ?? ""} className="input" /></Field>
        <Field label="Cost"><input name="cost" defaultValue={r.cost ?? ""} inputMode="decimal" className="input" placeholder="0.00" /></Field>
        <Field label="Paid by"><select name="paid_by" defaultValue={r.paid_by ?? "owner"} className="input"><option value="owner">Owner</option><option value="tenant">Tenant (charge back)</option></select></Field>
        <div className="flex items-end"><button className="btn">Save changes</button></div>
      </form>

      <div className="card max-w-4xl">
        <div className="h2">Notes</div>
        <div className="divide-y divide-slate-100">
          {(notes ?? []).map((n) => (
            <div key={n.id} className="py-2 text-sm"><div className="text-xs text-slate-500">{when(n.created_at)} · {n.author}</div><div className="whitespace-pre-wrap">{n.body}</div></div>
          ))}
          {!notes?.length && <p className="text-sm text-slate-500">No notes yet.</p>}
        </div>
        <form action={addMaintenanceNote} className="mt-3 flex gap-2">
          <input type="hidden" name="request_id" value={id} />
          <input name="body" className="input text-sm" placeholder="Add a note (who you called, what was found, parts ordered)" required />
          <button className="btn-ghost whitespace-nowrap">Add note</button>
        </form>
      </div>
    </div>
  );
}
