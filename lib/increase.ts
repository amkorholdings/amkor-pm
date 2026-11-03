import { createHmac, timingSafeEqual } from 'node:crypto';
import { getSettings, type Settings } from './settings';

// Minimal Increase client over the REST API. Server only. Keys come from the Settings page.

export class IncreaseError extends Error {
  constructor(
    message: string,
    public status: number,
    public type?: string,
  ) {
    super(message);
  }
}

function baseUrl(settings: Settings) {
  return settings.increase_environment === 'sandbox' ? 'https://sandbox.increase.com' : 'https://api.increase.com';
}

export async function increaseRequest<T = Record<string, unknown>>(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: Record<string, unknown> | null,
  options: { idempotencyKey?: string; settings?: Settings } = {},
): Promise<T> {
  const settings = options.settings ?? (await getSettings());
  if (!settings.increase_api_key) throw new IncreaseError('Increase is not connected. Add the API key on the Settings page.', 0);

  const headers: Record<string, string> = { Authorization: `Bearer ${settings.increase_api_key}` };
  if (body) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  const res = await fetch(`${baseUrl(settings)}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new IncreaseError(json?.detail ?? json?.title ?? `Increase error ${res.status}`, res.status, json?.type);
  return json as T;
}

// Follows Increase's cursor pagination to the end.
export async function increaseList<T>(path: string, query: Record<string, string> = {}, settings?: Settings): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({ ...query, limit: '100' });
    if (cursor) params.set('cursor', cursor);
    const page: { data: T[]; next_cursor: string | null } = await increaseRequest('GET', `${path}?${params}`, null, { settings });
    out.push(...page.data);
    cursor = page.next_cursor;
  } while (cursor);
  return out;
}

export type IncreaseAccount = { id: string; name: string; status: string };
export type IncreaseAccountNumber = {
  id: string;
  account_id: string;
  name: string;
  account_number: string;
  routing_number: string;
  status: string;
};

// The event an Increase webhook delivers. It only names the object; fetch the object for details.
export type IncreaseEvent = {
  id: string;
  category: string;
  associated_object_type: string;
  associated_object_id: string;
  created_at: string;
};

// Verifies an Increase webhook. Increase signs `${webhook-id}.${webhook-timestamp}.${raw body}` with
// HMAC-SHA256 and the endpoint's secret, base64-encoded, sent as "v1,<sig>" (several, space separated, while a
// secret is being rotated). Events older than five minutes are rejected to block replays.
export function verifyIncreaseEvent(
  rawBody: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  secret: string | null,
  now = Date.now(),
): IncreaseEvent {
  if (!secret) throw new Error('Missing Increase webhook secret');
  if (!headers.id || !headers.timestamp || !headers.signature) throw new Error('Missing webhook headers');
  if (Math.abs(now / 1000 - Number(headers.timestamp)) > 300) throw new Error('Webhook too old');

  const expected = createHmac('sha256', secret).update(`${headers.id}.${headers.timestamp}.${rawBody}`).digest();

  const valid = headers.signature
    .split(' ')
    .map((s) => s.split(','))
    .filter(([version]) => version === 'v1')
    .some(([, sig]) => {
      const given = Buffer.from(sig ?? '', 'base64');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
  if (!valid) throw new Error('Invalid signature');

  return JSON.parse(rawBody) as IncreaseEvent;
}
