"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { today } from "@/lib/format";
import { addDays, CHANNELS, DEFAULT_RENEW_DAYS } from "@/lib/marketing";

const s = (f: FormData, k: string) => {
  const v = f.get(k);
  return v === null || String(v).trim() === "" ? null : String(v).trim();
};

async function ctx() {
  const me = await requireStaff();
  return { sb: me.sb, actor: me.user.email ?? me.user.id };
}
function refresh(unitId?: string | null) {
  revalidatePath("/marketing");
  if (unitId) revalidatePath(`/marketing/${unitId}`);
}

/** Records that a unit was posted on a channel. An existing active post on that channel is renewed instead of duplicated. */
export async function createListingPost(f: FormData) {
  const { sb, actor } = await ctx();
  const unit_id = s(f, "unit_id");
  const channel = s(f, "channel");
  if (!unit_id || !channel || !(CHANNELS as readonly string[]).includes(channel)) return;
  const url = s(f, "external_url");
  const days = Number(s(f, "renew_every_days")) || DEFAULT_RENEW_DAYS[channel] || 7;
  const now = new Date().toISOString();
  const next = addDays(today(), days);
  const { data: existing } = await sb.from("listing_posts").select("id").eq("unit_id", unit_id).eq("channel", channel).eq("status", "active").limit(1).maybeSingle();
  if (existing) {
    await sb.from("listing_posts").update({ posted_at: now, next_renew_on: next, renew_every_days: days, ...(url ? { external_url: url } : {}) }).eq("id", existing.id);
    await audit(actor, "listing_post.renew", "listing_posts", existing.id, { channel });
  } else {
    const { data } = await sb.from("listing_posts").insert({
      unit_id, channel, external_url: url, posted_at: now, posted_by: actor, renew_every_days: days, next_renew_on: next, status: "active",
    }).select("id").single();
    await audit(actor, "listing_post.create", "listing_posts", data?.id, { unit_id, channel, url });
  }
  refresh(unit_id);
}

export async function renewListingPost(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id");
  if (!id) return;
  const { data: p } = await sb.from("listing_posts").select("unit_id, renew_every_days").eq("id", id).single();
  if (!p) return;
  await sb.from("listing_posts").update({ posted_at: new Date().toISOString(), next_renew_on: addDays(today(), p.renew_every_days), status: "active" }).eq("id", id);
  await audit(actor, "listing_post.renew", "listing_posts", id, null);
  refresh(p.unit_id);
}

export async function removeListingPost(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id");
  if (!id) return;
  const { data: p } = await sb.from("listing_posts").update({ status: "removed", next_renew_on: null }).eq("id", id).select("unit_id").single();
  await audit(actor, "listing_post.remove", "listing_posts", id, null);
  refresh(p?.unit_id);
}

const STATUSES = ["not_started", "applied", "testing", "approved", "live", "declined", "paused"];
export async function saveSyndicationPartner(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id");
  const status = s(f, "status");
  if (!id || !status || !STATUSES.includes(status)) return;
  const row = { status, applied_on: s(f, "applied_on"), approved_on: s(f, "approved_on"), account_email: s(f, "account_email"), notes: s(f, "notes"), updated_at: new Date().toISOString() };
  await sb.from("syndication_partners").update(row).eq("id", id);
  await audit(actor, "syndication_partner.update", "syndication_partners", id, row);
  revalidatePath("/marketing/syndication");
  revalidatePath("/marketing");
}
