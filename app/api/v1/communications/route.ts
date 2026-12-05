import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** GET /api/v1/communications?phone=...|email=...|tenant_id=...&limit=50 — the conversation history an agent should read before replying. */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const u = new URL(req.url);
  const phone = (u.searchParams.get("phone") ?? "").replace(/\D/g, "");
  const email = u.searchParams.get("email")?.toLowerCase();
  const tenant = u.searchParams.get("tenant_id");
  const limit = Math.min(200, Number(u.searchParams.get("limit") ?? 50));
  let q = supabaseAdmin().from("communications").select("id, provider, channel, direction, agent, occurred_at, subject, body, summary, transcript, duration_sec, person_name, tenant_id, lease_id").order("occurred_at", { ascending: false }).limit(limit);
  if (tenant) q = q.eq("tenant_id", tenant);
  else if (phone) q = q.eq("phone", phone.length === 10 ? `1${phone}` : phone);
  else if (email) q = q.eq("email", email);
  else return NextResponse.json({ error: "phone, email or tenant_id required" }, { status: 400 });
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ communications: (data ?? []).reverse() });
}
