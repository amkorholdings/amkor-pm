import { requireTenant } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { t, normLang } from "@/lib/portal-i18n";
import { saveProfile } from "./actions";

export default async function PortalProfile({ searchParams }: { searchParams: Promise<{ error?: string; message?: string }> }) {
  const { error, message } = await searchParams;
  const { sb, tenantId, user } = await requireTenant();
  const { data: p } = await sb.from("tenants").select("first_name, last_name, phone, email, preferred_language, emergency_contact_name, emergency_contact_phone, vehicle_info").eq("id", tenantId).single();
  const lang = normLang(p?.preferred_language);
  return (
    <div className="space-y-4">
      <h1 className="h1">{t(lang, "title.profile")}</h1>
      <Flash error={error} message={message} />
      <form action={saveProfile} className="card space-y-3">
        <div className="text-sm text-slate-600">{p?.first_name} {p?.last_name} <span className="text-xs text-slate-400">— to change your name, contact the office.</span></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label">Phone</label><input name="phone" type="tel" defaultValue={p?.phone ?? ""} className="input" /></div>
          <div><label className="label">Email (also your login)</label><input name="email" type="email" defaultValue={p?.email ?? user.email ?? ""} className="input" /></div>
          <div><label className="label">Preferred language / Idioma</label>
            <select name="preferred_language" defaultValue={lang} className="input"><option value="en">English</option><option value="es">Español</option></select></div>
          <div><label className="label">Vehicle (make, model, plate)</label><input name="vehicle_info" defaultValue={p?.vehicle_info ?? ""} className="input" /></div>
          <div><label className="label">Emergency contact name</label><input name="emergency_contact_name" defaultValue={p?.emergency_contact_name ?? ""} className="input" /></div>
          <div><label className="label">Emergency contact phone</label><input name="emergency_contact_phone" type="tel" defaultValue={p?.emergency_contact_phone ?? ""} className="input" /></div>
        </div>
        <button className="btn">{t(lang, "btn.save")}</button>
      </form>
    </div>
  );
}
