import { NextResponse } from "next/server";
import { authAgent, agentAudit, bad, isDate, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** GET /api/v1/tasks?limit=100 — open tasks, soonest due first. */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const limit = Math.min(200, Number(new URL(req.url).searchParams.get("limit") ?? 100) || 100);
  const { data, error } = await supabaseAdmin().from("tasks")
    .select("id, title, detail, due_date, priority, assigned_to, tenant_id, lease_id, unit_id, source, created_at")
    .eq("status", "open").order("due_date", { ascending: true, nullsFirst: false }).limit(limit);
  if (error) return bad(error.message, 500);
  return NextResponse.json({ tasks: data });
}

/** POST /api/v1/tasks — { title, detail?, due_date?, priority?, assigned_to?, tenant_id?, lease_id?, unit_id? }. source is recorded as 'agent:<key name>'. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b || typeof b.title !== "string" || !b.title.trim()) return bad("title is required");
  if (b.due_date && !isDate(b.due_date)) return bad("due_date must be YYYY-MM-DD");
  if (b.priority && !["high", "normal", "low"].includes(b.priority)) return bad("priority must be high, normal or low");
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const row = {
    title: b.title.trim(), detail: str(b.detail), due_date: b.due_date ?? null, priority: b.priority ?? "normal",
    assigned_to: str(b.assigned_to), tenant_id: str(b.tenant_id), lease_id: str(b.lease_id), unit_id: str(b.unit_id),
    source: `agent:${agent.name}`,
  };
  const { data, error } = await supabaseAdmin().from("tasks").insert(row).select("id, title, due_date, priority, status").single();
  if (error) return bad(error.message, 400);
  await agentAudit(agent, "task.create", "tasks", data.id, row);
  return NextResponse.json({ task: data }, { status: 201 });
}
