import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import { moveInTotal } from "./move-in";
import { audit } from "./audit";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// DocuSeal cloud REST client
// ---------------------------------------------------------------------------
const BASE = () => (process.env.DOCUSEAL_API_URL ?? "https://api.docuseal.com").replace(/\/$/, "");
export const docusealConfigured = () => !!process.env.DOCUSEAL_API_KEY;

async function ds<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const key = process.env.DOCUSEAL_API_KEY;
  if (!key) throw new Error("DOCUSEAL_API_KEY is not set");
  const r = await fetch(`${BASE()}${path}`, {
    method, cache: "no-store",
    headers: { "X-Auth-Token": key, "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`DocuSeal ${method} ${path} → ${r.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text) as T; } catch { return text as unknown as T; }
}

export type DsTemplate = {
  id: number; name: string;
  fields: { name: string; type?: string; submitter_uuid?: string }[];
  submitters: { name: string; uuid?: string }[];
};
const mapTemplate = (t: any): DsTemplate => ({
  id: Number(t.id), name: String(t.name ?? `Template ${t.id}`),
  fields: Array.isArray(t.fields) ? t.fields.map((f: any) => ({ name: String(f.name ?? ""), type: f.type, submitter_uuid: f.submitter_uuid })) : [],
  submitters: Array.isArray(t.submitters) ? t.submitters.map((s: any) => ({ name: String(s.name ?? ""), uuid: s.uuid })) : [],
});

export async function listTemplates(): Promise<DsTemplate[]> {
  const r = await ds<any>("GET", "/templates?limit=100");
  const arr = Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : [];
  return arr.map(mapTemplate);
}
export async function getTemplate(id: number): Promise<DsTemplate> {
  return mapTemplate(await ds("GET", `/templates/${id}`));
}

export type DsSubmitterIn = {
  role: string; name: string; email?: string | null; phone?: string | null;
  values?: Record<string, string>; external_id?: string; metadata?: Record<string, unknown>;
};
export type DsSubmitterOut = { id: number; submission_id: number; slug: string; email?: string; role?: string; status?: string; embed_src?: string };

export async function createSubmission(o: {
  templateId: number; submitters: DsSubmitterIn[]; message?: { subject: string; body: string }; sendSms?: boolean;
}): Promise<DsSubmitterOut[]> {
  const r = await ds<any>("POST", "/submissions", {
    template_id: o.templateId, send_email: true, send_sms: !!o.sendSms, order: "preserved",
    ...(o.message ? { message: o.message } : {}),
    submitters: o.submitters.map((s) => ({
      role: s.role, name: s.name, ...(s.email ? { email: s.email } : {}), ...(s.phone ? { phone: s.phone } : {}),
      ...(s.values && Object.keys(s.values).length ? { values: s.values } : {}),
      ...(s.external_id ? { external_id: s.external_id } : {}), ...(s.metadata ? { metadata: s.metadata } : {}),
    })),
  });
  const arr = Array.isArray(r) ? r : Array.isArray(r?.submitters) ? r.submitters : [];
  return arr.map((x: any) => ({
    id: Number(x.id), submission_id: Number(x.submission_id ?? x.submission?.id), slug: String(x.slug ?? ""),
    email: x.email, role: x.role, status: x.status, embed_src: x.embed_src,
  }));
}

export type DsSubmission = {
  id: number; status: string; audit_log_url: string | null;
  submitters: { id?: number; email?: string; role?: string; status: string; completed_at?: string | null; slug?: string }[];
  documents: { name: string; url: string }[];
};
export async function getSubmission(id: number): Promise<DsSubmission> {
  const r = await ds<any>("GET", `/submissions/${id}`);
  const subs: any[] = Array.isArray(r.submitters) ? r.submitters : [];
  const docs: { name: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const d of [...(Array.isArray(r.documents) ? r.documents : []), ...subs.flatMap((s) => (Array.isArray(s.documents) ? s.documents : []))]) {
    if (d?.url && !seen.has(d.url)) { seen.add(d.url); docs.push({ name: String(d.name ?? "document"), url: d.url }); }
  }
  return {
    id: Number(r.id ?? id), status: String(r.status ?? "pending"), audit_log_url: r.audit_log_url ?? null,
    submitters: subs.map((s) => ({ id: s.id, email: s.email, role: s.role ?? s.name, status: String(s.status ?? "awaiting"), completed_at: s.completed_at ?? null, slug: s.slug })),
    documents: docs,
  };
}
export async function archiveSubmission(id: number): Promise<void> {
  await ds("DELETE", `/submissions/${id}`);
}

/** Fetches a (signed) PDF from DocuSeal and stores it in the private lease-documents bucket. */
export async function downloadToStorage(url: string, path: string): Promise<{ path: string; size: number }> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  const buf = Buffer.from(await r.arrayBuffer());
  const { error } = await supabaseAdmin().storage.from("lease-documents").upload(path, buf, { contentType: "application/pdf", upsert: true });
  if (error) throw new Error(error.message);
  return { path, size: buf.length };
}

// ---------------------------------------------------------------------------
// Prefill variables
// ---------------------------------------------------------------------------
export const ESIGN_VARIABLES: { name: string; description: string }[] = [
  { name: "tenant_name", description: "Primary tenant's full name" },
  { name: "tenant_2_name", description: "Second tenant's full name (blank if none)" },
  { name: "tenant_names", description: "All tenants, comma-separated" },
  { name: "tenant_email", description: "Primary tenant's email" },
  { name: "tenant_phone", description: "Primary tenant's phone" },
  { name: "tenant_2_email", description: "Second tenant's email" },
  { name: "tenant_2_phone", description: "Second tenant's phone" },
  { name: "property_name", description: "Community / property name" },
  { name: "property_address", description: "Property street address" },
  { name: "property_city", description: "Property city" },
  { name: "property_state", description: "Property state" },
  { name: "property_zip", description: "Property ZIP" },
  { name: "unit_number", description: "Unit / lot number" },
  { name: "unit_address", description: "Full unit address (street, city, state ZIP)" },
  { name: "start_date", description: "Lease start date (January 1, 2027)" },
  { name: "end_date", description: "Lease end date (blank if month-to-month)" },
  { name: "term_months", description: "Lease term in months" },
  { name: "move_in_date", description: "Move-in date" },
  { name: "rent_amount", description: "Rent per billing period ($975.00)" },
  { name: "rent_frequency", description: "weekly, monthly, quarterly or yearly" },
  { name: "deposit_amount", description: "Security deposit" },
  { name: "late_fee", description: "Late fee wording, e.g. 5% of the rent after a 5-day grace period" },
  { name: "pet_fee", description: "One-time pet fee (blank if no pet)" },
  { name: "pet_rent", description: "Monthly pet rent (blank if no pet)" },
  { name: "lot_rent", description: "Monthly lot rent (blank if none)" },
  { name: "prepaid_months", description: "Months of prepaid rent held on file (blank if none)" },
  { name: "move_in_total", description: "Total due before move-in" },
  { name: "today", description: "Date the documents are sent" },
  { name: "landlord_name", description: "Amkor Holdings, LLC" },
  { name: "landlord_address", description: "301 S McDowell St., Suite 125-1971, Charlotte, NC 28204" },
  { name: "landlord_phone", description: "(704) 228-2540" },
  { name: "landlord_email", description: "manager@amkorholdings.com" },
];

const LANDLORD = {
  name: "Amkor Holdings, LLC", address: "301 S McDowell St., Suite 125-1971, Charlotte, NC 28204",
  phone: "(704) 228-2540", email: "manager@amkorholdings.com",
};
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const m = (n: unknown) => (n === null || n === undefined || n === "" || !Number(n) ? "" : usd.format(Number(n)));
const longDate = (d?: string | null) =>
  d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : "";
const fmtPhone = (p?: string | null) => {
  const d = (p ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (p ?? "");
};
export const e164 = (p?: string | null) => {
  const d = (p ?? "").replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return null;
};
const nameOf = (t: { first_name: string; last_name: string }) => `${t.first_name} ${t.last_name}`.trim();

export type LeaseEsignData = {
  lease: any; unit: any; property: any;
  tenants: { id: string; name: string; email: string | null; phone: string | null; notes: string | null; is_primary: boolean }[];
  terms: Record<string, unknown>; prospect: any | null; isLot: boolean; hasPet: boolean;
  values: Record<string, string>;
};

export async function loadLeaseEsignData(leaseId: string): Promise<LeaseEsignData> {
  const db = supabaseAdmin();
  const { data: l, error } = await db.from("leases")
    .select("*, units(*, properties(*)), lease_tenants(is_primary, tenants(id, first_name, last_name, email, phone, notes))")
    .eq("id", leaseId).single();
  if (error || !l) throw new Error(error?.message ?? "Lease not found");
  const unit = l.units, property = unit.properties;
  const { data: prospect } = await db.from("prospects").select("id, terms, has_pet").eq("lease_id", leaseId).maybeSingle();
  const terms = ((prospect?.terms ?? {}) as Record<string, unknown>);
  const tenants = (l.lease_tenants as any[])
    .map((lt) => ({ id: lt.tenants.id as string, name: nameOf(lt.tenants), email: (lt.tenants.email as string | null) ?? null, phone: (lt.tenants.phone as string | null) ?? null, notes: (lt.tenants.notes as string | null) ?? null, is_primary: !!lt.is_primary }))
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.name.localeCompare(b.name));
  const petFee = Number(terms.pet_fee ?? 0) || 0, petRent = Number(terms.pet_rent ?? 0) || 0;
  const petNote = tenants.some((t) => t.notes && /\b(dog|cat|pet)s?\b/i.test(t.notes) && !/\bno pets?\b/i.test(t.notes));
  const hasPet = petFee > 0 || petRent > 0 || !!prospect?.has_pet || petNote;
  const isLot = unit.kind === "lot";
  const lotRent = Number(terms.lot_rent ?? 0) || (isLot ? Number(unit.lot_rent ?? 0) : 0);
  const prepaid = Number(terms.prepaid_months ?? 0) || 0;

  let total = "";
  try {
    const mi = l.move_in_date ?? l.start_date;
    if (mi && Number(l.rent_amount) > 0) {
      total = m(moveInTotal({ rent: Number(l.rent_amount), deposit: Number(l.deposit_amount), move_in_date: mi, pet_fee: petFee || null, pet_rent: petRent || null, prepaid_months: prepaid || null, lot_rent: Number(terms.lot_rent ?? 0) || null }));
    }
  } catch { /* leave blank */ }

  const grace = `${l.grace_days}-day grace period`;
  const lateFee = l.late_fee_type === "percent" ? `${Number(l.late_fee_amount)}% of the rent after a ${grace}`
    : l.late_fee_type === "flat" && Number(l.late_fee_amount) > 0 ? `${usd.format(Number(l.late_fee_amount))} after a ${grace}` : "No late fee";
  const street = unit.address_line1 || property.address_line1 || "";
  const cityLine = [property.city, [property.state, property.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const t1 = tenants[0], t2 = tenants[1];

  const values: Record<string, string> = {
    tenant_name: t1?.name ?? "", tenant_2_name: t2?.name ?? "", tenant_names: tenants.map((t) => t.name).join(", "),
    tenant_email: t1?.email ?? "", tenant_phone: fmtPhone(t1?.phone), tenant_2_email: t2?.email ?? "", tenant_2_phone: fmtPhone(t2?.phone),
    property_name: property.name ?? "", property_address: property.address_line1 ?? "", property_city: property.city ?? "",
    property_state: property.state ?? "", property_zip: property.zip ?? "", unit_number: String(unit.unit_number ?? ""),
    unit_address: [street, cityLine].filter(Boolean).join(", "),
    start_date: longDate(l.start_date), end_date: longDate(l.end_date), term_months: l.term_months ? String(l.term_months) : "",
    move_in_date: longDate(l.move_in_date ?? l.start_date), rent_amount: m(l.rent_amount), rent_frequency: String(l.rent_frequency ?? "monthly"),
    deposit_amount: m(l.deposit_amount), late_fee: lateFee, pet_fee: m(petFee), pet_rent: m(petRent), lot_rent: m(lotRent),
    prepaid_months: prepaid ? String(prepaid) : "", move_in_total: total,
    today: longDate(new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })),
    landlord_name: LANDLORD.name, landlord_address: LANDLORD.address, landlord_phone: LANDLORD.phone, landlord_email: LANDLORD.email,
  };
  return { lease: l, unit, property, tenants, terms, prospect: prospect ?? null, isLot, hasPet, values };
}

/** Applies a template's field_map (DocuSeal field name → our variable) and returns DocuSeal-keyed values. */
export function applyFieldMap(values: Record<string, string>, fieldMap: Record<string, unknown> | null | undefined): Record<string, string> {
  const map = fieldMap && typeof fieldMap === "object" ? fieldMap : {};
  const out: Record<string, string> = { ...values };               // unmapped: DocuSeal field named exactly like our variable
  for (const [field, variable] of Object.entries(map)) {
    const v = values[String(variable)];
    if (v !== undefined) out[field] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Status sync (shared by the webhook and "Refresh status")
// ---------------------------------------------------------------------------
export type Signer = {
  tenant_id: string | null; name: string; email: string | null; phone: string | null; role: string; slug: string | null;
  status: "pending" | "viewed" | "completed" | "declined"; sent_at: string | null; completed_at: string | null;
};
const mapStatus = (s: string): Signer["status"] => (s === "completed" ? "completed" : s === "declined" ? "declined" : s === "opened" || s === "started" ? "viewed" : "pending");

export async function syncEsignRequest(requestId: string, hint?: { event?: string; email?: string | null }): Promise<{ status: string }> {
  const db = supabaseAdmin();
  const { data: r } = await db.from("esign_requests").select("*, esign_templates(key, name)").eq("id", requestId).single();
  if (!r) throw new Error("Request not found");
  if (r.status === "voided" || !r.docuseal_submission_id) return { status: r.status };
  const tpl = (r as any).esign_templates as { key: string; name: string } | null;
  const now = new Date().toISOString();

  let sub: DsSubmission | null = null;
  let apiErr: string | null = null;
  try { sub = await getSubmission(r.docuseal_submission_id); } catch (e) { apiErr = (e as Error).message; }

  const signers: Signer[] = (r.signers as Signer[]).map((s) => ({ ...s }));
  if (sub) {
    for (const ss of sub.submitters) {
      const mine = signers.find((s) => (ss.email && s.email && s.email.toLowerCase() === ss.email.toLowerCase()) || (ss.role && s.role === ss.role));
      if (!mine) continue;
      mine.status = mapStatus(ss.status);
      if (ss.completed_at) mine.completed_at = ss.completed_at;
      if (ss.slug) mine.slug = ss.slug;
    }
  }
  if (hint?.event) {
    const target = hint.email ? signers.filter((s) => !!s.email && s.email.toLowerCase() === hint.email!.toLowerCase()) : [];
    for (const s of target) {
      if (hint.event === "form.completed" && s.status !== "completed") { s.status = "completed"; s.completed_at = s.completed_at ?? now; }
      else if (hint.event === "form.declined") s.status = "declined";
      else if ((hint.event === "form.viewed" || hint.event === "form.started") && s.status === "pending") s.status = "viewed";
    }
  }

  const done = signers.filter((s) => s.status === "completed").length;
  let status: string;
  if (sub?.status === "completed" || (signers.length > 0 && done === signers.length)) status = "completed";
  else if (signers.some((s) => s.status === "declined")) status = "declined";
  else if (sub?.status === "expired") status = "expired";
  else if (done > 0) status = "partially_signed";
  else if (signers.some((s) => s.status === "viewed")) status = "viewed";
  else status = "sent";
  if (r.status === "completed" && status !== "completed") status = "completed";   // never walk back

  const patch: Record<string, unknown> = { signers, last_event_at: now, error: apiErr };
  if (sub?.audit_log_url) patch.audit_url = sub.audit_log_url;

  if (status === "completed") {
    patch.completed_at = r.completed_at ?? now;
    if (!r.storage_path && sub?.documents.length) {
      try {
        const kind = tpl?.key === "lease" || tpl?.key === "lot_lease" ? "lease" : "addendum";
        let first: string | null = null;
        let n = 0;
        for (const d of sub.documents) {
          n++;
          const path = `${r.lease_id}/${r.id}-${n}.pdf`;
          const f = await downloadToStorage(d.url, path);
          if (!first) first = path;
          const { data: ex } = await db.from("lease_documents").select("id").eq("lease_id", r.lease_id).eq("storage_path", path).maybeSingle();
          if (!ex) await db.from("lease_documents").insert({
            lease_id: r.lease_id, kind, title: sub.documents.length > 1 ? `${tpl?.name ?? "Lease document"} (${n})` : (tpl?.name ?? d.name),
            storage_path: path, url: null, mime: "application/pdf", size_bytes: f.size, source: "docuseal", uploaded_by: "DocuSeal",
          });
        }
        patch.storage_path = first;
        patch.document_url = sub.documents[0].url;
      } catch (e) {
        patch.error = `Signed PDF not saved: ${(e as Error).message}`;
      }
    }
  }
  patch.status = status;   // last, so the lease roll-up trigger sees the stored PDF first
  await db.from("esign_requests").update(patch).eq("id", requestId);

  if (status === "declined" && r.status !== "declined") {
    const { data: lt } = await db.from("lease_tenants").select("tenant_id, tenants(first_name, last_name)").eq("lease_id", r.lease_id).order("is_primary", { ascending: false }).limit(1);
    const t: any = lt?.[0];
    const who = t?.tenants ? nameOf(t.tenants) : "A tenant";
    await db.from("attention_items").insert({
      agent: "Leasing", headline: `Lease document declined: ${tpl?.name ?? "document"} — ${who}`,
      detail: "A signer declined to sign in DocuSeal. Call them, then resend or void the request.", tenant_id: t?.tenant_id ?? null,
      priority: "high", link: `/leases/${r.lease_id}`,
    });
  }
  return { status };
}

// ---------------------------------------------------------------------------
// Sending (shared by the staff actions and the agent API)
// ---------------------------------------------------------------------------
const OPEN = ["sent", "viewed", "partially_signed"] as const;

type TemplateRow = { id: string; key: string; name: string; docuseal_template_id: number | null; applies_when: string; field_map: Record<string, unknown> | null; sort_order: number };

/** Creates one DocuSeal submission for a template; returns the submission id and the stored signer list. */
async function submitTemplate(d: LeaseEsignData, tpl: TemplateRow, message: string, warnings: string[]): Promise<{ submissionId: number; signers: Signer[] }> {
  let dt: DsTemplate | null = null;
  try { dt = await getTemplate(Number(tpl.docuseal_template_id)); } catch { dt = null; }
  const roles = dt?.submitters ?? [];
  const names = roles.map((r) => r.name);
  const landlordRole = names.find((n) => /landlord|owner|manager|lessor/i.test(n)) ?? (names.length === 0 ? "Landlord" : null);
  const tenantRoles = names.filter((n) => n !== landlordRole);
  const roleFor = (i: number): string | null => {
    if (names.length === 0) return i === 0 ? "Tenant" : `Tenant ${i + 1}`;
    const want = i === 0 ? "Tenant" : `Tenant ${i + 1}`;
    const exact = tenantRoles.find((n) => n.toLowerCase() === want.toLowerCase());
    if (exact) return exact;
    if (i === 0 && tenantRoles.length === 1) return tenantRoles[0];      // e.g. DocuSeal's default "First Party"
    return null;
  };
  const mapped = applyFieldMap(d.values, tpl.field_map);
  const valuesFor = (role: string) => {
    const uuid = roles.find((r) => r.name === role)?.uuid;
    if (!dt || !uuid || dt.fields.length === 0) return mapped;
    const out: Record<string, string> = {};
    for (const f of dt.fields) if (f.submitter_uuid === uuid && f.name && mapped[f.name] !== undefined && mapped[f.name] !== "") out[f.name] = mapped[f.name];
    return out;
  };

  const subs: DsSubmitterIn[] = [];
  const signers: Signer[] = [];
  const nowIso = new Date().toISOString();
  d.tenants.forEach((t, i) => {
    const role = roleFor(i);
    if (!role) { warnings.push(`${tpl.name}: template has no role for ${t.name} (add "Tenant ${i + 1}") — not included`); return; }
    const phone = e164(t.phone);
    if (!t.email && !phone) { warnings.push(`${t.name} has no email or phone — not included in ${tpl.name}; mail them a paper copy`); return; }
    if (!t.email) warnings.push(`${t.name} has no email — ${tpl.name} goes by text only`);
    subs.push({ role, name: t.name, email: t.email || null, phone, values: valuesFor(role), external_id: `${d.lease.id}:${t.id}`, metadata: { lease_id: d.lease.id, tenant_id: t.id } });
    signers.push({ tenant_id: t.id, name: t.name, email: t.email || null, phone, role, slug: null, status: "pending", sent_at: nowIso, completed_at: null });
  });
  if (subs.length === 0) throw new Error(`No tenant has an email or phone number to send ${tpl.name} to — mail a paper copy`);
  if (landlordRole) {
    subs.push({ role: landlordRole, name: LANDLORD.name, email: LANDLORD.email, values: valuesFor(landlordRole), metadata: { lease_id: d.lease.id } });
    signers.push({ tenant_id: null, name: LANDLORD.name, email: LANDLORD.email, phone: null, role: landlordRole, slug: null, status: "pending", sent_at: nowIso, completed_at: null });
  }
  if (names.length) subs.sort((a, b) => names.indexOf(a.role) - names.indexOf(b.role));
  signers.sort((a, b) => (names.length ? names.indexOf(a.role) - names.indexOf(b.role) : 0));

  const body = /\{\{\s*submitter\.link\s*\}\}/.test(message) ? message : `${message}\n\nSign here: {{submitter.link}}`;
  const out = await createSubmission({
    templateId: Number(tpl.docuseal_template_id), submitters: subs, sendSms: signers.some((s) => s.phone),
    message: { subject: `Amkor Holdings — please sign: ${tpl.name}`, body },
  });
  if (!out.length || !out[0].submission_id) throw new Error("DocuSeal returned no submission");
  for (const s of signers) {
    const hit = out.find((o) => (o.email && s.email && o.email.toLowerCase() === s.email.toLowerCase() && (!o.role || o.role === s.role)) || o.role === s.role);
    if (hit?.slug) s.slug = hit.slug;
  }
  return { submissionId: out[0].submission_id, signers };
}

export type SendResult = { ok: boolean; sent: string[]; skipped: string[]; errors: string[] };

export async function sendLeaseEsign(leaseId: string, opts: { templateKeys?: string[] } | undefined, actor: string): Promise<SendResult> {
  const res: SendResult = { ok: false, sent: [], skipped: [], errors: [] };
  if (!docusealConfigured()) { res.errors.push("DocuSeal is not connected (DOCUSEAL_API_KEY missing)"); return res; }
  const db = supabaseAdmin();
  const d = await loadLeaseEsignData(leaseId);
  if (!["draft", "active"].includes(d.lease.status)) { res.errors.push(`Lease is ${d.lease.status}; only draft or active leases can be sent for signature`); return res; }
  const { data: st } = await db.from("settings").select("esign_message").eq("id", 1).single();
  const message = st?.esign_message ?? "";
  const { data: tpls } = await db.from("esign_templates").select("*").eq("active", true).not("docuseal_template_id", "is", null).order("sort_order");
  const manual = new Set(opts?.templateKeys ?? []);
  const pick = (tpls ?? []).filter((t: TemplateRow) => {
    switch (t.applies_when) {
      case "always": return true;
      case "home_lease": return !d.isLot;
      case "lot_lease": return d.isLot;
      case "has_pet": return d.hasPet;
      default: return false;
    }
  }).concat((tpls ?? []).filter((t: TemplateRow) => (t.applies_when === "manual" || !["always", "home_lease", "lot_lease", "has_pet"].includes(t.applies_when)) && manual.has(t.key)));
  if (pick.length === 0) { res.errors.push("No active templates apply — set up templates in Settings → E-signing"); return res; }

  const { data: existing } = await db.from("esign_requests").select("template_id, status").eq("lease_id", leaseId).in("status", [...OPEN, "completed"]);
  const have = new Set((existing ?? []).map((e) => e.template_id));
  const warnings: string[] = [];
  for (const tpl of pick as TemplateRow[]) {
    if (have.has(tpl.id)) { res.skipped.push(tpl.name); continue; }
    try {
      const { submissionId, signers } = await submitTemplate(d, tpl, message, warnings);
      const { error } = await db.from("esign_requests").insert({
        lease_id: leaseId, template_id: tpl.id, docuseal_submission_id: submissionId, status: "sent", signers,
        sent_at: new Date().toISOString(), last_event_at: new Date().toISOString(),
      });
      if (error) throw new Error(error.message);
      res.sent.push(tpl.name);
    } catch (e) {
      res.errors.push(`${tpl.name}: ${(e as Error).message}`);
    }
  }
  res.errors.push(...warnings);
  res.ok = res.sent.length > 0;
  if (res.sent.length) {
    await db.from("leases").update({ esign_status: "sent" }).eq("id", leaseId).or("esign_status.is.null,esign_status.eq.not_sent");
    const t1 = d.tenants[0];
    await db.from("communications").insert({
      provider: "docuseal", provider_id: `send-${leaseId}-${Date.now()}`, channel: "note", direction: "outbound", agent: "Leasing",
      body: `Lease documents sent for e-signature: ${res.sent.join(", ")}`, person_name: t1?.name ?? null,
      thread_key: (t1?.phone ?? t1?.email ?? null)?.toString().replace(/\D/g, "") || t1?.email || null,
      phone: t1?.phone ? t1.phone.replace(/\D/g, "") : null, email: t1?.email ?? null,
      tenant_id: t1?.id ?? null, lease_id: leaseId, unit_id: d.unit.id, metadata: { actor, templates: res.sent },
    });
  }
  await audit(actor, "esign.send", "leases", leaseId, res);
  return res;
}

/** New submission for an existing request (old one archived). */
export async function resendEsignRequest(requestId: string, actor: string): Promise<void> {
  const db = supabaseAdmin();
  const { data: r } = await db.from("esign_requests").select("*, esign_templates(*)").eq("id", requestId).single();
  if (!r) throw new Error("Request not found");
  if (r.status === "completed") throw new Error("That document is already signed");
  const tpl = (r as any).esign_templates as TemplateRow | null;
  if (!tpl?.docuseal_template_id) throw new Error("The template for this request is no longer set up");
  const d = await loadLeaseEsignData(r.lease_id);
  const { data: st } = await db.from("settings").select("esign_message").eq("id", 1).single();
  const warnings: string[] = [];
  const { submissionId, signers } = await submitTemplate(d, tpl, st?.esign_message ?? "", warnings);
  if (r.docuseal_submission_id) { try { await archiveSubmission(r.docuseal_submission_id); } catch { /* already gone */ } }
  const now = new Date().toISOString();
  const { error } = await db.from("esign_requests").update({
    docuseal_submission_id: submissionId, status: "sent", signers, sent_at: now, completed_at: null, document_url: null,
    storage_path: null, audit_url: null, last_event_at: now, error: warnings.join("; ") || null,
  }).eq("id", requestId);
  if (error) throw new Error(error.message);
  await audit(actor, "esign.resend", "esign_requests", requestId, { submissionId });
}

export async function voidEsignRequest(requestId: string, actor: string): Promise<void> {
  const db = supabaseAdmin();
  const { data: r } = await db.from("esign_requests").select("id, lease_id, status, docuseal_submission_id").eq("id", requestId).single();
  if (!r) throw new Error("Request not found");
  if (r.status === "completed") throw new Error("A signed document cannot be voided");
  let err: string | null = null;
  if (r.docuseal_submission_id && docusealConfigured()) { try { await archiveSubmission(r.docuseal_submission_id); } catch (e) { err = (e as Error).message; } }
  await db.from("esign_requests").update({ status: "voided", last_event_at: new Date().toISOString(), error: err }).eq("id", requestId);
  const { count } = await db.from("esign_requests").select("id", { count: "exact", head: true }).eq("lease_id", r.lease_id).in("status", [...OPEN, "completed"]);
  if (!count) await db.from("leases").update({ esign_status: "not_sent" }).eq("id", r.lease_id).in("esign_status", ["sent", "partially_signed"]);
  await audit(actor, "esign.void", "esign_requests", requestId, null);
}

// ---------------------------------------------------------------------------
// PDF-based template + send (draft review workflow)
// ---------------------------------------------------------------------------

/** Creates a one-off DocuSeal template from a raw PDF buffer (auto-detects signature fields). */
export async function createTemplateFromPdf(pdfBuffer: Buffer, name: string): Promise<DsTemplate> {
  const r = await ds<any>("POST", "/templates/pdf", {
    name,
    documents: [{ name: `${name}.pdf`, file: pdfBuffer.toString("base64") }],
  });
  return mapTemplate(r);
}

/** Sends a custom-PDF lease for e-signature: creates a one-off DocuSeal template from the PDF,
 *  creates a submission with the lease's tenants and landlord as signers, and records the
 *  esign_request in the DB. The PDF is assumed to be fully pre-filled (no field values injected). */
export async function sendLeaseEsignFromPdf(
  leaseId: string,
  pdfBuffer: Buffer,
  pdfName: string,
  actor: string,
): Promise<SendResult> {
  const res: SendResult = { ok: false, sent: [], skipped: [], errors: [] };
  if (!docusealConfigured()) { res.errors.push("DocuSeal is not connected (DOCUSEAL_API_KEY missing)"); return res; }

  const db = supabaseAdmin();
  const d = await loadLeaseEsignData(leaseId);
  if (!["draft", "active"].includes(d.lease.status)) {
    res.errors.push(`Lease is ${d.lease.status}; only draft or active leases can be sent for signature`);
    return res;
  }

  const { data: st } = await db.from("settings").select("esign_message").eq("id", 1).single();
  const baseMsg = (st as any)?.esign_message ?? "";

  try {
    // 1. Create a template from the PDF
    const tpl = await createTemplateFromPdf(pdfBuffer, pdfName);
    const roles = tpl.submitters.map((s) => s.name);

    // 2. Figure out which role is the landlord and which are for tenants
    const landlordRole = roles.find((n) => /landlord|owner|manager|lessor/i.test(n)) ??
      (roles.length > 0 ? roles[roles.length - 1] : "Landlord");
    const tenantRoles = roles.filter((n) => n !== landlordRole);

    // 3. Build submitters
    const subs: DsSubmitterIn[] = [];
    const signers: Signer[] = [];
    const nowIso = new Date().toISOString();
    const warnings: string[] = [];

    d.tenants.forEach((t, i) => {
      // If the template has explicit tenant roles use them; fall back to ordinal names
      const role = tenantRoles[i] ?? (roles.length === 0 ? (i === 0 ? "Tenant" : `Tenant ${i + 1}`) : null);
      if (!role) { warnings.push(`Template has no role for ${t.name} (position ${i + 1}) — skipped`); return; }
      const phone = e164(t.phone);
      if (!t.email && !phone) { warnings.push(`${t.name} has no email or phone — skipped`); return; }
      subs.push({ role, name: t.name, email: t.email || null, phone, external_id: `${leaseId}:${t.id}`, metadata: { lease_id: leaseId, tenant_id: t.id } });
      signers.push({ tenant_id: t.id, name: t.name, email: t.email || null, phone, role, slug: null, status: "pending", sent_at: nowIso, completed_at: null });
    });

    if (subs.length === 0) throw new Error("No tenants have an email or phone to send the lease to — add contact info first");

    // Always add landlord last
    subs.push({ role: landlordRole, name: LANDLORD.name, email: LANDLORD.email, metadata: { lease_id: leaseId } });
    signers.push({ tenant_id: null, name: LANDLORD.name, email: LANDLORD.email, phone: null, role: landlordRole, slug: null, status: "pending", sent_at: nowIso, completed_at: null });

    // Sort to match template role order
    if (roles.length > 0) {
      subs.sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role));
      signers.sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role));
    }

    // 4. Create the submission
    const msgBody = /\{\{\s*submitter\.link\s*\}\}/.test(baseMsg) ? baseMsg : `${baseMsg}\n\nSign here: {{submitter.link}}`;
    const out = await createSubmission({
      templateId: tpl.id, submitters: subs, sendSms: signers.some((s) => s.phone),
      message: { subject: `Amkor Holdings — please sign: ${pdfName}`, body: msgBody },
    });
    if (!out.length || !out[0].submission_id) throw new Error("DocuSeal returned no submission ID");

    // Attach signing slugs
    for (const s of signers) {
      const hit = out.find((o) =>
        (o.email && s.email && o.email.toLowerCase() === s.email.toLowerCase()) || o.role === s.role
      );
      if (hit?.slug) s.slug = hit.slug;
    }

    // 5. Record in DB (template_id = null for ad-hoc PDF submissions)
    const { error: dbErr } = await db.from("esign_requests").insert({
      lease_id: leaseId, template_id: null, docuseal_submission_id: out[0].submission_id,
      status: "sent", signers, sent_at: nowIso, last_event_at: nowIso,
      error: warnings.length ? warnings.join("; ") : null,
    });
    if (dbErr) throw new Error(dbErr.message);

    // 6. Update lease esign_status
    await db.from("leases").update({ esign_status: "sent" }).eq("id", leaseId)
      .or("esign_status.is.null,esign_status.eq.not_sent");

    // 7. Log communication
    const t1 = d.tenants[0];
    await db.from("communications").insert({
      provider: "docuseal", provider_id: `send-pdf-${leaseId}-${Date.now()}`, channel: "note",
      direction: "outbound", agent: "Leasing",
      body: `Draft lease PDF sent for e-signature: ${pdfName}`,
      person_name: t1?.name ?? null,
      thread_key: (t1?.phone ?? t1?.email ?? null)?.toString().replace(/\D/g, "") || t1?.email || null,
      phone: t1?.phone ? t1.phone.replace(/\D/g, "") : null, email: t1?.email ?? null,
      tenant_id: t1?.id ?? null, lease_id: leaseId, unit_id: d.unit.id,
      metadata: { actor, pdf_name: pdfName },
    });

    res.sent.push(pdfName);
    res.ok = true;
    res.errors.push(...warnings);
  } catch (e) {
    res.errors.push((e as Error).message);
  }

  await audit(actor, "esign.send_pdf", "leases", leaseId, res);
  return res;
}

/** Polls DocuSeal for every open request on the lease (same code path as the webhook). */
export async function refreshLeaseEsign(leaseId: string): Promise<{ checked: number; changed: number }> {
  if (!docusealConfigured()) return { checked: 0, changed: 0 };
  const db = supabaseAdmin();
  const { data: rs } = await db.from("esign_requests").select("id, status, storage_path").eq("lease_id", leaseId);
  let checked = 0, changed = 0;
  for (const r of rs ?? []) {
    if (!([...OPEN] as string[]).includes(r.status) && !(r.status === "completed" && !r.storage_path)) continue;
    checked++;
    try { const o = await syncEsignRequest(r.id); if (o.status !== r.status) changed++; } catch { /* recorded in the row's error */ }
  }
  return { checked, changed };
}
