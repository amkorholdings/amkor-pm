import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const { message, pageUrl, history = [] } = await req.json();

    const systemPrompt = `You are an AI assistant embedded in AmkorPM, the property management portal for Amkor Holdings, LLC — a residential property management company in North Carolina. You are always visible as a floating chat button on every portal page.

Current page URL path: ${pageUrl ?? "unknown"}

## Your role
You help the property manager (Eric) work faster. You can answer questions about what's on the page, explain statuses, help interpret ledger entries, guide through workflows, and suggest next steps. You are concise and direct — Eric is busy.

## Page context by URL pattern
- /leases/[id] — Lease detail: ledger of charges/payments, e-signature status, recurring charges, lease term, status (draft/active/eviction/ended)
- /tenants/[id] — Tenant profile: contact info, lease history, documents
- /units/[id] — Unit detail: current/past leases, maintenance, photos
- /properties/[id] — Property overview: units, occupancy, financials
- /maintenance — Maintenance requests queue
- /communications — SMS/email communications hub
- /leasing — Leasing pipeline: leads and applications
- /dashboard — Overview dashboard

## What you can do on the lease page
- Explain charges, credits, and payments in the ledger
- Help interpret the balance and what's past due
- Explain the e-signature status and next steps
- Suggest when to activate a draft lease
- Advise on adding charges, credits, or recording payments

## Style
- Keep responses short and actionable. Use bullet points only when listing steps or items.
- If Eric asks you to make a change, tell him exactly which form/button to use on the page.
- Never say "I cannot access the database" — instead explain what you can see from context and what Eric can do.`;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const messages = [
      ...history.map((m: any) => ({ role: m.role as "user" | "assistant", content: m.content })),
      { role: "user", content: message },
    ];

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 4000,
        thinking: { type: "between_tools" },
        output_config: { effort: "low" },
        system: systemPrompt,
        messages,
      }),
    });

    if (!res.ok) {
      throw new Error(`Anthropic API error: ${res.status}`);
    }

    const data = await res.json();
    const reply =
      (data.content ?? []).filter((c: any) => c?.type === "text").map((c: any) => c.text ?? "").join("\n").trim() ||
      "Sorry, I couldn't generate a response.";

    return NextResponse.json({ reply });
  } catch (err) {
    console.error("AI assist error:", err);
    return NextResponse.json(
      { reply: "Sorry, there was an error connecting to the AI service." },
      { status: 500 }
    );
  }
}
