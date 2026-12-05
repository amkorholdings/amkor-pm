import { requireTenant } from "@/lib/auth";
import { date, today } from "@/lib/format";
import { Badge, Flash } from "@/components/ui";
import { t, tenantLang } from "@/lib/portal-i18n";
import { DOC_KIND_LABEL, insuranceState, signedUrl, type DocKind } from "@/lib/documents";
import DirectUpload from "../direct-upload";
import { uploadInsurance } from "./actions";

type Lease = { id: string; status: string; insurance_expires_on: string | null; insurance_verified_at: string | null; units: { unit_number: string; properties: { name: string } } };
type Doc = { id: string; lease_id: string; kind: DocKind; title: string; storage_path: string | null; url: string | null; created_at: string; expires_on: string | null };

export default async function PortalDocuments({ searchParams }: { searchParams: Promise<{ error?: string; message?: string }> }) {
  const { error, message } = await searchParams;
  const { sb, tenantId } = await requireTenant();
  const lang = await tenantLang(sb, tenantId);
  const { data: leases } = await sb.from("leases").select("id, status, insurance_expires_on, insurance_verified_at, units(unit_number, properties(name))").neq("status", "ended").returns<Lease[]>();
  const ids = (leases ?? []).map((l) => l.id);
  // RLS: only documents on the tenant's leases (or uploaded by them) come back.
  const { data: docs } = ids.length
    ? await sb.from("lease_documents").select("id, lease_id, kind, title, storage_path, url, created_at, expires_on").in("lease_id", ids).order("created_at", { ascending: false }).returns<Doc[]>()
    : { data: [] as Doc[] };
  const links = new Map<string, string | null>();
  await Promise.all((docs ?? []).map(async (d) => { links.set(d.id, d.storage_path ? await signedUrl("lease-documents", d.storage_path, 600) : d.url); }));
  const now = today();

  return (
    <div className="space-y-6">
      <h1 className="h1">{t(lang, "title.documents")}</h1>
      <Flash error={error} message={message} />
      {(leases ?? []).map((l) => {
        const state = insuranceState(l.insurance_expires_on, now);
        return (
          <div key={l.id} className="space-y-4">
            <div className="card space-y-3">
              <div className="h2">{l.units.properties.name} #{l.units.unit_number} <Badge value={l.status} /></div>
              <ul className="divide-y divide-slate-100 text-sm">
                {(docs ?? []).filter((d) => d.lease_id === l.id).map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div><span className="badge mr-2 bg-slate-100 text-slate-700">{DOC_KIND_LABEL[d.kind] ?? d.kind}</span>{d.title} <span className="text-xs text-slate-500">{date(d.created_at)}</span></div>
                    {links.get(d.id) ? <a href={links.get(d.id)!} target="_blank" rel="noreferrer" className="link">Open</a> : <span className="text-xs text-slate-400">unavailable</span>}
                  </li>
                ))}
                {(docs ?? []).filter((d) => d.lease_id === l.id).length === 0 && <li className="py-2 text-slate-500">No documents yet.</li>}
              </ul>
            </div>
            <div className="card space-y-3">
              <div className="h2">Renters insurance</div>
              <div className={`text-sm ${state === "ok" ? "text-emerald-800" : "text-red-700"}`}>
                {state === "missing" && "We don't have proof of renters insurance on file."}
                {state === "expired" && `Your policy expired ${date(l.insurance_expires_on)}. Please upload a current one.`}
                {state === "ok" && `On file — expires ${date(l.insurance_expires_on)}${l.insurance_verified_at ? " · verified by the office" : " · waiting for the office to verify"}.`}
              </div>
              <form action={uploadInsurance} className="space-y-3">
                <input type="hidden" name="lease_id" value={l.id} />
                <div><label className="label">Policy expiration date</label><input type="date" name="expires_on" className="input max-w-[12rem]" required min={now} /></div>
                <div><label className="label">Proof of insurance (PDF, JPG or PNG, up to 10 MB)</label>
                  <DirectUpload bucket="lease-documents" folder={tenantId} accept="application/pdf,image/jpeg,image/png" maxFiles={1} maxMB={10} label="Choose file" /></div>
                <button className="btn">{t(lang, "btn.upload")}</button>
              </form>
            </div>
          </div>
        );
      })}
      {(leases ?? []).length === 0 && <div className="card text-sm text-slate-600">No open lease is linked to your account.</div>}
    </div>
  );
}
