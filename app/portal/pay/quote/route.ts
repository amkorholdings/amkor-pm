import { NextResponse } from "next/server";
import { tenantLease } from "@/lib/portal-lease";
import { quote } from "@/lib/payments";
import { toCents } from "@/lib/fees";

/** POST {lease_id, token, amount}: the fee for the card or bank the tenant entered, shown before they confirm. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = await tenantLease(body.lease_id);
  if (!t) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const cents = toCents(String(body.amount ?? ""));
  if (!Number.isInteger(cents) || cents < 100 || cents > 2_000_000) return NextResponse.json({ error: "Enter an amount between $1 and $20,000." }, { status: 400 });
  try {
    return NextResponse.json(await quote(String(body.token ?? ""), cents, t.leaseId));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
