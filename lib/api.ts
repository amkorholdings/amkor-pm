import "server-only";
import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "./supabase/admin";
import { audit } from "./audit";

export type Agent = { id: string; name: string; scopes: string[] };

/** Checks the Bearer API key. Returns the agent, or a 401/403 response. */
export async function authAgent(req: Request, scope: "read" | "write"): Promise<Agent | NextResponse> {
  const key = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!key) return NextResponse.json({ error: "Missing API key" }, { status: 401 });
  const hash = createHash("sha256").update(key).digest("hex");
  const db = supabaseAdmin();
  const { data } = await db.from("api_keys").select("id, name, scopes, revoked_at").eq("key_hash", hash).maybeSingle();
  if (!data || data.revoked_at) return NextResponse.json({ error: "Invalid API key" }, { status: 401 });
  if (!data.scopes.includes(scope)) return NextResponse.json({ error: `Key lacks '${scope}' access` }, { status: 403 });
  await db.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return { id: data.id, name: data.name, scopes: data.scopes };
}

export const isResponse = (x: unknown): x is NextResponse => x instanceof NextResponse;

export function bad(msg: string, status = 400) {
  return NextResponse.json({ error: msg }, { status });
}

export async function agentAudit(agent: Agent, action: string, entity: string, id: string | null, data: unknown) {
  await audit(`agent:${agent.name}`, action, entity, id, data);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (s: unknown): s is string => typeof s === "string" && DATE.test(s);
export const isAmount = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && Math.round(n * 100) === n * 100;
