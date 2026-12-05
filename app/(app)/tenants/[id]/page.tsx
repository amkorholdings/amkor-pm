import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { money, date, fullName } from "@/lib/format";
import { Badge, Flash } from "@/components/ui";
import { TenantForm } from "@/components/forms";
import { createPortalLogin, invitePortal, linkPortalUser, addCommNote, archiveTenant } from "../../actions";
import { Timeline, type Comm } from "@/components/comms";
import { methodLabel, type SavedMethod } from "@/lib/autopay";
import { DOC_KIND_LABEL, insuranceState, signedUrl, type DocKind, DOC_KINDS } from "@/lib/documents";
import DirectUpload from "@/app/portal/direct-upload";
import { verifyInsurance, uploadDocument } from "./documents-actions";

export default async function TenantPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; message?: string; docs?: string; docs_error?: string }> }) {
  const { id } = await params;
  const { error, message, docs: docsMsg, docs_error: docsErr } = await searchParams;
  const { sb } = await requireStaff();
  const { data: t } = await sb.from("tenants").select("*").eq("id", id).single();
  if (!t) notFound();
  const { data: lts } = await sb.from("lease_tenants")
    .select("leases(id, status, start_date, end_date, rent_amount, insurance_expires_on, insurance_verified_at, units(unit_number, properties(name)))").eq("tenant_id", id);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leases = (lts ?? []).map((x: any) => x.leases);
  const { data: bal } = leases.length
    ? await sb.from("lease_balances").select("lease_id, balance").in("lease_id", leases.map((l) => l.id))
    : { data: [] };
  const balances = new Map((bal ?? []).map((b) => [b.lease_id, b.balance]));
  const { data: comms } = await sb.from("communications").select("*").eq("tenant_id", id).order("occurred_at", { ascending: false }).limit(100);
  const [{ data: linked }, { data: unlinked }] = await Promise.all([
    sb.from("profiles").select("id, full_name, created_at").eq("tenant_id", id),
    sb.from("profiles").select("id, full_name, created_at").eq("role", "tenant").is("tenant_id", null).order("created_at", { ascending: false }).limit(50),
  ]);

  const leaseIds = leases.map((l) => l.id);
  const [{ data: methods }, { data: enrolls }, { data: ldocs }] = await Promise.all([
    sb.from("payment_methods").select("*").eq("tenant_id", id).eq("status", "active").order("created_at").returns<SavedMethod[]>(),
    leaseIds.length ? sb.from("autopay_enrollments").select("id, lease_id, mode, fixed_amount, run_day, max_amount, active, next_run_on, paused_reason, payment_methods(type, brand, bank_name, last4)").in("lease_id", leaseIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
    leaseIds.length ? sb.from("lease_documents").select("id, lease_id, kind, title, storage_path, url, created_at, expires_on").in("lease_id", leaseIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
  ]);
  type Enr = { id: string; lease_id: string; mode: string; fixed_amount: number | null; run_day: number; max_amount: number; active: boolean; next_run_on: string | null; paused_reason: string | null; payment_methods: Pick<SavedMethod, "type" | "brand" | "bank_name" | "last4"> | null };
  const docLinks = new Map<string, string | null>();
  await Promise.all((ldocs ?? []).map(async (d) => { docLinks.set(d.id, d.storage_path ? await signedUrl("lease-documents", d.storage_path, 600) : d.url); }));
  const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const leaseLabel = (l: { units: { unit_number: string; properties: { name: string } } }) => `${l.units.properties.name} #${l.units.unit_number}`;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/tenants" className="link text-sm">← Tenants</Link>
        <h1 className="h1">{fullName(t)}</h1>
        <div className="text-sm text-slate-500">{[t.phone, t.email].filter(Boolean).join(" · ")}</div>
        {t.archived_at && <div className="mt-1 text-sm text-amber-800">Past tenant — archived {date(t.archived_at)}</div>}
        <form action={archiveTenant} className="mt-2">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="archive" value={t.archived_at ? "0" : "1"} />
          <button className="btn-ghost">{t.archived_at ? "Unarchive" : "Archive (move to past tenants)"}</button>
        </form>
      </div>
      <Flash error={error} />
      {message && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
          <div className="mb-1 font-medium">Done. Copy this and text it to the tenant:</div>
          <textarea readOnly className="input bg-white" rows={3} defaultValue={message} />
        </div>
      )}
      <div className="card overflow-x-auto">
        <div className="h2">Leases</div>
        <table className="table">
          <thead><tr><th>Unit</th><th>Status</th><th>Term</th><th className="text-right">Rent</th><th className="text-right">Balance</th></tr></thead>
          <tbody>
            {leases.map((l) => (
              <tr key={l.id}>
                <td><Link className="link" href={`/leases/${l.id}`}>{l.units.properties.name} #{l.units.unit_number}</Link></td>
                <td><Badge value={l.status} /></td>
                <td>{date(l.start_date)} – {l.end_date ? date(l.end_date) : "MTM"}</td>
                <td className="text-right">{money(l.rent_amount)}</td>
                <td className="text-right">{money(balances.get(l.id))}</td>
              </tr>
            ))}
            {leases.length === 0 && <tr><td colSpan={5} className="text-slate-500">No leases. Start one from a vacant unit.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card space-y-3">
        <div className="h2">Resident portal access</div>
        {(linked ?? []).length > 0 ? (
          <ul className="space-y-1 text-sm">
            {(linked ?? []).map((p) => (
              <li key={p.id} className="flex items-center gap-3">
                <span>✓ {p.full_name ?? "Login"} <span className="text-xs text-slate-500">linked {date(p.created_at)}</span></span>
                <form action={linkPortalUser}><input type="hidden" name="tenant_id" value={id} /><input type="hidden" name="unlink_user_id" value={p.id} /><button className="btn-danger">Unlink</button></form>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-600">No portal login yet. &quot;Create login&quot; makes one with a temporary password you text them — no email needed. They&apos;ll choose their own password at first sign-in.</p>}
        <div className="flex flex-wrap items-end gap-3">
          <form action={createPortalLogin}><input type="hidden" name="tenant_id" value={id} /><button className="btn">{(linked ?? []).length ? "Reset password (text it)" : "Create login (text it)"}</button></form>
          <form action={invitePortal}><input type="hidden" name="tenant_id" value={id} /><button className="btn-ghost" disabled={!t.email}>Email an invite instead</button></form>
          {(unlinked ?? []).length > 0 && (
            <form action={linkPortalUser} className="flex items-end gap-2">
              <input type="hidden" name="tenant_id" value={id} />
              <div><label className="label">Or link an existing login</label>
                <select name="user_id" className="input">{(unlinked ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name ?? p.id}</option>)}</select></div>
              <button className="btn-ghost">Link</button>
            </form>
          )}
        </div>
      </div>
      <div className="card space-y-4">
        <div className="h2">Portal &amp; payments</div>
        <Flash error={docsErr} message={docsMsg} />
        <div>
          <div className="label">Saved payment methods</div>
          {(methods ?? []).length ? (
            <ul className="text-sm">{(methods ?? []).map((m) => <li key={m.id}>{methodLabel(m)} <span className="text-slate-500">{m.type === "card" ? "card" : "bank"}{m.is_default ? " · default" : ""}</span></li>)}</ul>
          ) : <p className="text-sm text-slate-500">None. The tenant adds them in the portal under Autopay.</p>}
        </div>
        <div>
          <div className="label">Autopay</div>
          {((enrolls ?? []) as unknown as Enr[]).length ? (
            <ul className="space-y-1 text-sm">
              {((enrolls ?? []) as unknown as Enr[]).map((e) => (
                <li key={e.id}>
                  {leaseLabel(leases.find((l) => l.id === e.lease_id)!)}:{" "}
                  {e.active ? <span className="text-emerald-800">on — {e.mode === "fixed" ? money(e.fixed_amount) : "balance due"} on day {e.run_day}, max {money(e.max_amount)}{e.payment_methods ? ` via ${methodLabel(e.payment_methods)}` : ""}{e.next_run_on ? `, next ${date(e.next_run_on)}` : ""}</span>
                    : <span className="text-slate-500">off{e.paused_reason ? ` — ${e.paused_reason}` : ""}</span>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-500">Not enrolled.</p>}
        </div>
        <div>
          <div className="label">Renters insurance</div>
          {leases.filter((l) => l.status !== "ended").map((l) => {
            const st = insuranceState(l.insurance_expires_on, todayIso);
            return (
              <div key={l.id} className="flex flex-wrap items-center gap-3 text-sm">
                <span>{leaseLabel(l)}:</span>
                <span className={st === "ok" ? "text-emerald-800" : "text-red-700"}>
                  {st === "missing" ? "missing" : st === "expired" ? `expired ${date(l.insurance_expires_on)}` : `expires ${date(l.insurance_expires_on)}`}
                  {l.insurance_verified_at && st !== "missing" ? ` · verified ${date(l.insurance_verified_at)}` : st !== "missing" ? " · not verified" : ""}
                </span>
                {l.insurance_expires_on && !l.insurance_verified_at && (
                  <form action={verifyInsurance}><input type="hidden" name="tenant_id" value={id} /><input type="hidden" name="lease_id" value={l.id} /><button className="btn-ghost">Verified</button></form>
                )}
              </div>
            );
          })}
        </div>
        <div>
          <div className="label">Documents</div>
          <ul className="divide-y divide-slate-100 text-sm">
            {(ldocs ?? []).map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span><span className="badge mr-2 bg-slate-100 text-slate-700">{DOC_KIND_LABEL[d.kind as DocKind] ?? d.kind}</span>{d.title} <span className="text-xs text-slate-500">{date(d.created_at)}{d.expires_on ? ` · expires ${date(d.expires_on)}` : ""}</span></span>
                {docLinks.get(d.id) && <a href={docLinks.get(d.id)!} target="_blank" rel="noreferrer" className="link text-xs">Open</a>}
              </li>
            ))}
            {(ldocs ?? []).length === 0 && <li className="py-1 text-slate-500">No documents yet.</li>}
          </ul>
          {leases.length > 0 && (
            <form action={uploadDocument} className="mt-3 grid gap-2 sm:grid-cols-2">
              <input type="hidden" name="tenant_id" value={id} />
              <div><label className="label">Lease</label>
                <select name="lease_id" className="input">{leases.map((l) => <option key={l.id} value={l.id}>{leaseLabel(l)} ({l.status})</option>)}</select></div>
              <div><label className="label">Type</label>
                <select name="kind" className="input" defaultValue="other">{DOC_KINDS.map((k) => <option key={k} value={k}>{DOC_KIND_LABEL[k]}</option>)}</select></div>
              <div><label className="label">Title</label><input name="title" className="input" placeholder="Signed lease 2026" /></div>
              <div><label className="label">Expires (insurance only)</label><input name="expires_on" type="date" className="input" /></div>
              <div className="sm:col-span-2 flex items-end gap-3">
                <DirectUpload bucket="lease-documents" folder={id} accept="application/pdf,image/*,.doc,.docx" maxFiles={1} maxMB={25} label="Choose file" />
                <button className="btn">Upload document</button>
              </div>
            </form>
          )}
        </div>
      </div>
      <div className="card"><div className="h2">Details</div><TenantForm t={t} /></div>
      <div className="card">
        <div className="flex items-center justify-between"><div className="h2">Communications</div><Link className="link text-xs" href={`/communications?q=${encodeURIComponent(t.phone ?? t.email ?? fullName(t))}`}>Open in Communications</Link></div>
        <form action={addCommNote} className="mb-3 flex gap-2">
          <input type="hidden" name="tenant_id" value={id} /><input type="hidden" name="thread_key" value={(t.phone ?? "").replace(/\D/g, "").replace(/^(\d{10})$/, "1$1") || t.email || ""} />
          <input name="body" className="input text-sm" placeholder="Add a note (call you made, promise they gave, anything the agents should know)" required />
          <button className="btn-ghost whitespace-nowrap">Add note</button>
        </form>
        <Timeline items={(comms ?? []) as Comm[]} showPerson={false} empty="No texts, calls or emails on file for this tenant yet." />
      </div>
    </div>
  );
}
