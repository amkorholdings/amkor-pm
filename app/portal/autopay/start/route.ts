import { NextResponse } from "next/server";
import { origin, tenantLease } from "@/lib/portal-lease";
import { startAutopay } from "@/lib/payments";

/** POST {lease_id, token, day}: saves the tenant's card or bank account for autopay. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = await tenantLease(body.lease_id);
  if (!t) return NextResponse.json({ status: "failed", message: "Please sign in again." }, { status: 401 });
  try {
    return NextResponse.json(await startAutopay({ leaseId: t.leaseId, tenantId: t.tenantId, tokenId: String(body.token ?? ""), day: Number(body.day), origin: await origin() }));
  } catch (e) {
    return NextResponse.json({ status: "failed", message: (e as Error).message }, { status: 400 });
  }
}
