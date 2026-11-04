import { NextResponse } from "next/server";
import { origin, tenantLease } from "@/lib/portal-lease";
import { payNow } from "@/lib/payments";
import { toCents } from "@/lib/fees";

/** POST {lease_id, token, amount, total_cents}: charges the tenant. If the server's total differs from the one shown, nothing is charged. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = await tenantLease(body.lease_id);
  if (!t) return NextResponse.json({ status: "failed", message: "Please sign in again." }, { status: 401 });
  const cents = toCents(String(body.amount ?? ""));
  if (!Number.isInteger(cents) || cents < 100 || cents > 2_000_000) return NextResponse.json({ status: "failed", message: "Enter an amount between $1 and $20,000." }, { status: 400 });
  try {
    return NextResponse.json(await payNow({
      leaseId: t.leaseId, unitLabel: t.unitLabel, tenantId: t.tenantId, userId: t.user.id, email: t.user.email ?? null,
      baseCents: cents, tokenId: String(body.token ?? ""), quotedTotalCents: Number(body.total_cents), origin: await origin(),
    }));
  } catch (e) {
    return NextResponse.json({ status: "failed", message: (e as Error).message }, { status: 400 });
  }
}
