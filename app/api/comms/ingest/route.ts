import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { ingest, type CommIn } from "@/lib/comms";

export const runtime = "nodejs";

/**
 * POST /api/comms/ingest — Bearer API key (write). Body: one CommIn or {items: CommIn[]}.
 * This is what the Make scenarios call: every text, call summary, email and web chat, plus an optional
 * `attention` block when the agent wants a human to look.
 */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const body = await req.json().catch(() => null);
  const items: CommIn[] = Array.isArray(body?.items) ? body.items : body ? [body] : [];
  if (!items.length) return NextResponse.json({ error: "Body must be a communication or {items:[...]}" }, { status: 400 });
  const results = [];
  for (const it of items) {
    if (!it.channel || !it.direction || !it.provider) { results.push({ error: "provider, channel and direction are required" }); continue; }
    try { results.push(await ingest({ ...it, agent: it.agent ?? agent.name })); } catch (e) { results.push({ error: (e as Error).message }); }
  }
  return NextResponse.json({ ok: true, results });
}
