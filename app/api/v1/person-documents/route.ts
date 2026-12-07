import { NextResponse } from "next/server";
import { authAgent, bad, isResponse, agentAudit } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { findPerson, phoneKey } from "@/lib/review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS = ["income_report", "application", "id_check", "other"];

/**
 * POST /api/v1/person-documents   (write key)
 * {phone, kind: income_report|application|id_check|other, title?, url?, summary?, data?, name?, email?, source?}
 * Files a document on the applicant's / tenant's AmkorPM file. An income_report REPLACES the person's previous report
 * (one current report per person); other kinds are added (same url = updated in place).
 */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return bad("Body must be JSON"); }
  const key = phoneKey(b.phone as string);
  const kind = String(b.kind ?? "");
  if (!key) return bad("phone is required");
  if (!KINDS.includes(kind)) return bad(`kind must be one of ${KINDS.join(", ")}`);
  if (!b.url && !b.summary) return bad("url or summary is required");
  const db = supabaseAdmin();
  const person = await findPerson(db, key);
  const row = {
    phone: `+1${key}`, phone_key: key, email: (b.email as string) ?? person.email, subject_name: (b.name as string) || person.name,
    prospect_id: person.prospect_id, tenant_id: person.tenant_id, kind,
    title: b.title ? String(b.title).slice(0, 300) : null, url: b.url ? String(b.url).slice(0, 1000) : null,
    summary: b.summary ? String(b.summary).slice(0, 8000) : null, data: (b.data && typeof b.data === "object" ? b.data : {}) as object,
    source: String(b.source ?? agent.name).slice(0, 80), updated_at: new Date().toISOString(),
  };
  let existing: { id: string } | null = null;
  if (kind === "income_report") {
    ({ data: existing } = await db.from("person_documents").select("id").eq("kind", kind).eq("phone_key", key).maybeSingle());
  } else if (row.url) {
    ({ data: existing } = await db.from("person_documents").select("id").eq("kind", kind).eq("phone_key", key).eq("url", row.url).maybeSingle());
  }
  const res = existing
    ? await db.from("person_documents").update({ ...row, created_at: new Date().toISOString() }).eq("id", existing.id).select("id").single()
    : await db.from("person_documents").insert(row).select("id").single();
  if (res.error) return bad(res.error.message, 500);
  await agentAudit(agent, existing ? "replace" : "create", "person_document", res.data.id, { kind, phone: row.phone });
  return NextResponse.json({ id: res.data.id, replaced: !!existing, prospect_id: person.prospect_id, tenant_id: person.tenant_id });
}

/** GET /api/v1/person-documents?phone=…  (read key) */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const key = phoneKey(new URL(req.url).searchParams.get("phone"));
  if (!key) return bad("phone is required");
  const { data } = await supabaseAdmin().from("person_documents").select("*").eq("phone_key", key).order("updated_at", { ascending: false });
  return NextResponse.json({ documents: data ?? [] });
}
