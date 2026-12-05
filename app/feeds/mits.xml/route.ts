import { mitsFeed } from "@/lib/feeds";
import { companyFromSettings, getListings } from "@/lib/listings";

export const dynamic = "force-dynamic";

/** MITS-style feed for Apartments.com, Zumper and other ILS sites: https://<your domain>/feeds/mits.xml */
export async function GET() {
  const { listings, settings } = await getListings();
  return new Response(mitsFeed(listings, companyFromSettings(settings)), {
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=900" },
  });
}
