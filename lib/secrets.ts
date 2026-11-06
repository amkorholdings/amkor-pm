import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";
import { supabaseAdmin } from "./supabase/admin";

/**
 * API keys and webhook secrets entered on the Settings page. Stored encrypted (AES-256-GCM) in app_secrets, which
 * only the service role can read. The key comes from SETTINGS_ENCRYPTION_KEY, or is derived from the Supabase
 * service role key; if that is rotated, re-enter the keys on Settings. Each one falls back to the environment
 * variable of the same name, so keys already set in Vercel keep working.
 */
export const SECRETS = {
  stripe_secret_key: "STRIPE_SECRET_KEY",
  stripe_publishable_key: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
  stripe_webhook_secret: "STRIPE_WEBHOOK_SECRET",
  increase_api_key: "INCREASE_API_KEY",
  increase_webhook_secret: "INCREASE_WEBHOOK_SECRET",
  plaid_client_id: "PLAID_CLIENT_ID",
  plaid_secret: "PLAID_SECRET",
  plaid_env: "PLAID_ENV",
  whatsapp_access_token: "WHATSAPP_ACCESS_TOKEN",
  whatsapp_phone_number_id: "WHATSAPP_PHONE_NUMBER_ID",
  whatsapp_app_secret: "WHATSAPP_APP_SECRET",
  whatsapp_verify_token: "WHATSAPP_VERIFY_TOKEN",
} as const;
export type SecretKey = keyof typeof SECRETS;
export type Secrets = Record<SecretKey, string | null>;

function key(): Buffer {
  const base = process.env.SETTINGS_ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return Buffer.from(hkdfSync("sha256", base, "amkor-pm", "app_secrets v1", 32));
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(":");
}

export function decrypt(stored: string): string {
  const [v, iv, tag, body] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unreadable secret");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}

export async function getSecrets(): Promise<Secrets> {
  const { data, error } = await supabaseAdmin().from("app_secrets").select("key, value, encrypted");
  if (error) throw new Error(`Couldn't read keys: ${error.message}`);
  const stored = new Map((data ?? []).map((r) => [r.key as string, r]));
  const out = {} as Secrets;
  for (const k of Object.keys(SECRETS) as SecretKey[]) {
    const row = stored.get(k);
    let v: string | null = null;
    if (row) {
      try { v = row.encrypted ? decrypt(row.value) : row.value; } catch { v = null; }
    }
    out[k] = v || process.env[SECRETS[k]] || null;
  }
  return out;
}

export async function saveSecret(k: SecretKey, value: string, userId: string | null) {
  const { error } = await supabaseAdmin().from("app_secrets").upsert({
    key: k, value: encrypt(value), encrypted: true, updated_at: new Date().toISOString(), updated_by: userId,
  });
  if (error) throw new Error(error.message);
}

export async function clearSecret(k: SecretKey) {
  const { error } = await supabaseAdmin().from("app_secrets").delete().eq("key", k);
  if (error) throw new Error(error.message);
}

/** Shown in place of a saved secret. */
export const masked = (v: string | null) => (v ? `saved, ending in ${v.slice(-4)}` : null);
