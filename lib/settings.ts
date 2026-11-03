import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from './supabase/admin';

// App settings entered on the Settings page. Server only.
// Secret values are encrypted with AES-256-GCM before they're stored. The key comes from SETTINGS_ENCRYPTION_KEY
// if it's set, otherwise it's derived from the Supabase service role key (also server-only). If that key is
// ever rotated, re-enter the secrets on the Settings page.
// Every setting falls back to an environment variable of the same name in upper case, so a key set in Vercel
// still works.

export const SETTING_FIELDS = {
  stripe_secret_key: { secret: true, env: 'STRIPE_SECRET_KEY' },
  stripe_publishable_key: { secret: false, env: 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY' },
  stripe_webhook_secret: { secret: true, env: 'STRIPE_WEBHOOK_SECRET' },
  increase_api_key: { secret: true, env: 'INCREASE_API_KEY' },
  increase_webhook_secret: { secret: true, env: 'INCREASE_WEBHOOK_SECRET' },
  increase_environment: { secret: false, env: 'INCREASE_ENVIRONMENT' },
  increase_operating_account_id: { secret: false, env: 'INCREASE_OPERATING_ACCOUNT_ID' },
  increase_trust_account_id: { secret: false, env: 'INCREASE_TRUST_ACCOUNT_ID' },
  card_fee_percent: { secret: false, env: 'CARD_FEE_PERCENT' },
  card_cost_percent: { secret: false, env: 'CARD_COST_PERCENT' }, // Stripe's card price, percent part
  card_cost_fixed: { secret: false, env: 'CARD_COST_FIXED' }, // Stripe's card price, cents part in dollars
  alert_webhook_url: { secret: true, env: 'ALERT_WEBHOOK_URL' },
  post_rent_charges: { secret: false, env: 'POST_RENT_CHARGES' }, // 'on' or 'off'
} as const;

export type SettingKey = keyof typeof SETTING_FIELDS;
export type Settings = Record<SettingKey, string | null>;

// The surcharge is off (0) until it's set on the Settings page, because card networks need 30 days' notice first.
// 3 is the most Visa allows; the fee is also capped at the card cost below.
export const SUGGESTED_CARD_FEE_PERCENT = 3;
export const MAX_CARD_FEE_PERCENT = 3;
export const DEFAULT_CARD_COST = { percent: 2.9, fixed: 0.3 }; // Stripe's standard US card price

function encryptionKey(): Buffer {
  const base = process.env.SETTINGS_ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) throw new Error('No encryption key: set SUPABASE_SERVICE_ROLE_KEY');
  return Buffer.from(hkdfSync('sha256', base, 'amkor-pm', 'app_settings v1', 32));
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join(':');
}

export function decrypt(stored: string): string {
  const [version, iv, tag, body] = stored.split(':');
  if (version !== 'v1' || !iv || !tag || !body) throw new Error('Unreadable setting');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
}

// Reads every setting. Values saved on the Settings page win over environment variables.
export async function getSettings(admin: SupabaseClient = createAdminClient()): Promise<Settings> {
  const { data, error } = await admin.from('app_settings').select('key, value, encrypted');
  if (error) throw new Error(`Couldn't read settings: ${error.message}`);
  const stored = new Map((data ?? []).map((r) => [r.key as string, r]));

  const out = {} as Settings;
  for (const key of Object.keys(SETTING_FIELDS) as SettingKey[]) {
    const row = stored.get(key);
    let value: string | null = null;
    if (row) {
      try {
        value = row.encrypted ? decrypt(row.value) : row.value;
      } catch {
        value = null; // saved under an old encryption key; falls back to the environment
      }
    }
    out[key] = value || process.env[SETTING_FIELDS[key].env] || null;
  }
  return out;
}

export async function saveSetting(admin: SupabaseClient, key: SettingKey, value: string, userId: string) {
  const secret = SETTING_FIELDS[key].secret;
  const { error } = await admin.from('app_settings').upsert({
    key,
    value: secret ? encrypt(value) : value,
    encrypted: secret,
    updated_at: new Date().toISOString(),
    updated_by: userId,
  });
  if (error) throw new Error(error.message);
}

export async function clearSetting(admin: SupabaseClient, key: SettingKey) {
  const { error } = await admin.from('app_settings').delete().eq('key', key);
  if (error) throw new Error(error.message);
}

// Shown on the Settings page in place of a saved secret.
export function mask(value: string | null): string | null {
  if (!value) return null;
  return `ending in ${value.slice(-4)}`;
}

export function cardFeePercent(settings: Settings): number {
  const n = Number(settings.card_fee_percent ?? 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, MAX_CARD_FEE_PERCENT);
}

export function cardCost(settings: Settings): { percent: number; fixed: number } {
  const percent = Number(settings.card_cost_percent ?? DEFAULT_CARD_COST.percent);
  const fixed = Number(settings.card_cost_fixed ?? DEFAULT_CARD_COST.fixed);
  return {
    percent: Number.isFinite(percent) && percent >= 0 ? percent : DEFAULT_CARD_COST.percent,
    fixed: Number.isFinite(fixed) && fixed >= 0 ? fixed : DEFAULT_CARD_COST.fixed,
  };
}
