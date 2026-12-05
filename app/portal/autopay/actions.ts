"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireTenant } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripeConfigured } from "@/lib/stripe";
import { startSetup, removeMethod, nextRunOn } from "@/lib/autopay";
import { audit } from "@/lib/audit";
import { today } from "@/lib/format";

const back = (q: string) => `/portal/autopay?${q}`;
const err = (m: string) => redirect(back(`error=${encodeURIComponent(m)}`));
const ok = (m: string) => redirect(back(`message=${encodeURIComponent(m)}`));

async function origin() {
  const h = await headers();
  return process.env.NEXT_PUBLIC_APP_URL ?? h.get("origin") ?? `https://${h.get("host")}`;
}

/** "Add a card" / "Add a bank account" → Stripe-hosted setup page. */
export async function addMethod(formData: FormData) {
  const { tenantId, user } = await requireTenant();
  const type = String(formData.get("type") ?? "");
  if (type !== "card" && type !== "us_bank_account") err("Pick a card or a bank account.");
  if (!stripeConfigured()) err("Online payments are being set up.");
  let url: string;
  try { url = await startSetup(tenantId, type as "card" | "us_bank_account", await origin()); }
  catch { return err("We couldn't open the secure setup page. Please try again or call the office."); }
  await audit(`tenant:${user.email ?? user.id}`, "portal.payment_method.setup_start", "tenants", tenantId, { type });
  redirect(url);
}

export async function deleteMethod(formData: FormData) {
  const { tenantId } = await requireTenant();
  const r = await removeMethod(String(formData.get("id") ?? ""), tenantId);
  if (!r.ok) err(r.error ?? "Could not remove it.");
  revalidatePath("/portal/autopay");
  ok("Payment method removed.");
}

export async function makeDefault(formData: FormData) {
  const { sb, tenantId } = await requireTenant();
  const id = String(formData.get("id") ?? "");
  const { data: m } = await sb.from("payment_methods").select("id").eq("id", id).eq("tenant_id", tenantId).eq("status", "active").maybeSingle();
  if (!m) err("Payment method not found.");
  await supabaseAdmin().from("payment_methods").update({ is_default: true }).eq("id", id).eq("tenant_id", tenantId);
  revalidatePath("/portal/autopay");
  ok("Default payment method updated.");
}

export async function enroll(formData: FormData) {
  const { sb, tenantId, user } = await requireTenant();
  const leaseId = String(formData.get("lease_id") ?? "");
  const methodId = String(formData.get("method_id") ?? "");
  const mode = String(formData.get("mode") ?? "balance");
  const runDay = Number(formData.get("run_day"));
  const max = Number(String(formData.get("max_amount") ?? "5000").replace(/[$,]/g, ""));
  const fixed = Number(String(formData.get("fixed_amount") ?? "").replace(/[$,]/g, ""));

  if (!["balance", "fixed"].includes(mode)) err("Pick how much to pay.");
  if (!Number.isInteger(runDay) || runDay < 1 || runDay > 28) err("Pick a day of the month between 1 and 28.");
  if (!Number.isFinite(max) || max < 1 || max > 20000) err("The maximum charge must be between $1 and $20,000.");
  if (mode === "fixed" && (!Number.isFinite(fixed) || fixed < 1 || fixed > max)) err("Enter a fixed amount of at least $1 and no more than your maximum.");

  // Ownership: RLS limits these selects to this tenant's own rows; the tenant_id filter is belt and braces.
  const { data: lease } = await sb.from("leases").select("id, status").eq("id", leaseId).maybeSingle();
  if (!lease || lease.status === "ended") err("That lease isn't open for payments.");
  const { data: pm } = await sb.from("payment_methods").select("id").eq("id", methodId).eq("tenant_id", tenantId).eq("status", "active").maybeSingle();
  if (!pm) err("Choose one of your saved payment methods.");

  const admin = supabaseAdmin();
  await admin.from("autopay_enrollments").update({ active: false, paused_reason: "Replaced by a new autopay setup", updated_at: new Date().toISOString() }).eq("lease_id", leaseId).eq("active", true);
  const { data: row, error } = await admin.from("autopay_enrollments").insert({
    lease_id: leaseId, tenant_id: tenantId, payment_method_id: methodId, mode,
    fixed_amount: mode === "fixed" ? fixed : null, run_day: runDay, max_amount: max, active: true,
    next_run_on: nextRunOn(today(), runDay),
  }).select("id").single();
  if (error) err("We couldn't turn on autopay. Please try again.");
  await audit(`tenant:${user.email ?? user.id}`, "portal.autopay.enroll", "autopay_enrollments", row!.id, { leaseId, mode, runDay, max });
  revalidatePath("/portal/autopay");
  revalidatePath("/portal");
  ok("Autopay is on.");
}

export async function turnOff(formData: FormData) {
  const { sb, tenantId, user } = await requireTenant();
  const id = String(formData.get("id") ?? "");
  const { data: e } = await sb.from("autopay_enrollments").select("id").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!e) err("Autopay setup not found.");
  await supabaseAdmin().from("autopay_enrollments").update({ active: false, paused_reason: "Turned off by tenant", updated_at: new Date().toISOString() }).eq("id", id);
  await audit(`tenant:${user.email ?? user.id}`, "portal.autopay.off", "autopay_enrollments", id);
  revalidatePath("/portal/autopay");
  revalidatePath("/portal");
  ok("Autopay is off.");
}
