import Link from "next/link";
import { requireTenant } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signOut } from "@/app/login/actions";

const LOGO = "https://amkorholdings.com/wp-content/uploads/2026/10/amkor-holdings-logo-768x121.jpg";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { user, sb } = await requireTenant();
  const path = (await headers()).get("x-pathname") ?? "";
  if (user.user_metadata?.temp_password && !path.startsWith("/portal/welcome")) redirect("/portal/welcome");
  const { data: settings } = await sb.from("portal_settings").select("contact_phone").maybeSingle();
  const phone = settings?.contact_phone || "(704) 228-2540";
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <Link href="/portal" className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={LOGO} alt="Amkor Holdings" width={150} height={24} className="h-6 w-auto" />
            <span className="hidden border-l border-slate-200 pl-3 text-sm text-slate-500 sm:inline">Resident portal</span>
          </Link>
          <form action={signOut}><button className="text-sm font-medium text-emerald-700 hover:underline">Sign out</button></form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl flex-1 p-4 md:py-8">{children}</main>
      <footer className="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
        Questions? Call or text <span className="font-medium text-slate-700">{phone}</span> · Amkor Holdings, LLC
      </footer>
    </div>
  );
}
