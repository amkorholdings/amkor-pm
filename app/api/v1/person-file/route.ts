import { NextResponse } from "next/server";
import { authAgent, bad, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { findPerson, personFile, phoneKey, DECISIONS, DOC_KIND_LABEL, type Decision } from "@/lib/review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/person-file?phone=+18283404020   (read key)
 * What an agent needs before answering about an applicant or tenant: Eric's answers and instructions (newest first),
 * the documents on file (current income report, applications, ID check) and a plain-text summary to drop into a prompt.
 */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const u = new URL(req.url);
  const key = phoneKey(u.searchParams.get("phone"));
  if (!key && !u.searchParams.get("prospect_id") && !u.searchParams.get("tenant_id")) return bad("phone (or prospect_id / tenant_id) is required");
  const db = supabaseAdmin();
  const person = key ? await findPerson(db, key) : { prospect_id: null, tenant_id: null, email: null, name: null };
  const f = await personFile(db, {
    phone: key, prospect_id: u.searchParams.get("prospect_id") ?? person.prospect_id, tenant_id: u.searchParams.get("tenant_id") ?? person.tenant_id,
  });
  const d = (iso: unknown) => (iso ? new Date(String(iso)).toLocaleDateString("en-US", { timeZone: "America/New_York" }) : "");
  const lines: string[] = [];
  if (f.responses.length) {
    lines.push("PROPERTY MANAGER (ERIC) DECISIONS AND INSTRUCTIONS ON THIS FILE (newest first; these override older notes):");
    for (const r of f.responses.slice(0, 10)) {
      const dec = DECISIONS[r.decision as Decision] ?? String(r.decision ?? "");
      const about = (r.review_items as { headline?: string } | null)?.headline;
      lines.push(`- ${d(r.created_at)} ${dec}${about ? ` (about: ${about.slice(0, 120)})` : ""}${r.message ? `: "${String(r.message).slice(0, 500)}"` : ""}${r.agent_result ? ` -> done: ${String(r.agent_result).slice(0, 200)}` : ""}`);
    }
  } else lines.push("PROPERTY MANAGER (ERIC) DECISIONS: none on file.");
  if (f.documents.length) {
    lines.push("DOCUMENTS ON FILE:");
    for (const doc of f.documents) lines.push(`- ${DOC_KIND_LABEL[String(doc.kind)] ?? doc.kind} (${d(doc.updated_at)}): ${doc.title ?? ""} ${doc.url ?? ""}${doc.summary ? ` — ${String(doc.summary).slice(0, 400)}` : ""}`.trim());
  }
  if (f.applications.length) {
    lines.push("RENTAL APPLICATIONS:");
    for (const a of f.applications) lines.push(`- ${a.provider ?? ""} ${a.status ?? ""} ${d(a.submitted_at)} ${a.unit_text ?? ""} ${a.report_url ?? ""}`.replace(/\s+/g, " ").trim());
  }
  return NextResponse.json({ phone: key ? `+1${key}` : null, name: person.name, prospect_id: person.prospect_id, tenant_id: person.tenant_id, ...f, summary: lines.join("\n") });
}
