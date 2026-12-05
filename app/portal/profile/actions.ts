"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireTenant } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

const back = (k: "error" | "message", m: string) => redirect(`/portal/profile?${k}=${encodeURIComponent(m)}`);

export async function saveProfile(formData: FormData) {
  const { sb, tenantId, user } = await requireTenant();
  const clean = (k: string, n = 200) => String(formData.get(k) ?? "").trim().slice(0, n);
  const phone = clean("phone", 30), email = clean("email", 200).toLowerCase();
  const lang = clean("preferred_language", 5) === "es" ? "es" : "en";
  const next = { phone: phone || null, email: email || null, preferred_language: lang, emergency_contact_name: clean("emergency_contact_name") || null, emergency_contact_phone: clean("emergency_contact_phone", 30) || null, vehicle_info: clean("vehicle_info", 300) || null };
  if (phone && phone.replace(/\D/g, "").length < 10) back("error", "Enter a 10-digit phone number.");
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) back("error", "Enter a valid email address.");

  const { data: cur } = await sb.from("tenants").select("phone, email, preferred_language, emergency_contact_name, emergency_contact_phone, vehicle_info, first_name, last_name").eq("id", tenantId).single();
  if (!cur) back("error", "Profile not found.");
  const admin = supabaseAdmin();

  // Email is also the login: change it on the auth user first so the two can't drift apart.
  if (email && email !== (user.email ?? "").toLowerCase()) {
    const { error } = await admin.auth.admin.updateUserById(user.id, { email, email_confirm: true });
    if (error) back("error", /already|registered/i.test(error.message) ? "That email is already used by another account." : "We couldn't change your email. Please try again.");
  }
  const { error } = await admin.from("tenants").update(next).eq("id", tenantId);
  if (error) back("error", "We couldn't save your changes. Please try again.");

  const labels: Record<string, string> = { phone: "phone", email: "email", preferred_language: "language", emergency_contact_name: "emergency contact name", emergency_contact_phone: "emergency contact phone", vehicle_info: "vehicle" };
  const changes = (Object.keys(next) as (keyof typeof next)[])
    .filter((k) => (cur![k] ?? null) !== (next[k] ?? null))
    .map((k) => `${labels[k]}: ${cur![k] ?? "—"} → ${next[k] ?? "—"}`);
  if (changes.length) {
    const name = `${cur!.first_name} ${cur!.last_name}`.trim();
    await admin.from("communications").insert({
      provider: "portal", channel: "note", direction: "internal", agent: "Portal", person_name: name, tenant_id: tenantId,
      body: `Tenant updated profile: ${changes.join("; ")}`,
    });
    await audit(`tenant:${user.email ?? user.id}`, "portal.profile.update", "tenants", tenantId, { changes });
  }
  revalidatePath("/portal/profile");
  back("message", changes.length ? "Saved." : "Nothing changed.");
}
