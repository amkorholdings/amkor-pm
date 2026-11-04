import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type Digest = { date: string; text: string; counts: Record<string, number> };

const nm = (p: { first_name?: string | null; last_name?: string | null; phone?: string | null; email?: string | null }) =>
  `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || p.phone || p.email || "unknown";

/** Plain-text summary of what needs the manager today (<= 900 chars). */
export async function buildDigest(db: SupabaseClient, asOf: string): Promise<Digest> {
  const [att, attN, pros, tasks, maint, renew] = await Promise.all([
    db.from("attention_items").select("headline").eq("status", "open").order("created_at", { ascending: false }).limit(10),
    db.from("attention_items").select("id", { count: "exact", head: true }).eq("status", "open"),
    db.from("prospects").select("first_name, last_name, phone, email").eq("human_review_required", true).is("reviewed_at", null).limit(50),
    db.from("tasks").select("id", { count: "exact", head: true }).eq("status", "open").lte("due_date", asOf),
    db.from("maintenance_requests").select("id", { count: "exact", head: true }).in("priority", ["emergency", "high"]).not("status", "in", "(done,cancelled)"),
    db.from("leases").select("id", { count: "exact", head: true }).eq("renewal_flag", "renew_needed"),
  ]);
  const counts = {
    attention: attN.count ?? 0, prospects_to_review: (pros.data ?? []).length, tasks_due: tasks.count ?? 0,
    urgent_maintenance: maint.count ?? 0, renewals_needed: renew.count ?? 0,
  };
  const lines = [`Amkor daily digest ${asOf}`];
  lines.push(`Needs attention: ${counts.attention}${(att.data ?? []).length ? ` (${(att.data ?? []).slice(0, 3).map((a) => a.headline).join("; ")})` : ""}`);
  if (counts.prospects_to_review) lines.push(`Applicants to review: ${counts.prospects_to_review} (${(pros.data ?? []).slice(0, 5).map(nm).join(", ")})`);
  lines.push(`Tasks due/overdue: ${counts.tasks_due}`);
  lines.push(`Urgent maintenance: ${counts.urgent_maintenance}`);
  lines.push(`Voucher renewals needed: ${counts.renewals_needed}`);
  let text = lines.join("\n");
  if (text.length > 900) text = text.slice(0, 897) + "...";
  return { date: asOf, text, counts };
}

/** Sends the digest to the webhook. Returns a short status string. */
export async function sendDigest(webhook: string, d: Digest): Promise<string> {
  try {
    const res = await fetch(webhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(d), signal: AbortSignal.timeout(10_000) });
    return res.ok ? "sent" : `HTTP ${res.status}`;
  } catch (e) {
    return e instanceof Error ? e.message : "failed";
  }
}
