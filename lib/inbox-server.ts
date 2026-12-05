import "server-only";
import { timingSafeEqual } from "crypto";
import { supabaseAdmin } from "./supabase/admin";
import { type InboxThread, KIND_LABEL, threadName, suggestedNextStep } from "./inbox";

const APP = (process.env.NEXT_PUBLIC_APP_URL ?? "https://amkor-pm.vercel.app").replace(/\/$/, "");
export const threadUrl = (key: string) => `${APP}/communications?t=${encodeURIComponent(key)}`;

/** The inbox feed/digest token lives in settings.inbox_feed_token (read-only feed for the Google Sheet + the hourly batch). */
export async function checkFeedKey(req: Request): Promise<boolean> {
  const given = new URL(req.url).searchParams.get("key") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!given) return false;
  const { data } = await supabaseAdmin().from("settings").select("inbox_feed_token").eq("id", 1).single();
  const want = (data?.inbox_feed_token as string | null) ?? "";
  if (!want || want.length !== given.length) return false;
  return timingSafeEqual(Buffer.from(want), Buffer.from(given));
}

export type FeedRow = {
  status: string; name: string; type: string; needs_you: string; next_step: string; stage: string; unit: string;
  last_message: string; last_activity: string; waiting_since: string; channels: string; phone: string; email: string; open_and_reply: string;
};

const et = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

export function toFeedRow(t: InboxThread): FeedRow {
  return {
    status: t.is_new ? "NEW" : t.needs_you ? "Needs you" : t.unread_count ? "Unread" : "",
    name: threadName(t), type: KIND_LABEL[t.person_kind] ?? t.person_kind,
    needs_you: t.needs_you ? (t.needs_you_reason ?? "Agent asked for you") : "",
    next_step: suggestedNextStep(t) ?? "", stage: t.lead_stage ?? "", unit: t.desired_unit ?? "",
    last_message: `${t.last_direction === "inbound" ? "" : t.last_agent ? `${t.last_agent}: ` : ""}${t.last_preview ?? ""}`,
    last_activity: et(t.last_activity_at), waiting_since: et(t.first_flagged_at), channels: (t.channels ?? []).join(", "),
    phone: t.phone ?? "", email: t.email ?? "", open_and_reply: threadUrl(t.thread_key),
  };
}

/** Needs-you first (new on top), then everything else by latest activity. */
export async function feedThreads(scope: "needs" | "all" = "needs", limit = 300): Promise<InboxThread[]> {
  let q = supabaseAdmin().from("inbox_view").select("*").order("is_new", { ascending: false }).order("needs_you", { ascending: false }).order("last_activity_at", { ascending: false, nullsFirst: false }).limit(limit);
  if (scope === "needs") q = q.eq("needs_you", true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as InboxThread[];
}

const csvCell = (v: string) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
export function toCsv(rows: FeedRow[]): string {
  const head: (keyof FeedRow)[] = ["status", "name", "type", "needs_you", "next_step", "stage", "unit", "last_message", "last_activity", "waiting_since", "channels", "phone", "email", "open_and_reply"];
  const labels = ["Status", "Name", "Type", "Needs you", "Next step", "Stage", "Unit", "Last message", "Last activity", "Waiting since", "Channels", "Phone", "Email", "Open & reply"];
  return [labels.join(","), ...rows.map((r) => head.map((k) => csvCell(String(r[k] ?? "").replace(/\r?\n/g, " "))).join(","))].join("\n");
}

/**
 * The hourly batch: one short text listing what started needing Eric since the last batch.
 * Returns text = "" when nothing new (the caller sends nothing). Marks the included threads as notified.
 */
export async function buildBatch(): Promise<{ text: string; new_count: number; needs_count: number; names: string[] }> {
  const db = supabaseAdmin();
  const all = await feedThreads("needs", 500);
  const ts = (s: string | null) => (s ? new Date(s).getTime() : 0);
  const fresh = all.filter((t) => {
    if (!t.notified_at) return true;
    const n = ts(t.notified_at);
    if (n < ts(t.first_flagged_at)) return true;
    return t.is_new && n < ts(t.last_inbound_at);
  });
  if (!fresh.length) return { text: "", new_count: 0, needs_count: all.length, names: [] };
  const lines = fresh.slice(0, 6).map((t) => `• ${threadName(t)} (${KIND_LABEL[t.person_kind] ?? "contact"}): ${(t.needs_you_reason ?? "needs you").replace(/^Applicant needs review: .*/, "file ready for review")}`);
  const more = fresh.length > 6 ? `\n…and ${fresh.length - 6} more` : "";
  const text = `AmkorOS inbox: ${fresh.length} new item${fresh.length === 1 ? "" : "s"} need you (${all.length} open total).\n${lines.join("\n")}${more}\n\nRead & reply: ${APP}/communications`;
  await db.from("inbox_threads").update({ notified_at: new Date().toISOString() }).in("thread_key", fresh.map((t) => t.thread_key));
  return { text: text.slice(0, 1500), new_count: fresh.length, needs_count: all.length, names: fresh.map(threadName) };
}
