import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { pipelineOf } from "@/lib/prospects";
import { Field, Flash, Stat } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

export const fmtPhone = (p: string | null | undefined) => {
  const d = (p ?? "").replace(/\D/g, "");
  const t = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return t.length === 10 ? `(${t.slice(0, 3)}) ${t.slice(3, 6)}-${t.slice(6)}` : p ?? "";
};
export const prospectName = (r: Row) => `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim() || fmtPhone(r.phone) || r.email || r.applicant_id;

export function PmBadge({ value }: { value: string | null | undefined }) {
  if (!value) return null;
  const tone = value === "approved" ? "bg-emerald-100 text-emerald-800" : value === "declined" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800";
  const label = value === "approved" ? "Approved" : value === "declined" ? "Declined" : "On hold";
  return <span className={`badge ${tone}`}>{label}</span>;
}
export const ReviewBadge = () => <span className="badge bg-red-100 text-red-800">Review</span>;
export const needsReview = (r: Row) => !!r.human_review_required && !r.reviewed_at;

const COLS = "id, applicant_id, first_name, last_name, phone, email, lead_stage, monthly_household_income, desired_unit, income_verification, showing_status, last_contact, lead_score, human_review_required, reviewed_at, pm_status, lease_id, bank_statements_received, bank_statements_verified, verbally_qualified";

export async function ProspectList({ kind, sp }: { kind: "prospect" | "applicant"; sp: Record<string, string | undefined> }) {
  const { sb } = await requireStaff();
  const base = kind === "prospect" ? "/leasing/prospects" : "/leasing/applicants";
  // Vercel Hobby only allows daily crons, so opening this page refreshes from Make when the mirror is older than 30 minutes.
  const { makeConfigured } = await import("@/lib/make");
  if (makeConfigured()) {
    const { data: last } = await sb.from("prospects").select("synced_at").order("synced_at", { ascending: false }).limit(1).maybeSingle();
    if (!last || Date.now() - new Date(last.synced_at).getTime() > 30 * 60_000) {
      const { syncMake } = await import("@/lib/make-sync");
      await Promise.race([syncMake().catch(() => null), new Promise((r) => setTimeout(r, 20_000))]);
    }
  }
  const q = (sp.q ?? "").trim().replace(/[,()%]/g, " "), stage = sp.stage ?? "", review = sp.review === "1", closed = sp.closed === "1";

  let lq = sb.from("prospects").select(COLS).order("last_contact", { ascending: false, nullsFirst: false }).limit(1500);
  if (q) {
    const d = q.replace(/\D/g, "");
    const ors = [`first_name.ilike.%${q}%`, `last_name.ilike.%${q}%`, `email.ilike.%${q}%`, `phone.ilike.%${q}%`, `desired_unit.ilike.%${q}%`];
    if (d.length >= 4) ors.push(`phone.like.%${d}%`);
    lq = lq.or(ors.join(","));
  }
  if (stage) lq = lq.eq("lead_stage", stage);
  const [{ data }, { data: all }] = await Promise.all([
    lq,
    sb.from("prospects").select("lead_stage, human_review_required, reviewed_at, verbally_qualified, income_verification, lease_id, pm_status, bank_statements_received, bank_statements_verified, showing_status").limit(5000),
  ]);

  const scope = (all ?? []).filter((r: Row) => pipelineOf(r) === kind);
  const stages = [...new Set(scope.map((r: Row) => r.lead_stage).filter(Boolean))].sort() as string[];
  const rows = ((data ?? []) as Row[]).filter((r) => {
    const p = pipelineOf(r);
    if (p !== kind && !(closed && p === "closed")) return false;
    return !review || needsReview(r);
  }).slice(0, 300);

  const qs = (extra: Record<string, string>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, stage, review: review ? "1" : "", closed: closed ? "1" : "", ...extra })) if (v) p.set(k, v);
    const s = p.toString(); return s ? `?${s}` : "";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="h1">{kind === "prospect" ? "Prospects" : "Applicants"}</h1>
          <p className="text-sm text-slate-600">
            {kind === "prospect" ? "Leads still being qualified by Leah." : "Leads who have started documents, a showing or an application."} Synced from the Make applicant datastore.
          </p>
        </div>
        <Link className="btn-ghost" href={kind === "prospect" ? "/leasing/applicants" : "/leasing/prospects"}>{kind === "prospect" ? "See applicants" : "See prospects"}</Link>
      </div>
      <Flash error={sp.error} message={sp.message} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Link href={`${base}?review=1`}><Stat label="Needs review" value={scope.filter(needsReview).length} /></Link>
        <Stat label="Verbally qualified" value={scope.filter((r: Row) => r.verbally_qualified).length} />
        <Stat label="Income approved" value={scope.filter((r: Row) => r.income_verification === "APPROVED").length} />
        <Stat label={kind === "prospect" ? "Prospects" : "Applicants"} value={scope.length} />
      </div>

      <div className="card">
        <form className="flex flex-wrap items-end gap-2">
          <Field label="Search"><input name="q" defaultValue={q} className="input" placeholder="name, phone, email, home" /></Field>
          <Field label="Stage"><select name="stage" defaultValue={stage} className="input"><option value="">All</option>{stages.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" name="review" value="1" defaultChecked={review} /> Needs review</label>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" name="closed" value="1" defaultChecked={closed} /> Include closed</label>
          <button className="btn">Filter</button>
          {(q || stage || review || closed) && <Link className="btn-ghost" href={base}>Clear</Link>}
        </form>
      </div>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Name</th><th>Phone / Email</th><th>Stage</th><th className="text-right">Income</th><th>Desired home</th><th>Income verif.</th><th>Showing</th><th>Last contact</th><th className="text-right">Score</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap"><Link className="link" href={`/leasing/prospects/${r.id}`}>{prospectName(r)}</Link></td>
                <td className="text-xs">{fmtPhone(r.phone)}{r.phone && r.email ? <br /> : null}{r.email}</td>
                <td>{r.lead_stage ?? <span className="text-slate-400">—</span>}</td>
                <td className="text-right">{r.monthly_household_income != null ? money(r.monthly_household_income) : "—"}</td>
                <td>{r.desired_unit ?? "—"}</td>
                <td className="text-xs">{r.income_verification?.replaceAll("_", " ").toLowerCase() ?? "—"}</td>
                <td className="text-xs">{r.showing_status?.replaceAll("_", " ").toLowerCase() ?? "—"}</td>
                <td className="whitespace-nowrap">{date(r.last_contact)}</td>
                <td className="text-right">{r.lead_score ?? "—"}</td>
                <td className="space-x-1 whitespace-nowrap">
                  {needsReview(r) && <ReviewBadge />}
                  <PmBadge value={r.pm_status} />
                  {r.lease_id && <Link className="link text-xs" href={`/leases/${r.lease_id}`}>Lease</Link>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={10} className="text-slate-500">Nobody matches. {!closed && <Link className="link" href={`${base}${qs({ closed: "1" })}`}>Include closed</Link>}</td></tr>}
          </tbody>
        </table>
        {rows.length === 300 && <p className="mt-2 text-xs text-slate-500">Showing the 300 most recent. Narrow the search to see others.</p>}
      </div>
    </div>
  );
}
