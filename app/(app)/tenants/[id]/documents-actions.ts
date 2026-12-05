"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { parseUploads, DOC_KINDS, type DocKind } from "@/lib/documents";
import { audit } from "@/lib/audit";

// Results come back as ?docs=… so they show inside the "Portal & payments" card (the page-level ?message= is the text-this-to-the-tenant box).
const back = (tenantId: string, k: "error" | "message", m: string) => redirect(`/tenants/${tenantId}?${k === "error" ? "docs_error" : "docs"}=${encodeURIComponent(m)}`);

/** Staff confirm the renters-insurance proof on a lease. */
export async function verifyInsurance(formData: FormData) {
  const me = await requireStaff();
  const tenantId = String(formData.get("tenant_id") ?? "");
  const leaseId = String(formData.get("lease_id") ?? "");
  const { data: lt } = await me.sb.from("lease_tenants").select("lease_id").eq("lease_id", leaseId).eq("tenant_id", tenantId).maybeSingle();
  if (!lt) back(tenantId, "error", "That lease doesn't belong to this tenant.");
  const { data: lease } = await me.sb.from("leases").select("insurance_expires_on").eq("id", leaseId).single();
  if (!lease?.insurance_expires_on) back(tenantId, "error", "No insurance expiration date on file yet.");
  const { error } = await supabaseAdmin().from("leases").update({ insurance_verified_at: new Date().toISOString() }).eq("id", leaseId);
  if (error) back(tenantId, "error", error.message);
  await audit(me.user.email ?? me.user.id, "lease.insurance.verify", "leases", leaseId);
  revalidatePath(`/tenants/${tenantId}`);
  back(tenantId, "message", "Saved.");
}

/** Staff attach a document (uploaded straight to storage by the browser) to one of the tenant's leases. */
export async function uploadDocument(formData: FormData) {
  const me = await requireStaff();
  const tenantId = String(formData.get("tenant_id") ?? "");
  const leaseId = String(formData.get("lease_id") ?? "");
  const kind = String(formData.get("kind") ?? "other") as DocKind;
  const title = String(formData.get("title") ?? "").trim().slice(0, 200);
  const expires = String(formData.get("expires_on") ?? "");
  if (!DOC_KINDS.includes(kind)) back(tenantId, "error", "Pick a document type.");
  const { data: lt } = await me.sb.from("lease_tenants").select("lease_id").eq("lease_id", leaseId).eq("tenant_id", tenantId).maybeSingle();
  if (!lt) back(tenantId, "error", "Pick one of this tenant's leases.");
  const [file] = parseUploads(formData.get("uploads"), tenantId, 1);
  if (!file) back(tenantId, "error", "Attach a file first.");
  const admin = supabaseAdmin();
  const { error } = await admin.from("lease_documents").insert({
    lease_id: leaseId, tenant_id: tenantId, kind, title: title || file!.name, storage_path: file!.path, mime: file!.mime, size_bytes: file!.size,
    source: "staff", expires_on: kind === "insurance" && /^\d{4}-\d{2}-\d{2}$/.test(expires) ? expires : null, uploaded_by: me.user.email ?? me.user.id,
  });
  if (error) back(tenantId, "error", error.message);
  if (kind === "insurance" && /^\d{4}-\d{2}-\d{2}$/.test(expires)) {
    await admin.from("leases").update({ insurance_expires_on: expires, insurance_verified_at: new Date().toISOString() }).eq("id", leaseId);
  }
  await audit(me.user.email ?? me.user.id, "lease.document.upload", "lease_documents", leaseId, { kind, title });
  revalidatePath(`/tenants/${tenantId}`);
  back(tenantId, "message", "Saved.");
}
