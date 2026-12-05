import { NextResponse } from "next/server";
import { syncMake } from "@/lib/make-sync";

export const maxDuration = 120;

/** Hourly (vercel.json): Make applicants + shared-kb → amkor-pm. */
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await syncMake());
}
