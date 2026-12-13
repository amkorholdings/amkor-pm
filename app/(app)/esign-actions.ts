"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomBytes } from "crypto";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { today } from "@/lib/format";
import {
  docusealConfigured, getTemplate, refreshLeaseEsign, resendEsignRequest, sendLeaseEsign, sendLeaseEsignFromPdf, voidEsignRequest,
  type SendResult,
} from "@/lib/docuseal";
import { jotformConfigured, sendLeaseViaJotform, type JfSigner } from "@/lib/jotform-sign";

const s = (f: FormData, k: string) => {
  const v = f.get(k);
  return v === null || String(v).trim() === "" ? null : String(v).trim();
};
async function actorOf() {
  const me = await requireStaff();
  return { sb: me.sb, actor: me.user.email ?? me.user.id };
}
const go = (path: string, key: "error" | "message", msg: string): never =>
  redirect(`${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(msg)}`);
const summarize = (r: SendResult) =>
  r.ok ? `Sent for signature: ${r.sent.join(", ")}${r.skipped.length ? ` (already sent: ${r.skipped.join(", ")})` : ""}${r.errors.length ? `. Problems: ${r.errors.join("; ")}` : ""}`
       : r.skipped.length && !r.errors.length ? `Nothing new to send — already sent: ${r.skipped.join(", ")}` : r.errors.join("; ") || "Nothing was sent";

// ---------------------------------------------------------------- send
/** Sends every applicable template for the lease. Returns the result (no redirect) so other actions can call it. */
export async function sendLeaseForSignature(leaseId: string, opts?: { templateKeys?: string[] }): Promise<SendResult> {
  const { actor } = await actorOf();
  const r = await sendLeaseEsign(leaseId, opts, actor);
  revalidatePath(`/leases/${leaseId}`);
  return r;
}

/** Form wrapper used by the lease page. */
export async function sendEsignForm(f: FormData) {
  const id = s(f, "lease_id")!;
  const back = `/leases/${id}`;
  let r: SendResult;
  try { r = await sendLeaseForSignature(id, { templateKeys: f.getAll("template_key").map(String) }); }
  catch (e) { return go(back, "error", (e as Error).message); }
  return go(back, r.ok || (r.skipped.length && !r.errors.length) ? "message" : "error", summarize(r));
}

const reqId = (x: string | FormData) => (typeof x === "string" ? x : s(x, "request_id")!);

async function leaseOfRequest(id: string) {
  const { data } = await supabaseAdmin().from("esign_requests").select("lease_id").eq("id", id).single();
  return data?.lease_id as string | undefined;
}

export async function resendEsign(x: string | FormData) {
  const { actor } = await actorOf();
  const id = reqId(x);
  const lease = await leaseOfRequest(id);
  try { await resendEsignRequest(id, actor); }
  catch (e) { if (typeof x !== "string") return go(`/leases/${lease}`, "error", (e as Error).message); throw e; }
  revalidatePath(`/leases/${lease}`);
  if (typeof x !== "string") return go(`/leases/${lease}`, "message", "Document re-sent for signature (the previous link was cancelled).");
}

export async function voidEsign(x: string | FormData) {
  const { actor } = await actorOf();
  const id = reqId(x);
  const lease = await leaseOfRequest(id);
  try { await voidEsignRequest(id, actor); }
  catch (e) { if (typeof x !== "string") return go(`/leases/${lease}`, "error", (e as Error).message); throw e; }
  revalidatePath(`/leases/${lease}`);
  if (typeof x !== "string") return go(`/leases/${lease}`, "message", "Signature request voided.");
}

export async function refreshEsign(x: string | FormData) {
  await actorOf();
  const leaseId = typeof x === "string" ? x : s(x, "lease_id")!;
  const r = await refreshLeaseEsign(leaseId);
  revalidatePath(`/leases/${leaseId}`);
  if (typeof x !== "string") return go(`/leases/${leaseId}`, "message", r.checked ? `Checked ${r.checked} document${r.checked === 1 ? "" : "s"}, ${r.changed} changed.` : "Nothing open to check.");
}

// ---------------------------------------------------------------- manual
const MANUAL_MIMES: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

export async function markSignedManually(f: FormData) {
  const { sb, actor } = await actorOf();
  const id = s(f, "lease_id")!;
  const back = `/leases/${id}`;
  const { data: l, error: e0 } = await sb.from("leases").select("id, status, unit_id").eq("id", id).single();
  if (e0 || !l) return go(back, "error", e0?.message ?? "Lease not found");

  const file = f.get("signed_file");
  let upload: { path: string; mime: string; size: number; name: string } | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > 4 * 1024 * 1024) return go(back, "error", "That file is over 4 MB — upload a smaller PDF or scan.");
    const ext = MANUAL_MIMES[file.type];
    if (!ext) return go(back, "error", "Upload a PDF, JPG or PNG.");
    const path = `${id}/manual-${Date.now()}.${ext}`;
    const { error } = await supabaseAdmin().storage.from("lease-documents").upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (error) return go(back, "error", `Upload failed: ${error.message}`);
    upload = { path, mime: file.type, size: file.size, name: file.name };
  }

  const patch: Record<string, unknown> = { esign_status: "manual", signed_at: new Date().toISOString() };
  const activating = l.status === "draft";
  if (activating) patch.status = "active";
  const { error } = await sb.from("leases").update(patch).eq("id", id);
  if (error) return go(back, "error", error.message);
  if (activating) await sb.from("units").update({ status: "occupied" }).eq("id", l.unit_id);
  if (upload) {
    await sb.from("lease_documents").insert({
      lease_id: id, kind: "lease", title: "Signed lease (uploaded by staff)", storage_path: upload.path, mime: upload.mime,
      size_bytes: upload.size, source: "staff", uploaded_by: actor,
    });
  }
  // Anything still out for signature is cancelled so the tenant stops getting reminders.
  const { data: open } = await supabaseAdmin().from("esign_requests").select("id").eq("lease_id", id).in("status", ["sent", "viewed", "partially_signed"]);
  for (const r of open ?? []) { try { await voidEsignRequest(r.id, actor); } catch { /* best effort */ } }

  await audit(actor, "esign.manual", "leases", id, { activated: activating, file: upload?.path ?? null, on: today() });
  revalidatePath(back);
  return go(back, "message", activating ? "Marked signed — lease is now active." : "Marked signed.");
}

// ---------------------------------------------------------------- delete voided
export async function deleteEsignRequest(x: string | FormData) {
  const { actor } = await actorOf();
  const id = reqId(x);
  const lease = await leaseOfRequest(id);
  const { error } = await supabaseAdmin()
    .from("esign_requests")
    .delete()
    .eq("id", id)
    .eq("status", "voided");
  if (error) {
    if (typeof x !== "string") return go(`/leases/${lease}`, "error", error.message);
    throw error;
  }
  await audit(actor, "esign.delete", "esign_requests", id, {});
  if (lease) revalidatePath(`/leases/${lease}`);
  if (typeof x !== "string") return go(`/leases/${lease ?? ""}`, "message", "Deleted.");
}

// ---------------------------------------------------------------- jotform sign

/** Form action: build signers from lease tenants and send via Jotform Sign. */
export async function sendJotformAction(f: FormData) {
  const { actor } = await actorOf();
  const id = s(f, "lease_id")!;
  const back = `/leases/${id}`;

  if (!jotformConfigured()) return go(back, "error", "Jotform Sign is not configured — add JOTFORM_API_KEY in Vercel settings.");

  // Build signer list from form fields
  const signers: JfSigner[] = [];
  const names = f.getAll("signer_name").map(String);
  const emails = f.getAll("signer_email").map(String);
  const roles = f.getAll("signer_role").map(String);
  for (let i = 0; i < names.length; i++) {
    if (names[i]) signers.push({ name: names[i], email: emails[i] || null, role: roles[i] || "Tenant", order: i + 1 });
  }

  if (signers.length === 0) return go(back, "error", "No signers found — make sure the lease has at least one tenant.");

  const result = await sendLeaseViaJotform(id, signers, actor);
  revalidatePath(back);
  return go(back, result.ok ? "message" : "error",
    result.ok ? `Lease sent for signature via Jotform Sign (${signers.length} signer${signers.length !== 1 ? "s" : ""}).` : (result.error ?? "Failed to send via Jotform Sign."));
}

// ---------------------------------------------------------------- draft lease (PDF review flow)

/** Saves a PDF to Supabase storage as the lease's current draft (overwrites any previous draft). */
export async function uploadDraftLease(f: FormData) {
  const { actor } = await actorOf();
  const id = s(f, "lease_id")!;
  const back = `/leases/${id}`;
  const file = f.get("draft_pdf");
  if (!(file instanceof File) || file.size === 0) return go(back, "error", "Please select a PDF file.");
  if (file.size > 20 * 1024 * 1024) return go(back, "error", "PDF is too large (max 20 MB).");
  if (file.type !== "application/pdf") return go(back, "error", "Only PDF files are accepted.");
  const path = `${id}/draft-lease.pdf`;
  const { error } = await supabaseAdmin().storage.from("lease-documents").upload(
    path, Buffer.from(await file.arrayBuffer()),
    { contentType: "application/pdf", upsert: true },
  );
  if (error) return go(back, "error", `Upload failed: ${error.message}`);
  await audit(actor, "esign.draft_upload", "leases", id, { path, size: file.size, name: file.name });
  revalidatePath(back);
  return go(back, "message", "Draft uploaded — review it below, then click 'Send to Sign' when ready.");
}

/** Creates a DocuSeal template from the stored draft PDF and sends it to signers. */
export async function sendDraftForSignature(f: FormData) {
  const { actor } = await actorOf();
  const id = s(f, "lease_id")!;
  const pdfName = s(f, "pdf_name") ?? "Lease Agreement";
  const back = `/leases/${id}`;
  // Load the draft PDF from storage
  const path = `${id}/draft-lease.pdf`;
  const { data: blob, error: dlErr } = await supabaseAdmin().storage.from("lease-documents").download(path);
  if (dlErr || !blob) return go(back, "error", `Could not load draft PDF: ${dlErr?.message ?? "file not found"}`);
  const pdfBuffer = Buffer.from(await blob.arrayBuffer());
  let r: SendResult;
  try { r = await sendLeaseEsignFromPdf(id, pdfBuffer, pdfName, actor); }
  catch (e) { return go(back, "error", (e as Error).message); }
  if (r.ok) {
    // Remove draft after a successful send so the review pane resets
    await supabaseAdmin().storage.from("lease-documents").remove([path]);
    revalidatePath(back);
  }
  return go(back, r.ok || (r.skipped.length && !r.errors.length) ? "message" : "error", summarize(r));
}

// ---------------------------------------------------------------- settings page
const APPLIES = ["always", "home_lease", "lot_lease", "has_pet", "military", "manual"];

export async function saveEsignTemplate(f: FormData) {
  const { sb, actor } = await actorOf();
  const back = "/settings/esign";
  const id = s(f, "id")!;
  const tid = s(f, "docuseal_template_id");
  let fieldMap: Record<string, string> = {};
  const raw = s(f, "field_map");
  if (raw) {
    try {
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("not an object");
      fieldMap = Object.fromEntries(Object.entries(o).map(([k, v]) => [String(k), String(v)]));
    } catch { return go(back, "error", 'Field map must be JSON like {"Tenant Name": "tenant_name"}.'); }
  }
  const active = !!f.get("active");
  if (active && !tid) return go(back, "error", "Pick a DocuSeal template before turning this document on.");
  if (tid && !/^\d+$/.test(tid)) return go(back, "error", "DocuSeal template id must be a number.");
  const applies = s(f, "applies_when") ?? "always";
  let tname: string | null = s(f, "docuseal_template_name");
  if (tid && docusealConfigured()) { try { tname = (await getTemplate(Number(tid))).name; } catch { /* keep submitted name */ } }
  const row = {
    name: s(f, "name") ?? "Document", docuseal_template_id: tid ? Number(tid) : null, docuseal_template_name: tid ? tname : null,
    applies_when: APPLIES.includes(applies) ? applies : "always", active, field_map: fieldMap, updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from("esign_templates").update(row).eq("id", id);
  if (error) return go(back, "error", error.message);
  await audit(actor, "esign.template", "esign_templates", id, row);
  revalidatePath(back);
  return go(back, "message", `Saved “${row.name}”.`);
}

export async function saveEsignSettings(f: FormData) {
  const { sb, actor } = await actorOf();
  const back = "/settings/esign";
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (f.has("docuseal_webhook_key")) row.docuseal_webhook_key = f.get("generate") ? randomBytes(18).toString("hex") : (s(f, "docuseal_webhook_key") ?? "");
  if (f.has("esign_message")) row.esign_message = s(f, "esign_message") ?? "";
  const { error } = await sb.from("settings").update(row).eq("id", 1);
  if (error) return go(back, "error", error.message);
  await audit(actor, "esign.settings", "settings", null, { message_changed: f.has("esign_message"), key_changed: f.has("docuseal_webhook_key") });
  revalidatePath(back);
  return go(back, "message", "Saved.");
}
