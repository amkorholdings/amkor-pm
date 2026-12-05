import { NextResponse } from "next/server";
import { authAgent, agentAudit, bad, isDate, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

const CATS = ["plumbing", "electrical", "hvac", "appliance", "structural", "pest", "yard", "other"];
const PRIOS = ["emergency", "high", "normal", "low"];
const VIA = ["sms", "call", "email", "portal", "staff"];

/** GET /api/v1/maintenance?status=new|open|all&unit_id=&tenant_id=&limit=50 — open requests by default. */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const u = new URL(req.url).searchParams;
  const status = u.get("status") ?? "open";
  let q = supabaseAdmin().from("maintenance_requests")
    .select("id, unit_id, property_id, tenant_id, title, description, category, priority, status, vendor_id, reported_via, reported_at, scheduled_for, completed_at, units(unit_number), properties(name)")
    .order("reported_at", { ascending: false }).limit(Math.min(200, Number(u.get("limit") ?? 50) || 50));
  if (status === "open") q = q.in("status", ["new", "assigned", "in_progress", "waiting_parts"]);
  else if (status !== "all") q = q.eq("status", status);
  if (u.get("unit_id")) q = q.eq("unit_id", u.get("unit_id")!);
  if (u.get("tenant_id")) q = q.eq("tenant_id", u.get("tenant_id")!);
  const { data, error } = await q;
  if (error) return bad(error.message, 500);
  return NextResponse.json({ requests: data });
}

/** POST /api/v1/maintenance — { unit_id? | tenant_id? | phone?, title, description?, category?, priority?, reported_via?, scheduled_for? }
 *  The tenant and unit are filled in from each other when only one is given. An 'emergency' priority raises a Needs-attention item. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b || typeof b.title !== "string" || !b.title.trim()) return bad("title is required");
  if (b.category && !CATS.includes(b.category)) return bad(`category must be one of ${CATS.join(", ")}`);
  if (b.priority && !PRIOS.includes(b.priority)) return bad(`priority must be one of ${PRIOS.join(", ")}`);
  if (b.reported_via && !VIA.includes(b.reported_via)) return bad(`reported_via must be one of ${VIA.join(", ")}`);
  if (b.scheduled_for && !isDate(b.scheduled_for)) return bad("scheduled_for must be YYYY-MM-DD");
  const db = supabaseAdmin();

  let tenantId: string | null = typeof b.tenant_id === "string" ? b.tenant_id : null;
  let unitId: string | null = typeof b.unit_id === "string" ? b.unit_id : null;
  if (!tenantId && !unitId && typeof b.phone === "string") {
    const want = b.phone.replace(/\D/g, "").slice(-10);
    if (want.length < 10) return bad("phone must have 10 digits");
    const { data } = await db.from("tenants").select("id, phone, alt_phone").or(`phone.ilike.%${want.slice(-4)}%,alt_phone.ilike.%${want.slice(-4)}%`).limit(50);
    const hit = (data ?? []).filter((t) => [t.phone, t.alt_phone].some((p) => p && p.replace(/\D/g, "").slice(-10) === want));
    if (hit.length === 1) tenantId = hit[0].id;
    else if (hit.length > 1) return bad("Several tenants share that phone number; send tenant_id or unit_id", 409);
    else return bad("No tenant found for that phone; send unit_id", 404);
  }
  if (!unitId && !tenantId) return bad("unit_id, tenant_id or phone is required");

  if (tenantId && !unitId) {
    const { data: lts } = await db.from("lease_tenants").select("leases(unit_id, status, start_date)").eq("tenant_id", tenantId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ls = ((lts ?? []) as any[]).map((x) => x.leases).filter(Boolean)
      .sort((a, c) => (Number(["active", "eviction"].includes(c.status)) - Number(["active", "eviction"].includes(a.status))) || String(c.start_date).localeCompare(String(a.start_date)));
    unitId = ls[0]?.unit_id ?? null;
  }
  if (unitId && !tenantId) {
    const { data: rr } = await db.from("rent_roll").select("lease_id").eq("unit_id", unitId).not("lease_id", "is", null).limit(1).maybeSingle();
    if (rr?.lease_id) {
      const { data: lt } = await db.from("lease_tenants").select("tenant_id").eq("lease_id", rr.lease_id).order("is_primary", { ascending: false }).limit(1).maybeSingle();
      tenantId = lt?.tenant_id ?? null;
    }
  }
  let propertyId: string | null = null;
  if (unitId) {
    const { data: un } = await db.from("units").select("property_id").eq("id", unitId).maybeSingle();
    if (!un) return bad("unit not found", 404);
    propertyId = un.property_id;
  }

  const row = {
    unit_id: unitId, property_id: propertyId, tenant_id: tenantId, title: b.title.trim(),
    description: typeof b.description === "string" ? b.description : null,
    category: b.category ?? "other", priority: b.priority ?? "normal", reported_via: b.reported_via ?? "sms",
    scheduled_for: b.scheduled_for ?? null,
  };
  const { data, error } = await db.from("maintenance_requests").insert(row).select("id, status, priority, unit_id, tenant_id").single();
  if (error) return bad(error.message, 400);
  await agentAudit(agent, "maintenance.create", "maintenance_requests", data.id, row);
  return NextResponse.json({ request: data }, { status: 201 });
}

