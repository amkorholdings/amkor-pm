import { NextResponse } from "next/server";
import { agentAudit, authAgent, bad, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { deleteJournalEntry, postJournalEntry, updateJournalEntry } from "@/lib/accounting";

// POST   /api/v1/journal  {owner_id, entry_date, memo, source_ref?, lines:[{account_code, debit|credit, property_id?, unit_id?, vendor_id?}]}
// PATCH  /api/v1/journal  {id, entry_date?, memo?, lines?}     any month, until the tax year is marked filed
// DELETE /api/v1/journal?id=<uuid>                             kept in the audit log
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b) return bad("Body must be JSON");
  try {
    const id = await postJournalEntry(supabaseAdmin(), { source: "agent", ...b, created_by: `agent:${agent.name}` });
    await agentAudit(agent, "journal.post", "journal_entries", id, b);
    return NextResponse.json({ journal_entry_id: id }, { status: 201 });
  } catch (e) { return bad((e as Error).message); }
}

export async function PATCH(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const { id, ...changes } = (await req.json().catch(() => ({}))) as { id?: string; [k: string]: unknown };
  if (!id) return bad("id is required");
  try {
    await updateJournalEntry(supabaseAdmin(), id, changes, `agent:${agent.name}`);
    await agentAudit(agent, "journal.edit", "journal_entries", id, changes);
    return NextResponse.json({ ok: true });
  } catch (e) { return bad((e as Error).message); }
}

export async function DELETE(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return bad("id is required");
  try {
    await deleteJournalEntry(supabaseAdmin(), id, `agent:${agent.name}`);
    await agentAudit(agent, "journal.delete", "journal_entries", id, null);
    return NextResponse.json({ ok: true });
  } catch (e) { return bad((e as Error).message); }
}
