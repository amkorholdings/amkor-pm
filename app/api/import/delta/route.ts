import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { syncBuildiumDelta, type DeltaDump } from "@/lib/import/buildium-delta";
import { audit } from "@/lib/audit";

export const runtime = "nodejs";
export const maxDuration = 300;

const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "authorization, content-type" };
export async function OPTIONS() { return new Response(null, { status: 204, headers: cors }); }

/** POST /api/import/delta[?dry=1] — Bearer IMPORT_TOKEN. Body: the delta dump from scripts/buildium-delta-collect.js (or omit to use the newest 'buildium-delta' dump). */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.IMPORT_TOKEN || token !== process.env.IMPORT_TOKEN) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cors });
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  const db = supabaseAdmin();
  let dump = (await req.json().catch(() => null)) as DeltaDump | null;
  let dumpId: string | null = null;
  if (dump?.leases?.length) {
    const { data } = await db.from("import_dumps").insert({ source: "buildium-delta", data: dump }).select("id").single();
    dumpId = data?.id ?? null;
  } else {
    const { data } = await db.from("import_dumps").select("id, data").eq("source", "buildium-delta").order("received_at", { ascending: false }).limit(1).maybeSingle();
    if (!data) return NextResponse.json({ error: "No delta dump" }, { status: 404, headers: cors });
    dump = data.data as DeltaDump; dumpId = data.id;
  }
  const started = Date.now();
  try {
    const summary = await syncBuildiumDelta(dump!, { dryRun: dry });
    if (!dry && dumpId) {
      await db.from("import_dumps").update({ processed_at: new Date().toISOString(), summary }).eq("id", dumpId);
      await audit("system", "import.buildium_delta", "import_dumps", dumpId, summary);
    }
    return NextResponse.json({ dry, seconds: Math.round((Date.now() - started) / 1000), ...summary }, { headers: cors });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500, headers: cors });
  }
}
