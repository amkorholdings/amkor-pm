"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireTenant } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { parseUploads, signedUrl } from "@/lib/documents";
import { audit } from "@/lib/audit";

const CATEGORIES = ["plumbing", "electrical", "hvac", "appliance", "structural", "pest", "yard", "other"];
const back = (k: "error" | "message", m: string) => redirect(`/portal/maintenance?${k}=${encodeURIComponent(m)}`);

export async function createRequest(formData: FormData) {
  const { sb, tenantId, user } = await requireTenant();
  const title = String(formData.get("title") ?? "").trim().slice(0, 150);
  const category = String(formData.get("category") ?? "other");
  const body = String(formData.get("description") ?? "").trim().slice(0, 4000);
  const priority = formData.get("priority") === "emergency" ? "emergency" : "normal";
  const enterOk = formData.get("enter_ok") === "on";
  const times = String(formData.get("best_times") ?? "").trim().slice(0, 300);
  if (!title) back("error", "Tell us briefly what's wrong.");
  if (!CATEGORIES.includes(category)) back("error", "Pick a category.");
  if (!body) back("error", "Please describe the problem.");

  // The unit comes from the tenant's own lease (RLS), preferring the live one.
  const { data: lts } = await sb.from("lease_tenants").select("leases(id, status, unit_id, units(property_id))").eq("tenant_id", tenantId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leases = (lts ?? []).map((x: any) => x.leases).filter((l) => l && l.status !== "ended");
  const lease = leases.find((l) => l.status === "active" || l.status === "eviction") ?? leases[0];
  if (!lease) back("error", "No open lease is linked to your account — please call the office.");

  const photos = parseUploads(formData.get("uploads"), tenantId, 4).filter((f) => f.mime.startsWith("image/"));
  const urls: string[] = [];
  for (const p of photos) {
    const u = await signedUrl("maintenance-photos", p.path, 60 * 60 * 24 * 365);   // staff open these from the request, so keep them valid
    if (u) urls.push(u);
  }
  const description = [
    body,
    `Permission to enter if no one is home: ${enterOk ? "YES" : "NO"}${times ? `. Best times: ${times}` : ""}`,
    urls.length ? `Photos: ${urls.join(" ")}` : "",
  ].filter(Boolean).join("\n\n");

  const admin = supabaseAdmin();
  const { data: req, error } = await admin.from("maintenance_requests").insert({
    tenant_id: tenantId, unit_id: lease.unit_id, property_id: lease.units?.property_id ?? null,
    title, description, category, priority, status: "new", reported_via: "portal",
  }).select("id").single();
  if (error) back("error", "We couldn't submit your request. Please try again or call the office.");
  if (urls.length) await admin.from("maintenance_notes").insert({ request_id: req!.id, author: "Tenant (portal)", body: `Photos: ${urls.join(" ")}` });
  await audit(`tenant:${user.email ?? user.id}`, "portal.maintenance.create", "maintenance_requests", req!.id, { priority, photos: urls.length });
  revalidatePath("/portal/maintenance");
  back("message", priority === "emergency" ? "Emergency request sent — the office has been alerted. If anyone is in danger, call 911." : "Request sent. We'll be in touch.");
}

export async function addNote(formData: FormData) {
  const { sb, tenantId } = await requireTenant();
  const id = String(formData.get("request_id") ?? "");
  const text = String(formData.get("body") ?? "").trim().slice(0, 2000);
  if (!text) back("error", "Write a note first.");
  const { data: r } = await sb.from("maintenance_requests").select("id").eq("id", id).eq("tenant_id", tenantId).maybeSingle();   // RLS + explicit ownership
  if (!r) back("error", "Request not found.");
  await supabaseAdmin().from("maintenance_notes").insert({ request_id: id, author: "Tenant (portal)", body: text });
  revalidatePath("/portal/maintenance");
  back("message", "Note added.");
}
