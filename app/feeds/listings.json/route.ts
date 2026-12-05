import { NextResponse } from "next/server";
import { jsonFeed } from "@/lib/feeds";
import { companyFromSettings, getListings } from "@/lib/listings";

export const dynamic = "force-dynamic";

/** JSON listings for AmkorOS agents and Make (replaces scraping the Buildium listing pages). */
export async function GET() {
  const { listings, settings } = await getListings();
  return NextResponse.json(jsonFeed(listings, companyFromSettings(settings)), { headers: { "cache-control": "public, max-age=300" } });
}
