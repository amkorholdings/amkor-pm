import { NextResponse } from "next/server";
import { tenantLease } from "@/lib/portal-lease";
import { cancelAutopay } from "@/lib/payments";

/** POST form {lease_id}: turns autopay off. */
export async function POST(req: Request) {
  const form = await req.formData();
  const t = await tenantLease(form.get("lease_id"));
  if (!t) return NextResponse.redirect(new URL("/login", req.url), 303);
  await cancelAutopay(t.leaseId, `tenant:${t.user.email ?? t.user.id}`);
  return NextResponse.redirect(new URL(`/portal/pay?lease=${t.leaseId}&message=${encodeURIComponent("Autopay is off.")}`, req.url), 303);
}
