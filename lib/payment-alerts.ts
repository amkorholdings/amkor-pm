import "server-only";
import { supabaseAdmin } from "./supabase/admin";

/**
 * Puts a payment problem on the dashboard's attention list (and so in the daily digest). One open item per key,
 * so a daily retry doesn't add the same alert again.
 */
export async function paymentAlert(a: {
  key: string;
  headline: string;
  detail?: string;
  tenantId?: string | null;
  priority?: "low" | "normal" | "high";
  link?: string;
}) {
  try {
    const db = supabaseAdmin();
    const thread = `payments:${a.key}`;
    const { data: open } = await db.from("attention_items").select("id").eq("status", "open").eq("thread_key", thread).maybeSingle();
    if (open) return;
    await db.from("attention_items").insert({
      agent: "payments", headline: a.headline, detail: a.detail ?? null, thread_key: thread,
      tenant_id: a.tenantId ?? null, priority: a.priority ?? "normal", link: a.link ?? null,
    });
  } catch {
    // Alerts are best effort; a failed alert must not stop a payment update.
  }
}
