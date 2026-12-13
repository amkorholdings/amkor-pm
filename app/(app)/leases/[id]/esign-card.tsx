import Link from "next/link";
import { date } from "@/lib/format";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { signedUrl } from "@/lib/documents";
import { docusealConfigured, type Signer } from "@/lib/docuseal";
import { jotformConfigured } from "@/lib/jotform-sign";
import { Badge, Field } from "@/components/ui";
import { deleteEsignRequest, markSignedManually, refreshEsign, resendEsign, sendEsignForm, sendJotformAction, voidEsign } from "../../esign-actions";

/* eslint-disable @typescript-eslint/no-explicit-any */
const TONE: Record<string, string> = {
  not_sent: "bg-slate-100 text-slate-700", sent: "bg-sky-100 text-sky-800", viewed: "bg-sky-100 text-sky-800",
  partially_signed: "bg-amber-100 text-amber-800", completed: "bg-emerald-100 text-emerald-800", manual: "bg-emerald-100 text-emerald-800",
  declined: "bg-red-100 text-red-800", expired: "bg-red-100 text-red-800", voided: "bg-slate-100 text-slate-500", draft: "bg-slate-100 text-slate-700",
};
const label = (s: string) => (s === "manual" ? "signed on paper" : s.replaceAll("_", " "));
const Pill = ({ v }: { v: string }) => <span className={`badge ${TONE[v] ?? "bg-slate-100 text-slate-700"}`}>{label(v)}</span>;
const SIGNER_TONE: Record<string, string> = { completed: "text-emerald-700", declined: "text-red-700", viewed: "text-sky-700", pending: "text-slate-500" };

export async function EsignCard({ lease }: { lease: any }) {
  const id: string = lease.id;
  const db = supabaseAdmin();
  const dsConfigured = docusealConfigured();
  const jfConfigured = jotformConfigured();
  const [{ data: reqs }, { data: manualTpls }, { data: leaseTenants }] = await Promise.all([
    db.from("esign_requests").select("*, esign_templates(key, name)").eq("lease_id", id).order("created_at"),
    db.from("esign_templates").select("key, name").eq("active", true).not("docuseal_template_id", "is", null).not("applies_when", "in", "(always,home_lease,lot_lease,has_pet)").order("sort_order"),
    db.from("lease_tenants").select("is_primary, tenants(id, first_name, last_name, email, phone)").eq("lease_id", id),
  ]);
  const links = new Map<string, string | null>();
  await Promise.all((reqs ?? []).map(async (r) => { if (r.storage_path) links.set(r.id, await signedUrl("lease-documents", r.storage_path, 600)); }));
  const open = (reqs ?? []).filter((r) => ["sent", "viewed", "partially_signed"].includes(r.status));
  const status: string = lease.esign_status ?? "not_sent";
  const canSend = lease.status === "draft" || lease.status === "active";
  const configured = dsConfigured || jfConfigured;

  // Build signer list: tenants (primary first) + landlord last
  const tenants = ((leaseTenants ?? []) as any[])
    .map((lt) => ({ ...lt.tenants, is_primary: !!lt.is_primary }))
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.first_name.localeCompare(b.first_name));
  const signers = [
    ...tenants.map((t, i) => ({
      name: `${t.first_name} ${t.last_name}`.trim(),
      email: t.email ?? "",
      role: i === 0 ? "Tenant" : `Tenant ${i + 1}`,
      order: i + 1,
    })),
    { name: "Amkor Holdings, LLC", email: "manager@amkorholdings.com", role: "Landlord", order: tenants.length + 1 },
  ];

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="h2 mb-0">E-signature</div>
        <Pill v={status} />
        {lease.signed_at && <span className="text-sm text-slate-500">signed {date(lease.signed_at)}</span>}
        {lease.status === "draft" && status !== "completed" && status !== "manual" && <span className="text-sm text-slate-500">This draft lease becomes active when every document is signed.</span>}
      </div>

      {!configured && (
        <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          E-signing isn&apos;t connected yet — add <code>DOCUSEAL_API_KEY</code> in Vercel and set up templates in{" "}
          <Link href="/settings/esign" className="link">Settings → E-signing</Link>. You can still mark the lease signed manually below.
        </div>
      )}

      {(reqs ?? []).length > 0 && (
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Document</th><th>Via</th><th>Status</th><th>Signers</th><th>Sent</th><th>Completed</th><th /></tr></thead>
            <tbody>
              {(reqs ?? []).map((r) => (
                <tr key={r.id} className="align-top">
                  <td>
                    {r.esign_templates?.name ?? "Lease Agreement"}
                    {r.error && <div className="text-xs text-red-700">{r.error}</div>}
                  </td>
                  <td className="whitespace-nowrap">
                    <span className="badge bg-slate-100 text-slate-600 capitalize">{r.provider ?? "docuseal"}</span>
                  </td>
                  <td><Pill v={r.status} />{r.last_event_at && <div className="text-xs text-slate-400">{date(r.last_event_at)}</div>}</td>
                  <td>
                    {(r.signers as Signer[]).map((sg, i) => (
                      <div key={i} className="text-sm">
                        {sg.name} <span className="text-xs text-slate-400">({sg.role})</span>{" "}
                        <span className={`text-xs ${SIGNER_TONE[sg.status] ?? ""}`}>{sg.status === "completed" && sg.completed_at ? `signed ${date(sg.completed_at)}` : sg.status}</span>
                      </div>
                    ))}
                  </td>
                  <td className="whitespace-nowrap">{date(r.sent_at)}</td>
                  <td className="whitespace-nowrap">{date(r.completed_at)}</td>
                  <td className="whitespace-nowrap text-right">
                    <div className="flex flex-wrap justify-end gap-x-3 gap-y-1">
                      {r.docuseal_submission_id && <a className="link text-sm" href={`https://docuseal.com/submissions/${r.docuseal_submission_id}`} target="_blank" rel="noreferrer">DocuSeal</a>}
                      {r.provider === "jotform" && r.external_id && <a className="link text-sm" href={`https://www.jotform.com/sign/${r.external_id}`} target="_blank" rel="noreferrer">Jotform</a>}
                      {links.get(r.id) && <a className="link text-sm" href={links.get(r.id)!} target="_blank" rel="noreferrer">Signed PDF</a>}
                      {["sent", "viewed", "partially_signed", "declined", "expired"].includes(r.status) && configured && (
                        <form action={resendEsign}><input type="hidden" name="request_id" value={r.id} /><button className="btn-ghost">Resend</button></form>
                      )}
                      {r.status !== "completed" && r.status !== "voided" && (
                        <form action={voidEsign}><input type="hidden" name="request_id" value={r.id} /><button className="btn-danger">Void</button></form>
                      )}
                      {r.status === "voided" && (
                        <form action={deleteEsignRequest}><input type="hidden" name="request_id" value={r.id} /><button className="btn-danger text-xs py-0.5 px-2">Delete</button></form>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Send for signature ── */}
      {canSend && (configured || dsConfigured || jfConfigured) && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-4">
          <div className="font-semibold text-sm">Send lease for signature</div>

          {/* Signer preview */}
          {signers.length > 0 && (
            <div className="text-sm space-y-1">
              <div className="label mb-1">Signers — all receive simultaneously</div>
              {signers.map((sg, i) => (
                <div key={i} className="flex items-center gap-2 text-slate-700">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-xs font-bold">✓</span>
                  <span>{sg.name}</span>
                  <span className="text-slate-400 text-xs">({sg.role})</span>
                  {sg.email && <span className="text-slate-400 text-xs">{sg.email}</span>}
                </div>
              ))}
              {open.length > 0 && (
                <div className="mt-1 text-xs text-amber-700">⚠ {open.length} open packet{open.length !== 1 ? "s" : ""} will be voided automatically.</div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            {/* DocuSeal send */}
            {dsConfigured && (
              <form action={sendEsignForm} className="space-y-2">
                <input type="hidden" name="lease_id" value={id} />
                {(manualTpls ?? []).length > 0 && (
                  <div className="text-xs">
                    {(manualTpls ?? []).map((t) => (
                      <label key={t.key} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" name="template_key" value={t.key} /> {t.name}</label>
                    ))}
                  </div>
                )}
                <button className="btn">Send via DocuSeal</button>
              </form>
            )}

            {/* Jotform Sign send */}
            {jfConfigured && (
              <form action={sendJotformAction} className="flex flex-col gap-2">
                <input type="hidden" name="lease_id" value={id} />
                {signers.map((sg, i) => (
                  <span key={i} className="hidden">
                    <input type="hidden" name="signer_name" value={sg.name} />
                    <input type="hidden" name="signer_email" value={sg.email} />
                    <input type="hidden" name="signer_role" value={sg.role} />
                  </span>
                ))}
                <button className="btn btn-secondary">Send via Jotform Sign</button>
              </form>
            )}

            {!dsConfigured && !jfConfigured && (
              <div className="text-sm text-slate-500">
                No e-sign provider configured. Add <code>DOCUSEAL_API_KEY</code> or <code>JOTFORM_API_KEY</code> in{" "}
                <Link href="/settings/esign" className="link">Settings → E-signing</Link>.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Refresh status */}
      {configured && open.length > 0 && (
        <form action={refreshEsign}>
          <input type="hidden" name="lease_id" value={id} />
          <button className="btn-ghost">Refresh status</button>
        </form>
      )}

      {canSend && status !== "completed" && status !== "manual" && (
        <form action={markSignedManually} className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4">
          <input type="hidden" name="lease_id" value={id} />
          <Field label="Signed on paper? Optional scan (PDF/JPG/PNG, max 4 MB)"><input type="file" name="signed_file" accept="application/pdf,image/jpeg,image/png" className="input" /></Field>
          <button className="btn-ghost" title="Marks the lease signed; a draft lease becomes active and the unit occupied.">Mark signed manually</button>
        </form>
      )}
    </div>
  );
}
