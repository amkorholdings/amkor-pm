import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { Field, Flash } from "@/components/ui";
import { docusealConfigured, listTemplates, ESIGN_VARIABLES, type DsTemplate } from "@/lib/docuseal";
import { saveEsignSettings, saveEsignTemplate } from "../../esign-actions";

export const dynamic = "force-dynamic";

const APPLIES: [string, string][] = [
  ["always", "Every lease"], ["home_lease", "Home leases"], ["lot_lease", "Lot leases"], ["has_pet", "When there's a pet"],
  ["military", "Military households"], ["manual", "Only when chosen (checkbox)"],
];

export default async function EsignSettings({ searchParams }: { searchParams: Promise<{ error?: string; message?: string }> }) {
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const configured = docusealConfigured();
  const [{ data: st }, { data: tpls }] = await Promise.all([
    sb.from("settings").select("docuseal_webhook_key, esign_message").eq("id", 1).single(),
    sb.from("esign_templates").select("*").order("sort_order"),
  ]);
  let remote: DsTemplate[] = [];
  let remoteErr: string | null = null;
  if (configured) { try { remote = await listTemplates(); } catch (e) { remoteErr = (e as Error).message; } }
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.amkorholdings.com";
  const hook = st?.docuseal_webhook_key ? `${base}/api/webhooks/docuseal?key=${st.docuseal_webhook_key}` : null;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/settings" className="link text-sm">← Settings</Link>
        <h1 className="h1">E-signing (DocuSeal)</h1>
        <p className="text-sm text-slate-600">Each lease document is a DocuSeal template. When a lease is sent, every adult tenant gets the documents by email (and text) and Eric signs as Landlord from his email. When every document is signed, a draft lease becomes active.</p>
      </div>
      <Flash error={sp.error} message={sp.message} />

      <div className="card space-y-3">
        <div className="h2">Connection</div>
        <div className="text-sm">
          {configured
            ? remoteErr ? <span className="text-red-700">API key is set but DocuSeal returned an error: {remoteErr}</span>
              : <span className="text-emerald-700">Connected — {remote.length} template{remote.length === 1 ? "" : "s"} found in DocuSeal.</span>
            : <span className="text-amber-800">Not connected. Add <code>DOCUSEAL_API_KEY</code> (DocuSeal → Console → API) in Vercel environment variables and redeploy.</span>}
        </div>
        <form action={saveEsignSettings} className="space-y-3">
          <Field label="Webhook secret (goes in the URL below)">
            <div className="flex gap-2">
              <input name="docuseal_webhook_key" className="input" defaultValue={st?.docuseal_webhook_key ?? ""} autoComplete="off" />
              <button className="btn-ghost" name="generate" value="1" title="Replace with a new random secret">Generate</button>
            </div>
          </Field>
          <Field label="Message sent with every signature request">
            <textarea name="esign_message" rows={4} className="input" defaultValue={st?.esign_message ?? ""} />
          </Field>
          <button className="btn">Save</button>
        </form>
        <div className="text-sm">
          <div className="label">Webhook URL to paste into DocuSeal (Console → Webhooks; turn on form.viewed, form.started, form.completed, form.declined, submission.completed)</div>
          {hook ? <code className="block break-all rounded bg-slate-100 p-2 text-xs">{hook}</code> : <span className="text-slate-500">Save a webhook secret first (press Generate, then Save).</span>}
        </div>
      </div>

      <div className="card space-y-4">
        <div className="h2">Documents</div>
        <p className="text-sm text-slate-600">Turn a document on once its DocuSeal template is chosen. “Field map” is optional: it translates a DocuSeal field name into one of the variables below, e.g. <code>{`{"Tenant Name": "tenant_name"}`}</code>. Fields already named exactly like a variable need no mapping.</p>
        {(tpls ?? []).map((t) => (
          <form key={t.id} action={saveEsignTemplate} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-6">
            <input type="hidden" name="id" value={t.id} />
            <input type="hidden" name="docuseal_template_name" value={t.docuseal_template_name ?? ""} />
            <div className="text-xs text-slate-500 sm:col-span-6">Key: <code>{t.key}</code></div>
            <Field label="Name" className="sm:col-span-2"><input name="name" className="input" defaultValue={t.name} required /></Field>
            <Field label="DocuSeal template" className="sm:col-span-2">
              {remote.length > 0 ? (
                <select name="docuseal_template_id" className="input" defaultValue={t.docuseal_template_id ?? ""}>
                  <option value="">— not set —</option>
                  {t.docuseal_template_id && !remote.some((r) => r.id === t.docuseal_template_id) && <option value={t.docuseal_template_id}>#{t.docuseal_template_id} (not found)</option>}
                  {remote.map((r) => <option key={r.id} value={r.id}>{r.name} (#{r.id})</option>)}
                </select>
              ) : <input name="docuseal_template_id" type="number" min={1} className="input" defaultValue={t.docuseal_template_id ?? ""} placeholder="e.g. 123456" />}
            </Field>
            <Field label="Applies when" className="sm:col-span-2">
              <select name="applies_when" className="input" defaultValue={t.applies_when}>{APPLIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </Field>
            <Field label="Field map (JSON, optional)" className="sm:col-span-4">
              <textarea name="field_map" rows={2} className="input font-mono text-xs" defaultValue={Object.keys(t.field_map ?? {}).length ? JSON.stringify(t.field_map, null, 2) : ""} />
            </Field>
            <div className="flex flex-col justify-end gap-2 sm:col-span-2">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={t.active} /> On</label>
              <div><button className="btn-ghost">Save</button></div>
            </div>
          </form>
        ))}
      </div>

      <div className="card space-y-3">
        <div className="h2">Setting up the templates in DocuSeal</div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>In DocuSeal, create a template from each example PDF (Management Portal → Lease examples).</li>
          <li>Add roles <b>Tenant</b>, <b>Tenant 2</b> (optional) and <b>Landlord</b>, and place signature/date fields for each role.</li>
          <li>Name text fields with the variable names below (or map them above) so they prefill from the lease.</li>
          <li>Come back here, pick the template for each document and switch it on.</li>
        </ol>
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Variable</th><th>Filled with</th></tr></thead>
            <tbody>{ESIGN_VARIABLES.map((v) => <tr key={v.name}><td><code>{v.name}</code></td><td>{v.description}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
