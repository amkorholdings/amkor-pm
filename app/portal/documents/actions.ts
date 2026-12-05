"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireTenant } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { parseUploads, INSURANCE_MIMES } from "@/lib/documents";
import { audit } from "@/lib/audit";
import { today } from "@/lib/format";

const back = (k: "error" | "message", m: string) => redirect(`/portal/documents?${k}=${encodeURIComponent(m)}`);

export async function uploadInsurance(formData: FormData) {
  const { sb, tenantId, user } = await requireTenant();
  const leaseId = String(formData.get("lease_id") ?? "");
  const expires = String(formData.get("expires_on") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expires)) back("error", "Enter the date your policy expires.");
  if (expires < today()) back("error", "That policy has already expired. Upload a current one.");

  const { data: lease } = await sb.from("leases").select("id, status").eq("id", leaseId).maybeSingle();   // RLS: only the tenant's leases
  if (!lease || lease.status === "ended") back("error", "That lease isn't open.");

  const [file] = parseUploads(formData.get("uploads"), tenantId, 1);
  if (!file) back("error", "Attach your proof of insurance first (PDF, JPG or PNG, up to 10 MB).");
  if (!INSURANCE_MIMES.includes(file!.mime)) back("error", "Proof must be a PDF, JPG or PNG.");
  if (file!.size > 10 * 1024 * 1024) back("error", "That file is larger than 10 MB.");

  const admin = supabaseAdmin();
  const { error } = await admin.from("lease_documents").insert({
    lease_id: leaseId, tenant_id: tenantId, kind: "insurance", title: `Renters insurance (expires ${expires})`,
    storage_path: file!.path, mime: file!.mime, size_bytes: file!.size, source: "tenant", expires_on: expires, uploaded_by: user.email ?? user.id,
  });
  if (error) back("error", "We couldn't save that. Please try again.");
  await admin.from("leases").update({ insurance_expires_on: expires, insurance_verified_at: null }).eq("id", leaseId);
  await audit(`tenant:${user.email ?? user.id}`, "portal.insurance.upload", "leases", leaseId, { expires });
  revalidatePath("/portal/documents");
  revalidatePath("/portal");
  back("message", "Thanks — we received your proof of insurance. The office will verify it.");
}
