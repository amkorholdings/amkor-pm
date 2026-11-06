import { NextResponse } from "next/server";
import { agentAudit, authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { importBuildiumGl } from "@/lib/import/gl";

export const maxDuration = 300;

/**
 * POST /api/v1/bookkeeping/import-gl  (body: the Buildium "Transaction Detail by Account" CSV, as text/csv)
 * Loads Buildium's general ledger into the books during the parallel run. Safe to re-send every month:
 * journals already imported are skipped.
 */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const csv = await req.text();
  try {
    const r = await importBuildiumGl(supabaseAdmin(), csv);
    await agentAudit(agent, "bookkeeping.import_gl", "journal_entries", null, { imported: r.imported, errors: r.errors.length });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
