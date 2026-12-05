import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;
const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "authorization, content-type" };
export async function OPTIONS() { return new Response(null, { status: 204, headers: cors }); }

/** POST multipart: unit_buildium_id, file_name, rank, caption?, file — stores a listing photo. Bearer IMPORT_TOKEN. Idempotent per file name. */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.IMPORT_TOKEN || token !== process.env.IMPORT_TOKEN) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cors });
  const form = await req.formData();
  const unitBid = String(form.get("unit_buildium_id") ?? "");
  const fileName = String(form.get("file_name") ?? "").replace(/[^a-zA-Z0-9._-]/g, "");
  const rank = Number(form.get("rank") ?? 0);
  const caption = String(form.get("caption") ?? "").slice(0, 60) || null;
  const file = form.get("file");
  if (!unitBid || !fileName || !(file instanceof Blob)) return NextResponse.json({ error: "unit_buildium_id, file_name and file required" }, { status: 400, headers: cors });
  const db = supabaseAdmin();
  const { data: u } = await db.from("units").select("id").eq("buildium_id", unitBid).maybeSingle();
  if (!u) return NextResponse.json({ error: "unit not found" }, { status: 404, headers: cors });
  const path = `${u.id}/${fileName}`;
  const { data: existing } = await db.from("unit_photos").select("id").eq("path", path).maybeSingle();
  if (existing) return NextResponse.json({ ok: true, skipped: true }, { headers: cors });
  const bytes = Buffer.from(await file.arrayBuffer());
  const { error: se } = await db.storage.from("listing-photos").upload(path, bytes, { contentType: file.type || "image/jpeg", cacheControl: "31536000", upsert: true });
  if (se) return NextResponse.json({ error: se.message }, { status: 500, headers: cors });
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/listing-photos/${path}`;
  const { error } = await db.from("unit_photos").insert({ unit_id: u.id, path, url, caption, sort_order: rank });
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: cors });
  return NextResponse.json({ ok: true, url }, { headers: cors });
}
