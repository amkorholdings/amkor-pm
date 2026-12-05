import { NextResponse } from "next/server";
import { requireStaffApi } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { exchangeAndStore, PLAID_PURPOSES, plaidConfigured, type PlaidPurpose } from "@/lib/plaid";

/** POST (signed-in staff) {public_token, purpose, institution_name?}: stores the linked bank and runs a first sync. */
export async function POST(req: Request) {
  const me = await requireStaffApi();
  if ("denied" in me) return me.denied;
  if (!plaidConfigured()) return NextResponse.json({ error: "Plaid is not connected" }, { status: 400 });
  const b = await req.json().catch(() => null);
  if (!b || typeof b.public_token !== "string" || !b.public_token) return NextResponse.json({ error: "public_token is required" }, { status: 400 });
  const purpose = (PLAID_PURPOSES as readonly string[]).includes(b.purpose) ? (b.purpose as PlaidPurpose) : "other";
  try {
    const out = await exchangeAndStore({ publicToken: b.public_token, purpose, institutionName: typeof b.institution_name === "string" ? b.institution_name.slice(0, 120) : null });
    await audit(me.user.email ?? me.user.id, "plaid.link", "bank_accounts", null, { purpose, accounts: out.accounts });
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not link the bank" }, { status: 500 });
  }
}
