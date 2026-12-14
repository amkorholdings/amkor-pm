import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { NCLeaseData } from "@/lib/nc-lease-pdf";

export const runtime = "nodejs";
export const maxDuration = 30;

const client = new Anthropic();

const FIELD_DESCRIPTIONS = `
Available lease fields that can be updated:
- tenant1: Primary tenant full name
- tenant2: Co-signer 1 full name (or empty)
- tenant3: Co-signer 2 full name (or empty)
- premises: Full property address including unit number
- term_begin: Lease start date in MM/DD/YYYY format
- term_end: Lease end date in MM/DD/YYYY format
- monthly_rent: Monthly rent amount like "$800.00"
- security_deposit: Security deposit amount like "$1,600.00"
- movein_total: Total amount due at move-in like "$2,400.00" (usually rent + deposit, but can vary)
- late_fee_pct: Late fee percentage like "5%"
- returned_check: Returned check fee like "$25.00"
- water_fee: Monthly water fee like "$25.00"
- first_payment: Date first payment is due in MM/DD/YYYY format
- void_date: Date security deposit check voids in MM/DD/YYYY format
- deposit_bank: Bank where deposit is held
- deposit_addr: Bank address
- landlord: Landlord entity name
- agent: Property management company name
- agent_addr: Property management company address
- agent_phone: Property management phone number
- agent_email: Property management email address
`;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: leaseId } = await params;
    void leaseId;

    const body = await req.json();
    const { instruction, currentData }: { instruction: string; currentData: NCLeaseData } = body;

    if (!instruction || !currentData) {
      return NextResponse.json({ error: "instruction and currentData are required" }, { status: 400 });
    }

    const response = await client.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 4000,
      // Sonnet 5.5: no up-front thinking for this short JSON task (between_tools is the lowest setting).
      ...({ thinking: { type: "between_tools" }, output_config: { effort: "low" } } as any),
      system: `You are a lease editing assistant for a property management company (Amkor Holdings, LLC).
Your job is to interpret natural language instructions from the property manager and return the specific lease fields that should be updated.

${FIELD_DESCRIPTIONS}

IMPORTANT RULES:
1. Only update fields that the instruction specifically asks to change
2. Keep money amounts formatted as "$X.XX" (e.g., "$800.00", "$1,600.00")
3. Keep dates in MM/DD/YYYY format
4. The movein_total should be recalculated if rent or deposit changes (unless instruction says otherwise)
5. When removing the holding deposit or prorated rent, only adjust movein_total accordingly
6. Return ONLY a valid JSON object with the fields to update — nothing else

Example: If monthly_rent is "$800.00" and security_deposit is "$1,600.00" and you're told to remove a $500 holding deposit, return: {"movein_total": "$2,400.00"}`,
      messages: [
        {
          role: "user",
          content: `Current lease data:
${JSON.stringify(currentData, null, 2)}

Instruction: ${instruction}

Return a JSON object with ONLY the fields that need to change.`,
        },
      ],
    });

    const text = response.content.map((c: any) => (c.type === "text" ? c.text : "")).join("");

    // Parse JSON from response
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json({ error: "AI did not return valid field updates" }, { status: 500 });
    }

    const updates = JSON.parse(jsonMatch[0]) as Partial<NCLeaseData>;

    return NextResponse.json({
      success: true,
      updates,
      explanation: text.replace(/\{[\s\S]*\}/, "").trim() || "Fields updated.",
    });
  } catch (err) {
    console.error("AI edit error:", err);
    return NextResponse.json(
      { error: "AI edit failed", details: String(err) },
      { status: 500 }
    );
  }
}
