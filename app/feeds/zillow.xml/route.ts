import { zillowFeed } from "@/lib/feeds";
import { companyFromSettings, getListings } from "@/lib/listings";

export const dynamic = "force-dynamic";

/** Zillow Rental Network bulk feed. Give Zillow this URL: https://<your domain>/feeds/zillow.xml */
export async function GET() {
  const { listings, settings } = await getListings();
  return new Response(zillowFeed(listings, companyFromSettings(settings)), {
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=900" },
  });
}
