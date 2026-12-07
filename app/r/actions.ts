"use server";
import { redirect } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { APP, DECISIONS, forwardResponse, isDecision } from "@/lib/review";

const today = () => new Date().toLocaleDateString("en-US", { timeZone: "America/New_York" });

/**
 * Eric's answer from a review link. No sign-in: the unguessable link token (good for 7 days) is the key.
 * Saved on the person's file, the review is closed, and the answer goes to the agents (Make router) to act on right away.
 */
export async function submitReview(f: FormData) {
  const token = String(f.get("token") ?? "");
  const back = `/r/${encodeURIComponent(token)}`;
  const decision = String(f.get("decision") ?? "note");
  const message = String(f.get("message") ?? "").trim().slice(0, 4000);
  const db = supabaseAdmin();
  const { data: item } = await db.from("review_items").select("*").eq("token", token).maybeSingle();
  if (!item) redirect(back);
  if (new Date(item.expires_at).getTime() < Date.now()) redirect(`${back}?error=${encodeURIComponent("This link has expired.")}`);
  if (!isDecision(decision)) redirect(`${back}?error=${encodeURIComponent("Pick an answer.")}`);
  if (decision === "note" && !message) redirect(`${back}?error=${encodeURIComponent("Type your instruction first.")}`);

  const now = new Date().toISOString();
  const { data: resp, error } = await db.from("review_responses").insert({
    review_item_id: item.id, prospect_id: item.prospect_id, tenant_id: item.tenant_id, phone: item.phone, phone_key: item.phone_key,
    subject_name: item.subject_name, decision, message: message || null,
  }).select("id").single();
  if (error || !resp) redirect(`${back}?error=${encodeURIComponent(error?.message ?? "Could not save.")}`);

  await db.from("review_items").update({ status: "answered", responded_at: now, seen_at: item.seen_at ?? now, updated_at: now }).eq("id", item.id);

  // Put it on the applicant's AmkorPM file too (status + manager notes), and clear the "needs review" flag.
  const label = DECISIONS[decision];
  if (item.prospect_id) {
    const { data: p } = await db.from("prospects").select("pm_notes").eq("id", item.prospect_id).maybeSingle();
    const line = `[${today()} Eric via review link] ${label}${message ? `: ${message}` : ""} (re: ${String(item.headline).slice(0, 120)})`;
    const patch: Record<string, unknown> = { pm_notes: p?.pm_notes ? `${line}\n${p.pm_notes}` : line, reviewed_at: now };
    if (decision === "approve" || decision === "decline") Object.assign(patch, { pm_status: decision === "approve" ? "approved" : "declined", pm_status_at: now, pm_status_by: "Eric (review link)" });
    await db.from("prospects").update(patch).eq("id", item.prospect_id);
    await db.from("attention_items").update({ status: "done", resolved_at: now, resolution: `Eric answered: ${label}` })
      .eq("link", `/leasing/prospects/${item.prospect_id}`).neq("status", "done");
  }
  if (item.phone_key) {
    await db.from("inbox_threads").update({ seen_at: now }).or(`thread_key.eq.${item.phone},phone.eq.${item.phone}`);
  }

  const status = await forwardResponse({
    response_id: resp.id, item_token: token, kind: item.kind, decision, decision_label: label, message,
    name: item.subject_name, phone: item.phone, email: item.email, prospect_id: item.prospect_id, tenant_id: item.tenant_id,
    about: item.headline, detail: item.detail, page_url: `${APP}${back}`, result_url: `${APP}/api/review/result`,
  });
  await db.from("review_responses").update({ forward_status: status, forwarded_at: new Date().toISOString() }).eq("id", resp.id);
  await audit("Eric (review link)", "review.answer", "review_items", item.id, { decision, message, forward: status });

  const done = status === "sent" ? "Saved to their file and sent to the agents." : `Saved to their file. The agents were not reached (${status}) — it will show in their file.`;
  const next = String(f.get("next") ?? "");
  redirect(next.startsWith("/r/") ? `${next}?message=${encodeURIComponent(done)}` : `${back}?message=${encodeURIComponent(done)}`);
}
