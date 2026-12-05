import { supabaseAdmin } from "./supabase/admin";

export async function audit(actor: string, action: string, entity?: string, entityId?: string | null, data?: unknown) {
  await supabaseAdmin().from("audit_log").insert({ actor, action, entity, entity_id: entityId ?? null, data: data ?? null });
}
