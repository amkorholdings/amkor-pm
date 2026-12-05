import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";

export type Profile = { id: string; role: "manager" | "staff" | "tenant" | "owner"; full_name: string | null; tenant_id: string | null };

export async function currentUser() {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  let { data: profile } = await sb.from("profiles").select("id, role, full_name, tenant_id").eq("id", user.id).maybeSingle();
  if (!profile) profile = await bootstrapProfile(user.id, user.email ?? null, (user.user_metadata?.full_name as string) ?? null);
  return { user, profile: profile as Profile | null, sb };
}

/**
 * A login with no profile row (e.g. created before the schema existed) gets one here:
 * the very first such login becomes the manager; later ones match a tenant by email or stay unassigned.
 */
async function bootstrapProfile(id: string, email: string | null, fullName: string | null) {
  const { supabaseAdmin } = await import("./supabase/admin");
  const admin = supabaseAdmin();
  const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).in("role", ["manager", "staff"]);
  let role: Profile["role"] = "tenant";
  let tenant_id: string | null = null;
  if ((count ?? 0) === 0) role = "manager";
  else if (email) {
    const { data: t } = await admin.from("tenants").select("id").ilike("email", email).limit(1).maybeSingle();
    tenant_id = t?.id ?? null;
  }
  const { data } = await admin.from("profiles").upsert({ id, role, full_name: fullName ?? email, tenant_id }).select("id, role, full_name, tenant_id").single();
  return data as Profile | null;
}

/** For manager pages: must be logged in as manager or staff. Tenants are sent to their portal. */
export async function requireStaff() {
  const me = await currentUser();
  if (!me) redirect("/login");
  if (me.profile?.role === "tenant") redirect("/portal");
  if (!me.profile || !["manager", "staff"].includes(me.profile.role)) redirect("/not-authorized");
  return me;
}

/** For tenant portal pages: must be a tenant login linked to a tenant record. */
export async function requireTenant() {
  const me = await currentUser();
  if (!me) redirect("/login");
  if (me.profile && ["manager", "staff"].includes(me.profile.role)) redirect("/");
  if (!me.profile?.tenant_id) redirect("/not-authorized?reason=unlinked");
  return { ...me, tenantId: me.profile.tenant_id };
}

/** For API routes called from the browser: the signed-in manager/staff user, or a 401/403 JSON response (never a redirect). */
export async function requireStaffApi(): Promise<{ user: { id: string; email?: string | null }; profile: Profile } | { denied: Response }> {
  const me = await currentUser();
  if (!me) return { denied: Response.json({ error: "Sign in first" }, { status: 401 }) };
  if (!me.profile || !["manager", "staff"].includes(me.profile.role)) return { denied: Response.json({ error: "Staff only" }, { status: 403 }) };
  return { user: me.user, profile: me.profile };
}
