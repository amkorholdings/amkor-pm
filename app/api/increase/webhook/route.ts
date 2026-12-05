import { NextResponse } from "next/server";
import { verifyIncreaseWebhook } from "@/lib/increase";
import { handleIncreaseEvent } from "@/lib/increase-inbound";

export const runtime = "nodejs";

/** Incoming bank transfers from Increase (Western Union to a unit's account number, ACH, wire, instant payment). */
export async function POST(req: Request) {
  let event;
  try {
    event = verifyIncreaseWebhook(await req.text(), req.headers);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
  try {
    return NextResponse.json({ received: true, outcome: await handleIncreaseEvent(event) });
  } catch (e) {
    // Increase retries anything but a 2xx; every step is safe to repeat.
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
