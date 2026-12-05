import { NextResponse } from "next/server";
import { authAgent, agentAudit, bad, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { saveKb } from "@/lib/kb";

/** GET /api/v1/kb?key=shared-kb */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const key = new URL(req.url).searchParams.get("key") || "shared-kb";
  const { data, error } = await supabaseAdmin().from("kb_entries").select("key, title, version, updated_at, body").eq("key", key).maybeSingle();
  if (error) return bad(error.message, 500);
  if (!data) return bad("Unknown key", 404);
  return NextResponse.json(data);
}

/** POST /api/v1/kb — { key?, body, title?, note? }. Versioned like the editor, but never pushed back to Make. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b || typeof b.body !== "string") return bad("body (string) is required");
  const key = typeof b.key === "string" && b.key.trim() ? b.key.trim() : "shared-kb";
  const r = await saveKb({
    sb: supabaseAdmin(), key, body: b.body, title: typeof b.title === "string" ? b.title : null,
    note: typeof b.note === "string" ? b.note : "Updated from Make", by: `agent:${agent.name}`, push: false,
  });
  if (!r.ok) return bad(r.error, 400);
  await agentAudit(agent, "kb.save", "kb_entries", r.id, { key, version: r.version });
  return NextResponse.json({ ok: true, key, version: r.version });
}
