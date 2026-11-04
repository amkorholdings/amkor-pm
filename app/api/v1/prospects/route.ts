import { NextResponse } from "next/server";
import { authAgent, agentAudit, bad, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { upsertApplicants, type MakeApplicant } from "@/lib/prospects";

export const maxDuration = 60;

const COLS = "id, applicant_id, first_name, last_name, phone, email, lead_stage, status, lead_score, conversation_summary, ai_notes, next_action, human_review_required, review_reason, reviewed_at, last_contact, last_contact_method, desired_unit, desired_locations, monthly_household_income, monthly_rent_budget, move_in_desired, income_verification, bank_statements_received, bank_statements_verified, documents_complete, showing_status, showing_datetime, showing_unit, verbally_qualified, has_pet, preferred_language, drip_stage, drip_step, drip_status, followup_opt_out, decline_reason, owner, pm_status, pm_status_at, pm_notes, terms, unit_id, tenant_id, lease_id, make_updated_at, synced_at";

/** POST /api/v1/prospects — one Make applicant record, {items:[…]} or {records:[…]}. Upserts by applicant_id; pm_* columns are untouched. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return bad("JSON body required");
  const list: unknown = Array.isArray(b) ? b : Array.isArray(b.items) ? b.items : Array.isArray(b.records) ? b.records : [b];
  const records = (list as unknown[]).filter((x): x is MakeApplicant => !!x && typeof x === "object" && !Array.isArray(x));
  if (!records.length) return bad("No records");
  if (records.length > 500) return bad("At most 500 records per call");
  const r = await upsertApplicants(records);
  await agentAudit(agent, "prospects.sync", "prospects", null, { received: r.received, upserted: r.upserted, skipped: r.skipped, errors: r.errors.length });
  return NextResponse.json({ ok: r.errors.length === 0, ...r }, { status: r.errors.length && !r.upserted ? 500 : 200 });
}

/** GET /api/v1/prospects?phone=&email=&applicant_id=&stage=&review=1&pipeline=prospect|applicant&limit=&full=1 */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const sp = new URL(req.url).searchParams;
  const limit = Math.min(500, Number(sp.get("limit") ?? 100) || 100);
  let q = supabaseAdmin().from("prospects").select(sp.get("full") === "1" ? `${COLS}, data` : COLS).order("last_contact", { ascending: false, nullsFirst: false }).limit(limit);
  const phone = (sp.get("phone") ?? "").replace(/\D/g, "");
  if (phone) q = q.eq("phone", phone.length === 10 ? `1${phone}` : phone);
  const email = sp.get("email"); if (email) q = q.eq("email", email.trim().toLowerCase());
  const aid = sp.get("applicant_id"); if (aid) q = q.eq("applicant_id", aid);
  const stage = sp.get("stage"); if (stage) q = q.eq("lead_stage", stage);
  if (sp.get("review") === "1") q = q.eq("human_review_required", true).is("reviewed_at", null);
  const { data, error } = await q;
  if (error) return bad(error.message, 500);
  let rows = (data ?? []) as unknown as Record<string, unknown>[];
  const pipeline = sp.get("pipeline");
  if (pipeline === "prospect" || pipeline === "applicant") {
    const { pipelineOf } = await import("@/lib/prospects");
    rows = rows.filter((r) => pipelineOf(r as Parameters<typeof pipelineOf>[0]) === pipeline);
  }
  return NextResponse.json({ count: rows.length, prospects: rows });
}
