import { NextResponse } from "next/server";
import { verifyIncreaseEvent } from "@/lib/increase";
import { getSecrets } from "@/lib/secrets";
import { handleIncreaseEvent } from "@/lib/increase-inbound";

export const runtime = "nodejs";

/** Incoming bank transfers from Increase. "Connect Increase" on the Settings page registers this endpoint. */
export async function POST(req: Request) {
  let event;
  try {
    const { increase_webhook_secret } = await getSecrets();
    event = verifyIncreaseEvent(await req.text(), {
      id: req.headers.get("webhook-id"), timestamp: req.headers.get("webhook-timestamp"), signature: req.headers.get("webhook-signature"),
    }, increase_webhook_secret);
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
