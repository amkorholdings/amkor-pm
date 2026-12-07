import "server-only";
import { randomBytes } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "./supabase/admin";

/*
 * Review links (Eric 12/7/2026).
 * Each item in the daily "files waiting on you" text gets its own link (/r/<token>, no sign-in, good for 7 days).
 * Eric answers there; the answer is saved on the person's AmkorPM file and sent on to the agents (Make router), who act on it.
 * His instructions are his approval — nothing waits for a second yes.
 */

export const APP = (process.env.NEXT_PUBLIC_APP_URL ?? "https://amkor-pm.vercel.app").replace(/\/$/, "");
export const LINK_DAYS = 7;

export const DECISIONS = {
  approve: "Approve",
  decline: "Decline",
  more_info: "Need more info",
  note: "Note / instruction",
} as const;
export type Decision = keyof typeof DECISIONS;
export const isDecision = (s: unknown): s is Decision => typeof s === "string" && s in DECISIONS;

export const DOC_KIND_LABEL: Record<string, string> = {
  income_report: "Income verification report",
  application: "Rental application",
  id_check: "ID check",
  other: "Document",
};

/** Last 10 digits of a US phone number ("" if there are fewer than 10). */
export function phoneKey(p: string | null | undefined): string {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}
export const e164 = (k: string) => (k ? `+1${k}` : "");
export const fmtPhone = (k: string) => (k.length === 10 ? `(${k.slice(0, 3)}) ${k.slice(3, 6)}-${k.slice(6)}` : k);

const ALPHA = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function newToken(len = 10): string {
  const b = randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHA[b[i] % ALPHA.length];
  return s;
}

export const itemUrl = (token: string) => `${APP}/r/${token}`;
export const batchUrl = (token: string) => `${APP}/r/all/${token}`;

export type Person = { prospect_id: string | null; tenant_id: string | null; email: string | null; name: string | null };

/** Finds the applicant (prospects) and/or tenant on file for a phone number. */
export async function findPerson(db: SupabaseClient, key: string): Promise<Person> {
  const out: Person = { prospect_id: null, tenant_id: null, email: null, name: null };
  if (!key) return out;
  // ilike on the last 4 digits narrows the list; the full number is confirmed in code (phones are stored in mixed formats)
  const { data: pros } = await db.from("prospects").select("id, phone, first_name, last_name, email, tenant_id, archived_at")
    .ilike("phone", `%${key.slice(-4)}%`).order("synced_at", { ascending: false, nullsFirst: false }).limit(50);
  const matches = (pros ?? []).filter((r) => phoneKey(r.phone) === key);
  const hit = matches.find((r) => !r.archived_at) ?? matches[0] ?? null;
  if (hit) {
    out.prospect_id = hit.id;
    out.email = hit.email ?? null;
    out.name = `${hit.first_name ?? ""} ${hit.last_name ?? ""}`.trim() || null;
    out.tenant_id = hit.tenant_id ?? null;
  }
  if (!out.tenant_id) {
    const { data: ten } = await db.from("tenants").select("id, phone, alt_phone, email, first_name, last_name").is("archived_at", null).limit(2000);
    const t = (ten ?? []).find((r) => phoneKey(r.phone) === key || phoneKey(r.alt_phone) === key);
    if (t) {
      out.tenant_id = t.id;
      out.email ??= t.email ?? null;
      out.name ??= `${t.first_name ?? ""} ${t.last_name ?? ""}`.trim() || null;
    }
  }
  return out;
}

export type DigestInput = { kind?: string; name?: string; phone?: string; email?: string; reason?: string; detail?: string; source?: string };

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Turns the flagged items into review links and the text Eric gets.
 * - Items with no name, phone or reason are dropped (they used to show up as a blank "- :" line).
 * - The same open item (same source + phone) keeps its link and gets 7 more days.
 * - One line per item; if the text runs long, it ends with one link to the full list.
 */
export async function buildReviewDigest(input: DigestInput[], header = "DAILY: FILES WAITING ON YOU"): Promise<{ text: string; count: number; batch_url: string | null; items: { name: string; url: string }[] }> {
  const db = supabaseAdmin();
  const expires = new Date(Date.now() + LINK_DAYS * 864e5).toISOString();
  const seen = new Set<string>();
  const rows: { id: string; token: string; name: string; headline: string; isNew: boolean }[] = [];

  for (const raw of input) {
    const reason = clean(raw.reason, 600);
    const key = phoneKey(raw.phone);
    const name = clean(raw.name, 120);
    if (!reason && !key && !name) continue;
    const source = clean(raw.source, 60) || "digest";
    const sourceKey = `${source}|${key || name.toLowerCase() || reason.slice(0, 60).toLowerCase()}`;
    if (seen.has(sourceKey)) continue;
    seen.add(sourceKey);

    const person = await findPerson(db, key);
    const headline = reason || "Needs your review";
    const kind = clean(raw.kind, 20) || (person.tenant_id && !person.prospect_id ? "tenant" : "applicant");
    const display = name || person.name || (key ? fmtPhone(key) : "Unknown");

    const { data: open } = await db.from("review_items").select("id, token, responded_at").eq("source_key", sourceKey).eq("status", "open").maybeSingle();
    if (open) {
      await db.from("review_items").update({ headline, detail: clean(raw.detail, 4000) || null, subject_name: display, expires_at: expires, updated_at: new Date().toISOString(),
        prospect_id: person.prospect_id, tenant_id: person.tenant_id }).eq("id", open.id);
      rows.push({ id: open.id, token: open.token, name: display, headline, isNew: false });
    } else {
      const token = newToken();
      const { data: ins, error } = await db.from("review_items").insert({
        token, kind, subject_name: display, phone: key ? e164(key) : clean(raw.phone, 30) || null, phone_key: key || null,
        email: clean(raw.email, 200) || person.email, prospect_id: person.prospect_id, tenant_id: person.tenant_id,
        headline, detail: clean(raw.detail, 4000) || null, source, source_key: sourceKey, expires_at: expires,
      }).select("id").single();
      if (error || !ins) continue;
      rows.push({ id: ins.id, token, name: display, headline, isNew: true });
    }
  }

  if (!rows.length) return { text: "", count: 0, batch_url: null, items: [] };

  const batchToken = newToken(12);
  await db.from("review_batches").insert({ token: batchToken, item_ids: rows.map((r) => r.id), expires_at: expires });
  const all = batchUrl(batchToken);

  const head = `${header}\nTap a link to answer. Your answer goes on their file and the agents act on it.\n`;
  const tail = `\nAll ${rows.length}: ${all}`;
  const lines: string[] = [];
  let used = head.length + tail.length;
  let shown = 0;
  for (const [i, r] of rows.entries()) {
    const line = `\n${i + 1}. ${r.name}: ${r.headline.slice(0, 90)}${r.headline.length > 90 ? "…" : ""}\n${itemUrl(r.token)}\n`;
    if (used + line.length > 1500) break;
    lines.push(line);
    used += line.length;
    shown++;
  }
  const more = shown < rows.length ? `\n+${rows.length - shown} more in the full list.` : "";
  return { text: head + lines.join("") + more + tail, count: rows.length, batch_url: all, items: rows.map((r) => ({ name: r.name, url: itemUrl(r.token) })) };
}

export type PersonFile = {
  phone_key: string;
  responses: Record<string, unknown>[];
  documents: Record<string, unknown>[];
  applications: Record<string, unknown>[];
};

/** Everything kept on a person's file for the agents: Eric's answers, documents, applications. */
export async function personFile(db: SupabaseClient, opts: { phone?: string | null; prospect_id?: string | null; tenant_id?: string | null }): Promise<PersonFile> {
  const key = phoneKey(opts.phone);
  const ors = (cols: [string, string | null | undefined][]) => cols.filter(([, v]) => !!v).map(([c, v]) => `${c}.eq.${v}`).join(",");
  const who = ors([["phone_key", key], ["prospect_id", opts.prospect_id], ["tenant_id", opts.tenant_id]]);
  if (!who) return { phone_key: key, responses: [], documents: [], applications: [] };
  const appOr = [opts.prospect_id ? `prospect_id.eq.${opts.prospect_id}` : "", key ? `applicant_phone.ilike.%${key.slice(-4)}%` : ""].filter(Boolean).join(",");
  const [resp, docs, apps] = await Promise.all([
    db.from("review_responses").select("id, created_at, decision, message, subject_name, agent_result, agent_result_at, forward_status, review_items(headline, token)").or(who).order("created_at", { ascending: false }).limit(30),
    db.from("person_documents").select("id, kind, title, url, summary, source, created_at, updated_at").or(who).order("updated_at", { ascending: false }).limit(30),
    appOr
      ? db.from("rental_applications").select("id, provider, kind, applicant_name, applicant_phone, prospect_id, status, report_url, unit_text, submitted_at").or(appOr).order("submitted_at", { ascending: false, nullsFirst: false }).limit(20)
      : Promise.resolve({ data: [] }),
  ]);
  // the phone ilike only narrows by the last 4 digits; keep exact phone matches and anything linked to the prospect
  const applications = ((apps.data ?? []) as Record<string, unknown>[]).filter((a) =>
    (opts.prospect_id && a.prospect_id === opts.prospect_id) || (key && phoneKey(String(a.applicant_phone ?? "")) === key));
  return { phone_key: key, responses: (resp.data ?? []) as Record<string, unknown>[], documents: (docs.data ?? []) as Record<string, unknown>[], applications };
}

/** Sends Eric's answer to the Make router so the agents act on it. Returns a short status. */
export async function forwardResponse(payload: Record<string, unknown>): Promise<string> {
  const db = supabaseAdmin();
  const { data } = await db.from("settings").select("review_response_webhook").eq("id", 1).single();
  const hook = (data?.review_response_webhook as string | null) ?? "";
  if (!hook) return "no webhook";
  try {
    const res = await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000) });
    return res.ok ? "sent" : `HTTP ${res.status}`;
  } catch (e) {
    return e instanceof Error ? e.message.slice(0, 80) : "failed";
  }
}

/** Date and time in Eastern time, e.g. "12/7, 9:50 AM". */
export const et = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
