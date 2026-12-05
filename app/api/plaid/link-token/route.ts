import { NextResponse } from "next/server";
import { requireStaffApi } from "@/lib/auth";
import { createLinkToken, plaidConfigured } from "@/lib/plaid";

/** POST (signed-in staff): a Plaid Link token for connecting a bank account in the browser. */
export async function POST() {
  const me = await requireStaffApi();
  if ("denied" in me) return me.denied;
  if (!plaidConfigured()) return NextResponse.json({ error: "Plaid is not connected: add PLAID_CLIENT_ID and PLAID_SECRET in Vercel." }, { status: 400 });
  try {
    return NextResponse.json(await createLinkToken(me.user.id));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not start Plaid" }, { status: 500 });
  }
}
