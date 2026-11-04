import { NextResponse } from "next/server";
import { tenantLease } from "@/lib/portal-lease";
import { saveEnrollment } from "@/lib/payments";
import { stripe } from "@/lib/stripe";

/** POST {lease_id, setup_intent_id}: after the tenant confirmed with their bank or card issuer. The webhook does the same. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = await tenantLease(body.lease_id);
  const id = String(body.setup_intent_id ?? "");
  if (!t || !/^seti_[A-Za-z0-9]+$/.test(id)) return NextResponse.json({ status: "failed", message: "Please sign in again." }, { status: 401 });
  try {
    const si = await (await stripe()).setupIntents.retrieve(id);
    if (si.metadata?.lease_id !== t.leaseId || si.metadata?.tenant_id !== t.tenantId) return NextResponse.json({ status: "failed", message: "Unknown setup" }, { status: 403 });
    if (si.status !== "succeeded") return NextResponse.json({ status: "pending", message: "Autopay starts once your bank account is verified." });
    return NextResponse.json({ status: "saved", label: await saveEnrollment(id) });
  } catch (e) {
    return NextResponse.json({ status: "failed", message: (e as Error).message }, { status: 400 });
  }
}
