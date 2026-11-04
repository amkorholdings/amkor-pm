import "server-only";
import { headers } from "next/headers";
import { currentUser } from "./auth";

/**
 * The signed-in tenant and one of their open leases, for the payment endpoints. Row level security means the lease
 * is only found if it's the tenant's own. Returns null instead of redirecting, so endpoints can answer with JSON.
 */
export async function tenantLease(leaseId: unknown) {
  const me = await currentUser();
  if (!me || me.profile?.role !== "tenant" || !me.profile.tenant_id || typeof leaseId !== "string") return null;
  const { data: lease } = await me.sb.from("leases")
    .select("id, status, rent_due_day, units(unit_number, properties(name))").eq("id", leaseId).maybeSingle();
  if (!lease || !["active", "eviction"].includes(lease.status)) return null;
  const u = lease.units as unknown as { unit_number: string; properties: { name: string } };
  return {
    user: me.user, tenantId: me.profile.tenant_id, leaseId: lease.id as string,
    rentDueDay: Number(lease.rent_due_day), unitLabel: `${u.properties.name} #${u.unit_number}`,
  };
}

export async function origin() {
  const h = await headers();
  return process.env.NEXT_PUBLIC_APP_URL ?? h.get("origin") ?? `https://${h.get("host")}`;
}
