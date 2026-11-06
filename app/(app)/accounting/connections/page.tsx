import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { getSecrets, masked, saveSecret, type SecretKey } from "@/lib/secrets";
import { Field, Flash } from "@/components/ui";
import { AccountingTabs } from "../tabs";
import { ConnectBank } from "./ConnectBank";

export const dynamic = "force-dynamic";
const FIELDS: { key: SecretKey; label: string; secret: boolean; hint: string }[] = [
  { key: "plaid_client_id", label: "Plaid client ID", secret: false, hint: "Plaid → Developers → Keys" },
  { key: "plaid_secret", label: "Plaid secret", secret: true, hint: "The Sandbox secret to test; the Production secret once Plaid approves you" },
  { key: "plaid_env", label: "Plaid environment", secret: false, hint: "sandbox or production" },
  { key: "whatsapp_phone_number_id", label: "WhatsApp phone number ID", secret: false, hint: "Meta → WhatsApp → API Setup" },
  { key: "whatsapp_access_token", label: "WhatsApp access token", secret: true, hint: "A permanent System User token" },
  { key: "whatsapp_app_secret", label: "Meta app secret", secret: true, hint: "Meta app → Settings → Basic" },
  { key: "whatsapp_verify_token", label: "Webhook verify token", secret: true, hint: "Any phrase; paste the same one in Meta's webhook setup" },
];

export default async function Connections({ searchParams }: { searchParams: Promise<{ message?: string; error?: string }> }) {
  const { message, error } = await searchParams;
  const { sb, profile } = await requireStaff();
  const secrets = await getSecrets();
  const [{ data: banks }, { data: owners }] = await Promise.all([
    sb.from("bank_accounts").select("id, name, kind, holds_security_deposits, owners(name)").order("name"),
    sb.from("owners").select("id, name").order("name"),
  ]);
  const base = process.env.NEXT_PUBLIC_SITE_URL || "https://amkor-pm.vercel.app";

  async function save(f: FormData) {
    "use server";
    const { user, profile } = await requireStaff();
    if (profile?.role !== "manager") redirect("/accounting/connections?error=Only+the+manager+can+change+keys");
    for (const { key } of FIELDS) {
      const v = String(f.get(key) ?? "").trim();
      if (v) await saveSecret(key, v, user.id);
    }
    revalidatePath("/accounting/connections");
    redirect("/accounting/connections?message=Saved");
  }

  return (
    <div className="space-y-6">
      <h1 className="h1">Accounting</h1>
      <AccountingTabs current="/accounting/connections" />
      <Flash message={message} error={error} />
      <div className="card space-y-3">
        <div className="h2">Bank and Capital One (Plaid)</div>
        <p className="text-sm text-slate-600">Transactions sync every morning into Bank &amp; card, where Brook categorizes them and matches receipts.</p>
        <ConnectBank owners={owners ?? []} />
        <ul className="text-sm">
          {(banks ?? []).map((b) => <li key={b.id}>{b.name} — {b.kind.replace("_", " ")}{b.holds_security_deposits ? " (security deposits)" : ""} · {(b.owners as unknown as { name: string } | null)?.name}</li>)}
        </ul>
      </div>
      <div className="card space-y-3">
        <div className="h2">Keys</div>
        <p className="text-sm text-slate-600">
          WhatsApp webhook URL for Meta: <code>{base}/api/webhooks/whatsapp</code>
        </p>
        {profile?.role === "manager" ? (
          <form action={save} className="grid gap-3 sm:grid-cols-2">
            {FIELDS.map((x) => (
              <Field key={x.key} label={`${x.label}${secrets[x.key] ? ` (${x.secret ? masked(secrets[x.key]) : secrets[x.key]})` : " (not set)"}`}>
                <input name={x.key} type={x.secret ? "password" : "text"} autoComplete="off" className="input" placeholder={secrets[x.key] ? "Leave blank to keep" : x.hint} />
              </Field>
            ))}
            <div><button className="btn">Save keys</button></div>
          </form>
        ) : <p className="text-xs text-slate-500">Only the manager can change keys.</p>}
      </div>
    </div>
  );
}
