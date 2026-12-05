import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { Field, Flash } from "@/components/ui";
import { createMaintenance } from "../../actions";

export default async function NewRequest({ searchParams }: { searchParams: Promise<{ error?: string; unit_id?: string }> }) {
  const { error, unit_id } = await searchParams;
  const { sb } = await requireStaff();
  const { data: units } = await sb.from("units").select("id, unit_number, properties(name)").order("unit_number").limit(1000);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list = ((units ?? []) as any[]).sort((a, b) => (a.properties?.name ?? "").localeCompare(b.properties?.name ?? "") || a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true }));
  return (
    <div className="space-y-6">
      <div><Link href="/maintenance" className="link text-sm">← Maintenance</Link><h1 className="h1">New maintenance request</h1></div>
      <Flash error={error} />
      <form action={createMaintenance} className="card grid max-w-3xl gap-4 sm:grid-cols-2">
        <Field label="Unit" className="sm:col-span-2"><select name="unit_id" className="input" defaultValue={unit_id ?? ""}>
          <option value="">(none)</option>{list.map((u) => <option key={u.id} value={u.id}>{u.properties?.name} #{u.unit_number}</option>)}</select></Field>
        <Field label="Title" className="sm:col-span-2"><input name="title" className="input" required placeholder="e.g. Kitchen faucet leaking" /></Field>
        <Field label="Description" className="sm:col-span-2"><textarea name="description" rows={4} className="input" /></Field>
        <Field label="Category"><select name="category" defaultValue="other" className="input">{["plumbing", "electrical", "hvac", "appliance", "structural", "pest", "yard", "other"].map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Priority"><select name="priority" defaultValue="normal" className="input">{["emergency", "high", "normal", "low"].map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Reported via"><select name="reported_via" defaultValue="staff" className="input">{["staff", "sms", "call", "email", "portal"].map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Scheduled for"><input type="date" name="scheduled_for" className="input" /></Field>
        <div className="sm:col-span-2"><button className="btn">Log request</button></div>
      </form>
      <p className="text-xs text-slate-500">The tenant is filled in from the unit&apos;s current lease. An emergency adds an item to Communications &rarr; Needs attention.</p>
    </div>
  );
}
