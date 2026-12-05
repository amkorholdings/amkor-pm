import { requireStaffApi } from "@/lib/auth";
import { increaseConfig, increaseList, increaseRequest, type IncreaseAccountNumber } from "@/lib/increase";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Num = IncreaseAccountNumber & { created_at: string };

/** Staff only. Lists every Increase account number (all statuses) with what the app has it linked to. */
export async function GET() {
  const auth = await requireStaffApi();
  if ("denied" in auth) return auth.denied;
  const cfg = await increaseConfig();
  if (!cfg) return Response.json({ error: "Increase not configured" }, { status: 400 });
  const nums = await increaseList<Num>(cfg, "/account_numbers");
  const { data: links } = await supabaseAdmin().from("unit_bank_numbers").select("increase_account_number_id, unit_id, kind");
  const linked = new Map((links ?? []).map((l) => [l.increase_account_number_id, l]));
  return Response.json({
    count: nums.length,
    numbers: nums.map((n) => ({
      id: n.id, name: n.name, status: n.status, account_id: n.account_id, created_at: n.created_at,
      last4: n.account_number.slice(-4), linked: linked.get(n.id) ?? null,
    })),
  });
}

/**
 * Staff only. Applies a batch of changes: { ops: [{ id, name? , status? }] }.
 * name renames the number in Increase; status "disabled" | "active" | "canceled" changes its status.
 */
export async function POST(req: Request) {
  const auth = await requireStaffApi();
  if ("denied" in auth) return auth.denied;
  const cfg = await increaseConfig();
  if (!cfg) return Response.json({ error: "Increase not configured" }, { status: 400 });
  const { ops } = (await req.json()) as { ops: { id: string; name?: string; status?: string; link?: { unit_id: string; kind: "rent" | "deposit" } | null }[] };
  const db = supabaseAdmin();
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const op of ops ?? []) {
    const body: Record<string, unknown> = {};
    if (op.name) body.name = op.name;
    if (op.status) body.status = op.status;
    try {
      const n = Object.keys(body).length
        ? await increaseRequest<IncreaseAccountNumber>(cfg, "PATCH", `/account_numbers/${op.id}`, body)
        : await increaseRequest<IncreaseAccountNumber>(cfg, "GET", `/account_numbers/${op.id}`);
      if (op.link === null) {
        // unlink: the number is no longer the unit's
        await db.from("unit_bank_numbers").delete().eq("increase_account_number_id", op.id);
      } else if (op.link) {
        await db.from("unit_bank_numbers").delete().eq("unit_id", op.link.unit_id).eq("kind", op.link.kind);
        const { error } = await db.from("unit_bank_numbers").insert({
          increase_account_number_id: n.id, unit_id: op.link.unit_id, kind: op.link.kind,
          account_number: n.account_number, routing_number: n.routing_number, increase_account_id: n.account_id,
        });
        if (error) throw new Error(error.message);
      }
      results.push({ id: op.id, ok: true });
    } catch (e) {
      results.push({ id: op.id, ok: false, error: (e as Error).message });
    }
  }
  return Response.json({ results });
}
