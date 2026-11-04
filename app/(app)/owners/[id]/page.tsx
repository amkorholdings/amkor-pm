import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { date, today } from "@/lib/format";
import { Field, Flash } from "@/components/ui";
import { OwnerForm } from "@/components/owner-form";
import { addUnitOwner, endUnitOwner } from "../../actions";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default async function OwnerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; message?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const { data: o } = await sb.from("owners").select("*").eq("id", id).maybeSingle();
  if (!o) notFound();
  const [{ data: uo }, { data: units }] = await Promise.all([
    sb.from("unit_owners").select("id, percent, start_date, end_date, notes, units(id, unit_number, properties(name))").eq("owner_id", id).order("end_date", { ascending: false, nullsFirst: true }).order("start_date", { ascending: false }),
    sb.from("units").select("id, unit_number, properties(name)").order("unit_number"),
  ]);
  const unitOpts = ((units ?? []) as any[]).sort((a, b) => `${a.properties?.name} ${a.unit_number}`.localeCompare(`${b.properties?.name} ${b.unit_number}`, undefined, { numeric: true }));

  return (
    <div className="space-y-6">
      <div>
        <Link href="/owners" className="link text-sm">← Owners</Link>
        <h1 className="h1">{o.name} {o.active === false && <span className="badge bg-slate-100 text-slate-600">inactive</span>}</h1>
      </div>
      <Flash error={sp.error} message={sp.message} />

      <div className="card space-y-3">
        <div className="h2">Owner details</div>
        <OwnerForm o={o} />
        <p className="text-xs text-slate-500">Payouts go through Stripe Connect; bank account numbers are never stored here.</p>
      </div>

      <div className="card overflow-x-auto">
        <div className="h2">Units owned</div>
        <table className="table">
          <thead><tr><th>Unit</th><th className="text-right">Percent</th><th>Start</th><th>End</th><th>Notes</th><th /></tr></thead>
          <tbody>
            {((uo ?? []) as any[]).map((r) => (
              <tr key={r.id} className={r.end_date ? "opacity-60" : ""}>
                <td><Link className="link" href={`/units/${r.units?.id}`}>{r.units?.properties?.name} #{r.units?.unit_number}</Link></td>
                <td className="text-right">{Number(r.percent)}%</td>
                <td>{date(r.start_date)}</td>
                <td>{r.end_date ? date(r.end_date) : "current"}</td>
                <td>{r.notes ?? ""}</td>
                <td className="text-right">
                  {!r.end_date && (
                    <form action={endUnitOwner}>
                      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="owner_id" value={id} />
                      <button className="btn-danger">End</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {(uo ?? []).length === 0 && <tr><td colSpan={6} className="text-slate-500">No units assigned.</td></tr>}
          </tbody>
        </table>
        <form action={addUnitOwner} className="mt-4 grid gap-3 sm:grid-cols-5">
          <input type="hidden" name="owner_id" value={id} />
          <Field label="Unit" className="sm:col-span-2">
            <select name="unit_id" className="input" required defaultValue="">
              <option value="" disabled>— choose —</option>
              {unitOpts.map((u) => <option key={u.id} value={u.id}>{u.properties?.name} — {u.unit_number}</option>)}
            </select>
          </Field>
          <Field label="Percent"><input name="percent" type="number" step="0.001" min="0.001" max="100" defaultValue={100} className="input" required /></Field>
          <Field label="Start date"><input name="start_date" type="date" defaultValue={today()} className="input" required /></Field>
          <Field label="Notes"><input name="notes" className="input" /></Field>
          <div className="sm:col-span-5"><button className="btn-ghost">Add unit</button></div>
        </form>
      </div>
    </div>
  );
}
