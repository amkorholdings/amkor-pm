"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";

const DIRECTIVE_HOOK = process.env.INBOX_DIRECTIVE_WEBHOOK ?? "";
const AGENTS = ["Leah", "April", "Sakura", "Colin", "Veronica", "Corey", "Emily", "Tex"];

const s = (f: FormData, k: string) => { const v = f.get(k); return v === null || String(v).trim() === "" ? null : String(v).trim(); };
const back = (key: string, msg: string, kind: "message" | "error" = "message") =>
  redirect(`/communications?t=${encodeURIComponent(key)}&${kind}=${encodeURIComponent(msg)}`);

export async function replyToThread(f: FormData) {
  const me = await requireStaff();
  const sb = me.sb;
  const key = s(f, "thread_key")!; const body = s(f, "body"); const mode = s(f, "mode") ?? "agent";
  const agent = AGENTS.includes(s(f, "agent") ?? "") ? s(f, "agent")! : "Leah";
  if (!body) back(key, "Type a reply first.", "error");
  const { data: t } = await sb.from("inbox_threads").select("thread_key, phone, email, display_name, tenant_id").eq("thread_key", key).single();
  if (!t) back(key, "Conversation not found.", "error");

  let delivered = "Saved as a note.";
  if (mode === "agent") {
    if (t!.phone) {
      try {
        const r = await fetch(DIRECTIVE_HOOK, {
          method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ to: `+${t!.phone}`, directive: `${agent}, ${body}` }).toString(),
          signal: AbortSignal.timeout(10_000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        delivered = `Sent to ${agent}. They'll text ${t!.display_name ?? "them"} in a moment.`;
      } catch (e) {
        await sb.from("agent_updates").insert({ agent, body: `About ${t!.display_name ?? key} (+${t!.phone}): ${body}`, thread_key: key, status: "pending" });
        delivered = `Couldn't reach ${agent} right now (${(e as Error).message}); queued for the agents.`;
      }
    } else {
      await sb.from("agent_updates").insert({ agent, body: `About ${t!.display_name ?? key} (${t!.email ?? key}): ${body}`, thread_key: key, status: "pending" });
      delivered = `Queued for ${agent} (email-only contact).`;
    }
  }

  const { error } = await sb.from("communications").insert({
    provider: "amkor-pm", channel: "note", direction: "outbound", agent: "Eric",
    body: mode === "agent" ? `To ${agent}: ${body}` : body, thread_key: key,
    phone: t!.phone, email: t!.email, person_name: t!.display_name, tenant_id: t!.tenant_id,
    metadata: { inbox_reply: true, mode, agent },
  });
  if (error) back(key, error.message, "error");
  await audit(`staff:${me.profile?.full_name ?? me.user.id}`, "inbox.reply", "inbox_threads", null, { thread_key: key, mode, agent });
  revalidatePath("/communications"); revalidatePath("/");
  back(key, delivered);
}

export async function markThreadDone(f: FormData) {
  const { sb } = await requireStaff();
  const key = s(f, "thread_key")!;
  await sb.from("attention_items").update({ status: "done", resolved_at: new Date().toISOString(), resolution: "Marked done in the inbox" }).eq("thread_key", key).neq("status", "done");
  await sb.from("inbox_threads").update({ needs_you: false, needs_you_reason: null, first_flagged_at: null, unread_count: 0, done_at: new Date().toISOString(), seen_at: new Date().toISOString() }).eq("thread_key", key);
  revalidatePath("/communications"); revalidatePath("/");
  redirect(`/communications?message=${encodeURIComponent("Marked done.")}`);
}

export async function markThreadUnread(f: FormData) {
  const { sb } = await requireStaff();
  const key = s(f, "thread_key")!;
  await sb.from("inbox_threads").update({ seen_at: null, needs_you: true, needs_you_reason: "Marked unread", first_flagged_at: new Date().toISOString(), done_at: null }).eq("thread_key", key);
  revalidatePath("/communications");
  redirect("/communications");
}

export async function snoozeThread(f: FormData) {
  const { sb } = await requireStaff();
  const key = s(f, "thread_key")!;
  const until = new Date(Date.now() + 24 * 3600e3).toISOString();
  await sb.from("attention_items").update({ status: "snoozed", snoozed_until: until }).eq("thread_key", key).eq("status", "open");
  await sb.from("inbox_threads").update({ snoozed_until: until, seen_at: new Date().toISOString() }).eq("thread_key", key);
  revalidatePath("/communications");
  redirect(`/communications?message=${encodeURIComponent("Snoozed for a day.")}`);
}
