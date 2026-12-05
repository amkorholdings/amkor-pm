import { NextResponse } from "next/server";
import { checkFeedKey, buildBatch } from "@/lib/inbox-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/inbox/digest?key=…  — called once an hour by Make ("AmkorOS Inbox Hourly Batch").
 * Returns {text} only when something started needing Eric since the last batch; Make texts it to him. Empty text = send nothing.
 * Add ?dry=1 to preview without marking anything as sent.
 */
export async function POST(req: Request) {
  if (!(await checkFeedKey(req))) return NextResponse.json({ error: "Invalid key" }, { status: 401 });
  if (new URL(req.url).searchParams.get("dry") === "1") {
    const { feedThreads } = await import("@/lib/inbox-server");
    const all = await feedThreads("needs", 500);
    return NextResponse.json({ dry: true, needs_count: all.length, never_batched: all.filter((t) => !t.notified_at).length });
  }
  return NextResponse.json(await buildBatch());
}
