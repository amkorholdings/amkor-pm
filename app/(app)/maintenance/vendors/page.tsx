import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { Field, Flash } from "@/components/ui";
import { saveVendor, reviewVendor } from "../../actions";

type Vendor = { id: string; name: string; trade: string | null; phone: string | null; email: string | null; address: string | null; notes: string | null; is_1099: boolean | null; w9_on_file: boolean | null; active: boolean | null; services?: string | null; service_area?: string | null; website?: string | null; photo_urls?: string[] | null; insured?: boolean | null; license_info?: string | null; rate_notes?: string | null; source?: string | null; review_status?: string | null; created_at?: string | null };

function VendorForm({ v }: { v?: Vendor }) {
  return (
    <form action={saveVendor} className="grid gap-3 sm:grid-cols-3">
      {v && <input type="hidden" name="id" value={v.id} />}
      <Field label="Name"><input name="name" defaultValue={v?.name} className="input" required /></Field>
      <Field label="Trade"><input name="trade" defaultValue={v?.trade ?? ""} className="input" placeholder="plumber, electrician…" /></Field>
      <Field label="Phone"><input name="phone" defaultValue={v?.phone ?? ""} className="input" /></Field>
      <Field label="Email"><input name="email" type="email" defaultValue={v?.email ?? ""} className="input" /></Field>
      <Field label="Address" className="sm:col-span-2"><input name="address" defaultValue={v?.address ?? ""} className="input" /></Field>
      <Field label="Notes" className="sm:col-span-3"><input name="notes" defaultValue={v?.notes ?? ""} className="input" /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_1099" defaultChecked={v ? !!v.is_1099 : true} /> 1099 vendor</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="w9_on_file" defaultChecked={!!v?.w9_on_file} /> W-9 on file</label>
      {v && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="inactive" defaultChecked={v.active === false} /> Inactive</label>}
      <div className="sm:col-span-3"><button className="btn">{v ? "Save vendor" : "Add vendor"}</button></div>
    </form>
  );
}

export default async function Vendors({ searchParams }: { searchParams: Promise<{ error?: string; message?: string }> }) {
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const { data } = await sb.from("vendors").select("*").order("name");
  const all = (data ?? []) as Vendor[];
  const applicants = all.filter((v) => v.review_status === "new");
  const vendors = all.filter((v) => v.review_status !== "new" && v.review_status !== "declined");
  return (
    <div className="space-y-6">
      <div><Link href="/maintenance" className="link text-sm">← Maintenance</Link><h1 className="h1">Vendors</h1></div>
      <Flash error={sp.error} message={sp.message} />
      <div className="card space-y-2 text-sm">
        <div className="font-medium">Vendor sign-up form</div>
        <p className="text-slate-600">Send this link to anyone who wants to do work for us. Their answers and photos land below as new applicants.</p>
        <input readOnly className="input" value="https://amkor-pm.vercel.app/vendor-signup" />
      </div>
      {applicants.length > 0 && (
        <div className="card space-y-4">
          <div className="h2">New applicants ({applicants.length})</div>
          {applicants.map((v) => (
            <div key={v.id} className="space-y-2 border-b border-slate-100 pb-4 last:border-0">
              <div className="font-semibold">{v.name} <span className="font-normal text-slate-500">{v.trade}</span></div>
              <div className="text-sm text-slate-600">{[v.phone, v.email, v.service_area].filter(Boolean).join(" · ")}</div>
              {v.services && <p className="whitespace-pre-wrap text-sm">{v.services}</p>}
              <div className="text-xs text-slate-600">
                {v.website && <a className="link" href={v.website} target="_blank" rel="noopener noreferrer">{v.website}</a>}
                {v.insured !== null && v.insured !== undefined && <span> · Insured: {v.insured ? "yes" : "no"}</span>}
                {v.license_info && <span> · License: {v.license_info}</span>}
                {v.rate_notes && <span> · Rates: {v.rate_notes}</span>}
              </div>
              {v.notes && <p className="text-xs text-slate-500">{v.notes}</p>}
              {(v.photo_urls ?? []).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {(v.photo_urls ?? []).map((u) => <a key={u} href={u} target="_blank" rel="noopener noreferrer"><img src={u} alt="Work sample" className="h-24 w-24 rounded-lg object-cover" /></a>)}
                </div>
              )}
              <div className="flex gap-2">
                <form action={reviewVendor}><input type="hidden" name="id" value={v.id} /><input type="hidden" name="decision" value="approved" /><button className="btn">Approve as vendor</button></form>
                <form action={reviewVendor}><input type="hidden" name="id" value={v.id} /><input type="hidden" name="decision" value="declined" /><button className="btn-ghost">Decline</button></form>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Name</th><th>Trade</th><th>Phone</th><th>Email</th><th>1099</th><th>W-9</th><th>Active</th></tr></thead>
          <tbody>
            {vendors.map((v) => (
              <tr key={v.id}>
                <td colSpan={1}>
                  <details><summary className="link cursor-pointer">{v.name}</summary><div className="mt-3 w-[min(48rem,85vw)]"><VendorForm v={v} /></div></details>
                </td>
                <td>{v.trade}</td><td>{v.phone}</td><td>{v.email}</td>
                <td>{v.is_1099 ? "Yes" : "No"}</td><td>{v.w9_on_file ? "Yes" : "No"}</td><td>{v.active === false ? "No" : "Yes"}</td>
              </tr>
            ))}
            {vendors.length === 0 && <tr><td colSpan={7} className="text-slate-500">No vendors yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <details className="card" open={vendors.length === 0}>
        <summary className="cursor-pointer font-medium">Add a vendor</summary>
        <div className="mt-4"><VendorForm /></div>
      </details>
    </div>
  );
}
