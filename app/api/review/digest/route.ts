import { NextResponse } from "next/server";
import { checkFeedKey } from "@/lib/inbox-server";
import { buildReviewDigest, type DigestInput } from "@/lib/review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/review/digest?key=<inbox feed token>   (Make 5051323 "Daily Digest - files waiting on Eric")
 * Body: {items: [{kind?, name, phone, reason, detail?, source?}], header?}
 * Creates a review link per item and returns {text} for Make to text Eric. Empty text = nothing waiting, send nothing.
 * Items may also be posted as two newline-separated text blocks (lines "- Name +1828...: reason") in `blocks`.
 */
export async function POST(req: Request) {
  if (!(await checkFeedKey(req))) return NextResponse.json({ error: "Invalid key" }, { status: 401 });
  let body: { items?: DigestInput[]; blocks?: { source?: string; text?: string }[]; header?: string } = {};
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Body must be JSON" }, { status: 400 }); }
  const items: DigestInput[] = Array.isArray(body.items) ? body.items : [];
  for (const b of Array.isArray(body.blocks) ? body.blocks : []) {
    for (const line of String(b.text ?? "").split(/\r?\n/)) {
      const m = line.match(/^\s*-\s*(.*?)\s*(\+?1?\d{10})?\s*:\s*(.*)$/);
      if (!m) continue;
      items.push({ name: m[1], phone: m[2], reason: m[3], source: b.source });
    }
  }
  return NextResponse.json(await buildReviewDigest(items, body.header || undefined));
}
