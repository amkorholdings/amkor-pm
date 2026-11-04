import { requireStaff } from "@/lib/auth";
import { date } from "@/lib/format";
import Link from "next/link";
import { Field, Flash } from "@/components/ui";
import { createApiKey, inviteStaff, revokeApiKey, runDailyNow, saveSettings, setUserRole, saveCommsSettings, runMakeSyncNow } from "../actions";
import { makeConfigured } from "@/lib/make";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripeConfigured } from "@/lib/stripe";
import { getSecrets, masked, SECRETS, type SecretKey } from "@/lib/secrets";
import { increaseConfig, increaseList, type IncreaseAccount } from "@/lib/increase";
import { clearPaymentKey, connectIncrease, connectStripe, saveBankAccounts, saveFeeSettings, savePaymentKeys } from "./payment-actions";

export default async function Settings({ searchParams }: { searchParams: Promise<{ error?: string; message?: string; newkey?: string; keyname?: string }> }) {
  const { error, message, newkey, keyname } = await searchParams;
  const { sb, user, profile } = await requireStaff();
  const { data: users } = await supabaseAdmin().auth.admin.listUsers({ perPage: 200 });
  const { data: profiles } = await sb.from("profiles").select("id, role, full_name");
  const roleOf = new Map((profiles ?? []).map((p) => [p.id, p]));
  const { data: keys } = await sb.from("api_keys").select("id, name, scopes, created_at, last_used_at, revoked_at").order("created_at", { ascending: false });
  const { data: st } = await sb.from("settings").select("*").eq("id", 1).single();
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.amkorholdings.com";
  const isManager = profile?.role === "manager";
  const secrets = await getSecrets();
  const [stripeOn, cfg] = await Promise.all([stripeConfigured(), increaseConfig()]);
  const increaseOn = !!cfg;
  let accounts: IncreaseAccount[] = [];
  if (cfg && isManager) {
    try { accounts = (await increaseList<IncreaseAccount>(cfg, "/accounts")).filter((a) => a.status === "open"); } catch { /* shown as not loaded */ }
  }

  return (
    <div className="space-y-6">
      <h1 className="h1">Settings</h1>
      <Flash error={error} message={message} />

      <div className="card space-y-3">
        <div className="h2">Daily posting</div>
        <p className="text-sm text-slate-600">
          Every morning the system posts recurring charges that are due and adds late fees to rent still unpaid after the grace period.
          It runs automatically; use this button to run it right now.
        </p>
        <form action={runDailyNow}><button className="btn-ghost">Run now</button></form>
      </div>

      <div className="card space-y-4">
        <div className="h2">Team &amp; logins</div>
        <table className="table">
          <thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Last sign-in</th></tr></thead>
          <tbody>
            {(users?.users ?? []).map((u) => {
              const p = roleOf.get(u.id);
              return (
                <tr key={u.id}>
                  <td>{u.email}</td>
                  <td>{p?.full_name ?? (u.user_metadata?.full_name as string) ?? ""}</td>
                  <td>
                    {profile?.role === "manager" ? (
                      <form action={setUserRole} className="flex items-center gap-1">
                        <input type="hidden" name="user_id" value={u.id} />
                        <select name="role" className="input py-1" defaultValue={p?.role ?? "tenant"} disabled={u.id === user.id}>
                          <option value="manager">Manager</option><option value="staff">Staff</option><option value="tenant">Tenant</option><option value="owner">Owner</option>
                        </select>
                        {u.id !== user.id && <button className="btn-ghost px-2 py-1 text-xs">Save</button>}
                      </form>
                    ) : (p?.role ?? "—")}
                  </td>
                  <td className="text-xs">{date(u.last_sign_in_at ?? null)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {profile?.role === "manager" && (
          <form action={inviteStaff} className="flex flex-wrap items-end gap-3">
            <Field label="Invite a staff member (email)"><input name="email" type="email" className="input" required /></Field>
            <Field label="Name"><input name="full_name" className="input" /></Field>
            <button className="btn-ghost">Send invite</button>
          </form>
        )}
        <p className="text-xs text-slate-500">Managers can do everything, including changing roles. Staff can manage properties, tenants, listings and money, but only the manager changes roles.</p>
      </div>

      <div className="card space-y-4">
        <div className="h2">Company &amp; listing settings</div>
        <form action={saveSettings} className="grid gap-3 sm:grid-cols-3">
          <Field label="Company name"><input name="company_name" className="input" defaultValue={st?.company_name} /></Field>
          <Field label="City"><input name="company_city" className="input" defaultValue={st?.company_city} /></Field>
          <Field label="State"><input name="company_state" className="input" defaultValue={st?.company_state} /></Field>
          <Field label="Website"><input name="website" className="input" defaultValue={st?.website} /></Field>
          <Field label="Contact name (on listings)"><input name="contact_name" className="input" defaultValue={st?.contact_name} /></Field>
          <Field label="Contact phone (on listings)"><input name="contact_phone" className="input" defaultValue={st?.contact_phone} placeholder="704-228-2540" /></Field>
          <Field label="Contact email (leads go here)"><input name="contact_email" type="email" className="input" defaultValue={st?.contact_email} /></Field>
          <Field label="Application URL"><input name="apply_url" className="input" defaultValue={st?.apply_url} /></Field>
          <Field label="Income verification form URL"><input name="income_form_url" className="input" defaultValue={st?.income_form_url} /></Field>
          <Field label="Default lease term (Zillow: contactForDetails, monthly, or e.g. 12 Months)"><input name="default_lease_term" className="input" defaultValue={st?.default_lease_term} /></Field>
          <Field label="Pets note (added to every listing)" className="sm:col-span-2"><input name="pets_note" className="input" defaultValue={st?.pets_note} /></Field>
          <Field label="Listing footer (added to every listing)" className="sm:col-span-3"><textarea name="listing_footer" rows={2} className="input" defaultValue={st?.listing_footer} /></Field>
          <Field label="Cash payment instructions (resident portal, shown above each home's account numbers)" className="sm:col-span-3"><textarea name="cash_payment_note" rows={3} className="input" defaultValue={st?.cash_payment_note} /></Field>
          <div><button className="btn">Save settings</button></div>
        </form>
      </div>

      <div className="card space-y-3">
        <div className="h2">Listing syndication feeds</div>
        <p className="text-sm text-slate-600">Every unit marked &quot;Advertise this unit&quot; with a market rent is published here. Give these URLs to the listing sites when you apply as a feed provider:</p>
        <table className="table">
          <tbody>
            <tr><td>Zillow / Trulia / HotPads</td><td><code>{base}/feeds/zillow.xml</code></td></tr>
            <tr><td>Apartments.com network, Zumper, others (MITS)</td><td><code>{base}/feeds/mits.xml</code></td></tr>
            <tr><td>AmkorOS agents &amp; Make (JSON)</td><td><code>{base}/feeds/listings.json</code></td></tr>
            <tr><td>Public listings page</td><td><a className="link" href="/listings" target="_blank">{base}/listings</a></td></tr>
          </tbody>
        </table>
      </div>

      <div id="payments" className="card space-y-4">
        <div className="h2">Online payments (Stripe)</div>
        <p className="text-sm text-slate-600">
          {stripeOn
            ? "Connected. Residents pay by bank (ACH) or card in their portal and can turn on autopay. Payouts go to the Increase Operating account."
            : "In Stripe, open Developers → API secrets. Paste both keys here, save, then press Connect Stripe."}
        </p>
        {isManager ? (
          <>
            <form action={savePaymentKeys} className="grid gap-3 sm:grid-cols-2">
              <Field label={`Secret key${secrets.stripe_secret_key ? ` (${masked(secrets.stripe_secret_key)})` : " (not set)"}`}>
                <input name="stripe_secret_key" type="password" autoComplete="off" className="input" placeholder={secrets.stripe_secret_key ? "Leave blank to keep" : "sk_live_…"} />
              </Field>
              <Field label={`Publishable key${secrets.stripe_publishable_key ? ` (${secrets.stripe_publishable_key.slice(0, 12)}…)` : " (not set)"}`}>
                <input name="stripe_publishable_key" autoComplete="off" className="input" placeholder={secrets.stripe_publishable_key ? "Leave blank to keep" : "pk_live_…"} />
              </Field>
              <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                <button className="btn">Save keys</button>
                <button formAction={connectStripe} className="btn-ghost" disabled={!secrets.stripe_secret_key}>Connect Stripe</button>
                <span className="text-xs text-slate-500">Webhook signing secret: {secrets.stripe_webhook_secret ? masked(secrets.stripe_webhook_secret) : "set when you press Connect Stripe"} · <code>{base}/api/stripe/webhook</code></span>
              </div>
            </form>
            <form action={saveFeeSettings} className="space-y-4">
              <div className="text-sm font-semibold">Processing fees paid by the tenant</div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Bank (ACH) fee (%)"><input name="ach_fee_percent" inputMode="decimal" className="input" defaultValue={String(st?.ach_fee_percent ?? 0.8)} /></Field>
                <Field label="Bank fee at most ($, blank = no cap)"><input name="ach_fee_cap" inputMode="decimal" className="input" defaultValue={st?.ach_fee_cap == null ? "" : String(st.ach_fee_cap)} /></Field>
                <Field label="Bank fee, flat ($ added)"><input name="ach_fee_fixed" inputMode="decimal" className="input" defaultValue={String(st?.ach_fee_fixed ?? 0)} /></Field>
                <p className="sm:col-span-3 text-xs text-slate-500">
                  Stripe charges you 0.8% for a bank payment, at most $5. The default passes exactly that to the tenant (worked out on the total, so you net the full rent).
                  If Stripe also charges you to verify bank accounts, add it as the flat amount.
                </p>
                <Field label="Debit card fee, flat ($)"><input name="debit_fee_fixed" inputMode="decimal" className="input" defaultValue={String(st?.debit_fee_fixed ?? 0)} /></Field>
                <p className="sm:col-span-2 text-xs text-slate-500">
                  Visa and Mastercard don&apos;t allow a percentage surcharge on debit or prepaid cards, so this is a flat amount only.
                  Ask Stripe whether a flat debit fee is allowed for your account before you set it above $0; until then debit cards cost you Stripe&apos;s card price.
                </p>
                <Field label="Credit card surcharge (%)"><input name="card_fee_percent" inputMode="decimal" className="input" defaultValue={String(st?.card_fee_percent ?? 0)} /></Field>
                <Field label="Your Stripe card price (%)"><input name="card_cost_percent" inputMode="decimal" className="input" defaultValue={String(st?.card_cost_percent ?? 2.9)} /></Field>
                <Field label="Your Stripe card price ($ per payment)"><input name="card_cost_fixed" inputMode="decimal" className="input" defaultValue={String(st?.card_cost_fixed ?? 0.3)} /></Field>
                <p className="sm:col-span-3 text-xs text-slate-500">
                  Leave the surcharge at 0 until 30 days after you notify Stripe, Visa and Mastercard that you&apos;ll surcharge credit cards; then set it to 3.
                  The card rules never let it go above 3% or your card price, so it can recover your cost but can&apos;t be raised further to discourage cards.
                </p>
                <Field label="No bank or debit fees in these states"><input name="no_extra_fee_states" className="input" defaultValue={(st?.no_extra_fee_states ?? ["OR"]).join(", ")} /></Field>
                <p className="sm:col-span-2 text-xs text-slate-500">
                  Oregon law (ORS 90.302) only lets a landlord pass on credit card fees, so Oregon homes get free bank and debit payments. The credit card surcharge still applies there.
                </p>
              </div>
              <button className="btn-ghost">Save fees</button>
            </form>
          </>
        ) : <p className="text-xs text-slate-500">Only the manager can change payment secrets.</p>}
      </div>

      <div id="bank" className="card space-y-4">
        <div className="h2">Bank (Increase)</div>
        <p className="text-sm text-slate-600">
          {increaseOn
            ? "Connected. Money sent to a unit's account numbers posts to its lease; security deposits are kept in the Deposit Trust account."
            : "In Increase, open Developers → API keys and create a key. Paste it here, save, then press Connect Increase."}
          {" "}<Link className="link" href="/bank-accounts">Link account numbers to units →</Link>
        </p>
        {isManager && (
          <>
            <form action={savePaymentKeys} className="flex flex-wrap items-end gap-3">
              <Field label={`API key${secrets.increase_api_key ? ` (${masked(secrets.increase_api_key)})` : " (not set)"}`}>
                <input name="increase_api_key" type="password" autoComplete="off" className="input" placeholder={secrets.increase_api_key ? "Leave blank to keep" : "secret_key_…"} />
              </Field>
              <button className="btn">Save key</button>
              <button formAction={connectIncrease} className="btn-ghost" disabled={!secrets.increase_api_key}>Connect Increase</button>
            </form>
            <form action={saveBankAccounts} className="grid gap-3 sm:grid-cols-3">
              <Field label="Environment">
                <select name="increase_environment" className="input" defaultValue={st?.increase_environment ?? "production"}>
                  <option value="production">Production (real money)</option><option value="sandbox">Sandbox (testing)</option>
                </select>
              </Field>
              <Field label="Operating account (rent and Stripe payouts)">
                <select name="increase_operating_account_id" className="input" defaultValue={st?.increase_operating_account_id ?? ""}>
                  <option value="">{accounts.length ? "Choose…" : "Connect Increase first"}</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <Field label="Deposit Trust account (security deposits)">
                <select name="increase_trust_account_id" className="input" defaultValue={st?.increase_trust_account_id ?? ""}>
                  <option value="">{accounts.length ? "Choose…" : "Connect Increase first"}</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
                <button className="btn-ghost">Save accounts</button>
                <span className="text-xs text-slate-500">Webhook signing secret: {secrets.increase_webhook_secret ? masked(secrets.increase_webhook_secret) : "set when you press Connect Increase"}</span>
              </div>
            </form>
          </>
        )}
        {isManager && (
          <details className="text-xs text-slate-500">
            <summary>Remove a saved key</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {(Object.keys(SECRETS) as SecretKey[]).map((k) => (
                <form key={k} action={clearPaymentKey}><input type="hidden" name="key" value={k} /><button className="btn-danger" disabled={!secrets[k]}>{k.replaceAll("_", " ")}</button></form>
              ))}
            </div>
          </details>
        )}
      </div>

      <div className="card space-y-3">
        <div className="h2">Communications hub</div>
        <p className="text-sm text-slate-600">Point each service at amkor-pm and everything the agents say lands in the Communications tab.</p>
        <table className="table text-sm">
          <tbody>
            <tr><td>Quo webhook URL (events: message.received, message.delivered, call.completed, call.summary.completed, call.transcript.completed)</td><td><code>{base}/api/webhooks/quo?key={st.quo_webhook_key || "<set a key below>"}</code></td></tr>
            <tr><td>Retell webhook URL (call_ended, call_analyzed)</td><td><code>{base}/api/webhooks/retell?key={st.retell_webhook_key || "<set a key below>"}</code></td></tr>
            <tr><td>Make scenarios (texts, emails, call summaries, attention flags)</td><td><code>POST {base}/api/comms/ingest</code> with an agent API key</td></tr>
            <tr><td>Agents read a conversation</td><td><code>GET {base}/api/v1/communications?phone=…</code></td></tr>
            <tr><td>Agents pick up your updates</td><td><code>GET {base}/api/v1/agent-updates?status=pending</code> (or pushed to the webhook below)</td></tr>
          </tbody>
        </table>
        <form action={saveCommsSettings} className="grid gap-3 sm:grid-cols-3">
          <Field label="Quo webhook key"><input name="quo_webhook_key" defaultValue={st.quo_webhook_key} className="input" placeholder="any long random string" /></Field>
          <Field label="Retell webhook key"><input name="retell_webhook_key" defaultValue={st.retell_webhook_key} className="input" placeholder="any long random string" /></Field>
          <Field label="Make webhook for agent updates"><input name="agent_update_webhook" defaultValue={st.agent_update_webhook} className="input" placeholder="https://hook.us1.make.com/…" /></Field>
          <Field label="Make webhook for prospect decisions"><input name="make_prospect_webhook" defaultValue={st.make_prospect_webhook} className="input" placeholder="https://hook.us1.make.com/…" /></Field>
          <Field label="Make webhook for knowledge base saves"><input name="make_kb_webhook" defaultValue={st.make_kb_webhook} className="input" placeholder="https://hook.us1.make.com/…" /></Field>
          <div className="sm:col-span-3"><button className="btn">Save</button></div>
        </form>
      </div>

      <div className="card space-y-3">
        <div className="h2">Notifications</div>
        <p className="text-sm text-slate-600">Digest sends one daily text or email summarizing what needs you (set by the daily run). Immediate sends every event. Off sends nothing.</p>
        <form action={saveCommsSettings} className="grid gap-3 sm:grid-cols-3">
          <Field label="Mode">
            <select name="notify_mode" className="input" defaultValue={st.notify_mode ?? "digest"}>
              <option value="digest">Digest (one daily summary)</option><option value="immediate">Immediate (every event)</option><option value="off">Off</option>
            </select>
          </Field>
          <Field label="Make webhook for the daily digest" className="sm:col-span-2"><input name="digest_webhook" defaultValue={st.digest_webhook} className="input" placeholder="https://hook.us1.make.com/…" /></Field>
          <div className="sm:col-span-3"><button className="btn">Save</button></div>
        </form>
      </div>

      <div className="card space-y-2">
        <div className="h2">Make (applicants &amp; knowledge base)</div>
        {makeConfigured() ? (
          <p className="text-sm text-slate-600">Connected. Every hour the applicant records (Prospects / Applicants) and the shared knowledge base are pulled from Make; approvals, declines and knowledge-base saves are written straight back to the Make data stores.</p>
        ) : (
          <p className="text-sm text-slate-600">Not connected yet — in Make go to your profile → <strong>API access</strong>, create a token with the <code>datastores:read</code> and <code>datastores:write</code> scopes, and add it in Vercel as <code>MAKE_API_TOKEN</code> (Settings → Environment variables), then redeploy. The hourly sync and the write-backs start on their own.</p>
        )}
        <form action={runMakeSyncNow}><button className="btn-ghost" disabled={!makeConfigured()}>Sync from Make now</button></form>
      </div>

      <div className="card space-y-2">
        <div className="h2">Knowledge base</div>
        <p className="text-sm text-slate-600">Edit the leasing policies, process and FAQ the agents use, with version history.</p>
        <Link className="btn-ghost" href="/settings/knowledge-base">Open knowledge base</Link>
      </div>

      <div className="card space-y-4">
        <div className="h2">Agent API keys</div>
        <p className="text-sm text-slate-600">Give each AmkorOS agent (Collin, Leah, Make scenarios) its own key. Send it as <code>Authorization: Bearer &lt;key&gt;</code>.</p>
        {newkey && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
            <div className="font-medium">New key for {keyname} — copy it now, it won&apos;t be shown again:</div>
            <code className="mt-1 block break-all">{newkey}</code>
          </div>
        )}
        <form action={createApiKey} className="flex flex-wrap items-end gap-3">
          <Field label="Name"><input name="name" className="input" placeholder="Collin" required /></Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" name="write" /> Can write (post charges / payments)</label>
          <button className="btn">Create key</button>
        </form>
        <table className="table">
          <thead><tr><th>Name</th><th>Access</th><th>Created</th><th>Last used</th><th /></tr></thead>
          <tbody>
            {(keys ?? []).map((k) => (
              <tr key={k.id} className={k.revoked_at ? "opacity-50" : ""}>
                <td>{k.name}</td><td>{k.scopes.join(", ")}</td><td>{date(k.created_at)}</td><td>{date(k.last_used_at)}</td>
                <td className="text-right">
                  {k.revoked_at ? "revoked" : (
                    <form action={revokeApiKey}><input type="hidden" name="id" value={k.id} /><button className="btn-danger">Revoke</button></form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
