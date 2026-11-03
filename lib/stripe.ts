import { createHmac, timingSafeEqual } from 'node:crypto';
import { getSettings } from './settings';

// Minimal Stripe client over the REST API. Server only. The secret key comes from the Settings page
// (or the STRIPE_SECRET_KEY environment variable).

type Params = Record<string, unknown>;

// Stripe takes form-encoded bodies with bracketed keys: a[b][0]=c.
export function encode(params: Params, prefix = '', out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((v, i) =>
        typeof v === 'object' ? encode(v as Params, `${name}[${i}]`, out) : out.append(`${name}[${i}]`, String(v)),
      );
    } else if (typeof value === 'object') {
      encode(value as Params, name, out);
    } else {
      out.append(name, String(value));
    }
  }
  return out;
}

export class StripeError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public declineCode?: string,
    // On a declined confirm, Stripe returns the PaymentIntent it created.
    public paymentIntent?: { id: string; status: string } | null,
  ) {
    super(message);
  }

  // True only when Stripe says, for sure, that no money moved: a request it rejected outright (4xx with no
  // PaymentIntent created) or a PaymentIntent left waiting for a new card or canceled.
  get definitelyNotCharged(): boolean {
    if (this.status === 0) return true; // not connected; nothing was sent
    if (this.paymentIntent) return ['requires_payment_method', 'canceled'].includes(this.paymentIntent.status);
    return this.status >= 400 && this.status < 500 && this.status !== 409;
  }
}

async function call<T>(
  method: 'GET' | 'POST',
  path: string,
  params: Params,
  options: { idempotencyKey?: string; secretKey?: string },
): Promise<T> {
  const key = options.secretKey ?? (await getSettings()).stripe_secret_key;
  if (!key) throw new StripeError('Stripe is not connected. Add the Stripe secret key on the Settings page.', 0);
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  const query = encode(params).toString();
  let url = `https://api.stripe.com/v1/${path}`;
  let body: string | undefined;
  if (method === 'GET') {
    if (query) url += `?${query}`;
  } else {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = query;
  }

  const res = await fetch(url, { method, headers, body, cache: 'no-store' });
  const json = await res.json();
  if (!res.ok) {
    const err = json?.error ?? {};
    const pi = err.payment_intent && typeof err.payment_intent === 'object' ? { id: err.payment_intent.id, status: err.payment_intent.status } : null;
    throw new StripeError(err.message ?? `Stripe error ${res.status}`, res.status, err.code, err.decline_code, pi);
  }
  return json as T;
}

export function stripeRequest<T = Record<string, unknown>>(
  path: string,
  params: Params = {},
  options: { idempotencyKey?: string; secretKey?: string } = {},
): Promise<T> {
  return call<T>('POST', path, params, options);
}

export function stripeGet<T = Record<string, unknown>>(
  path: string,
  params: Params = {},
  options: { secretKey?: string } = {},
): Promise<T> {
  return call<T>('GET', path, params, options);
}

export type StripeEvent = { id: string; type: string; data: { object: Record<string, unknown> } };

// Checks the Stripe-Signature header against the raw request body.
// Rejects events older than five minutes to block replays.
export function verifyStripeEvent(
  rawBody: string,
  signatureHeader: string | null,
  secret: string | null,
  now = Date.now(),
): StripeEvent {
  if (!secret || !signatureHeader) throw new Error('Missing webhook secret or signature');

  const parts = signatureHeader.split(',').map((p) => p.split('='));
  const timestamp = parts.find(([k]) => k === 't')?.[1];
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!timestamp || signatures.length === 0) throw new Error('Malformed signature header');
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) throw new Error('Signature too old');

  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  const valid = signatures.some((s) => {
    const given = Buffer.from(s, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!valid) throw new Error('Invalid signature');

  return JSON.parse(rawBody) as StripeEvent;
}

// What a tenant is paying with, from a ConfirmationToken preview or a saved PaymentMethod.
export type MethodPreview = {
  type: string; // card, us_bank_account, ...
  card?: { brand?: string; funding?: string; last4?: string } | null;
  us_bank_account?: { bank_name?: string | null; last4?: string | null } | null;
};

export function describeMethod(m: MethodPreview): string {
  if (m.type === 'card' && m.card) {
    const brand = m.card.brand ? m.card.brand[0].toUpperCase() + m.card.brand.slice(1) : 'Card';
    const kind = m.card.funding === 'credit' ? 'credit card' : m.card.funding === 'debit' ? 'debit card' : 'card';
    return `${brand} ${kind} ending ${m.card.last4 ?? '????'}`;
  }
  if (m.type === 'us_bank_account' && m.us_bank_account) {
    return `${m.us_bank_account.bank_name ?? 'Bank account'} ending ${m.us_bank_account.last4 ?? '????'}`;
  }
  return m.type;
}
