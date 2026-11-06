import "server-only";
import { NextResponse } from "next/server";
import { currentUser } from "./auth";

/** For browser-called API routes: the signed-in manager or staff member, or a 401/403 response. */
export async function requireStaffApi() {
  const me = await currentUser();
  if (!me) return { denied: NextResponse.json({ error: "Sign in required" }, { status: 401 }) } as const;
  if (!me.profile || !["manager", "staff"].includes(me.profile.role)) return { denied: NextResponse.json({ error: "Staff only" }, { status: 403 }) } as const;
  return { user: me.user, profile: me.profile, sb: me.sb } as const;
}
