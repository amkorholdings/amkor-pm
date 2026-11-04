import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { importBuildium, type BuildiumDump } from "@/lib/import/buildium";
import { audit } from "@/lib/audit";

export const runtime = "nodejs";
export const maxDuration = 300;

/** POST /api/import/process?source=buildium[&dry=1]  — Bearer IMPORT_TOKEN. Processes the newest dump of that source. */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.IMPORT_TOKEN || token !== process.env.IMPORT_TOKEN) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const source = url.searchParams.get("source") ?? "buildium";
  const dry = url.searchParams.get("dry") === "1";
  const db = supabaseAdmin();
  const { data: dump, error } = await db.from("import_dumps").select("id, received_at, data").eq("source", source).order("received_at", { ascending: false }).limit(1).maybeSingle();
  if (error || !dump) return NextResponse.json({ error: error?.message ?? "No dump found" }, { status: 404 });
  const started = Date.now();
  try {
    const summary = await importBuildium(dump.data as BuildiumDump, { dryRun: dry });
    if (!dry) {
      await db.from("import_dumps").update({ processed_at: new Date().toISOString(), summary }).eq("id", dump.id);
      await audit("system", "import.buildium", "import_dumps", dump.id, summary);
    }
    return NextResponse.json({ dump: dump.id, received_at: dump.received_at, seconds: Math.round((Date.now() - started) / 1000), ...summary });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message, seconds: Math.round((Date.now() - started) / 1000) }, { status: 500 });
  }
}
