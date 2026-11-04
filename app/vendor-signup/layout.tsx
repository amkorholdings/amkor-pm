import { getSettings } from "@/lib/listings";

export const metadata = { title: "Work with Amkor Holdings", robots: { index: false } };

export default async function VendorSignupLayout({ children }: { children: React.ReactNode }) {
  const s = await getSettings();
  return (
    <div className="min-h-screen bg-white">
      <header className="border-b border-slate-200">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-3">
          <div className="text-lg font-bold text-emerald-800">{s.company_name.replace(/, LLC$/, "")}</div>
          {s.contact_phone && <a href={`tel:${s.contact_phone.replace(/\D/g, "")}`} className="link text-sm">{s.contact_phone}</a>}
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-6">{children}</main>
    </div>
  );
}
