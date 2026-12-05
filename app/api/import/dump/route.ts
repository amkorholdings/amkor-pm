import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: cors });
}

/** POST a raw export (JSON) for later processing. Auth: Bearer IMPORT_TOKEN. Body: {source, data}. */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.IMPORT_TOKEN || token !== process.env.IMPORT_TOKEN) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cors });
  }
  const body = await req.json().catch(() => null);
  if (!body?.source || !body?.data) return NextResponse.json({ error: "source and data required" }, { status: 400, headers: cors });
  const { data, error } = await supabaseAdmin().from("import_dumps").insert({ source: body.source, data: body.data }).select("id, received_at").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: cors });
  return NextResponse.json({ ok: true, id: data.id, received_at: data.received_at }, { headers: cors });
}
