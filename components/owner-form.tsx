import { saveOwner } from "@/app/(app)/actions";
import { Field } from "./ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function OwnerForm({ o }: { o?: any }) {
  return (
    <form action={saveOwner} className="grid gap-3 sm:grid-cols-3">
      {o && <input type="hidden" name="id" value={o.id} />}
      <Field label="Name" className="sm:col-span-2"><input name="name" className="input" defaultValue={o?.name} required /></Field>
      <Field label="Entity type">
        <select name="entity_type" className="input" defaultValue={o?.entity_type ?? "individual"}>
          <option value="individual">Individual</option><option value="llc">LLC</option><option value="trust">Trust</option><option value="other">Other</option>
        </select>
      </Field>
      <Field label="Email"><input name="email" type="email" className="input" defaultValue={o?.email ?? ""} /></Field>
      <Field label="Phone"><input name="phone" className="input" defaultValue={o?.phone ?? ""} /></Field>
      <Field label="Statement email"><input name="statement_email" type="email" className="input" defaultValue={o?.statement_email ?? ""} /></Field>
      <Field label="Mailing address" className="sm:col-span-3"><input name="mailing_address" className="input" defaultValue={o?.mailing_address ?? ""} /></Field>
      <Field label="Payout method">
        <select name="payout_method" className="input" defaultValue={o?.payout_method ?? "none"}>
          <option value="none">None</option><option value="stripe_connect">Stripe Connect</option><option value="check">Check</option><option value="manual_ach">Manual ACH</option>
        </select>
      </Field>
      <Field label="Stripe account (acct_…)"><input name="stripe_account_id" className="input font-mono" defaultValue={o?.stripe_account_id ?? ""} /></Field>
      <div className="flex flex-col justify-end gap-2 pb-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" name="tax_form_on_file" defaultChecked={!!o?.tax_form_on_file} /> W-9 on file</label>
        {o && <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={o.active !== false} /> Active</label>}
      </div>
      <Field label="Notes" className="sm:col-span-3"><textarea name="notes" rows={2} className="input" defaultValue={o?.notes ?? ""} /></Field>
      <div><button className="btn">{o ? "Save owner" : "Add owner"}</button></div>
    </form>
  );
}
