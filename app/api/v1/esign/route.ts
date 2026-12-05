import { NextResponse } from "next/server";
import { authAgent, agentAudit, bad, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { refreshLeaseEsign, sendLeaseEsign } from "@/lib/docuseal";

const UUID = /^[0-9a-f-]{36}$/i;

async function status(leaseId: string) {
  const db = supabaseAdmin();
  const [{ data: lease }, { data: requests }] = await Promise.all([
    db.from("leases").select("id, status, esign_status, signed_at").eq("id", leaseId).maybeSingle(),
    db.from("esign_requests").select("id, status, signers, sent_at, completed_at, last_event_at, error, esign_templates(key, name)").eq("lease_id", leaseId).order("created_at"),
  ]);
  if (!lease) return null;
  return { lease, requests: requests ?? [] };
}

/** GET /api/v1/esign?lease_id= — e-signature status and per-document requests for a lease. */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const id = new URL(req.url).searchParams.get("lease_id") ?? "";
  if (!UUID.test(id)) return bad("lease_id is required");
  const out = await status(id);
  return out ? NextResponse.json(out) : bad("Lease not found", 404);
}

/** POST /api/v1/esign { lease_id, action: 'send' | 'refresh', template_keys?: string[] } */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b || !UUID.test(String(b.lease_id ?? ""))) return bad("lease_id is required");
  if (b.action !== "send" && b.action !== "refresh") return bad("action must be 'send' or 'refresh'");
  const leaseId = String(b.lease_id);
  if (!(await status(leaseId))) return bad("Lease not found", 404);
  let result: unknown;
  if (b.action === "send") {
    const keys = Array.isArray(b.template_keys) ? b.template_keys.map(String) : [];
    result = await sendLeaseEsign(leaseId, { templateKeys: keys }, `agent:${agent.name}`);
  } else {
    result = await refreshLeaseEsign(leaseId);
  }
  if (b.action === "refresh") await agentAudit(agent, "esign.refresh", "leases", leaseId, result);
  return NextResponse.json({ result, ...(await status(leaseId)) });
}
