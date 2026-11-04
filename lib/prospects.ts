import "server-only";
import { supabaseAdmin } from "./supabase/admin";

/** A raw record from the Make applicant datastore (89421). Keys vary per record; everything is kept in `data`. */
export type MakeApplicant = Record<string, unknown> & { applicant_id?: string; key?: string };

const str = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v).trim() || null);
const bool = (v: unknown) => v === true || v === "true" || v === 1 || v === "1";
const int = (v: unknown) => { const n = Number(str(v)); return Number.isFinite(n) ? Math.round(n) : null; };
const num = (v: unknown) => { const n = Number((str(v) ?? "").replace(/[$,]/g, "").replace(/\/.*$/, "")); return Number.isFinite(n) && n > 0 ? n : null; };
const ts = (v: unknown) => { const s = str(v); if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

/** Yearly-looking incomes (≥ 10,000) are divided by 12, per the KB rule. */
function monthlyIncome(rec: MakeApplicant): number | null {
  const n = num(rec.monthly_household_income) ?? num(rec.monthly_income);
  if (n == null) return null;
  return n >= 10000 ? Math.round((n / 12) * 100) / 100 : n;
}

/** Maps one Make record onto the prospects row (sync columns only; pm_* columns are never touched). */
export function mapApplicant(rec: MakeApplicant) {
  const applicant_id = str(rec.applicant_id) ?? str(rec.key) ?? str(rec.phone) ?? str(rec.email);
  if (!applicant_id) return null;
  return {
    applicant_id,
    email: str(rec.email),
    phone: str(rec.phone),
    first_name: str(rec.first_name),
    last_name: str(rec.last_name),
    lead_stage: str(rec.lead_stage) ?? str(rec.stage),
    status: str(rec.status),
    lead_score: int(rec.lead_score),
    conversation_summary: str(rec.conversation_summary),
    ai_notes: str(rec.ai_notes),
    next_action: str(rec.next_action),
    human_review_required: bool(rec.human_review_required),
    review_reason: str(rec.review_reason),
    last_contact: ts(rec.last_contact),
    last_contact_method: str(rec.last_contact_method),
    desired_unit: str(rec.desired_unit) ?? str(rec.showing_unit),
    desired_locations: str(rec.desired_locations),
    monthly_household_income: monthlyIncome(rec),
    monthly_rent_budget: str(rec.monthly_rent_budget) ?? str(rec.monthly_budget),
    move_in_desired: str(rec.move_in_desired) ?? str(rec.move_in_earliest),
    income_verification: str(rec.income_verification),
    bank_statements_received: bool(rec.bank_statements_received),
    bank_statements_verified: bool(rec.bank_statements_verified),
    documents_complete: bool(rec.documents_complete),
    showing_status: str(rec.showing_status),
    showing_datetime: ts(rec.showing_datetime),
    showing_unit: str(rec.showing_unit),
    verbally_qualified: bool(rec.verbally_qualified),
    has_pet: bool(rec.has_pet),
    preferred_language: str(rec.preferred_language),
    drip_stage: str(rec.drip_stage),
    drip_step: int(rec.drip_step),
    drip_status: str(rec.drip_status),
    followup_opt_out: bool(rec.followup_opt_out),
    decline_reason: str(rec.decline_reason),
    owner: str(rec.owner),
    data: rec,
    make_created_at: ts(rec.created_at),
    make_updated_at: ts(rec.updated_at),
    synced_at: new Date().toISOString(),
  };
}

export type Pipeline = "prospect" | "applicant" | "closed";
type PipeIn = { lease_id?: string | null; lead_stage?: string | null; pm_status?: string | null; income_verification?: string | null;
  bank_statements_received?: boolean | null; bank_statements_verified?: boolean | null; showing_status?: string | null };

/** Same rule as the SQL function prospect_pipeline(). */
export function pipelineOf(p: PipeIn): Pipeline {
  const st = (p.lead_stage ?? "").toLowerCase();
  if (p.lease_id || st === "moved in") return "closed";
  if (p.pm_status === "declined" || st === "declined" || st === "not qualified" || p.income_verification === "NOT_APPROVED") return "closed";
  if (p.pm_status === "approved" || p.income_verification === "APPROVED" || p.bank_statements_received || p.bank_statements_verified
      || ["SHOWING_SCHEDULED", "SHOWING_DONE"].includes(p.showing_status ?? "")
      || /application|approved|lease|showing|bank statement/.test(st)) return "applicant";
  return "prospect";
}

/** Upserts Make records in chunks. Returns counts. */
export async function upsertApplicants(records: MakeApplicant[]) {
  const rows = records.map(mapApplicant).filter((r): r is NonNullable<typeof r> => !!r);
  const db = supabaseAdmin();
  let upserted = 0; const errors: string[] = [];
  for (let i = 0; i < rows.length; i += 50) {
    const chunk = rows.slice(i, i + 50);
    const { error } = await db.from("prospects").upsert(chunk, { onConflict: "applicant_id" });
    if (error) errors.push(error.message); else upserted += chunk.length;
  }
  return { received: records.length, upserted, skipped: records.length - rows.length, errors };
}
