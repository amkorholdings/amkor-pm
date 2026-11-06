import { NextResponse } from "next/server";
import { requireStaffApi } from "@/lib/staff-api";
import { createLinkToken } from "@/lib/plaid";

/** POST (signed-in staff): a Plaid Link token for connecting a bank or card in the browser. */
export async function POST() {
  const me = await requireStaffApi();
  if ("denied" in me) return me.denied;
  try {
    return NextResponse.json(await createLinkToken(me.user.id));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
