import type { NextRequest } from 'next/server';

// The app's public address, for Stripe return links.
export function siteUrlFrom(request: NextRequest): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL;
  if (env && !env.includes('localhost')) return env.replace(/\/$/, '');
  return new URL(request.url).origin;
}
