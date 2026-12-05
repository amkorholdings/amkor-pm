import { NextResponse } from "next/server";
import { checkFeedKey, feedThreads, toFeedRow, toCsv } from "@/lib/inbox-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/inbox/feed?key=…[&scope=all][&format=json]
 * Read-only mirror of the inbox for the Google Sheet (=IMPORTDATA(url) refreshes about hourly) and for agents.
 * Default: CSV of everything that needs Eric, newest-flagged first, with a link to open and reply in AmkorPM.
 */
export async function GET(req: Request) {
  if (!(await checkFeedKey(req))) return NextResponse.json({ error: "Invalid key" }, { status: 401 });
  const u = new URL(req.url);
  const rows = (await feedThreads(u.searchParams.get("scope") === "all" ? "all" : "needs")).map(toFeedRow);
  if (u.searchParams.get("format") === "json") return NextResponse.json({ count: rows.length, rows });
  return new NextResponse(toCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" } });
}
