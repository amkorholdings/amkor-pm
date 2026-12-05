import { requireTenant } from "@/lib/auth";
import { date } from "@/lib/format";
import { Badge, Flash } from "@/components/ui";
import { t, tenantLang } from "@/lib/portal-i18n";
import { supabaseAdmin } from "@/lib/supabase/admin";
import DirectUpload from "../direct-upload";
import { createRequest, addNote } from "./actions";

type Req = { id: string; title: string; description: string | null; category: string | null; priority: string; status: string; reported_at: string };
type Note = { id: string; request_id: string; author: string | null; body: string | null; created_at: string };

const CATS = ["plumbing", "electrical", "hvac", "appliance", "structural", "pest", "yard", "other"];

/** Links in a note body ("Photos: url url") become clickable. */
function Linkified({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/\S+)/g).map((p, i) => /^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer" className="link">photo</a> : <span key={i}>{p}</span>)}</>;
}

export default async function PortalMaintenance({ searchParams }: { searchParams: Promise<{ error?: string; message?: string }> }) {
  const { error, message } = await searchParams;
  const { sb, tenantId } = await requireTenant();
  const lang = await tenantLang(sb, tenantId);
  const { data: reqs } = await sb.from("maintenance_requests").select("id, title, description, category, priority, status, reported_at").eq("tenant_id", tenantId).order("reported_at", { ascending: false }).limit(50).returns<Req[]>();
  const ids = (reqs ?? []).map((r) => r.id);
  // Tenants have no direct access to maintenance_notes (staff notes are internal): after the ownership-scoped query above,
  // read only the notes the tenant wrote themselves.
  const { data: notes } = ids.length
    ? await supabaseAdmin().from("maintenance_notes").select("id, request_id, author, body, created_at").in("request_id", ids).like("author", "Tenant%").order("created_at").returns<Note[]>()
    : { data: [] as Note[] };

  return (
    <div className="space-y-6">
      <h1 className="h1">{t(lang, "title.maintenance")}</h1>
      <Flash error={error} message={message} />

      <details className="card" open={(reqs ?? []).length === 0}>
        <summary className="h2 cursor-pointer">{t(lang, "btn.newRequest")}</summary>
        <form action={createRequest} className="mt-3 space-y-3">
          <div><label className="label">What&apos;s wrong? (short title)</label><input name="title" className="input" required maxLength={150} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label">Category</label>
              <select name="category" className="input" defaultValue="other">{CATS.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
            <div><label className="label">Priority</label>
              <select name="priority" className="input" defaultValue="normal"><option value="normal">Normal</option><option value="emergency">Emergency</option></select></div>
          </div>
          <p className="text-xs text-amber-800">Emergency = no heat in winter, active leak, no power, no water, lockout, safety. If anyone is in danger call 911.</p>
          <div><label className="label">Describe the problem</label><textarea name="description" className="input" rows={4} required /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enter_ok" /> You may enter my home if I&apos;m not there</label>
          <div><label className="label">Best times to come (optional)</label><input name="best_times" className="input" placeholder="Weekdays after 4pm" /></div>
          <div>
            <label className="label">Photos (up to 4)</label>
            <DirectUpload bucket="maintenance-photos" folder={tenantId} accept="image/*" maxFiles={4} maxMB={10} shrinkImages label="Add photos" />
          </div>
          <button className="btn">{t(lang, "btn.newRequest")}</button>
        </form>
      </details>

      {(reqs ?? []).map((r) => (
        <div key={r.id} className="card space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium">{r.title}</div>
            <div className="flex gap-2"><Badge value={r.priority} /><Badge value={r.status} /></div>
          </div>
          <div className="text-xs text-slate-500">{r.category} · reported {date(r.reported_at)}</div>
          {r.description && <p className="whitespace-pre-wrap text-sm text-slate-700"><Linkified text={r.description} /></p>}
          {(notes ?? []).filter((n) => n.request_id === r.id && !n.body?.startsWith("Photos:")).map((n) => (
            <div key={n.id} className="rounded-lg bg-slate-50 p-2 text-sm"><span className="text-xs text-slate-500">{date(n.created_at)}</span> {n.body}</div>
          ))}
          {!["done", "cancelled"].includes(r.status) && (
            <form action={addNote} className="flex gap-2">
              <input type="hidden" name="request_id" value={r.id} />
              <input name="body" className="input text-sm" placeholder="Add a note or update" required />
              <button className="btn-ghost whitespace-nowrap">{t(lang, "btn.save")}</button>
            </form>
          )}
        </div>
      ))}
      {(reqs ?? []).length === 0 && <div className="text-sm text-slate-500">No requests yet.</div>}
    </div>
  );
}
