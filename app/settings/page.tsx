import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  SETTING_FIELDS,
  SUGGESTED_CARD_FEE_PERCENT,
  MAX_CARD_FEE_PERCENT,
  DEFAULT_CARD_COST,
  cardCost,
  cardFeePercent,
  clearSetting,
  getSettings,
  mask,
  saveSetting,
  type SettingKey,
} from '@/lib/settings';
import { stripeGet, stripeRequest } from '@/lib/stripe';
import { increaseList, increaseRequest, type IncreaseAccount } from '@/lib/increase';
import { STRIPE_WEBHOOK_EVENTS } from '@/lib/stripe-events';
import { INCREASE_EVENT_CATEGORIES } from '@/lib/increase-inbound';
import { Shell } from '@/components/Shell';

function siteUrl() {
  if (process.env.NEXT_PUBLIC_SITE_URL && !process.env.NEXT_PUBLIC_SITE_URL.includes('localhost')) {
    return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, '');
  }
  const h = headers();
  return `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('host')}`;
}

function back(params: Record<string, string>): never {
  redirect(`/settings?${new URLSearchParams(params)}`);
}

// Settings: Stripe and Increase connections, and the credit card fee.
export default async function SettingsPage({ searchParams }: { searchParams: { ok?: string; error?: string } }) {
  await requireStaff();
  const settings = await getSettings();
  const base = siteUrl();

  async function save(formData: FormData) {
    'use server';
    const { user } = await requireStaff();
    const admin = createAdminClient();
    try {
      for (const key of Object.keys(SETTING_FIELDS) as SettingKey[]) {
        const raw = formData.get(key);
        if (raw === null) continue;
        const value = String(raw).trim();
        // A blank secret box means "keep what's saved".
        if (!value) continue;
        if (key === 'card_fee_percent') {
          const n = Number(value);
          if (!Number.isFinite(n) || n < 0 || n > MAX_CARD_FEE_PERCENT) {
            throw new Error(`The credit card fee must be between 0 and ${MAX_CARD_FEE_PERCENT}%`);
          }
        }
        if (key === 'card_cost_percent' || key === 'card_cost_fixed') {
          const n = Number(value);
          if (!Number.isFinite(n) || n < 0 || n > 10) throw new Error('Enter your Stripe card price as numbers, like 2.9 and 0.30');
        }
        if (key === 'stripe_secret_key' && !/^(sk|rk)_(live|test)_/.test(value)) {
          throw new Error('The Stripe secret key starts with sk_live_ (or sk_test_ for testing)');
        }
        if (key === 'stripe_publishable_key' && !/^pk_(live|test)_/.test(value)) {
          throw new Error('The Stripe publishable key starts with pk_live_ (or pk_test_ for testing)');
        }
        await saveSetting(admin, key, value, user.id);
      }
    } catch (e) {
      back({ error: (e as Error).message });
    }
    revalidatePath('/settings');
    back({ ok: 'Saved.' });
  }

  async function clear(formData: FormData) {
    'use server';
    await requireStaff();
    const key = String(formData.get('key')) as SettingKey;
    if (!(key in SETTING_FIELDS)) back({ error: 'Unknown setting' });
    await clearSetting(createAdminClient(), key);
    revalidatePath('/settings');
    back({ ok: 'Removed.' });
  }

  // Checks the Stripe key, then points a Stripe webhook at this app and saves its signing secret.
  async function connectStripe() {
    'use server';
    const { user } = await requireStaff();
    const admin = createAdminClient();
    const url = `${siteUrl()}/api/stripe/webhook`;
    let message: string;
    try {
      const account = await stripeGet<{ settings?: { dashboard?: { display_name?: string } }; charges_enabled?: boolean }>(
        'account',
      );
      // A signing secret is only shown when an endpoint is created. Create the new one and save its secret first,
      // then remove older endpoints for the same address, so no event is lost in between.
      const endpoint = await stripeRequest<{ id: string; secret: string }>('webhook_endpoints', {
        url,
        enabled_events: STRIPE_WEBHOOK_EVENTS,
        description: 'Amkor PM: tenant payments, autopay, payouts',
      });
      await saveSetting(admin, 'stripe_webhook_secret', endpoint.secret, user.id);
      const existing = await stripeGet<{ data: { id: string; url: string }[] }>('webhook_endpoints', { limit: 100 });
      for (const e of existing.data.filter((e) => e.url === url && e.id !== endpoint.id)) {
        await fetchDelete(`webhook_endpoints/${e.id}`);
      }
      const name = account.settings?.dashboard?.display_name ?? 'your Stripe account';
      message = `Connected to ${name}. Stripe now sends payment updates to ${url}.${
        account.charges_enabled === false ? ' Note: Stripe says this account cannot take payments yet. Finish activation in Stripe.' : ''
      }`;
    } catch (e) {
      back({ error: `Stripe: ${(e as Error).message}` });
    }
    revalidatePath('/settings');
    back({ ok: message });
  }

  // Checks the Increase key, finds the Operating and Deposit Trust accounts, and subscribes this app to incoming
  // transfers with a fresh signing secret.
  async function connectIncrease() {
    'use server';
    const { user } = await requireStaff();
    const admin = createAdminClient();
    const url = `${siteUrl()}/api/increase/webhook`;
    let message: string;
    try {
      const s = await getSettings(admin);
      const accounts = (await increaseList<IncreaseAccount>('/accounts', {}, s)).filter((a) => a.status === 'open');
      const operating = accounts.find((a) => /operating/i.test(a.name));
      const trust = accounts.find((a) => /trust|deposit/i.test(a.name) && a.id !== operating?.id);
      if (!s.increase_operating_account_id && operating) await saveSetting(admin, 'increase_operating_account_id', operating.id, user.id);
      if (!s.increase_trust_account_id && trust) await saveSetting(admin, 'increase_trust_account_id', trust.id, user.id);

      const secret = randomBytes(32).toString('hex');
      const created = await increaseRequest<{ id: string }>(
        'POST',
        '/event_subscriptions',
        {
          url,
          shared_secret: secret,
          selected_event_categories: INCREASE_EVENT_CATEGORIES.map((event_category) => ({ event_category })),
        },
        { settings: s, idempotencyKey: `amkor-sub-${secret.slice(0, 16)}` },
      );
      await saveSetting(admin, 'increase_webhook_secret', secret, user.id);
      const subs = await increaseList<{ id: string; url: string; status: string }>('/event_subscriptions', {}, s);
      for (const sub of subs.filter((x) => x.url === url && x.status === 'active' && x.id !== created.id)) {
        await increaseRequest('PATCH', `/event_subscriptions/${sub.id}`, { status: 'disabled' }, { settings: s });
      }
      message = `Connected to Increase (${accounts.length} open accounts). Incoming transfers now post to tenant ledgers.`;
      if (!operating || !trust) message += ' Pick the Operating and Deposit Trust accounts below.';
    } catch (e) {
      back({ error: `Increase: ${(e as Error).message}` });
    }
    revalidatePath('/settings');
    back({ ok: message });
  }

  let increaseAccounts: IncreaseAccount[] = [];
  if (settings.increase_api_key) {
    try {
      increaseAccounts = (await increaseList<IncreaseAccount>('/accounts', {}, settings)).filter((a) => a.status === 'open');
    } catch {
      // Shown as "not connected" below.
    }
  }
  const accountName = (id: string | null) => increaseAccounts.find((a) => a.id === id)?.name ?? id;

  const status = (ok: boolean, text: string) => <span className={ok ? 'muted' : 'error'}>{text}</span>;
  const secretBox = (key: SettingKey, label: string, placeholder: string) => (
    <div style={{ display: 'grid', gap: 4 }}>
      <label htmlFor={key}>
        {label} {settings[key] ? status(true, `· saved, ${mask(settings[key])}`) : status(false, '· not set')}
      </label>
      <input id={key} name={key} type="password" autoComplete="off" placeholder={settings[key] ? 'Leave blank to keep' : placeholder} />
    </div>
  );

  return (
    <Shell title="Settings">
      {searchParams.ok && <p className="muted">{searchParams.ok}</p>}
      {searchParams.error && <p className="error">{searchParams.error}</p>}

      <form action={save}>
        <div className="card" style={{ display: 'grid', gap: 14, maxWidth: 640 }}>
          <h2 style={{ margin: 0 }}>Online payments (Stripe)</h2>
          <p className="muted" style={{ margin: 0 }}>
            In Stripe, go to Developers → API keys. Paste both keys, save, then press Connect Stripe.
          </p>
          {secretBox('stripe_secret_key', 'Secret key', 'sk_live_…')}
          <div style={{ display: 'grid', gap: 4 }}>
            <label htmlFor="stripe_publishable_key">
              Publishable key{' '}
              {settings.stripe_publishable_key ? status(true, `· ${settings.stripe_publishable_key.slice(0, 12)}…`) : status(false, '· not set')}
            </label>
            <input id="stripe_publishable_key" name="stripe_publishable_key" autoComplete="off" placeholder="pk_live_…" />
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Webhook signing secret: {settings.stripe_webhook_secret ? `saved, ${mask(settings.stripe_webhook_secret)}` : 'set automatically when you press Connect Stripe'}.
            Webhook address: <code>{base}/api/stripe/webhook</code>
          </p>
          <div style={{ display: 'grid', gap: 4 }}>
            <label htmlFor="card_fee_percent">
              Credit card surcharge paid by the tenant, in percent (0 to {MAX_CARD_FEE_PERCENT}). Now {cardFeePercent(settings)}%.
            </label>
            <input id="card_fee_percent" name="card_fee_percent" inputMode="decimal" placeholder={`0 (off). Use ${SUGGESTED_CARD_FEE_PERCENT} once card networks are notified`} />
            <span className="muted">
              Leave this at 0 until 30 days after you notify Stripe, Visa, and Mastercard that you will surcharge. The fee is
              never more than your own card cost below (Visa&apos;s rule), so on $975 rent it comes to about $28.58. Debit cards and bank
              (ACH) payments are always free for tenants.
            </span>
          </div>
          <div style={{ display: 'grid', gap: 4 }}>
            <label>Your Stripe card price (caps the surcharge). Now {cardCost(settings).percent}% + ${cardCost(settings).fixed.toFixed(2)}.</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input name="card_cost_percent" inputMode="decimal" placeholder={`${DEFAULT_CARD_COST.percent} (percent)`} />
              <input name="card_cost_fixed" inputMode="decimal" placeholder={`${DEFAULT_CARD_COST.fixed.toFixed(2)} (dollars per payment)`} />
            </div>
          </div>
        </div>

        <div className="card" style={{ display: 'grid', gap: 14, maxWidth: 640 }}>
          <h2 style={{ margin: 0 }}>Bank (Increase)</h2>
          <p className="muted" style={{ margin: 0 }}>
            In Increase, go to Developers → API keys and create a key. Paste it, save, then press Connect Increase.
          </p>
          {secretBox('increase_api_key', 'API key', 'secret_key_…')}
          <div style={{ display: 'grid', gap: 4 }}>
            <label htmlFor="increase_environment">Environment</label>
            <select id="increase_environment" name="increase_environment" defaultValue={settings.increase_environment ?? 'production'}>
              <option value="production">Production (real money)</option>
              <option value="sandbox">Sandbox (testing)</option>
            </select>
          </div>
          <div style={{ display: 'grid', gap: 4 }}>
            <label htmlFor="increase_operating_account_id">Operating account (rent and Stripe payouts land here)</label>
            <select id="increase_operating_account_id" name="increase_operating_account_id" defaultValue={settings.increase_operating_account_id ?? ''}>
              <option value="">{increaseAccounts.length ? 'Choose…' : 'Connect Increase to load accounts'}</option>
              {increaseAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div style={{ display: 'grid', gap: 4 }}>
            <label htmlFor="increase_trust_account_id">Deposit Trust account (security deposits are kept here)</label>
            <select id="increase_trust_account_id" name="increase_trust_account_id" defaultValue={settings.increase_trust_account_id ?? ''}>
              <option value="">{increaseAccounts.length ? 'Choose…' : 'Connect Increase to load accounts'}</option>
              {increaseAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Now: Operating = {accountName(settings.increase_operating_account_id) ?? 'not set'}; Deposit Trust ={' '}
            {accountName(settings.increase_trust_account_id) ?? 'not set'}. Webhook signing secret:{' '}
            {settings.increase_webhook_secret ? `saved, ${mask(settings.increase_webhook_secret)}` : 'set automatically when you press Connect Increase'}.
          </p>
        </div>

        <div className="card" style={{ display: 'grid', gap: 14, maxWidth: 640 }}>
          <h2 style={{ margin: 0 }}>Monthly rent charges</h2>
          <p className="muted" style={{ margin: 0 }}>
            When on, each active lease is charged its monthly rent on the 1st at about 6am, before autopay runs. Leave this off while
            Buildium is still posting rent, or tenants will be charged twice.
          </p>
          <select name="post_rent_charges" defaultValue={settings.post_rent_charges === 'on' ? 'on' : 'off'} style={{ maxWidth: 320 }}>
            <option value="off">Off: rent is charged somewhere else</option>
            <option value="on">On: post rent on the 1st</option>
          </select>
        </div>

        <div className="card" style={{ display: 'grid', gap: 14, maxWidth: 640 }}>
          <h2 style={{ margin: 0 }}>Payment alerts</h2>
          <p className="muted" style={{ margin: 0 }}>
            Optional. A Make.com webhook that gets a message when an autopay or bank payment fails, so a scenario can text the
            tenant through Quo.
          </p>
          {secretBox('alert_webhook_url', 'Alert webhook URL', 'https://hook.us1.make.com/…')}
        </div>

        <button type="submit">Save settings</button>
      </form>

      <div className="card" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', maxWidth: 640, marginTop: 20 }}>
        <form action={connectStripe}>
          <button type="submit" disabled={!settings.stripe_secret_key}>Connect Stripe</button>
        </form>
        <form action={connectIncrease}>
          <button type="submit" disabled={!settings.increase_api_key}>Connect Increase</button>
        </form>
      </div>

      <details style={{ maxWidth: 640 }}>
        <summary className="muted">Remove a saved key</summary>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {(Object.keys(SETTING_FIELDS) as SettingKey[]).map((key) => (
            <form key={key} action={clear}>
              <input type="hidden" name="key" value={key} />
              <button type="submit" style={{ background: '#fff', color: 'var(--danger)', border: '1px solid var(--border)' }}>
                {key.replace(/_/g, ' ')}
              </button>
            </form>
          ))}
        </div>
      </details>
    </Shell>
  );
}

// Stripe DELETE, used only to replace this app's own webhook endpoint.
async function fetchDelete(path: string) {
  const key = (await getSettings()).stripe_secret_key;
  const res = await fetch(`https://api.stripe.com/v1/${path}`, { method: 'DELETE', headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Couldn't replace the old Stripe webhook (${res.status})`);
}
