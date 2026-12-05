import { requireStaff } from "@/lib/auth";
import { date } from "@/lib/format";
import Link from "next/link";
import { Field, Flash } from "@/components/ui";
import { createApiKey, inviteStaff, revokeApiKey, runDailyNow, saveSettings, setUserRole, saveCommsSettings, runMakeSyncNow, saveCashSettings, createAllUnitBankNumbers, saveReceiptSettings, setBankAccountPurpose, syncBankNow } from "../actions";
import PlaidConnect from "./plaid-connect";
import { plaidConfigured } from "@/lib/plaid";
import { readerConfigured } from "@/lib/receipt-reader";
import { makeConfigured } from "@/lib/make";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripeConfigured } from "@/lib/stripe";
import { increaseConfigured, listIncreaseAccounts } from "@/lib/increase";
import { INCREASE_EVENT_CATEGORIES } from "@/lib/increase-inbound";

export default async function Settings({ searchParams }: { searchParams: Promise<{ error?: string; message?: string; newkey?: string; keyname?: string }> }) {
  const { error, message, newkey, keyname } = await searchParams;
  const { sb, user, profile } = await requireStaff();
  const { data: users } = await supabaseAdmin().auth.admin.listUsers({ perPage: 200 });
  const { data: profiles } = await sb.from("profiles").select("id, role, full_name");
  const roleOf = new Map((profiles ?? []).map((p) => [p.id, p]));
  const { data: keys } = await sb.from("api_keys").select("id, name, scopes, created_at, last_used_at, revoked_at").order("created_at", { ascending: false });
  const { data: st } = await sb.from("settings").select("*").eq("id", 1).single();
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.amkorholdings.com";
  const increaseOn = increaseConfigured();
  const accounts = increaseOn ? await listIncreaseAccounts() : [];
  const [{ count: unitCount }, { data: numRows }] = await Promise.all([
    sb.from("units").select("id", { count: "exact", head: true }),
    sb.from("unit_bank_numbers").select("unit_id, kind"),
  ]);
  const db = supabaseAdmin();
  const [{ data: bankAccts }, { data: plaidItems }] = await Promise.all([
    db.from("bank_accounts").select("id, name, mask, kind, purpose, plaid_item_id").not("plaid_item_id", "is", null).order("name"),
    db.from("plaid_items").select("id, institution_name, last_synced_at, status"),
  ]);
  const itemById = new Map((plaidItems ?? []).map((i) => [i.id as string, i]));
  const plaidOn = plaidConfigured();
  const unitsWithNumbers = new Set((numRows ?? []).filter((r) => r.kind === "rent").map((r) => r.unit_id)).size;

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
          <Field label="Cash / money order instructions (resident portal)" className="sm:col-span-3"><textarea name="cash_payment_note" rows={3} className="input" defaultValue={st?.cash_payment_note} /></Field>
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

      <div className="card space-y-2">
        <div className="h2">Online payments (Stripe)</div>
        <p className="text-sm text-slate-600">
          {stripeConfigured()
            ? "Stripe is connected. Residents can pay by bank (ACH) or card from their portal; the payer covers the processing fee."
            : "Not connected yet — add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in Vercel (see README) to turn on portal payments."}
        </p>
      </div>

      <div className="card space-y-4">
        <div className="h2">Cash payments (Increase + Western Union)</div>
        <p className="text-sm text-slate-600">
          Every unit gets its own bank account numbers at Increase (rent, and security deposit). A tenant pays cash at any Western Union by sending money to a
          US bank account with those numbers, and the payment posts to their lease by itself.
        </p>
        <div className="text-sm">
          Increase connection:{" "}
          {increaseOn
            ? <span className="badge bg-emerald-100 text-emerald-800">API key found</span>
            : <span className="badge bg-amber-100 text-amber-800">not connected — add INCREASE_API_KEY in Vercel</span>}
          {" "}
          Webhook secret: {process.env.INCREASE_WEBHOOK_SECRET
            ? <span className="badge bg-emerald-100 text-emerald-800">set</span>
            : <span className="badge bg-amber-100 text-amber-800">missing — add INCREASE_WEBHOOK_SECRET</span>}
        </div>
        <form action={saveCashSettings} className="grid gap-3 sm:grid-cols-3">
          <Field label="Environment">
            <select name="increase_environment" className="input" defaultValue={st?.increase_environment ?? "production"}>
              <option value="production">Production</option><option value="sandbox">Sandbox</option>
            </select>
          </Field>
          <Field label="Operating account (rent lands here)">
            {accounts.length > 0 ? (
              <select name="increase_operating_account_id" className="input" defaultValue={st?.increase_operating_account_id ?? ""}>
                <option value="">— choose —</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.id})</option>)}
              </select>
            ) : <input name="increase_operating_account_id" className="input font-mono" defaultValue={st?.increase_operating_account_id ?? ""} placeholder="account_…" />}
          </Field>
          <Field label="Deposit Trust account (security deposits)">
            {accounts.length > 0 ? (
              <select name="increase_trust_account_id" className="input" defaultValue={st?.increase_trust_account_id ?? ""}>
                <option value="">— none (no deposit numbers) —</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.id})</option>)}
              </select>
            ) : <input name="increase_trust_account_id" className="input font-mono" defaultValue={st?.increase_trust_account_id ?? ""} placeholder="account_…" />}
          </Field>
          <Field label="Receiving bank name (what tenants tell Western Union — see your Increase dashboard)" className="sm:col-span-3"><input name="increase_bank_name" className="input" defaultValue={st?.increase_bank_name ?? "Increase"} /></Field>
          <Field label="Western Union instructions (shown to tenants)" className="sm:col-span-3"><textarea name="western_union_note" rows={4} className="input" defaultValue={st?.western_union_note} /></Field>
          <Field label="CO-OP shared branch instructions (Nova / Truliant)" className="sm:col-span-3"><textarea name="shared_branch_note" rows={3} className="input" defaultValue={st?.shared_branch_note} /></Field>
          <Field label="Deposit receipt upload instructions" className="sm:col-span-3"><textarea name="cash_receipt_instructions" rows={3} className="input" defaultValue={st?.cash_receipt_instructions} /></Field>
          <div className="sm:col-span-3"><button className="btn">Save cash payment settings</button></div>
        </form>
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-sm">
          <span>{unitsWithNumbers} of {unitCount ?? 0} units have account numbers.</span>
          <form action={createAllUnitBankNumbers}><button className="btn-ghost" disabled={!increaseOn || !st?.increase_operating_account_id}>Create account numbers for every unit</button></form>
        </div>
        <div className="space-y-1 text-sm text-slate-600">
          <div>In Increase (Developers → Webhooks) add an endpoint with this URL, copy its signing secret into Vercel as <code>INCREASE_WEBHOOK_SECRET</code>, and subscribe to these events:</div>
          <div><code>{base}/api/increase/webhook</code></div>
          <ul className="list-disc pl-5 text-xs">{INCREASE_EVENT_CATEGORIES.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
          <div className="text-xs text-slate-500">The daily run also checks Increase for the last 7 days, so a missed webhook is picked up the next morning.</div>
        </div>
      </div>

      <div className="card space-y-4">
        <div className="h2">Bank feed (Plaid) — verifies cash deposits</div>
        <p className="text-sm text-slate-600">
          Tenants upload their shared-branch deposit receipts; each one is read automatically and posted when everything agrees. The bank feed then confirms the deposit really arrived.
          Connect the credit union account that receives those deposits.
        </p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Plaid: {plaidOn ? <span className="badge bg-emerald-100 text-emerald-800">keys found</span> : <span className="badge bg-amber-100 text-amber-800">not connected — add PLAID_CLIENT_ID and PLAID_SECRET in Vercel</span>}
          Receipt reader: {readerConfigured() ? <span className="badge bg-emerald-100 text-emerald-800">API key found</span> : <span className="badge bg-amber-100 text-amber-800">not connected — add ANTHROPIC_API_KEY in Vercel</span>}
        </div>
        <form action={saveReceiptSettings} className="grid gap-3 sm:grid-cols-3">
          <Field label="Plaid environment">
            <select name="plaid_environment" className="input" defaultValue={st?.plaid_environment ?? "production"}>
              <option value="production">Production</option><option value="development">Development</option><option value="sandbox">Sandbox</option>
            </select>
          </Field>
          <Field label="Post receipts automatically up to ($)"><input name="receipt_autopost_max" type="number" step="0.01" min="0" className="input" defaultValue={st?.receipt_autopost_max ?? 3000} /></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="receipt_autopost" defaultChecked={st?.receipt_autopost ?? true} /> Post receipts automatically</label>
          <div className="sm:col-span-3"><button className="btn">Save</button></div>
        </form>
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <PlaidConnect disabled={!plaidOn} />
          {(bankAccts ?? []).length > 0 ? (
            <table className="table">
              <thead><tr><th>Account</th><th>Used for</th><th>Last sync</th></tr></thead>
              <tbody>
                {(bankAccts ?? []).map((a) => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td>
                      <form action={setBankAccountPurpose} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={a.id} />
                        <select name="purpose" className="input max-w-[14rem]" defaultValue={a.purpose ?? "other"}>
                          <option value="shared_branch_deposits">Shared-branch deposits</option><option value="operating">Operating</option>
                          <option value="deposit_trust">Security deposit trust</option><option value="other">Other</option>
                        </select>
                        <button className="btn-ghost">Save</button>
                      </form>
                    </td>
                    <td className="whitespace-nowrap text-sm text-slate-600">{itemById.get(a.plaid_item_id)?.last_synced_at ? date(itemById.get(a.plaid_item_id)!.last_synced_at) : "never"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="text-sm text-slate-500">No bank accounts connected yet.</div>}
          <form action={syncBankNow}><button className="btn-ghost" disabled={!plaidOn || (plaidItems ?? []).length === 0}>Sync now</button></form>
          <div className="text-xs text-slate-500">In Plaid, set the webhook to <code>{base}/api/plaid/webhook</code>. The daily run also syncs the bank feed and checks every posted receipt against it. A deposit not seen within 7 days is flagged for you; the payment is never voided automatically.</div>
        </div>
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
        <div className="h2">Lease e-signing (DocuSeal)</div>
        <p className="text-sm text-slate-600">Templates, the webhook URL and the message tenants receive. Needs <code>DOCUSEAL_API_KEY</code> in Vercel.</p>
        <Link className="btn-ghost" href="/settings/esign">Open e-signing settings</Link>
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
